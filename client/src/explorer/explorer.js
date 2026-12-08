import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BuildingPicker, pickingGeometry } from './picking.js';
import { DATASET_VERSION, STORAGE_KEY, parseSavedBuilding, isClick, tapSlop } from './records.js';
import { FLATBUSH_CASE, caseForBuilding } from './cases.js';
import hpd from './flatbush-hpd.json';
import { project, tileId } from '../shared/geo.js';
import { getFootprintsByBin } from './nyc-api.js';
import { officialInteriorPoint, matchModelBuilding, selectAddressFootprint } from './identity.js';
import { createBuildingConnection } from './connection.js';
import { createAddressSearch } from './search.js';
import { createLivePanel } from './live-panel.js';
import { setupMobileUI } from './mobile-ui.js';
import { getNearbyWork } from './adjacency.js';
import { createSelectedDetail } from './selected-detail.js';
import { createLl97Panel } from './ll97-panel.js';
import ll97Demos from './ll97-demos.json';
import { createClimateEffects, toneColor } from './ll97-effects.js';
import { createFocus } from './focus.js';
import { createHeatmap } from './ll97-heatmap.js';

// GeoSearch labels arrive as "370 JAY STREET, Brooklyn, NY, USA"; the climate app shows "370 Jay St, Brooklyn".
const STREET_WORDS = { STREET: 'St', AVENUE: 'Ave', BOULEVARD: 'Blvd', PLACE: 'Pl', ROAD: 'Rd', DRIVE: 'Dr', PARKWAY: 'Pkwy', LANE: 'Ln', TERRACE: 'Ter', COURT: 'Ct' };
export function prettyAddress(label) {
  if (!label) return label;
  const parts = String(label).split(',').map(p => p.trim()).filter(p => p && !/^(USA|NY|New York)$/i.test(p));
  if (!parts.length) return label;
  parts[0] = parts[0].split(/\s+/).map(word => STREET_WORDS[word.toUpperCase()]
    || (/^\d/.test(word) ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())).join(' ');
  return parts.join(', ');
}
import * as nycApi from './nyc-api.js';

export const BOROUGHS = [
  { name: 'Manhattan', place: 'Lower Manhattan', lon: -74.011, lat: 40.707 },
  { name: 'Brooklyn', place: 'Downtown Brooklyn', lon: -73.9895, lat: 40.6935 },
  { name: 'Queens', place: 'Long Island City', lon: -73.9418, lat: 40.7447 },
  { name: 'The Bronx', place: 'Grand Concourse', lon: -73.9227, lat: 40.827 },
  { name: 'Staten Island', place: 'St. George', lon: -74.077, lat: 40.642 },
];
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const snapshotDate = new Date(hpd.retrievedAt).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
const openRecords = hpd.records.filter(r => r.violationstatus === 'Open');
// This is a documented, retrospective collapse case—not a housing-violation scoring rule.
const flagActive = true;

const template = `
  <header>
    <div class="brand-mark" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 21V10h5v11M8 21V3h8v18M16 21V8h5v13M1 21h22M11 7h2M11 11h2M11 15h2"/></svg></div>
    <div class="brand">Safe to Sign <span>NYC</span></div>
    <div class="brand-note">STRUCTURAL SAFETY. FREE WARNINGS.</div>
    <div class="header-actions"><button id="show-case">⚑ Flatbush case</button><button id="go-saved" class="primary" disabled>My building ↗</button></div>
  </header>
  <div id="address-search" class="address-search"></div>
  <nav class="place-nav" aria-label="Explore a borough"></nav>
  <aside class="panel" aria-label="Building information" data-expanded="false">
    <button class="sheet-handle" id="sheet-toggle" aria-expanded="false" aria-controls="sheet-body"><span class="sheet-grip" aria-hidden="true"></span><span id="sheet-title">Explore NYC</span><span class="sheet-hint" id="sheet-hint">Tap a building</span></button>
    <div id="sheet-body">
    <div id="intro" class="panel-section">
      <div class="eyebrow">Know what is happening nearby</div><h1>Your building.<br>Your neighbors.</h1>
      <p>A simpler city map focused on structural warning signs: façade conditions, vacate orders, stop-work orders, and construction next door.</p>
      <ol class="steps"><li>Pick a building in any borough.</li><li>Watch it for your next visit.</li><li>Prepare a neighbor report.</li></ol>
      <p class="notice">Search an NYC address or select a building for official records. Continuous monitoring, notifications, and city filing are not connected.</p>
      <button class="case-button" id="intro-case"><b>⚑ 1321 Flatbush Avenue</b><span>Documented collapse · retrospective case →</span></button>
      <p>One matched historical case is included. An unflagged building has not been assessed.</p>
    </div>
    <div id="profile" hidden>
      <section class="panel-section" id="model-profile">
        <div class="profile-head"><div class="eyebrow">Selected building</div><button id="clear-selection" class="icon-button" aria-label="Clear building selection">×</button></div>
        <h1 id="building-title"></h1><div id="building-location" class="coordinates"></div>
        <div id="building-summary" class="live-records" hidden></div>
        <div id="review-rating" aria-label="Record review priority"></div>
        <details><summary>3D model details</summary><div class="building-detail-controls">
          <label><input id="building-detail-enabled" type="checkbox" checked> Original building textures</label>
          <button id="building-close-up" type="button">Closer view</button>
          <p id="building-detail-status" role="status"></p>
          <button id="building-detail-retry" type="button" hidden>Load texture</button>
          <small>Modeled appearance from the original city renderer; not a photograph of current conditions.</small>
        </div>
        <dl class="fact-grid"><div><dt>Modeled height</dt><dd id="height"></dd></div><div><dt>Modeled floors</dt><dd id="floors"></dd></div><div><dt>Footprint area</dt><dd id="area"></dd></div><div><dt>Dataset release</dt><dd><small>${DATASET_VERSION}</small></dd></div></dl>
        <p>Model attributes, which may be estimated. The 3D model may differ from present conditions.</p>
        <div class="model-id" id="model-id"></div></details>
        <button class="primary wide" id="save-building" style="margin-top:18px">Watch this building</button>
        <p id="storage-note" class="notice" hidden>Saving is unavailable in this browser. You can still explore and inspect buildings.</p>
      </section>
      <section class="panel-section" id="ll97-profile" aria-label="LL97 climate fine" hidden></section>
      <details class="panel-section" id="structural-profile"><summary>Coverage and reporting</summary>
        <div class="eyebrow">Structural warning signs</div>
        <dl class="signal-list"><div><dt>Façade inspections</dt><dd>Not connected</dd></div><div><dt>Vacate orders</dt><dd>Not connected</dd></div><div><dt>Stop-work orders</dt><dd>Not connected</dd></div><div><dt>Nearby construction permits</dt><dd id="adjacent-status">Not connected</dd></div></dl>
        <p id="no-safety">No live records are connected. Unknown does not mean safe.</p>
        <button id="open-report" class="wide">Report a concern</button>
      </details>
      <section class="panel-section" id="live-profile" hidden></section>
      <section class="panel-section danger-section" id="case-profile" hidden>
        <div class="risk-label">⚑ DOCUMENTED COLLAPSE · HISTORICAL</div>
        <h2>1321 Flatbush Avenue</h2><p>Collapse reported November 11, 2026. This is a retrospective case, not a warning generated before the incident.</p>
        <div class="eyebrow">Housing record context</div>
        <div class="risk-number"><b>${hpd.open}</b><span>open HPD<br>housing violations</span></div>
        <p>Official snapshot · ${snapshotDate}<br>${hpd.total} total records · ${hpd.closed} closed</p>
        <p id="class-summary"></p>
        <p class="notice">The 98 HPD records include housing conditions. This count does not establish structural risk and does not determine this case flag.</p>
        <p>BIN <b>${FLATBUSH_CASE.bin}</b> · BBL ${FLATBUSH_CASE.bbl}<br>Matched to the official NYC building footprint.</p>
        <details><summary>View the ${hpd.open} open violation records</summary><ol class="record-list" id="violation-records"></ol></details>
        <details><summary>Incident & adjacent-site history</summary>
          <p>Retrospective case: collapse reported November 11, 2026. This model depicts the building before the collapse. The HPD snapshot was retrieved afterward; no earlier automated alert is claimed.</p>
          <p><b>Separate property: 2621 / 2625 Bedford Avenue</b><br>BIN 3430674 · BBL 3052110074</p>
          <p>OATH/ECB 39553409Z: Class 1, issued April 23, 2026 for continuing work under a stop-work order. <b>Resolved</b>; certificate accepted October 7, 2026. $10,000 paid; $0 balance.</p>
          <p>Source: DOB BIS details supplied by you, dated November 12, 2026. This resolved violation belongs to the neighboring site and is not included in this building’s open HPD count.</p>
        </details>
        <details><summary>Sources & matching evidence</summary><ul class="sources" id="case-sources"></ul><p>Gothamist's November 12 report, supplied by you, also reports 98 open housing violations before the collapse. Reader comments are excluded from this profile.</p></details>
      </section>
      <section class="panel-section" id="report-section" hidden>
        <div class="profile-head"><div class="eyebrow">Neighbor report · local draft</div><button id="close-report" class="icon-button" aria-label="Close report">×</button></div>
        <h2>Something looks wrong?</h2>
        <p>Describe what you can see from a safe location. This draft is not sent to the city or other residents.</p>
        <p class="notice">For immediate danger or falling debris, call 911. For other structural concerns, call 311. <a href="https://portal.311.nyc.gov/article/?kanumber=KA-01918" target="_blank" rel="noopener noreferrer">NYC311 guidance ↗</a></p>
        <form id="neighbor-report">
          <label for="report-address">Street address / exact location</label><input id="report-address" maxlength="200" required placeholder="Confirm the street address">
          <label for="report-type">Observed concern</label><select id="report-type"><option>Crack or bulging wall</option><option>Loose façade or falling material</option><option>Shaking or leaning</option><option>Nearby construction / demolition</option><option>Other structural concern</option></select>
          <label for="report-description">What did you observe?</label><textarea id="report-description" rows="3" maxlength="2000" required placeholder="Where is it, and when did you notice it?"></textarea>
          <label for="report-photo">Photo (optional, JPEG / PNG / WebP, up to 5 MB)</label><input id="report-photo" type="file" accept="image/jpeg,image/png,image/webp">
          <img id="report-photo-preview" alt="Your selected report photo" hidden>
          <p id="report-feedback" role="status" aria-live="polite"></p>
          <button class="primary wide" type="submit">Download report draft</button>
          <button class="text-button" type="button" id="clear-report">Clear draft and photo</button>
        </form>
      </section>
    </div>
    <section class="panel-section" id="saved-section" hidden><div class="eyebrow">Watching · saved in this browser</div><p id="saved-summary"></p><button id="return-saved" class="wide">Go to my building ↗</button>
      <div class="watch-card"><b>Safety warnings stay free.</b><p>Watchlist saved locally. Live alerts are not active.</p><button id="preview-alert" class="wide">Preview a sample alert</button>
        <div id="sample-alert" hidden role="status"><span class="eyebrow">Sample only · fictional event</span><p>A new stop-work order was recorded near your watched building. Review the source record and affected property.</p><p>This demonstrates a future alert. No new order was detected and no notification was sent.</p></div>
      </div><button id="remove-saved" class="text-button">Stop watching / remove saved building</button></section>
    </div>
  </aside>
  <div class="map-caption"><b id="place-caption">Lower Manhattan</b><span>Simple city view / five boroughs</span></div>
  <div class="dock">
  <div class="map-tools"><button id="reset-view">↺ Reset view</button><button id="toggle-guide" aria-expanded="true">Controls</button><button id="toggle-panel" aria-expanded="false">Building details</button><label class="quality-control">Graphics <select id="quality-select" aria-label="Graphics quality"><option value="low">Low GPU</option><option value="balanced">Balanced</option></select></label><a href="/?view=records">Records only</a><a href="/?view=pricing">Plans</a></div>
  <div class="status" role="status" aria-live="polite"><span class="status-dot"></span><span id="status-text">Loading buildings…</span><button id="retry-assets" hidden>Retry</button></div>
  <div class="attribution"><span id="controls-guide">Drag to orbit · Right-drag to pan · Scroll to zoom · Esc to clear<br></span><a href="https://github.com/mkturkcan/valdrada" target="_blank" rel="noopener noreferrer">Valdrada</a> · NYC Open Data · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a><br><a href="/explorer-credits.html" target="_blank" rel="noopener noreferrer">Data & asset credits</a> · <a href="/?mode=simulation">Original simulator</a></div>
  </div>
  <button id="case-pin" aria-label="Open 1321 Flatbush Avenue flagged profile">D · Red flag · 1321 Flatbush Ave</button>
  <div id="fine-tag" class="fine-tag" aria-hidden="true" hidden><b class="fine-tag-value"></b><small class="fine-tag-label"></small></div>
`;

export function createExplorer({ engine, streamer }) {
  const root = document.createElement('div'); root.id = 'explorer'; root.innerHTML = template;
  document.body.append(root);
  const $ = id => root.querySelector(`#${id}`);
  // The LL97 app reuses this 3D city with its own branding and only the climate-fine panel.
  const ll97App = document.body.classList.contains('ll97-app');
  if (ll97App) {
    root.querySelector('.brand').innerHTML = 'Compl<span>.ai</span>';
    root.querySelector('.brand-note').textContent = 'SEE THE 2030 FINE. ERASE IT.';
    $('intro').innerHTML = `<div class="eyebrow">NYC Local Law 97</div><h1>See the 2030<br>climate fine.</h1>
      <p>Search an NYC address or click a building. We pull its LL84 energy filing, calculate its Local Law 97 fine at $268 per ton over the limit, and plan the upgrades that bring it to $0.</p>
      <ol class="steps"><li>Search an address, or click a building on the map.</li><li>See the fine today and from 2030.</li><li>Toggle upgrades and watch the building turn green.</li></ol>
      <p class="notice">Covers buildings that file LL84 energy reports (mostly over 25,000 sq ft). Planning estimates from public data, not an engineering study.</p>
      <button id="intro-case" type="button" hidden></button>`;
  }
  const canvas = engine.renderer.domElement;
  const coarse = matchMedia('(pointer: coarse)').matches;
  canvas.setAttribute('aria-label', coarse
    ? 'Interactive 3D NYC map. Drag to orbit, pinch to zoom, two-finger drag to pan, tap a building to inspect.'
    : 'Interactive 3D NYC map. Drag to orbit, right-drag to pan, scroll to zoom, click a building to inspect.');
  canvas.tabIndex = 0;
  if (coarse) {
    $('controls-guide').firstChild.textContent = 'Drag to orbit · Pinch to zoom · Two-finger drag to pan · Tap a building';
    root.querySelector('.steps li:nth-child(2)').textContent = 'Tap a nearby building.';
  } else $('sheet-hint').textContent = 'Click a building';
  // Under 720px the panel is a bottom sheet; collapsed, its contents leave the tab order.
  const panel = root.querySelector('.panel');
  const idleHint = $('sheet-hint').textContent;
  function setSheet(expanded) {
    root.dataset.panelExpanded = String(expanded);
    if (!expanded) panel.scrollTop = 0;
  }
  $('sheet-toggle').onclick = () => setSheet(root.dataset.panelExpanded !== 'true');
  const camera = engine.camera;
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .12;
  controls.screenSpacePanning = false; controls.minDistance = 55; controls.maxDistance = 1500;
  controls.minPolarAngle = .1; controls.maxPolarAngle = Math.PI / 2.25;
  controls.rotateSpeed = .65; controls.panSpeed = .8;
  const picker = new BuildingPicker();
  const selectionMaterial = new THREE.MeshBasicMaterial({ color: 0xc1ed89, transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const caseMaterial = new THREE.MeshBasicMaterial({ color: 0xff5044, transparent: true, opacity: .52, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  let selected = null, selectionMesh = null, caseMesh = null, caseRecord = null, saved = null;
  let pending = null, pendingSince = 0, pointer = null, lastStatus = 0, toast = '', toastUntil = 0;
  let pendingOfficial = null, addressController = null, addressGeneration = 0;
  const labels = new Map();
  let storageAvailable = true, locationName = 'Lower Manhattan', activeBorough = 'Manhattan';
  const notify = (message, duration = 6000) => { toast = message; toastUntil = performance.now() + duration; lastStatus = 0; };
  const detail = createSelectedDetail({ engine, low: document.body.dataset.quality === 'low', onState: state => {
    $('building-detail-status').textContent = ({ loading: 'Loading detail for this building…', ready: 'Original façade detail · selected building only',
      'texture-error': 'Surface texture unavailable. Modeled windows remain visible.', 'data-saver': 'Data Saver: window detail is on; surface download is paused.',
      error: 'Detail could not load. The lightweight map is still available.', limited: 'This complex footprint remains in lightweight mode.', idle: '' })[state.status];
    $('building-detail-retry').hidden = !['texture-error', 'data-saver', 'error'].includes(state.status);
    $('building-detail-retry').textContent = state.status === 'data-saver' ? 'Load surface texture' : 'Retry texture';
  } });
  $('building-detail-enabled').onchange = event => detail.setEnabled(event.target.checked);
  // Clean model look in the climate app: plain blocks, no photo-textured facade on the selected building.
  if (ll97App) { $('building-detail-enabled').checked = false; detail.setEnabled(false); }
  $('building-detail-retry').onclick = () => void detail.retry();
  $('building-close-up').onclick = () => {
    if (selected) { moveTo(selected.x, selected.z, selected.topHeight ?? selected.height, true, selected.baseY); setSheet(false); }
  };
  window.__SELECTED_BUILDING_DETAIL = () => detail.stats;
  let ratingColor = '#92b8c3';
  const livePanel = createLivePanel({ container: $('live-profile'), ratingContainer: $('review-rating'), summaryContainer: $('building-summary'),
    onRetry: () => connection.retry(), onLoadMore: key => connection.loadMoreRecords(key), onRating: rating => {
      const colors = { U: '#92b8c3', A: '#b1c7d0', B: '#e2c173', C: '#f6a453', D: '#ff7365', E: '#ff395a' };
      ratingColor = colors[rating.code] || colors.U;
      if (!ll97.active) selectionMaterial.color.set(ratingColor);
      engine.invalidate?.();
    } });
  // LL97: red = full 2030 fine, green = erased; the selected 3D building recolours as upgrades are toggled.
  const nice = label => ll97App ? prettyAddress(label) : label;
  let fineTag = null;   // { shown, erased, before } from the LL97 panel, drawn above the selected building
  const effects = ll97App ? createClimateEffects({ scene: engine.scene, invalidate: () => engine.invalidate?.(),
    lowGpu: document.body.dataset.quality === 'low', reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches }) : null;
  // Focus view: the selected building lifts with its outline and fine tag while the rest of the city dims (?focus=0 off).
  const focus = ll97App && new URLSearchParams(location.search).get('focus') !== '0' && streamer.buildingCopy
    ? createFocus({ scene: engine.scene, streamer, invalidate: () => engine.invalidate?.(), reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches }) : null;
  let wasErased = false;
  // Neighbourhood heat map: nearby LL84 filers tinted by their 2030 fine, top three labelled.
  const heatmap = ll97App ? createHeatmap({ root, streamer, camera,
    onPick: record => { select(record); moveTo(record.x, record.z, record.topHeight ?? record.height, true, record.baseY); },
    onSummary: ({ count, over }) => {
      const line = root.querySelector('.map-caption span');
      if (line) line.textContent = count ? `${format.format(count)} buildings file energy data · ${format.format(over)} over the 2030 limit` : 'Loading building energy data…';
    } }) : null;
  const ll97 = createLl97Panel({ container: $('ll97-profile'), onValue: value => {
    fineTag = value;
    if (value?.erased && !wasErased) {
      effects?.erased();
      const panel = $('ll97-profile'); panel.classList.remove('ll97-flash'); void panel.offsetWidth; panel.classList.add('ll97-flash');
    }
    wasErased = !!value?.erased;
    const tag = $('fine-tag');
    if (!value) { tag.hidden = true; return; }
    tag.classList.toggle('erased', value.erased);
    tag.querySelector('.fine-tag-value').textContent = value.erased ? 'FINE ERASED' : `$${Math.round(value.shown).toLocaleString('en-US')} / yr`;
    tag.querySelector('.fine-tag-label').textContent = value.erased ? `was $${Math.round(value.before).toLocaleString('en-US')} / yr` : value.before > 0 ? 'LL97 fine from 2030' : 'Under the 2030 limit';
    tag.classList.toggle('clear', !value.erased && value.before === 0);
    tag.classList.toggle('amber', !value.erased && value.before > 0 && value.shown / value.before < .5);
    engine.invalidate?.();
  }, onTone: tone => {
    effects?.setTone(tone);
    if (tone == null) { selectionMaterial.color.set(ratingColor); selectionMaterial.opacity = .32; engine.invalidate?.(); return; }
    toneColor(selectionMaterial.color, Math.max(0, tone));
    selectionMaterial.opacity = .55; engine.invalidate?.();
  } });
  const climateApi = { ...nycApi, getBuildingRecords: async bin => ({ bin: String(bin), retrievedAt: new Date().toISOString(), sections: [] }) };
  const connection = createBuildingConnection({ nearby: ll97App ? null : getNearbyWork, ...(ll97App ? { access: null, api: climateApi } : {}),
    onState: state => {
      if (!ll97App) livePanel.render(state);
      if (ll97App && state.identity?.bin) void ll97.show(state.identity);
      else if (state.status === 'idle') ll97.clear();
      if (selected && state.identity?.modelMatched && state.adjacency) {
        const nearby = state.adjacency;
        $('adjacent-status').textContent = nearby.status === 'loading' ? 'Checking nearby permits…'
          : nearby.status === 'ok' ? `${nearby.items.length} nearby permits · 100 m`
          : nearby.status === 'partial' ? `${nearby.items.length} permits · partial coverage` : 'Lookup unavailable';
      }
    },
    onIdentity: identity => {
      if (selected && identity.modelMatched) {
        labels.set(selected.id, identity.label);
        $('building-title').textContent = nice(identity.label);
        renderSaved();
      }
    },
  });
  createAddressSearch({ container: $('address-search'), onSelect: openAddress });
  setupMobileUI(root);
  $('quality-select').value = document.body.dataset.quality || 'balanced';
  $('quality-select').onchange = event => {
    const url = new URL(location.href);
    for (const key of ['near', 'macro', 'pr', 'sm', 'noshadow']) url.searchParams.delete(key);
    url.searchParams.set('quality', event.target.value);
    location.assign(url);
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    saved = parseSavedBuilding(raw);
    if (raw && !saved) notify('The saved building is incompatible or invalid. Please select it again.');
  } catch { storageAvailable = false; notify('Browser storage is unavailable. You can still explore and inspect buildings.'); }

  if (ll97App && ll97Demos.length) {
    const demoNav = document.createElement('nav');
    demoNav.className = 'demo-nav'; demoNav.setAttribute('aria-label', 'Demo buildings');
    demoNav.innerHTML = '<span>Try</span>';
    for (const demo of ll97Demos) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = demo.label; const kind = document.createElement('small'); kind.textContent = demo.kind; button.prepend(kind);
      button.onclick = () => void openAddress(demo.address);
      demoNav.append(button);
    }
    root.querySelector('.place-nav').after(demoNav);
    // Sit just under the borough buttons, wherever the skin puts them.
    const placeDemo = () => { const nav = root.querySelector('.place-nav').getBoundingClientRect(); demoNav.style.left = `${nav.left}px`; demoNav.style.top = `${nav.bottom + 8}px`; demoNav.style.maxWidth = `${Math.max(nav.width, 320)}px`; };
    requestAnimationFrame(placeDemo); addEventListener('resize', placeDemo);
  }
  for (const borough of BOROUGHS) {
    const button = document.createElement('button'); button.textContent = borough.name;
    button.dataset.borough = borough.name; button.onclick = () => visitBorough(borough);
    root.querySelector('nav').append(button);
  }
  const classCounts = openRecords.reduce((a, r) => { a[r.class] = (a[r.class] || 0) + 1; return a; }, {});
  $('class-summary').textContent = Object.entries(classCounts).sort().map(([key, value]) => `Class ${key}: ${value}`).join(' · ');
  for (const record of [...openRecords].sort((a, b) => (b.inspectiondate || '').localeCompare(a.inspectiondate || ''))) {
    const li = document.createElement('li'), strong = document.createElement('strong'), text = document.createElement('span');
    strong.textContent = `#${record.violationid} · Class ${record.class} · ${record.inspectiondate?.slice(0, 10) || 'Date unavailable'}`;
    text.textContent = `${record.novdescription || 'Description unavailable'} — ${record.currentstatus}`;
    li.append(strong, text); $('violation-records').append(li);
  }
  for (const source of [{ label: 'NYC HPD · exact BIN query & records', url: hpd.source }, ...FLATBUSH_CASE.sources]) {
    const li = document.createElement('li'), link = document.createElement('a');
    link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = source.label;
    li.append(link); $('case-sources').append(li);
  }

  function clearHighlight() {
    effects?.detach(); effects?.setLift(0, false); focus?.detach(); root.dataset.focus = 'false';
    if (selectionMesh) { engine.scene.remove(selectionMesh); selectionMesh.geometry.dispose(); selectionMesh = null; }
  }
  function highlight(record, material) {
    const { geometry } = pickingGeometry(record.levels || [record], [record.x, record.z]);
    const mesh = new THREE.Mesh(geometry, material); mesh.position.set(record.x, .12, record.z);
    mesh.renderOrder = 10; engine.scene.add(mesh); return mesh;
  }
  function renderSaved() {
    $('saved-section').hidden = !saved;
    $('storage-note').hidden = storageAvailable;
    $('go-saved').disabled = !saved;
    $('saved-summary').textContent = saved?.id === FLATBUSH_CASE.modelId ? FLATBUSH_CASE.address : saved ? labels.get(saved.id) || `Building ${saved.recordIndex + 1} · tile ${saved.tileKey}` : '';
    $('save-building').disabled = !storageAvailable || selected?.id === saved?.id;
    $('save-building').textContent = selected?.id === saved?.id ? '✓ Watching this building' : saved ? 'Watch this building instead' : 'Watch this building';
  }
  function select(record, options = {}) {
    if (record?.primary) record = record.primary;   // a measured level selects its whole building
    void detail.select(record);
    addressController?.abort(); addressGeneration++; pendingOfficial = null;
    connection.clear();
    if (selected?.id !== record?.id) {
      resetReport();
      root.querySelector('.panel').scrollTop = 0;
    }
    pending = null; selected = record; clearHighlight();
    $('intro').hidden = !!record; $('profile').hidden = !record;
    $('model-profile').hidden = false;
    $('structural-profile').hidden = false;
    root.dataset.hasSelection = String(!!record);
    if (record) root.dataset.panelExpanded = 'true';
    if (!record) ll97.clear();
    if (!record) { $('sheet-title').textContent = 'Explore NYC'; $('sheet-hint').textContent = idleHint; setSheet(false); renderSaved(); return; }
    const matchedCase = caseForBuilding(record);
    $('building-title').textContent = matchedCase ? matchedCase.address : `Building ${record.recordIndex + 1}`;
    $('sheet-title').textContent = $('building-title').textContent;
    $('sheet-hint').textContent = matchedCase ? '⚑ Flagged case' : 'Selected building';
    setSheet(true);
    $('building-location').textContent = `${record.latitude.toFixed(5)}° N, ${Math.abs(record.longitude).toFixed(5)}° W`;
    $('height').textContent = `${(record.topHeight ?? record.height).toFixed(1)} m`;
    $('floors').textContent = record.floors === null ? 'Unknown' : format.format(record.floors);
    $('area').textContent = `${format.format(record.footprintArea)} m²`;
    $('model-id').textContent = `Model ID · ${record.id}`;
    $('case-profile').hidden = !matchedCase;
    $('live-profile').hidden = false;
    $('adjacent-status').textContent = 'Awaiting verified building';
    $('no-safety').textContent = 'Nearby permits are context, not proof of active or unsafe work. Current façade condition and active vacate/stop-work order feeds are not connected. Unknown does not mean safe.';
    selectionMesh = highlight(record, matchedCase && flagActive ? caseMaterial : selectionMaterial);
    effects?.attach(record);
    if (focus) { focus.attach(record); root.dataset.focus = 'true'; selectionMesh.renderOrder = 53; }
    renderSaved();
    if (matchedCase) {
      // Fetch current records separately from the dated HPD/news case snapshot.
      const ring = [...FLATBUSH_CASE.officialFootprint, FLATBUSH_CASE.officialFootprint[0]];
      void connection.selectModel(record, { official: {
        bin: FLATBUSH_CASE.bin, bbl: FLATBUSH_CASE.bbl,
        geometry: { type: 'Polygon', coordinates: [ring] },
      }, label: FLATBUSH_CASE.address });
    } else void connection.selectModel(record, options);
  }
  async function openAddress(address) {
    select(null);
    root.querySelector('.panel').scrollTop = 0;
    const generation = ++addressGeneration;
    addressController = new AbortController();
    const signal = addressController.signal;
    $('intro').hidden = true; $('profile').hidden = false; $('model-profile').hidden = true;
    $('structural-profile').hidden = true; $('case-profile').hidden = true; $('live-profile').hidden = false;
    root.dataset.panelExpanded = 'true'; root.dataset.hasSelection = 'true';
    setPlace(nice(address.label) || `NYC building ${address.bin}`, '');
    $('sheet-title').textContent = nice(address.label) || `NYC building ${address.bin}`;
    $('sheet-hint').textContent = 'Address records';
    if (!/^[1-5]\d{6}$/.test(String(address.bin || ''))) {
      if (Number.isFinite(address.lon) && Number.isFinite(address.lat)) moveTo(...project(address.lon, address.lat), 15, true);
      livePanel.render({ status: 'unverified', identity: { ...address, bin: null, modelMatched: false }, records: null,
        message: 'NYC address found, but its search result has no verified building BIN. No building records or safety flag have been attached.' });
      notify('Address located. A verified building identity is unavailable; choose a model to check its footprint.', 12000);
      return;
    }
    void connection.connectIdentity(address);
    notify('Finding this building in the 3D map…');
    try {
      const footprints = await getFootprintsByBin(address.bin, { signal });
      if (signal.aborted || generation !== addressGeneration) return;
      // A BIN can have several footprints. Only use an address point contained in
      // exactly one candidate; never choose the nearest neighboring structure.
      const official = selectAddressFootprint(footprints, address.lon, address.lat);
      const point = official && officialInteriorPoint(official);
      if (!point) {
        if (Number.isFinite(address.lon) && Number.isFinite(address.lat)) moveTo(...project(address.lon, address.lat), 15, true);
        notify('Official records are available, but no unique footprint could be placed in the 3D model.', 12000);
        return;
      }
      pendingOfficial = { official, address, point, tileKey: tileId(...point), since: performance.now() };
      moveTo(...point, 15, true);
      resolveOfficial();
    } catch (error) {
      if (!signal.aborted && generation === addressGeneration) notify('The map footprint could not load. Records remain available separately; retry the address search to locate it.', 12000);
    }
  }
  function resolveOfficial() {
    if (!pendingOfficial) return;
    const target = pendingOfficial;
    // A partially loaded block must not hide another plausible matching model.
    if (!picker.tiles.has(target.tileKey) || streamer.outstanding || streamer.fetching || streamer.queue.length) return;
    // Whole buildings only: a measured building's roof levels are one identity, not competing matches.
    const records = [...picker.tiles.values()].flatMap(tile => [...tile.records.values()]).filter(r => !r.primary || r.primary === r);
    const match = matchModelBuilding(target.official, records);
    pendingOfficial = null;
    if (match.status !== 'matched') {
      notify(match.status === 'ambiguous' ? 'Several model buildings match. Official records are shown without attaching them to a model.'
        : 'Address found. This dataset has no matching 3D building; official records are still available.', 14000);
      return;
    }
    const record = match.record;
    moveTo(record.x, record.z, record.topHeight ?? record.height, true, record.baseY);
    select(record, { official: target.official, label: target.address.label });
  }
  function setPlace(name, borough) {
    locationName = name; activeBorough = borough;
    $('place-caption').textContent = name;
    root.querySelectorAll('[data-borough]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.borough === borough)));
  }
  // Cinematic camera: building moves fly in (eased arc) and then orbit slowly once; any input takes over.
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lowGpu = document.body.dataset.quality === 'low';
  let flight = null, orbitUntil = 0;
  function takeOver() {
    if (flight) { controls.target.copy(flight.toT); camera.position.copy(flight.toP); flight = null; controls.update(); }
    controls.autoRotate = false; engine.invalidate?.();
  }
  for (const type of ['pointerdown', 'wheel', 'touchstart']) canvas.addEventListener(type, takeOver, { passive: true });
  window.addEventListener('keydown', takeOver);
  function moveTo(x, z, height = 0, close = false, baseY = 4, span = 0) {
    // Drain damping before a jump; the last drag must not carry into the destination.
    controls.enableDamping = false; controls.update(); controls.enableDamping = true;
    controls.autoRotate = false;
    const radius = close ? Math.min(1100, Math.max(95, height * 1.8, span * 1.5)) : 680;
    const toT = new THREE.Vector3(x, close ? height * .35 + baseY : 20, z);
    const toP = new THREE.Vector3(x + radius * .65, toT.y + radius * .85, z + radius * .8);
    const fromP = camera.position.clone(), distance = fromP.distanceTo(toP);
    if (!close || reduceMotion || distance < 1 || distance > 40000) {
      flight = null;
      controls.target.copy(toT); camera.position.copy(toP);
    } else {
      flight = { fromT: controls.target.clone(), fromP, toT, toP, start: performance.now(),
        duration: lowGpu ? 1200 : Math.min(3200, 1600 + distance * .15), lift: Math.min(700, distance * .3), orbit: !lowGpu };
    }
    controls.update(); engine.resetTemporal?.(); engine.invalidateFarShadow?.();
    streamer.update(x, z); lastStatus = 0; engine.invalidate?.();
  }
  function visitBorough(borough) {
    pending = null; select(null); setPlace(borough.place, borough.name);
    moveTo(...project(borough.lon, borough.lat));
  }
  function restore(record, name, borough = '') {
    select(null); pending = record; pendingSince = performance.now();
    setPlace(name, borough); moveTo(record.x, record.z, 15, true);
    resolvePending();
  }
  function resolvePending() {
    if (!pending) return;
    const record = picker.get(pending.id);
    if (record) {
      if (pending.id === FLATBUSH_CASE.modelId && !caseForBuilding(record)) {
        pending = null; notify('The case footprint no longer matches. No flag has been attached.', 12000); return;
      }
      const xs = record.footprint.map(p => p[0]), zs = record.footprint.map(p => p[1]);
      const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
      moveTo(record.x, record.z, record.topHeight ?? record.height, true, record.baseY, span);
      select(record); return;
    }
    if (picker.tiles.has(pending.tileKey) || (streamer.manifest && !streamer.manifest.tiles[pending.tileKey])) {
      pending = null; notify('This building is unavailable in this dataset. Choose another building or remove the saved entry.', 12000);
    }
  }
  function showCase() {
    const [x, z] = project(FLATBUSH_CASE.longitude, FLATBUSH_CASE.latitude);
    restore({ id: FLATBUSH_CASE.modelId, tileKey: '2_31', x, z }, 'Flatbush, Brooklyn', 'Brooklyn');
  }
  function goSaved() { if (saved) restore(saved, saved.id === FLATBUSH_CASE.modelId ? 'Flatbush, Brooklyn' : 'My building', saved.id === FLATBUSH_CASE.modelId ? 'Brooklyn' : ''); }
  $('show-case').onclick = showCase; $('intro-case').onclick = showCase;
  $('case-pin').onclick = () => { if (caseRecord) select(caseRecord); };
  $('go-saved').onclick = goSaved; $('return-saved').onclick = goSaved;
  $('clear-selection').onclick = () => select(null);
  $('save-building').onclick = () => {
    if (!selected) return;
    const data = parseSavedBuilding(JSON.stringify(selected));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); saved = data; renderSaved(); $('sample-alert').hidden = true; notify('Watching in this browser. Live alerts are not connected yet.'); }
    catch { storageAvailable = false; renderSaved(); notify('Your browser could not save this building. Nothing was overwritten.', 10000); }
  };
  $('remove-saved').onclick = () => {
    try { localStorage.removeItem(STORAGE_KEY); saved = null; $('sample-alert').hidden = true; renderSaved(); notify('Saved building removed.'); }
    catch { notify('Your browser could not remove the saved building.', 10000); }
  };
  let reportPhoto = null, reportPhotoUrl = null, photoVersion = 0;
  function resetReport() {
    photoVersion++;
    reportPhoto = null;
    if (reportPhotoUrl) URL.revokeObjectURL(reportPhotoUrl);
    reportPhotoUrl = null;
    $('neighbor-report').reset();
    $('report-photo-preview').hidden = true; $('report-photo-preview').removeAttribute('src');
    $('report-feedback').textContent = ''; $('report-section').hidden = true;
  }
  $('preview-alert').onclick = () => { $('sample-alert').hidden = !$('sample-alert').hidden; };
  $('open-report').onclick = () => {
    $('report-section').hidden = false;
    if (!$('report-address').value && caseForBuilding(selected)) $('report-address').value = FLATBUSH_CASE.address + ', Brooklyn';
    $('report-section').scrollIntoView({ block: 'nearest' }); $('report-address').focus();
  };
  $('close-report').onclick = () => { $('report-section').hidden = true; };
  $('clear-report').onclick = () => { resetReport(); $('report-section').hidden = false; $('report-feedback').textContent = 'Draft and photo cleared.'; };
  $('report-photo').onchange = async event => {
    const version = ++photoVersion;
    reportPhoto = null;
    if (reportPhotoUrl) URL.revokeObjectURL(reportPhotoUrl);
    reportPhotoUrl = null; $('report-photo-preview').hidden = true; $('report-photo-preview').removeAttribute('src');
    const file = event.target.files[0];
    $('report-feedback').textContent = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      event.target.value = ''; $('report-feedback').textContent = 'Choose a JPEG, PNG, or WebP photo smaller than 5 MB.'; return;
    }
    $('report-feedback').textContent = 'Reading photo…';
    try {
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      if (version !== photoVersion) return;
      reportPhoto = { name: file.name, type: file.type, dataUrl };
      reportPhotoUrl = URL.createObjectURL(file); $('report-photo-preview').src = reportPhotoUrl; $('report-photo-preview').hidden = false;
      $('report-feedback').textContent = 'Photo attached locally. Nothing has been uploaded.';
    } catch { if (version === photoVersion) $('report-feedback').textContent = 'The photo could not be read. Choose another file.'; }
  };
  $('neighbor-report').onsubmit = event => {
    event.preventDefault();
    if (!selected) return;
    if ($('report-photo').files.length && !reportPhoto) { $('report-feedback').textContent = 'Wait for the photo to finish loading, or remove it.'; return; }
    const draft = { status: 'LOCAL DRAFT — NOT FILED WITH NYC OR SENT TO RESIDENTS', createdAt: new Date().toISOString(),
      modelId: selected.id, longitude: selected.longitude, latitude: selected.latitude,
      addressProvidedByResident: $('report-address').value.trim(), concern: $('report-type').value,
      description: $('report-description').value.trim(), photo: reportPhoto,
      reportingGuidance: 'https://portal.311.nyc.gov/article/?kanumber=KA-01918' };
    if (!draft.addressProvidedByResident || !draft.description) { $('report-feedback').textContent = 'Add the location and a description before downloading.'; return; }
    const download = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = download; link.download = 'building-concern-draft.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(download), 1000);
    $('report-feedback').textContent = 'Draft downloaded. It has not been filed with NYC or shared with neighbors. Use the NYC311 guidance above to report the concern.';
  };
  $('reset-view').onclick = () => visitBorough(BOROUGHS[0]);
  $('toggle-guide').onclick = () => { const guide = $('controls-guide'); guide.hidden = !guide.hidden; $('toggle-guide').setAttribute('aria-expanded', String(!guide.hidden)); };
  $('retry-assets').onclick = () => {
    if (streamer.failures?.size) { streamer.retryFailures(); pendingSince = performance.now(); notify('Retrying city tiles…'); }
    else location.reload();
  };
  const activePointers = new Set();
  canvas.addEventListener('pointerdown', event => {
    if (event.isPrimary) activePointers.clear();
    activePointers.add(event.pointerId);
    if (pendingOfficial) { addressController?.abort(); addressGeneration++; pendingOfficial = null; notify('Building navigation cancelled.'); }
    if (pending) { pending = null; notify('Building navigation cancelled.'); }
    if (activePointers.size > 1) { if (pointer) pointer.multi = true; return; }
    pointer = { button: event.button, x: event.clientX, y: event.clientY, dragged: false, multi: false, id: event.pointerId, pointerType: event.pointerType };
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === pointer?.id && Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) > tapSlop(pointer.pointerType)) pointer.dragged = true;
  });
  canvas.addEventListener('pointercancel', event => { activePointers.delete(event.pointerId); pointer = null; });
  canvas.addEventListener('pointerup', event => {
    activePointers.delete(event.pointerId);
    if (event.pointerId !== pointer?.id) return;
    const click = isClick(pointer, event); pointer = null;
    if (!click) return;
    const rect = canvas.getBoundingClientRect();
    const record = picker.pick(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
    select(record);
    if (!record) notify('No nearby building selected. Pan closer to bring distant buildings into detail.', 4000);
  });
  window.addEventListener('keydown', event => { if (event.code === 'Escape' && !event.target.closest('input, textarea, select, [role="combobox"]')) select(null); });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault(); notify('The graphics context was lost. Reload to restore the city.', Infinity); $('retry-assets').hidden = false;
  });

  streamer.onTile((key, data) => {
    picker.addTile(key, data.selectableBuildings || []);
    const match = (data.selectableBuildings || []).find(r => caseForBuilding(r));
    if (match && !ll97App) {
      caseRecord = match;
      if (caseMesh) { engine.scene.remove(caseMesh); caseMesh.geometry.dispose(); }
      caseMesh = highlight(match, flagActive ? caseMaterial : selectionMaterial);
    }
    resolvePending();
  }, key => {
    picker.removeTile(key);
    if (selected?.tileKey === key) select(null);
    if (caseRecord?.tileKey === key) {
      engine.scene.remove(caseMesh); caseMesh.geometry.dispose(); caseMesh = null; caseRecord = null; $('case-pin').style.display = 'none';
    }
  });
  // Optional texture failures should be visible instead of becoming a permanently blank/partial view.
  let optionalAssetFailed = !!window.__CITY_ASSET_ERRORS?.size;
  window.addEventListener('city-asset-error', () => { optionalAssetFailed = true; notify('Some visual assets failed to load. Retry to restore missing details.', 12000); });
  const projected = new THREE.Vector3();
  function update(dt) {
    const lift = focus?.update() || 0;
    if (focus?.active) { effects?.setLift(lift, true); if (selectionMesh) selectionMesh.position.y = .12 + lift; }
    effects?.update();
    heatmap?.update(controls.target, selected?.id);
    if (flight) {
      const k = Math.min(1, (performance.now() - flight.start) / flight.duration);
      const e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      controls.target.lerpVectors(flight.fromT, flight.toT, e);
      camera.position.lerpVectors(flight.fromP, flight.toP, e);
      camera.position.y += Math.sin(Math.PI * k) * flight.lift;
      engine.invalidate?.();
      if (k === 1) {
        if (flight.orbit) { controls.autoRotate = true; controls.autoRotateSpeed = 2; orbitUntil = performance.now() + 30000; }
        flight = null;
      }
    }
    if (controls.autoRotate) { engine.invalidate?.(); if (performance.now() > orbitUntil) controls.autoRotate = false; }
    controls.update(dt);
    if (pendingOfficial) {
      resolveOfficial();
      if (pendingOfficial && performance.now() - pendingOfficial.since > 30000) {
        pendingOfficial = null;
        notify('The 3D building has not loaded. Official records remain available; retry the address after the map finishes loading.', 12000);
      }
    }
    // Ground-plane pan keeps the orbital target above ground and within the NYC dataset's extent.
    controls.target.x = THREE.MathUtils.clamp(controls.target.x, -28000, 26000);
    controls.target.z = THREE.MathUtils.clamp(controls.target.z, -18000, 36000);
    if (caseRecord) {
      projected.set(caseRecord.x, caseRecord.baseY + caseRecord.height + 4, caseRecord.z).project(camera);
      const visible = projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .96 && Math.abs(projected.y) < .92;
      $('case-pin').style.display = visible ? 'block' : 'none';
      if (visible) { $('case-pin').style.left = `${(projected.x + 1) * innerWidth / 2}px`; $('case-pin').style.top = `${(1 - projected.y) * innerHeight / 2}px`; }
    }
    const now = performance.now();
    if (pending && now - pendingSince > 45000) { pending = null; notify('The building has not loaded yet. Check the tile errors and try again.', 12000); }
    if (now - lastStatus > 400) {
      lastStatus = now;
      const failures = streamer.failures?.size || 0;
      const loading = streamer.fetching > 0 || streamer.queue.length > 0 || (streamer.outstanding ?? 1) > 0;
      const status = root.querySelector('.status');
      status.dataset.loading = String(loading); status.dataset.error = String(failures > 0 || optionalAssetFailed);
      $('retry-assets').hidden = !failures && !optionalAssetFailed && toastUntil !== Infinity;
      $('status-text').textContent = failures ? `${failures} city tile${failures === 1 ? '' : 's'} failed to load. Retry to complete this view.`
        : now < toastUntil ? toast
        : pending ? 'Finding your building…'
        : `${format.format(picker.count)} nearby buildings ${loading ? '· loading city details…' : '· ready to explore'}`;
      // Sparse borough tiles do not need >4 nonempty tiles or 90 frames to dismiss the upstream loading screen.
      if ((picker.count > 0 && !engine.holdDraw) || failures > 0) { const loadingEl = document.getElementById('loading'); loadingEl.style.display = 'none'; loadingEl.style.opacity = '0'; }
    }
    // Fine tag: pinned above the selected building's roof, hidden when off screen or behind the camera.
    const tag = $('fine-tag');
    if (fineTag && selected) {
      const lift = focus?.lift || 0, bottom = (selected.baseY ?? 0) + lift;
      const top = new THREE.Vector3(selected.x, bottom + (selected.topHeight ?? selected.height) + 6, selected.z).project(camera);
      const base = new THREE.Vector3(selected.x, bottom, selected.z).project(camera);
      const px = (top.x + 1) * innerWidth / 2, roofY = (1 - top.y) * innerHeight / 2, baseY = (1 - base.y) * innerHeight / 2;
      // Stay clear of the header, search box and address card along the top of the screen: when the roof is up there,
      // the tag rides down onto the building's upper face (as long as some of the building shows below it).
      const py = Math.max(roofY, 260);
      const visible = top.z < 1 && base.z < 1 && Math.abs(top.x) < 1.1 && py < innerHeight - 40 && baseY > py + 30;
      tag.hidden = !visible;
      if (visible) { tag.style.left = `${px}px`; tag.style.top = `${py}px`; }
    } else tag.hidden = true;
    // While flying, stream the destination's tiles so the city is there on arrival.
    if (flight) return { x: flight.toT.x, y: camera.position.y, z: flight.toT.z };
    return { x: controls.target.x, y: camera.position.y, z: controls.target.z };
  }
  renderSaved(); visitBorough(BOROUGHS[0]);
  const requestedBin = new URLSearchParams(location.search).get('bin');
  if (/^[1-5]\d{6}$/.test(requestedBin || '')) void openAddress({ bin: requestedBin, label: `NYC building ${requestedBin}` });
  // Read-only browser diagnostics used by the local verification harness.
  window.__BUILDING_EXPLORER = { picker, controls, camera, streamer, select, showCase, visitBorough, openAddress, connection,
    get selected() { return selected; }, get saved() { return saved; }, get pending() { return pending; },
    stats: () => ({ buildings: picker.count, tiles: picker.tiles.size, selected: selected?.id || null, saved: saved?.id || null, place: locationName, borough: activeBorough }) };
  return { update, speedText: () => 'Building explorer' };
}
