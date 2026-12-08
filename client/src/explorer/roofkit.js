import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Climate app rooftops: what makes a New York roof read from above. Every building over about four storeys gets a
// stair/elevator bulkhead near its middle; buildings the city model flags with a water tank get the classic timber
// tank on steel legs. Two instanced meshes per tile, colours baked, no textures.
const WATERTOWER = 1;   // shared/geo.js BF.WATERTOWER
const STONE = ['#c9c3b8', '#b9b2a6', '#d6d0c5', '#a9a297'].map(hex => new THREE.Color(hex));

function shaded(geometry, color) {
  const normals = geometry.attributes.normal, colors = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const ny = normals.getY(i), shade = ny > .5 ? 1 : ny < -.5 ? .5 : Math.abs(normals.getX(i)) > .5 ? .82 : .7;
    colors.set([color.r * shade, color.g * shade, color.b * shade], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}
let parts = null;
function kitParts() {
  if (parts) return parts;
  const box = shaded(new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), new THREE.Color('#ffffff'));
  // Water tank, unit radius: staves on four legs, a conical cap; 1 = tank radius 2.2 m in place.
  const wood = new THREE.Color('#8a6a4c'), steel = new THREE.Color('#4b4c4e'), cap = new THREE.Color('#5a4a3e');
  const pieces = [
    shaded(new THREE.CylinderGeometry(1, 1, 1.9, 10, 1).translate(0, 1.55 + .95, 0), wood),
    shaded(new THREE.ConeGeometry(1.08, .8, 10, 1).translate(0, 1.55 + 1.9 + .4, 0), cap),
    ...[[-.6, -.6], [.6, -.6], [-.6, .6], [.6, .6]].map(([x, z]) => shaded(new THREE.BoxGeometry(.12, 1.55, .12).translate(x, .775, z), steel)),
    shaded(new THREE.CylinderGeometry(1.02, 1.02, .1, 10, 1).translate(0, 1.55, 0), steel),
  ].map(g => g.toNonIndexed());
  for (const piece of pieces) for (const name of Object.keys(piece.attributes)) if (!['position', 'normal', 'color'].includes(name)) piece.deleteAttribute(name);
  const tank = mergeGeometries(pieces);
  parts = { box, tank, material: new THREE.MeshBasicMaterial({ vertexColors: true }) };
  return parts;
}
const hash = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };
function inside(x, z, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** Rooftop items for one tile's records: where they stand (world x/z, roof y) and how big. */
export function rooftopItems(records) {
  const items = [];
  for (const record of records) {
    // Only the building's highest level carries the roof kit.
    if (record.height < 12 || record.height < (record.topHeight ?? record.height) - .01) continue;
    const area = record.footprintArea || 0;
    if (area < 120 || !inside(record.x, record.z, record.footprint)) continue;
    const h = hash(record.x, record.z), size = Math.min(9, Math.max(3, Math.sqrt(area) * .2));
    items.push({ kind: 'bulkhead', record, x: record.x, z: record.z, y: record.height, w: size, d: size * (.55 + h * .3), h: 3 + h * 1.2, turn: h * Math.PI });
    if ((record.facade?.flags ?? 0) & WATERTOWER && record.height < 120) {
      const tx = record.x + size * .9, tz = record.z + size * .4;
      if (inside(tx, tz, record.footprint)) items.push({ kind: 'tank', record, x: tx, z: tz, y: record.height, r: 1.9 + h * .6 });
    }
  }
  return items;
}

/** Instanced rooftop meshes for a tile, in tile-local metres, plus each record's instances (to hide a lifted building). */
export function roofKit(records, origin) {
  const items = rooftopItems(records);
  if (!items.length) return null;
  const { box, tank, material } = kitParts();
  const boxes = items.filter(i => i.kind === 'bulkhead'), tanks = items.filter(i => i.kind === 'tank');
  const group = new THREE.Group(); group.name = 'rooftops';
  const byRecord = new Map(), matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const place = (mesh, list, scaleOf) => list.forEach((item, index) => {
    turn.setFromAxisAngle(up, item.turn || 0);
    mesh.setMatrixAt(index, matrix.compose(new THREE.Vector3(item.x - origin[0], item.y, item.z - origin[1]), turn, scaleOf(item)));
    if (!byRecord.has(item.record.id)) byRecord.set(item.record.id, []);
    byRecord.get(item.record.id).push([mesh, index]);
  });
  if (boxes.length) {
    const mesh = new THREE.InstancedMesh(box, material, boxes.length);
    place(mesh, boxes, i => new THREE.Vector3(i.w, i.h, i.d));
    boxes.forEach((item, index) => mesh.setColorAt(index, STONE[Math.floor(hash(item.z, item.x) * STONE.length) % STONE.length]));
    mesh.computeBoundingSphere(); group.add(mesh);
  }
  if (tanks.length) {
    const mesh = new THREE.InstancedMesh(tank, material, tanks.length);
    place(mesh, tanks, i => new THREE.Vector3(i.r, i.r, i.r));
    mesh.computeBoundingSphere(); group.add(mesh);
  }
  return { group, byRecord };
}
