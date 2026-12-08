import * as THREE from 'three';
import { furnitureOf } from '../world/tiledata.js';
import { FURN } from '../shared/geo.js';

// Climate app trees: every street and park tree the tile records (NYC Parks Forestry points in the compiled city),
// drawn as a soft rounded canopy on a short trunk, sized by trunk diameter. Two instanced meshes per tile; the canopy
// is shaded by a baked top-to-bottom gradient, so no lights are needed.
const GREENS = ['#86b064', '#79a65a', '#93bb6f', '#6f9c55', '#8fb36a'].map(hex => new THREE.Color(hex));
let shared = null;
function parts() {
  if (shared) return shared;
  const canopy = new THREE.IcosahedronGeometry(1, 2);
  const normals = canopy.attributes.normal, colors = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const shade = .7 + .3 * (normals.getY(i) * .5 + .5) + .04 * normals.getX(i);
    colors.set([shade, shade, shade], i * 3);
  }
  canopy.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const trunk = new THREE.CylinderGeometry(.16, .24, 1, 6, 1, true).translate(0, .5, 0);
  shared = {
    canopy, trunk,
    canopyMaterial: new THREE.MeshBasicMaterial({ vertexColors: true }),
    trunkMaterial: new THREE.MeshBasicMaterial({ color: '#7d6a58' }),
  };
  return shared;
}
const hash = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };

/** Tree records of a parsed tile: tile-local x/z and a canopy radius (m) from the trunk diameter (inches). */
export function treesOf(tile) {
  const out = [];
  for (const f of furnitureOf(tile)) {
    if (f.k !== FURN.TREE || !Number.isFinite(f.x) || !Number.isFinite(f.z)) continue;
    const dbh = f.p1 > 0 ? f.p1 : 8;
    out.push({ x: f.x, z: f.z, radius: Math.min(5.5, Math.max(1.6, 1.3 + dbh * .13)) * (.9 + hash(f.x, f.z) * .2) });
  }
  return out;
}

/** A group with the tile's canopies and trunks (tile-local; add it under the tile's group), or null. */
export function treeGroup(tile) {
  const trees = treesOf(tile);
  if (!trees.length) return null;
  const { canopy, trunk, canopyMaterial, trunkMaterial } = parts();
  const crowns = new THREE.InstancedMesh(canopy, canopyMaterial, trees.length);
  const stems = new THREE.InstancedMesh(trunk, trunkMaterial, trees.length);
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), scale = new THREE.Vector3(), turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  trees.forEach(({ x, z, radius }, i) => {
    const h = hash(z, x), stem = 1.5 + radius * .45;
    turn.setFromAxisAngle(up, h * Math.PI * 2);
    position.set(x, stem + radius * .78, z); scale.set(radius, radius * (.82 + h * .16), radius);
    crowns.setMatrixAt(i, matrix.compose(position, turn, scale));
    crowns.setColorAt(i, GREENS[Math.floor(h * GREENS.length) % GREENS.length]);
    position.set(x, 0, z); scale.set(.6 + radius * .12, stem + radius * .4, .6 + radius * .12);
    stems.setMatrixAt(i, matrix.compose(position, turn, scale));
  });
  crowns.computeBoundingSphere(); stems.computeBoundingSphere();
  const group = new THREE.Group(); group.name = 'trees';
  group.add(stems, crowns);
  return group;
}
