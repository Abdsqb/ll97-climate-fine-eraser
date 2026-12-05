// LL97 fine math, shared by the explorer panel and the /api/ll97-plan server route.
// The AI never does arithmetic: it only picks upgrade ids from UPGRADES.
// ESPM property-type limits as published by DOB (tCO2e per sq ft per year).

export const PENALTY_PER_TON = 268;

// tCO2e per unit. Electricity per kWh, everything else per kBtu.
export const COEFFICIENTS = {
  2024: { elecKwh: 0.000288962, gas: 0.00005311, oil2: 0.00007421, oil4: 0.00007529, steam: 0.00004493 },
  2030: { elecKwh: 0.000145, gas: 0.00005311, oil2: 0.00007421, oil4: 0.00007529, steam: 0.0000432 },
};

// ESPM property type -> [2024-2029 limit, 2030-2034 limit], tCO2e/sf/yr
export const LIMITS = {
  'Multifamily Housing': [0.00675, 0.00334664],
  'Office': [0.00758, 0.002690852],
  'Hotel': [0.00987, 0.003850668],
  'K-12 School': [0.00675, 0.002230588],
  'College/University': [0.00987, 0.002099748],
  'Residence Hall/Dormitory': [0.00758, 0.002464089],
  'Retail Store': [0.00758, 0.00210449],
  'Hospital (General Medical & Surgical)': [0.02381, 0.007335204],
  'Medical Office': [0.01074, 0.002912778],
  'Non-Refrigerated Warehouse': [0.00426, 0.000883187],
  'Supermarket/Grocery Store': [0.02381, 0.00675519],
  'Worship Facility': [0.00574, 0.001230602],
  'Senior Living Community': [0.01138, 0.004410123],
  'Senior Care Community': [0.01138, 0.004410123],
  'Laboratory': [0.02381, 0.026029868],
  'Restaurant': [0.01181, 0.004038374],
  'Self-Storage Facility': [0.00426, 0.00061183],
  'Strip Mall': [0.01181, 0.001361842],
  'Financial Office': [0.00846, 0.003697004],
  'Courthouse': [0.00426, 0.001480533],
};

// Prices used only for payback (planning estimates).
// Estimated NYC prices used for bill savings and payback (planning estimates, not tariffs):
// electricity ~$0.25/kWh, gas ~$1.50/therm (= $0.015/kBtu), heating oil ~$4/gal, district steam, water + sewer ~$15/1,000 gal.
export const PRICES = { elecKwh: 0.25, gas: 0.015, oil2: 0.03, oil4: 0.028, steam: 0.035, waterKgal: 15 };
export const PRICE_NOTE = 'Bill savings use estimated NYC prices: electricity about $0.25/kWh, gas about $1.50/therm.';

// Fixed upgrade table. Shares: fraction of each fuel affected. toElecCop: fossil heat moved to heat pumps.
export const UPGRADES = [
  { id: 'led', name: 'LED lighting + controls', costPerSf: 1.5,
    effect: { elec: -0.10 }, note: 'Cuts lighting electricity; fastest payback.' },
  { id: 'retrocx', name: 'Retro-commissioning + smart controls', costPerSf: 0.5,
    effect: { elec: -0.05, fossil: -0.08 }, note: 'Tune boilers, fix schedules, add sensors.' },
  { id: 'envelope', name: 'Air sealing, insulation, window film', costPerSf: 4,
    effect: { fossil: -0.12 }, note: 'Less heat lost means less fuel burned.' },
  { id: 'heatpump', name: 'Heat pumps for space heating', costPerSf: 25,
    effect: { electrify: 0.65, cop: 3.0 }, cleanAir: true,
    note: 'Replaces most boiler fuel with efficient electric heat.' },
  { id: 'hpwh', name: 'Heat-pump water heaters', costPerSf: 3,
    effect: { electrify: 0.2, cop: 3.0 }, cleanAir: true, note: 'Electrifies domestic hot water.' },
  { id: 'solar', name: 'Rooftop solar (~100 kW)', fixedCost: 350000,
    effect: { solarKwh: 120000 }, note: 'Offsets grid electricity, capped at 40% of use.' },
  { id: 'lowflow', name: 'Low-flow fixtures', costPerSf: 0.3,
    effect: { water: -0.2, fossil: -0.03 }, note: 'Less hot water to heat, lower water bill.' },
];

const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };

// Pick the first present field among candidates.
const pick = (r, ...keys) => { for (const k of keys) if (r[k] != null && r[k] !== '' && r[k] !== 'Not Available') return r[k]; return null; };

function waterIntensity(r) {
  const key = Object.keys(r).find(k => /^water_use_intensity/.test(k) && !/(weather|normal)/.test(k));
  return key ? n(r[key]) : 0;
}

export function normalizeRecord(r) {
  const gfa = n(pick(r, 'property_gfa_calculated_1', 'property_gfa_self_reported', 'largest_property_use_type_1'));
  let elecKwh = n(pick(r, 'electricity_use_grid_purchase_1'));
  if (!elecKwh) elecKwh = n(pick(r, 'electricity_use_grid_purchase')) / 3.412;
  const bbl = String(pick(r, 'nyc_borough_block_and_lot', 'bbl_10_digits') || '');
  const boro = { 1: 'Manhattan', 2: 'Bronx', 3: 'Brooklyn', 4: 'Queens', 5: 'Staten Island' }[bbl[0]] || '';
  const uses = String(pick(r, 'list_of_all_property_use') || '');
  return {
    name: pick(r, 'property_name') || '',
    address: pick(r, 'address_1') || '',
    postal: pick(r, 'postal_code') || '',
    borough: boro,
    bbl, bin: pick(r, 'nyc_building_identification') || '',
    year: Number(pick(r, 'report_year', 'year_ending')?.toString().slice(0, 4)) || null,
    type: pick(r, 'largest_property_use_type') || 'Unknown',
    uses,
    mixedUse: uses.includes(','),
    gfa,
    units: n(pick(r, 'multifamily_housing_total')),
    energyStar: n(pick(r, 'energy_star_score')) || null,
    siteEui: n(pick(r, 'site_eui_kbtu_ft')) || null,
    reportedGhg: n(pick(r, 'total_location_based_ghg')) || null,
    fuels: {
      elecKwh,
      gas: n(pick(r, 'natural_gas_use_kbtu')),
      oil2: n(pick(r, 'fuel_oil_2_use_kbtu')),
      oil4: n(pick(r, 'fuel_oil_4_use_kbtu')),
      steam: n(pick(r, 'district_steam_use_kbtu')),
    },
    // Total water (kgal) if reported; otherwise derive it from a reported water-use intensity (gal/sq ft).
    waterKgal: n(pick(r, 'water_use_all_water_sources')) || (waterIntensity(r) * gfa) / 1000,
  };
}

export function emissions(fuels, period) {
  const c = COEFFICIENTS[period];
  return fuels.elecKwh * c.elecKwh + fuels.gas * c.gas + fuels.oil2 * c.oil2 + fuels.oil4 * c.oil4 + fuels.steam * c.steam;
}

export function limitFor(b, period) {
  const row = LIMITS[b.type];
  if (!row || !b.gfa) return null;
  return row[period === 2024 ? 0 : 1] * b.gfa;
}

export function fine(b, fuels, period) {
  const em = emissions(fuels, period);
  const lim = limitFor(b, period);
  if (lim == null) return { emissions: em, limit: null, over: null, fine: null };
  const over = Math.max(0, em - lim);
  return { emissions: em, limit: lim, over, fine: over * PENALTY_PER_TON };
}

// Apply upgrades in a fixed order so results don't depend on click order.
export function applyUpgrades(b, ids) {
  let f = { ...b.fuels };
  let water = b.waterKgal;
  const fossilKeys = ['gas', 'oil2', 'oil4', 'steam'];
  const sel = new Set(ids);
  for (const u of UPGRADES) {
    if (!sel.has(u.id)) continue;
    const e = u.effect;
    if (e.elec) f.elecKwh *= 1 + e.elec;
    if (e.fossil) for (const k of fossilKeys) f[k] *= 1 + e.fossil;
    if (e.electrify) {
      let movedKbtu = 0;
      for (const k of fossilKeys) { const d = f[k] * e.electrify; f[k] -= d; movedKbtu += d; }
      // boiler/steam ~80% efficient delivered heat; heat pump delivers COP x electricity
      f.elecKwh += (movedKbtu * 0.8) / 3.412 / e.cop;
    }
    if (e.solarKwh) f.elecKwh -= Math.min(e.solarKwh, f.elecKwh * 0.4);
    if (e.water) water *= 1 + e.water;
  }
  return { fuels: f, waterKgal: water };
}

const energyCost = (f) => f.elecKwh * PRICES.elecKwh + f.gas * PRICES.gas + f.oil2 * PRICES.oil2 + f.oil4 * PRICES.oil4 + f.steam * PRICES.steam;

export function upgradeCost(b, u) {
  return u.fixedCost ?? u.costPerSf * b.gfa;
}

// Per-upgrade card numbers: marginal effect of adding this upgrade alone to the baseline.
export function upgradeImpact(b, u) {
  const after = applyUpgrades(b, [u.id]);
  const co2 = emissions(b.fuels, 2030) - emissions(after.fuels, 2030);
  const waterSaved = b.waterKgal - after.waterKgal;
  const energySaved = energyCost(b.fuels) - energyCost(after.fuels);   // negative when electrifying raises the power bill
  const waterBillSaved = waterSaved * PRICES.waterKgal;
  const billSaved = energySaved + waterBillSaved;
  const fineAvoided = (fine(b, b.fuels, 2030).fine ?? 0) - (fine(b, after.fuels, 2030).fine ?? 0);
  const cost = upgradeCost(b, u);
  const yearly = billSaved + fineAvoided;
  // Payback = cost ÷ (yearly bill savings + yearly 2030 fine avoided).
  return { id: u.id, cost, co2, waterSaved, energySaved, waterBillSaved, billSaved, fineAvoided, paybackYears: yearly > 0 ? cost / yearly : null };
}

export function analyze(b, selected = []) {
  const after = applyUpgrades(b, selected);
  const f24 = fine(b, b.fuels, 2024), f30 = fine(b, b.fuels, 2030);
  const a30 = fine(b, after.fuels, 2030);
  const perUnitMonth = (x) => (b.units && x != null ? x / b.units / 12 : null);
  const cost = UPGRADES.filter((u) => selected.includes(u.id)).reduce((s, u) => s + upgradeCost(b, u), 0);
  return {
    fine2024: f24, fine2030: f30, after2030: a30,
    perUnitMonth2030: perUnitMonth(f30.fine), perUnitMonthAfter: perUnitMonth(a30.fine),
    waterPerSf: b.gfa ? (b.waterKgal * 1000) / b.gfa : null,
    waterAfterKgal: after.waterKgal,
    upgradeCost: cost,
    cleanAir: UPGRADES.some((u) => u.cleanAir && selected.includes(u.id)) && (b.fuels.gas + b.fuels.oil2 + b.fuels.oil4) > 0,
  };
}

// Rule-based plan used when no OpenAI key is set: greedy by fine avoided per dollar.
export function rulePlan(b) {
  const imp = UPGRADES.map((u) => ({ u, i: upgradeImpact(b, u) })).filter((x) => x.i.co2 > 0 || x.i.waterSaved > 0);
  imp.sort((a, b2) => (b2.i.co2 / b2.i.cost) - (a.i.co2 / a.i.cost));
  const chosen = [];
  for (const { u } of imp) {
    chosen.push(u.id);
    if ((analyze(b, chosen).after2030.fine ?? 0) === 0) break;
  }
  // Drop any upgrade (priciest first) that isn't needed to stay at $0.
  if ((analyze(b, chosen).after2030.fine ?? 0) === 0) {
    const byCost = [...chosen].sort((x, y) => upgradeCost(b, UPGRADES.find((u) => u.id === y)) - upgradeCost(b, UPGRADES.find((u) => u.id === x)));
    for (const id of byCost) {
      const without = chosen.filter((c) => c !== id);
      if ((analyze(b, without).after2030.fine ?? 0) === 0) chosen.splice(chosen.indexOf(id), 1);
    }
  }
  return {
    source: 'rules',
    selected: chosen,
    reasons: Object.fromEntries(chosen.map((id) => [id, UPGRADES.find((u) => u.id === id).note])),
    summary: 'Upgrades ordered by tons of CO2 cut per dollar, added until the 2030 fine reaches $0 or the list runs out.',
  };
}

// Cost of adding upgrade u on top of the ones already chosen, per ton of 2030 CO2 it removes.
function marginal(b, chosen, u) {
  const before = emissions(applyUpgrades(b, chosen).fuels, 2030);
  const co2 = before - emissions(applyUpgrades(b, [...chosen, u.id]).fuels, 2030);
  return { co2, costPerTon: co2 > 1e-6 ? upgradeCost(b, u) / co2 : Infinity };
}

/**
 * Make a plan actually reach $0: recompute the combined result of the chosen upgrades and, while the
 * 2030 fine is above $0, add the remaining upgrade with the lowest cost per ton cut. Returns the full
 * list plus the ids that were added.
 */
export function completePlan(b, picked = []) {
  const valid = new Set(UPGRADES.map(u => u.id));
  const selected = [...new Set(picked)].filter(id => valid.has(id)), added = [];
  if (analyze(b).fine2030.limit == null) return { selected, added };
  while ((analyze(b, selected).after2030.fine ?? 0) > 0) {
    const next = UPGRADES.filter(u => !selected.includes(u.id))
      .map(u => ({ u, ...marginal(b, selected, u) }))
      .filter(x => x.co2 > 1e-6)
      .sort((x, y) => x.costPerTon - y.costPerTon)[0];
    if (!next) break;
    selected.push(next.u.id); added.push(next.u.id);
  }
  return { selected, added };
}

/** Each upgrade's share of the combined cut, in plan order (what it adds on top of the ones before it). */
export function combinedCuts(b, selected) {
  const steps = []; const chosen = [];
  for (const id of selected) {
    const u = UPGRADES.find(x => x.id === id); if (!u) continue;
    steps.push({ id, name: u.name, cost: upgradeCost(b, u), co2: marginal(b, chosen, u).co2 });
    chosen.push(id);
  }
  const a = analyze(b, chosen);
  return { steps, totalCo2: emissions(b.fuels, 2030) - a.after2030.emissions, totalCost: a.upgradeCost,
    fineBefore: a.fine2030.fine ?? 0, fineAfter: a.after2030.fine ?? 0, emissionsAfter: a.after2030.emissions, limit: a.after2030.limit };
}
