import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRecord, analyze, rulePlan, UPGRADES } from '../../src/explorer/ll97.js';

// Invented LL84-shaped row: 200,000 sq ft gas-heated co-op, 180 apartments.
const coop = normalizeRecord({
  address_1: '100 SAMPLE BLVD', nyc_borough_block_and_lot: '4000010001', report_year: '2024',
  largest_property_use_type: 'Multifamily Housing', list_of_all_property_use: 'Multifamily Housing',
  property_gfa_calculated_1: '200000', multifamily_housing_total: '180',
  electricity_use_grid_purchase_1: '1600000', natural_gas_use_kbtu: '15000000', water_use_all_water_sources: '14000',
});

test('2030 fine matches a hand calculation', () => {
  // 1,600,000 kWh x 0.000145 + 15,000,000 kBtu x 0.00005311 = 1028.65 t ; limit 200,000 x 0.00334664 = 669.328 t
  const a = analyze(coop);
  assert.ok(Math.abs(a.fine2030.emissions - 1028.65) < 0.01);
  assert.ok(Math.abs(a.fine2030.limit - 669.328) < 0.001);
  assert.ok(Math.abs(a.fine2030.fine - (1028.65 - 669.328) * 268) < 1);
  assert.equal(a.fine2024.fine, 0);
  assert.equal(coop.borough, 'Queens');
});

test('upgrades lower the fine regardless of click order', () => {
  const ids = UPGRADES.map(u => u.id);
  const all = analyze(coop, ids).after2030.fine;
  assert.ok(all < analyze(coop).fine2030.fine);
  assert.equal(analyze(coop, [...ids].reverse()).after2030.fine, all);
});

test('recommended plan erases the sample fine', () => {
  assert.equal(analyze(coop, rulePlan(coop).selected).after2030.fine, 0);
});

test('unknown property type shows no fine rather than a wrong one', () => {
  const b = { ...coop, type: 'Bowling Alley' };
  assert.equal(analyze(b).fine2030.fine, null);
});
