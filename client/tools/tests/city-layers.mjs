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

// Trees: furniture records of kind TREE (20 bytes each), sized by trunk diameter; other furniture is skipped.
const { treesOf, treeGroup } = await import('../../src/explorer/trees.js');
const { aerialUrl } = await import('../../src/explorer/city-ground.js');
const furn = new Uint8Array(60), view = new DataView(furn.buffer);
[[1, 4, 10, 20], [2, 0, 30, 40], [1, 0, 50, 60]].forEach(([k, dbh, x, z], i) => {
  view.setUint8(i * 20, k); view.setUint8(i * 20 + 2, dbh); view.setFloat32(i * 20 + 4, x, true); view.setFloat32(i * 20 + 12, z, true);
});
const trees = treesOf({ S: { furn } });
assert.equal(trees.length, 2, 'two trees, the lamp skipped');
assert.deepEqual(trees.map(t => [t.x, t.z]), [[10, 20], [50, 60]]);
assert.ok(trees.every(t => t.radius >= 1.4 && t.radius <= 6.1), 'canopy radius stays in range');
const group = treeGroup({ S: { furn } });
assert.equal(group.children.length, 2, 'trunks and canopies');
assert.ok(group.children.every(mesh => mesh.isInstancedMesh && mesh.count === 2));
assert.equal(treeGroup({ S: {} }), null);

// Aerial photo request: the tile's own lon/lat box, in plain degrees, with the box's aspect.
const url = new URL(aerialUrl(0, 0));
const [west, south, east, north] = url.searchParams.get('bbox').split(',').map(Number);
const [imageW, imageH] = url.searchParams.get('size').split(',').map(Number);
assert.equal(url.origin, 'https://orthos.its.ny.gov');
assert.ok(west < east && south < north && Math.abs(north - 40.7831) < 1e-6, 'tile origin is the north-west corner');
assert.ok(Math.abs(imageW / imageH - (east - west) / (north - south)) < .01, 'image aspect matches the box');
assert.equal(url.searchParams.get('imageSR'), '4326');
console.log('trees and aerial: ok');

// Focus view: a building rises about an eighth of its height, never less than 8 m or more than 30 m.
const { liftFor, FOCUS_ORDER } = await import('../../src/explorer/focus.js');
assert.equal(liftFor(20), 8); assert.equal(liftFor(100), 12); assert.equal(liftFor(500), 30); assert.equal(liftFor(undefined), 8);
assert.ok(FOCUS_ORDER.veil < FOCUS_ORDER.shadow && FOCUS_ORDER.shadow < FOCUS_ORDER.building && FOCUS_ORDER.building < FOCUS_ORDER.overlay,
  'veil, then shadow, then the lifted building, then its tint and outline');
console.log('focus: ok');

// Roofs: parapets on render meshes only; rooftop kit on the highest level of buildings over ~4 storeys.
const { pickingGeometry, parapetHeight } = await import('../../src/explorer/picking.js');
const { rooftopItems } = await import('../../src/explorer/roofkit.js');
const square = [[0, 0], [20, 0], [20, 20], [0, 20]];
const block = { footprint: square, holes: [], baseY: 0, height: 30, x: 10, z: 10, footprintArea: 400, facade: { flags: 1 } };
const plain = pickingGeometry([block]).geometry.attributes.position.count, lipped = pickingGeometry([block], [0, 0], { parapet: true }).geometry.attributes.position.count;
assert.equal(lipped - plain, 4 * 6, 'one parapet quad per roof edge');
assert.ok(parapetHeight(5) < parapetHeight(30) && parapetHeight(30) < parapetHeight(200));
const kit = rooftopItems([block]);
assert.deepEqual(kit.map(i => i.kind), ['bulkhead', 'tank'], 'a bulkhead, and a water tank where the model flags one');
assert.ok(kit.every(i => i.y === 30), 'items stand on the roof');
const lower = { ...block, height: 20, topHeight: 30 };
assert.equal(rooftopItems([lower]).length, 0, 'a lower level of a stepped building carries nothing');
assert.equal(rooftopItems([{ ...block, height: 8 }]).length, 0, 'low houses carry no bulkhead');
console.log('roofs: ok');
