import './ll97-panel.css';
import { UPGRADES, analyze, upgradeImpact, normalizeRecord, rulePlan } from './ll97.js';
import demos from './ll97-demos.json';

// Saved LL84 filings for the demo buildings (npm run demos): instant, and they work without NYC Open Data.
const SAVED = new Map(demos.map(d => [String(d.address?.bin || d.building?.bin), d.building]));

// LL84 energy & water disclosure (calendar year 2022 to present).
const LL84 = 'https://data.cityofnewyork.us/resource/5zyy-y8am.json';
const appToken = String(import.meta.env?.VITE_NYC_APP_TOKEN ?? '').trim();

async function ll84Rows(where, signal) {
  const query = new URLSearchParams({ $where: where, $order: 'report_year DESC', $limit: '10' });
  if (appToken) query.set('$$app_token', appToken);
  const response = await fetch(`${LL84}?${query}`, { signal });
  if (!response.ok) throw new Error(`NYC Open Data returned ${response.status}`);
  return response.json();
}

/** Newest LL84 filing for a building: by BIN first, then by tax lot (BBL). Returns null when the building does not file. */
export async function fetchLl84({ bin, bbl }, { signal } = {}) {
  const tries = [];
  if (/^[1-5]\d{6}$/.test(String(bin || ''))) tries.push(`nyc_building_identification like '%${bin}%'`);
  if (/^[1-5]\d{9}$/.test(String(bbl || ''))) {
    const b = String(bbl);
    tries.push(`nyc_borough_block_and_lot = '${b}'`, `nyc_borough_block_and_lot = '${b[0]}-${b.slice(1, 6)}-${b.slice(6)}'`);
  }
  let lastError = null;
  for (const where of tries) {
    try {
      const rows = (await ll84Rows(where, signal)).map(normalizeRecord).filter(row => row.gfa > 0);
      if (rows.length) return rows.sort((a, b) => (b.year || 0) - (a.year || 0))[0];
    } catch (reason) { if (signal?.aborted) throw reason; lastError = reason; }
  }
  if (lastError) throw lastError;
  return null;
}

const usd = value => value == null ? '—' : '$' + Math.round(value).toLocaleString('en-US');
const num = (value, digits = 0) => value == null ? '—' : Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });

/**
 * LL97 climate-fine panel for the selected building.
 * onTone(t) recolours the 3D selection: t = 1 full fine (red) … 0 erased (green); null = no LL97 data.
 */
export function createLl97Panel({ container, onTone = () => {}, onValue = () => {} }) {
  let building = null, plan = null, selected = new Set(), controller = null, shown = 0, frame = 0, key = null;
  const set = html => { container.innerHTML = html; };
  const q = selector => container.querySelector(selector);

  function clear() {
    controller?.abort(); controller = null; key = null; building = null; plan = null; selected = new Set();
    container.hidden = true; container.replaceChildren(); onTone(null); onValue(null);
  }

  async function show(identity) {
    const nextKey = `${identity?.bin || ''}:${identity?.bbl || ''}`;
    if (!identity?.bin || nextKey === key) return;
    clear(); key = nextKey;
    controller = new AbortController();
    const { signal } = controller;
    container.hidden = false;
    set('<div class="eyebrow">LL97 climate fine</div><p class="ll97-status" role="status">Checking this building’s LL84 energy filing…</p>');
    try {
      const found = SAVED.get(String(identity.bin)) || await fetchLl84(identity, { signal });
      if (signal.aborted) return;
      if (!found) {
        set('<div class="eyebrow">LL97 climate fine</div><p class="ll97-status">No LL84 energy filing for this building. Local Law 97 mainly covers buildings over 25,000 sq ft, which report every year.</p>');
        return;
      }
      building = found;
      render(true);
      void loadPlan(signal);
    } catch (reason) {
      if (signal.aborted) return;
      set(`<div class="eyebrow">LL97 climate fine</div><p class="ll97-status">Energy data unavailable: ${String(reason.message).replace(/[<>&]/g, '')}</p><button type="button" class="ll97-retry">Retry</button>`);
      q('.ll97-retry').onclick = () => { key = null; void show(identity); };
    }
  }

  async function loadPlan(signal) {
    try {
      const response = await fetch('/api/ll97-plan', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ building }) });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.selected)) throw new Error(body?.error?.message || 'plan unavailable');
      plan = body;
    } catch {
      if (signal.aborted) return;
      plan = rulePlan(building);
    }
    if (!signal.aborted) renderPlan();
  }

  function render(instant) {
    const b = building, a = analyze(b, [...selected]);
    const noLimit = a.fine2030.limit == null;
    if (!q('.ll97-big')) {
      set(`
        <div class="eyebrow">LL97 climate fine · ${b.year ? `LL84 report ${b.year}` : 'LL84'}</div>
        <div class="ll97-counter"><div class="ll97-label">Yearly fine from 2030</div><div class="ll97-big">$0</div><div class="ll97-erased">FINE ERASED</div><div class="ll97-was"></div></div>
        <dl class="ll97-grid">
          <div><dt>Fine today (2024–29)</dt><dd class="ll97-today"></dd></div>
          <div><dt>Per apartment / month</dt><dd class="ll97-apt"></dd></div>
          <div><dt>Water use, gal / sq ft / yr</dt><dd class="ll97-water"></dd></div>
          <div><dt>Cost of chosen upgrades</dt><dd class="ll97-cost"></dd></div>
        </dl>
        <div class="ll97-bar"><div class="ll97-fill"></div><div class="ll97-limit"></div></div>
        <p class="ll97-barcap"></p>
        <p class="ll97-meta"></p>
        <p class="ll97-air" hidden>Cleaner air: no more gas or oil burned on site.</p>
        <div class="ll97-plan"><div class="ll97-plan-head"><span class="ll97-src">Picking upgrades…</span><span><button type="button" class="ll97-apply">Apply plan</button> <button type="button" class="ll97-clear">Clear</button></span></div>
          <p class="ll97-summary"></p><p class="ll97-check"></p><ul class="ll97-upgrades"></ul></div>
        <p class="ll97-note">Fine = tons over the limit × $268 (the legal maximum). Limit = floor area × the limit for the building’s main use. Upgrade costs and cuts are typical planning figures; the AI only picks which ones. Estimates from public data, not an engineering study.</p>`);
      q('.ll97-apply').onclick = () => { if (plan) { selected = new Set(plan.selected); renderPlan(); render(); } };
      q('.ll97-clear').onclick = () => { selected = new Set(); renderPlan(); render(); };
      q('.ll97-meta').textContent = [b.type, `${num(b.gfa)} sq ft`, b.units ? `${num(b.units)} apartments` : null, b.energyStar ? `ENERGY STAR ${b.energyStar}` : null,
        b.mixedUse ? 'mixed use: limit uses the main use only' : null].filter(Boolean).join(' · ');
    }
    const target = a.after2030.fine ?? 0;
    tween(target, instant);
    q('.ll97-was').textContent = noLimit ? `No LL97 limit on file here for “${b.type}”.`
      : selected.size ? `was ${usd(a.fine2030.fine)} before upgrades`
      : a.fine2030.fine ? `${num(a.fine2030.over)} tons over the 2030 limit` : 'Under the 2030 limit';
    q('.ll97-today').textContent = usd(a.fine2024.fine);
    q('.ll97-apt').textContent = b.units && a.after2030.fine != null ? usd(a.after2030.fine / b.units / 12) : '—';
    q('.ll97-water').textContent = a.waterPerSf ? num((a.waterAfterKgal * 1000) / b.gfa, 1) : '—';
    // No data, no box: a university has no apartments; some filings have no water figure.
    q('.ll97-apt').parentElement.hidden = !(b.units && a.after2030.fine != null);
    q('.ll97-water').parentElement.hidden = !a.waterPerSf;
    q('.ll97-cost').textContent = usd(a.upgradeCost);
    q('.ll97-air').hidden = !a.cleanAir;
    if (!noLimit) {
      const em = a.after2030.emissions, lim = a.after2030.limit, scale = Math.max(em, lim, a.fine2030.emissions) * 1.05;
      q('.ll97-fill').style.width = `${(em / scale) * 100}%`;
      q('.ll97-fill').classList.toggle('ok', em <= lim);
      q('.ll97-limit').style.left = `${(lim / scale) * 100}%`;
      q('.ll97-barcap').textContent = `2030 emissions ${num(em)} t CO₂e · limit ${num(lim)} t (line)`;
    }
    const before = a.fine2030.fine ?? 0;
    onTone(noLimit ? null : before > 0 ? target / before : 0);
  }

  function renderPlan() {
    if (!plan || !building) return;
    const src = q('.ll97-src');
    const quota = /\b429\b|quota|credits/i.test(plan.warning || '');
    src.textContent = plan.source === 'ai' ? `AI picks · ${plan.model}`
      : plan.warning ? (quota ? 'AI picks paused (AI account out of credit) · showing recommended upgrades' : 'AI picks unavailable · showing recommended upgrades')
      : 'Recommended upgrades (most CO₂ cut per dollar)';
    src.title = plan.warning || '';   // full error on hover, kept off the demo screen
    if (plan.warning) console.warn('[LL97 AI]', plan.warning);
    q('.ll97-summary').textContent = plan.summary || '';
    // The AI's sentence is checked against the app's own math, so text and counter never disagree on screen.
    const before = analyze(building).fine2030.fine ?? 0, after = analyze(building, plan.selected).after2030.fine ?? 0;
    const check = q('.ll97-check');
    check.textContent = before === 0 ? 'Checked by the app: this building is already under its 2030 limit.'
      : `Checked by the app: this plan takes the 2030 fine from ${usd(before)} to ${usd(after)} a year${after === 0 ? '.' : ', so more upgrades are needed to reach $0.'}`;
    check.classList.toggle('ok', after === 0);
    const list = q('.ll97-upgrades'); list.replaceChildren();
    const order = [...plan.selected, ...UPGRADES.map(u => u.id).filter(id => !plan.selected.includes(id))];
    for (const id of order) {
      const upgrade = UPGRADES.find(u => u.id === id), impact = upgradeImpact(building, upgrade), picked = plan.selected.includes(id);
      const li = document.createElement('li');
      li.className = selected.has(id) ? 'on' : '';
      li.innerHTML = `<label><input type="checkbox"${selected.has(id) ? ' checked' : ''}><span class="ll97-name"></span>${picked ? '<span class="ll97-pick">PICK</span>' : ''}</label>
        <div class="ll97-why"></div>
        <div class="ll97-nums"><span>Cost ${usd(impact.cost)}</span><span>−${num(impact.co2, 1)} t CO₂/yr</span>${impact.fineAvoided > 0 ? `<span class="ll97-save">cuts fine ${usd(impact.fineAvoided)}/yr</span>` : ''}${impact.waterSaved > 0 ? `<span class="ll97-water-save">saves ${num(impact.waterSaved * 1000)} gal/yr</span>` : ''}<span>${impact.paybackYears ? `${num(impact.paybackYears, 1)} yr payback` : 'no payback'}</span></div>`;
      li.querySelector('.ll97-name').textContent = upgrade.name;
      li.querySelector('.ll97-why').textContent = (picked && plan.reasons?.[id]) || upgrade.note;
      li.querySelector('input').onchange = event => {
        if (event.target.checked) selected.add(id); else selected.delete(id);
        li.classList.toggle('on', event.target.checked); render();
      };
      list.append(li);
    }
  }

  function tween(to, instant) {
    cancelAnimationFrame(frame);
    const from = shown, start = performance.now(), duration = instant ? 0 : 900, big = q('.ll97-big');
    const hasLimit = !!building && analyze(building).fine2030.limit != null;
    const step = now => {
      const k = duration ? Math.min(1, (now - start) / duration) : 1, eased = 1 - Math.pow(1 - k, 3);
      shown = from + (to - from) * eased;
      big.textContent = usd(shown);
      big.classList.toggle('zero', k === 1 && to === 0 && hasLimit);
      onValue(hasLimit ? { shown, erased: k === 1 && to === 0, before: analyze(building).fine2030.fine ?? 0 } : null);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  return { show, clear, get active() { return !!building; } };
}
