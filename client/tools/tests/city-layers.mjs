import assert from 'node:assert/strict';
import { groundGeometry } from '../../src/explorer/city-ground.js';
import { routeGeometry, elevatedGeometry } from '../../src/explorer/transit.js';
import routes from '../../src/explorer/subway-routes.json' with { type: 'json' };

// A 2x2 terrain grid: one corner under water, three on land; one asphalt triangle at the compiled street level.
const tile = { header: { res: 2 }, S: {
  terrain: Float32Array.from([3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, -9]),
  asphalt: Float32Array.from([0, 3.4, 0, 10, 3.4, 0, 0, 3.4, 10]),
  sidewalk: Float32Array.from([1, 2]),   // malformed (not whole triangles): ignored
} };
const ground = groundGeometry(tile);
const y = ground.attributes.position.array, h = ground.attributes.aHeight.array;
assert.equal(ground.attributes.position.count, 4 * 6 + 3, 'terrain cells plus one street triangle');
assert.ok([...h].some(v => v < -5) && [...h].some(v => v > 0), 'land and water heights both reach the shader');
for (let i = 0; i < 24; i++) assert.ok(y[i * 3 + 1] === 0 || y[i * 3 + 1] < 0, 'land at y 0, water just below');
const street = y.slice(24 * 3);
assert.ok(street[1] > 0 && street[1] < .5, 'street surface flattened onto the level ground');
assert.equal(groundGeometry({ header: { res: 2 }, S: {} }), null, 'no terrain and no streets: no mesh');

assert.ok(routes.lines.length >= 25 && routes.stations.length > 400, 'baked subway routes and stations');
for (const line of routes.lines) assert.ok(/^#[0-9A-F]{6}$/i.test(line.color) && line.pts.length >= 4 && line.pts.length % 2 === 0, line.route);
const r = routeGeometry([{ color: '#EE352E', pts: [0, 0, 100, 0] }], [{ x: 0, z: 0 }]);
assert.equal(r.positions.length / 3, 6 + 6 + 14 * 3 * 2, 'casing, colour, two station discs');
assert.equal(r.positions.length, r.colors.length);
const el = elevatedGeometry({ tracks: [{ pts: [[0, 11, 0], [20, 11, 0]] }], bents: [{ x: 5, z: 0, rot: 0, a: 3, b: 3, y0: 3.4, y1: 9.8 }, { x: NaN }] });
assert.ok(el.positions.length > 0 && el.positions.length === el.colors.length, 'deck and one valid bent');
console.log('city layers: ok');
