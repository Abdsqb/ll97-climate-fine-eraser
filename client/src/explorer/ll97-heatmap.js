// Neighbourhood heat map for the climate app: every nearby building that files LL84 energy data is
// tinted from light pink to deep red by its estimated 2030 LL97 fine; buildings under the limit stay white.
// The three largest fines in view get a "$427k | 370 Jay St" tag above the roof.
import * as THREE from 'three';
import { normalizeRecord, analyze } from './ll97.js';
import { project, unproject } from '../shared/geo.js';

const LL84 = 'https://data.cityofnewyork.us/resource/5zyy-y8am.json';
const appToken = String(import.meta.env?.VITE_NYC_APP_TOKEN ?? '').trim();
const FIELDS = 'property_name,address_1,nyc_borough_block_and_lot,nyc_building_identification,report_year,latitude,longitude,largest_property_use_type,list_of_all_property_use,property_gfa_calculated_1,property_gfa_self_reported,multifamily_housing_total,electricity_use_grid_purchase_1,electricity_use_grid_purchase,natural_gas_use_kbtu,fuel_oil_2_use_kbtu,fuel_oil_4_use_kbtu,district_steam_use_kbtu,water_use_all_water_sources';
const CELL = .01;          // degrees; LL84 rows are fetched and cached per 0.01° cell (~1 km)
const LABELS = 3;

// White (under the limit) -> pale pink -> coral -> deep red, by fine on a log scale ($5k .. $500k).
const STOPS = [[0, [0.96, 0.84, 0.80]], [0.5, [0.89, 0.45, 0.36]], [1, [0.70, 0.13, 0.13]]];
const toLinear = c => c.map(v => v ** 2.2);
function fineColour(fine) {
  const t = Math.min(1, Math.max(0, Math.log10(fine / 5000) / 2));
  const i = t <= STOPS[1][0] ? 0 : 1, [t0, a] = STOPS[i], [t1, b] = STOPS[i + 1], k = (t - t0) / (t1 - t0);
  return toLinear(a.map((v, j) => v + (b[j] - v) * k));
}
const short = fine => fine >= 1e6 ? `$${(fine / 1e6).toFixed(1)}M` : `$${Math.round(fine / 1000)}k`;
const title = s => String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

function inside([x, z], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

// Socrata stores latitude/longitude as text in this dataset, so try a numeric cast first and fall back to
// a text range on latitude (same "40.xxxxx" format, so text order = numeric order) filtered by longitude here.
let strategy = 0;
async function fetchCell(lat0, lon0, signal) {
  const lat1 = (lat0 + CELL).toFixed(3), lon1 = (lon0 + CELL).toFixed(3);
  const wheres = [
    `latitude::number between ${lat0} and ${lat1} AND longitude::number between ${lon0} and ${lon1}`,
    `latitude between '${lat0.toFixed(3)}' and '${lat1}'`,
  ];
  for (let i = strategy; i < wheres.length; i++) {
    const query = new URLSearchParams({ $select: FIELDS, $where: wheres[i], $order: 'report_year DESC', $limit: '3000' });
    if (appToken) query.set('$$app_token', appToken);
    const response = await fetch(`${LL84}?${query}`, { signal });
    if (response.status === 400) continue;
    if (!response.ok) throw new Error(`LL84 ${response.status}`);
    strategy = i;
    const rows = await response.json();
    return rows.filter(r => { const lon = Number(r.longitude); return lon >= lon0 && lon <= Number(lon1); });
  }
  throw new Error('LL84: location query not supported');
}

export function createHeatmap({ root, streamer, camera, onPick = () => {}, onSummary = () => {} }) {
  const cells = new Map();          // "lat,lon" -> Promise<rows[]>
  const matched = new Map();        // record id -> { record, fine, label }
  const tags = [];
  let lastCentre = null, controller = null, busy = false, failed = 0;

  for (let i = 0; i < LABELS; i++) {
    const tag = document.createElement('button');
    tag.type = 'button'; tag.className = 'heat-tag'; tag.hidden = true;
    tag.innerHTML = '<b></b><span></span>';
    tag.onclick = () => { if (tag.record) onPick(tag.record); };
    root.append(tag); tags.push(tag);
  }

  function cellsAround(x, z) {
    const [lon, lat] = unproject(x, z), out = [];
    const la = Math.floor(lat / CELL) * CELL, lo = Math.floor(lon / CELL) * CELL;
    for (const dl of [-CELL, 0, CELL]) for (const dn of [-CELL, 0, CELL]) out.push([+(la + dl).toFixed(3), +(lo + dn).toFixed(3)]);
    return out;
  }

  // Newest filing per lot -> the model building whose footprint contains the filing's point.
  function match(rows) {
    const latest = new Map();
    for (const row of rows) {
      const key = row.nyc_borough_block_and_lot || `${row.latitude},${row.longitude}`;
      if (!latest.has(key) || String(row.report_year) > String(latest.get(key).report_year)) latest.set(key, row);
    }
    const byTile = new Map();
    for (const record of streamer.loadedRecords()) {
      if (!byTile.has(record.tileKey)) byTile.set(record.tileKey, []);
      byTile.get(record.tileKey).push(record);
    }
    const tints = [];
    for (const row of latest.values()) {
      const lat = Number(row.latitude), lon = Number(row.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const point = project(lon, lat);
      const candidates = byTile.get(`${Math.floor(point[0] / 512)}_${Math.floor(point[1] / 512)}`) || [];
      let record = candidates.find(r => inside(point, r.footprint));
      if (!record) {   // lot centroids can fall in a courtyard: nearest building within 25 m
        let best = 25 * 25;
        for (const r of candidates) { const d = (r.x - point[0]) ** 2 + (r.z - point[1]) ** 2; if (d < best) { best = d; record = r; } }
      }
      if (!record || matched.has(record.id)) continue;
      const b = normalizeRecord(row), a = analyze(b);
      if (a.fine2030.limit == null) continue;
      const fine = a.fine2030.fine ?? 0;
      matched.set(record.id, { record, fine, label: title(row.address_1) });
      tints.push([record.id, fine > 0 ? fineColour(fine) : null]);
    }
    if (tints.length) streamer.setTints(tints);
  }

  async function refresh(x, z) {
    if (busy) return;
    busy = true;
    controller?.abort(); controller = new AbortController();
    try {
      const wanted = cellsAround(x, z);
      const rows = (await Promise.all(wanted.map(([la, lo]) => {
        const key = `${la},${lo}`;
        if (!cells.has(key)) cells.set(key, fetchCell(la, lo, controller.signal).catch(error => { cells.delete(key); throw error; }));
        return cells.get(key).catch(() => []);
      }))).flat();
      match(rows);
      failed = 0;
    } catch { failed++; }
    finally { busy = false; }
  }

  // Tiles load and unload as the camera moves; re-match when new buildings appear.
  streamer.onTile(() => { lastCentre = null; }, key => {
    for (const [id, m] of matched) if (m.record.tileKey === key) matched.delete(id);
  });

  const v = new THREE.Vector3();
  function update(target, selectedId = null) {
    if (!lastCentre || Math.hypot(target.x - lastCentre.x, target.z - lastCentre.z) > 250) {
      lastCentre = { x: target.x, z: target.z };
      void refresh(target.x, target.z);
    }
    // Summary of what is within ~600 m of the view centre.
    let count = 0, over = 0;
    const nearby = [];
    for (const m of matched.values()) {
      const d = Math.hypot(m.record.x - target.x, m.record.z - target.z);
      if (d > 600) continue;
      count++; if (m.fine > 0) { over++; if (m.record.id !== selectedId) nearby.push(m); }
    }
    onSummary({ count, over });
    nearby.sort((a, b) => b.fine - a.fine);
    tags.forEach((tag, i) => {
      const m = nearby[i];
      if (!m) { tag.hidden = true; return; }
      v.set(m.record.x, (m.record.baseY ?? 0) + (m.record.topHeight ?? m.record.height) + 4, m.record.z).project(camera);
      const px = (v.x + 1) * innerWidth / 2, py = (1 - v.y) * innerHeight / 2;
      const visible = v.z < 1 && Math.abs(v.x) < 1 && py > 230 && py < innerHeight - 60;
      tag.hidden = !visible;
      if (!visible) return;
      tag.record = m.record;
      tag.style.left = `${px}px`; tag.style.top = `${py}px`;
      tag.querySelector('b').textContent = short(m.fine);
      tag.querySelector('span').textContent = m.label;
    });
  }

  return { update, fineFor: id => matched.get(id)?.fine ?? null };
}
