// Builds the demo-building snapshot used by the climate app's one-click demo buttons.
// Run on a machine with internet:  npm run demos
// Writes client/src/explorer/ll97-demos.json: address (for the 3D map) + the LL84 filing (so the demo works offline).
import { writeFile } from 'node:fs/promises';
import { normalizeRecord, analyze, completePlan } from '../client/src/explorer/ll97.js';
import { searchAddresses } from '../client/src/explorer/nyc-api.js';

const LL84 = 'https://data.cityofnewyork.us/resource/5zyy-y8am.json';
const token = process.env.VITE_NYC_APP_TOKEN || process.env.NYC_APP_TOKEN || '';
const OUT = new URL('../client/src/explorer/ll97-demos.json', import.meta.url);

// Only the columns the fine math reads, so big queries stay small. If a column name is rejected, retry with all columns.
const FIELDS = 'property_name,address_1,postal_code,nyc_borough_block_and_lot,nyc_building_identification,report_year,largest_property_use_type,list_of_all_property_use,property_gfa_calculated_1,property_gfa_self_reported,multifamily_housing_total,energy_star_score,site_eui_kbtu_ft,total_location_based_ghg,electricity_use_grid_purchase_1,electricity_use_grid_purchase,natural_gas_use_kbtu,fuel_oil_2_use_kbtu,fuel_oil_4_use_kbtu,district_steam_use_kbtu,water_use_all_water_sources';
async function ll84(params) {
  try { return await ll84Raw({ $select: FIELDS, ...params }); }
  catch (error) { if (!/LL84 400/.test(error.message)) throw error; console.log('  (column list rejected; retrying with all columns)'); return ll84Raw({ ...params, $limit: String(Math.min(Number(params.$limit) || 20, 4000)) }); }
}
async function ll84Raw(params) {
  const query = new URLSearchParams(params);
  if (token) query.set('$$app_token', token);
  for (let attempt = 1; ; attempt++) {
    let response;
    try { response = await fetch(`${LL84}?${query}`, { signal: AbortSignal.timeout(60000) }); }
    catch (error) { if (attempt >= 4) throw error; response = null; }
    if (response?.ok) return response.json();
    const status = response?.status ?? 'network';
    if (response && ![429, 500, 502, 503, 504].includes(status)) throw new Error(`LL84 ${status}: ${(await response.text()).slice(0, 200)}`);
    if (attempt >= 4) throw new Error(`LL84 ${status} after ${attempt} tries`);
    console.log(`  NYC Open Data busy (${status}); retrying in ${attempt * 5}s…`);
    await new Promise(r => setTimeout(r, attempt * 5000));
  }
}

// Newest filing per lot, with the raw row kept so the panel can use it unchanged.
function latest(rows) {
  const best = new Map();
  for (const raw of rows) {
    const b = normalizeRecord(raw);
    if (!(b.gfa > 0)) continue;
    const key = b.bbl || b.address;
    if (!best.has(key) || (b.year || 0) > (best.get(key).year || 0)) best.set(key, b);
  }
  return [...best.values()];
}

const bins = b => String(b.bin || '').split(/[^0-9]+/).filter(x => /^[1-5]\d{6}$/.test(x));

async function locate(b) {
  const results = await searchAddresses(`${b.address}, ${b.borough || 'New York'}`);
  const want = new Set(bins(b));
  return results.find(r => want.has(r.bin)) || results.find(r => r.bin) || null;
}

const title = s => s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
const demos = [];
async function add(kind, b) {
  const address = await locate(b);
  if (!address) { console.log(`  skipped ${b.address}: no map address found`); return; }
  const a = analyze(b);
  // The panel matches the selected building by BIN; store the map BIN on the record too.
  const building = { ...b, bin: address.bin || b.bin };
  demos.push({ kind, label: `${title(b.address)}, ${b.borough}`, address, building });
  console.log(`✓ ${kind}: ${b.address}, ${b.borough} · ${b.type} · ${Math.round(b.gfa).toLocaleString()} sq ft${b.units ? ` · ${b.units} apts` : ''}`
    + ` · fine today $${Math.round(a.fine2024.fine ?? 0).toLocaleString()} · 2030 $${Math.round(a.fine2030.fine ?? 0).toLocaleString()}`
    + (a.perUnitMonth2030 ? ` ($${Math.round(a.perUnitMonth2030)}/apt/month)` : '')
    + ` · water ${b.waterKgal > 0 ? `${Math.round(b.waterKgal).toLocaleString()} kgal` : 'not reported'} · plan reaches $0: ${reachesZero(b) ? 'yes' : 'no'}`);
}

console.log('Finding demo buildings in the LL84 filings…');

// 1. 370 Jay St (NYU), if it files.
async function section(name, run) {
  try { await run(); } catch (error) { console.log(`  ${name} skipped: ${error.message}`); }
}
// Lots by borough: the BBL starts with the borough digit (1 Manhattan, 3 Brooklyn, 4 Queens).
async function byBorough(type, digit, limit) {
  try { return await ll84({ $where: `largest_property_use_type='${type}' AND starts_with(nyc_borough_block_and_lot, '${digit}')`, $order: 'report_year DESC', $limit: String(limit) }); }
  catch (error) {
    if (!/LL84 400/.test(error.message)) throw error;   // BBL not filterable as text: filter on this side instead
    const rows = await ll84({ $where: `largest_property_use_type='${type}'`, $order: 'report_year DESC', $limit: String(limit * 2) });
    return rows.filter(r => String(r.nyc_borough_block_and_lot || '').startsWith(digit));
  }
}

await section('370 Jay St', async () => {
  const jay = latest(await ll84({ $where: "upper(address_1) like '%370 JAY%'", $limit: '20' }));
  if (jay[0]) await add('University', jay[0]); else console.log('  370 Jay St: no LL84 filing found');
});

const fits = (b, a) => !b.mixedUse && (a.fine2024.fine ?? 1) === 0 && (a.fine2030.fine ?? 0) > 40000;
// Prefer buildings that report water (so the water figures show) and whose plan can actually reach $0.
const reachesZero = b => (analyze(b, completePlan(b, []).selected).after2030.fine ?? 1) === 0;
const preference = ({ b }) => (b.waterKgal > 0 ? 2 : 0) + (reachesZero(b) ? 1 : 0);

// 2. An apartment co-op that passes today but owes in 2030: prefer Queens, then Brooklyn.
await section('Apartment co-op', async () => {
  for (const [digit, name] of [['4', 'Queens'], ['3', 'Brooklyn'], ['1', 'Manhattan']]) {
    const homes = latest(await byBorough('Multifamily Housing', digit, 2500))
      .filter(b => b.units >= 80 && b.units <= 400 && b.gfa >= 60000 && b.gfa <= 400000)
      .map(b => ({ b, a: analyze(b) })).filter(({ b, a }) => fits(b, a)).map(x => ({ ...x, pref: preference(x) }))
      .sort((x, y) => y.pref - x.pref || y.a.perUnitMonth2030 - x.a.perUnitMonth2030);
    if (homes[0]) { await add('Apartment co-op', homes[0].b); return; }
    console.log(`  no matching apartment building in ${name}`);
  }
});

// 3. A Manhattan office tower that passes today but owes in 2030.
await section('Office tower', async () => {
  const offices = latest(await byBorough('Office', '1', 2500))
    .filter(b => b.gfa >= 150000 && b.gfa <= 1200000)
    .map(b => ({ b, a: analyze(b) })).filter(({ b, a }) => fits(b, a)).map(x => ({ ...x, pref: preference(x) }))
    .sort((x, y) => y.pref - x.pref || y.a.fine2030.fine - x.a.fine2030.fine);
  const office = offices[0];
  if (office) await add('Office tower', office.b); else console.log('  no office matched');
});

if (!demos.length) { console.log('\nNo demo buildings found; left the existing file unchanged. Try again in a minute.'); process.exit(1); }
await writeFile(OUT, JSON.stringify(demos, null, 2) + '\n');
console.log(`\nWrote ${demos.length} demo buildings to client/src/explorer/ll97-demos.json`);
