// Builds the demo-building snapshot used by the climate app's one-click demo buttons.
// Run on a machine with internet:  npm run demos
// Writes client/src/explorer/ll97-demos.json: address (for the 3D map) + the LL84 filing (so the demo works offline).
import { writeFile } from 'node:fs/promises';
import { normalizeRecord, analyze } from '../client/src/explorer/ll97.js';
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
  const response = await fetch(`${LL84}?${query}`, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`LL84 ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return response.json();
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
    + (a.perUnitMonth2030 ? ` ($${Math.round(a.perUnitMonth2030)}/apt/month)` : ''));
}

console.log('Finding demo buildings in the LL84 filings…');

// 1. 370 Jay St (NYU), if it files.
const jay = latest(await ll84({ $where: "upper(address_1) like '%370 JAY%'", $limit: '20' }));
if (jay[0]) await add('University', jay[0]); else console.log('  370 Jay St: no LL84 filing found');

const fits = (b, a) => !b.mixedUse && (a.fine2024.fine ?? 1) === 0 && (a.fine2030.fine ?? 0) > 40000;

// 2. An apartment co-op that passes today but owes in 2030: prefer Queens, then Brooklyn.
const homes = latest(await ll84({ $where: "largest_property_use_type='Multifamily Housing'", $order: 'report_year DESC', $limit: '12000' }))
  .filter(b => b.units >= 80 && b.units <= 400 && b.gfa >= 60000 && b.gfa <= 400000)
  .map(b => ({ b, a: analyze(b) })).filter(({ b, a }) => fits(b, a))
  .sort((x, y) => y.a.perUnitMonth2030 - x.a.perUnitMonth2030);
const home = homes.find(x => x.b.borough === 'Queens') || homes.find(x => x.b.borough === 'Brooklyn') || homes[0];
if (home) await add('Apartment co-op', home.b); else console.log('  no apartment building matched');

// 3. A Manhattan office tower that passes today but owes in 2030.
const offices = latest(await ll84({ $where: "largest_property_use_type='Office'", $order: 'report_year DESC', $limit: '6000' }))
  .filter(b => b.borough === 'Manhattan' && b.gfa >= 150000 && b.gfa <= 1200000)
  .map(b => ({ b, a: analyze(b) })).filter(({ b, a }) => fits(b, a))
  .sort((x, y) => y.a.fine2030.fine - x.a.fine2030.fine);
const office = offices[Math.min(2, offices.length - 1)];   // a big one, not the single most extreme outlier
if (office) await add('Office tower', office.b); else console.log('  no office matched');

await writeFile(OUT, JSON.stringify(demos, null, 2) + '\n');
console.log(`\nWrote ${demos.length} demo buildings to client/src/explorer/ll97-demos.json`);
