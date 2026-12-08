import * as THREE from 'three';
import { parseTile, buildingsOf, holesOf, roadsOf } from '../world/tiledata.js';
import { TILE } from '../shared/geo.js';
import { buildingRecord } from './records.js';
import { pickingGeometry } from './picking.js';
import { aerialMaterial, createGroundMaterial, groundGeometry, loadAerial, SOFTEN_AERIAL } from './city-ground.js';
import { treeGroup } from './trees.js';
import { roofKit } from './roofkit.js';
import { m64Load, m64Apply } from '../world/massing64.js';
import { tileContentKey } from '../shared/overlay.js';

export const MAX_TILES = 9;

// Climate app facades: windows, storefronts and curtain walls drawn by one small shader from the tile's own facade
// parameters (floor height, window width, storefront height, style). No textures are downloaded; far away, where a
// floor is only a few pixels tall, the pattern fades to its average tone so it never shimmers.
const GLASS_STYLES = [3, 11, 13];
export function facadeShader(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aWall;\nattribute vec4 aFacade;\nvarying vec2 vWall;\nvarying vec4 vFacade;\nvarying float vY;\nvarying vec2 vTileXZ;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall; vFacade = aFacade; vY = position.y; vTileXZ = position.xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
varying vec2 vWall;
varying vec4 vFacade;
varying float vY;
varying vec2 vTileXZ;
#ifdef AERIAL_ROOF
uniform sampler2D uAerial;
${SOFTEN_AERIAL}
#endif
float facadeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
if (vWall.y > 0.5) {
  float style = vFacade.w;
  bool glassy = ${GLASS_STYLES.map(v => `style == ${v.toFixed(1)}`).join(' || ')};
  float floorH = clamp(vFacade.x / 40.0, 2.7, 6.0);
  float storeH = vFacade.z / 40.0;
  float bay = glassy ? 1.6 : clamp(vFacade.y / 40.0, 0.9, 3.0) * 2.0;
  float bays = max(1.0, floor(vWall.y / bay + 0.5));
  float u = vWall.x / vWall.y * bays;
  float upper = max(vY - storeH, 0.0);
  float v = upper / floorH;
  float wu = fwidth(u) * 0.75, wv = fwidth(v) * 0.75;
  float cell = fract(u), row = fract(v);
  float n = facadeHash(floor(vec2(u, v)) + floor(vWall.y));
  float tone = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) / 0.9;
  vec3 wall = diffuseColor.rgb;
  vec3 glass;
  float mask, coverage;
  if (glassy) {
    // Curtain wall: thin mullions, a darker spandrel at each slab, sky reflected brighter toward the top of a pane.
    mask = band(cell, 0.04, 0.96, wu) * band(row, 0.10, 0.97, wv);
    glass = mix(vec3(0.24, 0.34, 0.42), vec3(0.50, 0.62, 0.70), n * 0.55) + (row - 0.5) * 0.10;
    wall = mix(wall, vec3(0.30, 0.34, 0.37), 0.55 * (1.0 - band(row, 0.10, 0.97, wv)));
    coverage = 0.82;
  } else {
    // Punched windows: a dark frame, a lighter stone sill under each, a pane that catches some sky, the odd blind.
    float frame = band(cell, 0.20, 0.80, wu) * band(row, 0.27, 0.82, wv);
    mask = band(cell, 0.24, 0.76, wu) * band(row, 0.31, 0.79, wv);
    float sill = band(cell, 0.18, 0.82, wu) * band(row, 0.22, 0.27, wv);
    wall = mix(wall, wall * 0.55, (frame - mask) * 0.8);
    wall = mix(wall, min(wall * 1.25 + 0.06, vec3(1.0)), sill * 0.7);
    glass = mix(vec3(0.11, 0.13, 0.16), vec3(0.34, 0.41, 0.48), n * n) + (row - 0.3) * 0.12;
    glass = mix(glass, vec3(0.80, 0.76, 0.66), step(0.88, n) * 0.6);
    coverage = 0.30;
  }
  if (storeH > 0.5 && vY < storeH) {
    // Storefront: big panes and an awning stripe in one of a few shop colours.
    float t = vY / storeH;
    mask = band(cell, 0.06, 0.94, wu) * band(t, 0.06, 0.76, fwidth(t));
    float awning = band(t, 0.80, 0.93, fwidth(t));
    vec3 shop = n < 0.33 ? vec3(0.42, 0.10, 0.09) : n < 0.66 ? vec3(0.10, 0.22, 0.16) : vec3(0.12, 0.14, 0.24);
    wall = mix(wall, shop, awning * step(0.35, n));
    glass = mix(vec3(0.14, 0.16, 0.18), vec3(0.45, 0.45, 0.40), n);
    coverage = 0.6;
  }
  glass *= 0.55 + 0.45 * tone;
  float pixelsPerFloor = floorH / max(fwidth(vY), 1e-4);
  float detail = smoothstep(3.0, 8.0, pixelsPerFloor);
  vec3 nearColor = mix(wall, glass, mask);
  vec3 farColor = mix(diffuseColor.rgb, glass, coverage * 0.55);
  diffuseColor.rgb = mix(farColor, nearColor, detail);
  // Street-level shade: walls darken a little toward the pavement.
  diffuseColor.rgb *= 0.86 + 0.14 * smoothstep(0.0, 14.0, vY);
}
else if (vWall.y < -0.5) {
  // Parapet: the stone coping around the roof edge, a touch lighter than the wall, no windows.
  diffuseColor.rgb = min(diffuseColor.rgb * 1.1 + 0.03, vec3(1.0));
} else {
  // Roof: a New York mix of coatings (white and silver membrane, black tar, grey gravel, the odd green roof), one per
  // building (keyed by its roof height and facade numbers), with seams, grain and weathering that fade with distance.
  // A heat-map tint replaces the coating colour, so fined buildings still read from above.
  vec3 ratio = clamp(diffuseColor.rgb / vec3(0.8, 0.795, 0.785), 0.0, 1.3);
  bool plain = abs(ratio.r - 1.0) + abs(ratio.g - 1.0) + abs(ratio.b - 1.0) < 0.03;
  float pick = facadeHash(vec2(vY * 1.7 + vFacade.w * 7.3, vFacade.x + vFacade.y * 3.1));
  vec3 coating = pick < 0.30 ? vec3(0.70, 0.70, 0.68)
               : pick < 0.52 ? vec3(0.50, 0.51, 0.52)
               : pick < 0.72 ? vec3(0.20, 0.20, 0.21)
               : pick < 0.92 ? vec3(0.38, 0.35, 0.31)
               : vec3(0.27, 0.36, 0.22);
  vec3 base = plain ? coating : diffuseColor.rgb;
  vec2 q = vTileXZ;
  float detail = 1.0 - smoothstep(0.15, 0.7, length(fwidth(q)));
  float grain = facadeHash(floor(q * 2.5)) - 0.5;
  float blotch = sin(q.x * 0.21 + sin(q.y * 0.17) * 2.0) * sin(q.y * 0.15 + q.x * 0.07);
  float seam = 1.0 - band(fract(q.x / 1.5), 0.05, 0.95, fwidth(q.x / 1.5) + 0.01);
  base *= 1.0 + blotch * 0.04 + (grain * 0.10 - seam * 0.10 * step(0.5, pick) * step(pick, 0.72)) * detail;
#ifdef AERIAL_ROOF
  // Low roofs take the tile's aerial photo (tinted when fined); towers lean in the photo, so above about 30 m the
  // coating takes over.
  vec3 photo = softenAerial(texture2D(uAerial, vec2(vTileXZ.x / 512.0, 1.0 - vTileXZ.y / 512.0)).rgb);
  base = mix(base, plain ? photo : photo * ratio, 1.0 - smoothstep(30.0, 60.0, vY));
#endif
  diffuseColor.rgb = base;
}`);
}
const PAPER = [.93, .92, .9];
// The tile's authored facade colour (sRGB bytes), half desaturated and softened toward the paper backdrop, so brick
// reads as brick but only the heat map's fine tints are strongly red.
export function facadeColor(facade) {
  if (!facade) return [.96, .955, .945];
  const rgb = ['r', 'g', 'b'].map(key => ((facade[key] ?? 200) / 255) ** 2.2);
  const grey = rgb[0] * .3 + rgb[1] * .59 + rgb[2] * .11;
  return rgb.map((c, i) => (grey + (c - grey) * .45) * .75 + PAPER[i] * .25);
}
const CONCURRENCY = 2;

export function decodeBuildings(buffer, key, massing = null) {
  if (buffer.byteLength < 8 || buffer.byteLength > 32_000_000) throw new Error('Invalid tile size');
  const tile = parseTile(buffer);
  // Measured massing (NYC 3D Building Model levels: setbacks, penthouses, crowns): one record per roof level.
  if (massing) try { m64Apply(key, tile, massing, tileContentKey(tile), buffer.byteLength); } catch (error) { console.warn('[m64]', error.message); }
  const { S, header } = tile;
  if (!Array.isArray(header.origin) || header.origin.length !== 2 || !header.origin.every(Number.isFinite) ||
      !S.bldg || S.bldg.length % 44 || !S.bldgXZ) throw new Error('Invalid building sections');
  const [ox, oz] = header.origin, holes = holesOf(tile);
  const ring = (start, len) => {
    if (len < 3 || (start + len) * 2 > S.bldgXZ.length) throw new Error('Invalid footprint');
    return Array.from({ length: len }, (_, i) => [S.bldgXZ[(start + i) * 2] + ox, S.bldgXZ[(start + i) * 2 + 1] + oz]);
  };
  const records = [];
  for (const building of buildingsOf(tile)) {
    if (!Number.isFinite(building.height) || building.height <= 0 || building.len < 3) continue;
    // Simplified level ground; modeled heights and original record indices are retained.
    const record = buildingRecord(key, { ...building, baseY: 0 }, ring(building.start, building.len),
      (holes.get(building.i) || []).map(h => ring(h.start, h.len)));
    // Retain the original renderer's authored material parameters. These are
    // model appearance attributes, not a claim about the actual current facade.
    record.facade = Object.fromEntries(['style', 'r', 'g', 'b', 'floorH', 'winW', 'storeH', 'flags', 'blind', 'colorVar', 'lit']
      .map(name => [name, building[name]]));
    record.group = tile.m64?.get(building.i) ?? building.i;
    records.push(record);
  }
  // Levels of one measured building share a list; the level that kept the compiled index is the primary (selection,
  // address, saved id), and topHeight is the building's highest roof.
  const groups = new Map();
  for (const record of records) { if (!groups.has(record.group)) groups.set(record.group, []); groups.get(record.group).push(record); }
  for (const levels of groups.values()) {
    const primary = levels.find(r => r.recordIndex === r.group) || levels[0], top = Math.max(...levels.map(r => r.height));
    for (const record of levels) { record.levels = levels; record.primary = primary; record.topHeight = top; }
  }
  return { records, tile };
}

export class LiteStreamer {
  constructor(scene, invalidate = () => {}) {
    this.scene = scene; this.invalidate = invalidate; this.tiles = new Map(); this.failures = new Map();
    this.manifest = null; this.fetching = 0; this.queue = []; this.outstanding = 0;
    this.listeners = { add: [], remove: [] }; this.wanted = new Set(); this.cell = '';
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    // Climate app: a light "architectural model" look (white blocks, thin outlines) with per-building tints.
    this.light = typeof document !== 'undefined' && document.body.classList.contains('ll97-app');
    this.roadMaterial = new THREE.LineBasicMaterial({ color: this.light ? '#d3cec4' : '#31505a' });
    this.edgeMaterial = new THREE.LineBasicMaterial({ color: '#8f897f', transparent: true, opacity: .45 });
    this.tints = new Map();   // record id -> [r, g, b] (linear); untinted buildings use their facade colour
    // Facade windows on every quality but Low (Low keeps plain coloured blocks).
    this.facades = this.light && document.body.dataset.quality !== 'low' && new URLSearchParams(location.search).get('facades') !== '0';
    if (this.facades) { this.material.onBeforeCompile = facadeShader; this.material.customProgramCacheKey = () => 'll97-facades'; }
    // Land, still water and street surfaces under the buildings (same rule as the facades; Low keeps road lines).
    this.ground = this.facades && new URLSearchParams(location.search).get('ground') !== '0';
    if (this.ground) this.groundMaterial = createGroundMaterial();
    // Softened aerial photo on the ground and rounded trees, also off on Low (?aerial=0, ?trees=0 to compare).
    const params = new URLSearchParams(location.search);
    this.aerial = this.ground && params.get('aerial') !== '0';
    this.trees = this.facades && params.get('trees') !== '0';
  }
  // This tile's building material with its aerial photo on the roofs (the ground material owns and frees the photo).
  roofMaterial(texture) {
    const material = this.material.clone(), uniform = { value: texture };
    material.defines = { AERIAL_ROOF: '' };
    material.onBeforeCompile = shader => { facadeShader(shader); shader.uniforms.uAerial = uniform; };
    material.customProgramCacheKey = () => 'll97-facades-aerial';
    return material;
  }
  // Colour one building's triangles: walls shaded by orientation, roof a little lighter.
  paint(tile, index) {
    const { geometry, ranges } = tile.paintable, range = ranges[index], start = index ? ranges[index - 1].end : 0;
    const colors = geometry.attributes.color, positions = geometry.attributes.position;
    const tint = this.tints.get(range.record.id);
    for (let t = start; t < range.end; t++) {
      const i = t * 3;
      const roof = positions.getY(i) === positions.getY(i + 1) && positions.getY(i + 1) === positions.getY(i + 2);
      const shade = roof ? 1 : Math.abs(positions.getX(i) - positions.getX(i + 1)) > Math.abs(positions.getZ(i) - positions.getZ(i + 1)) ? .9 : .8;
      const base = tint || facadeColor(range.record.facade);
      // Untinted roofs are neutral tar/gravel grey; tinted roofs keep the tint so the heat map reads from above.
      const rgb = roof ? (tint ? base.map(v => Math.min(1, v * 1.04 + .02)) : [.8, .795, .785]) : base.map(v => v * shade);
      for (let j = 0; j < 3; j++) colors.setXYZ(i + j, rgb[0], rgb[1], rgb[2]);
    }
    colors.needsUpdate = true;
  }
  /** Tint (or clear with null) buildings by record id; applies now if loaded, else when the tile arrives. */
  setTints(entries) {
    const touched = new Set(), levelsOf = new Map();
    for (const tile of this.tiles.values()) for (const range of tile.paintable?.ranges || []) if (range.record.levels?.length > 1) levelsOf.set(range.record.id, range.record.levels);
    for (const [id, rgb] of entries) for (const level of levelsOf.get(id) || [{ id }]) {
      if (rgb) this.tints.set(level.id, rgb); else this.tints.delete(level.id);
      touched.add(level.id);
    }
    for (const tile of this.tiles.values()) {
      if (!tile.paintable) continue;
      tile.paintable.ranges.forEach((range, index) => { if (touched.has(range.record.id)) this.paint(tile, index); });
    }
    this.invalidate();
  }
  /** A stand-alone copy of one building's geometry (centred on its own x/z), coloured like the map, for the focus view. */
  buildingCopy(record) {
    const { geometry, ranges } = pickingGeometry(record.levels || [record], [record.x, record.z], { parapet: this.facades });
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3));
    if (this.facades) addFacadeAttributes(geometry, ranges);
    const copy = { paintable: { geometry, ranges } };
    ranges.forEach((range, index) => this.paint(copy, index));
    return geometry;
  }
  /** Hide one building in its tile while its focus copy floats above (null shows it again). */
  setHidden(record) {
    for (const { tile, index, start, saved } of this.hidden || []) {
      const positions = tile.paintable.geometry.attributes.position;
      positions.array.set(saved, start); positions.needsUpdate = true;
      this.paint(tile, index);   // tints applied while hidden were painted on collapsed triangles
    }
    for (const [mesh, index, saved] of this.hiddenKit || []) { mesh.instanceMatrix.array.set(saved, index * 16); mesh.instanceMatrix.needsUpdate = true; }
    this.hidden = []; this.hiddenKit = [];
    const ids = new Set((record?.levels || (record ? [record] : [])).map(r => r.id));
    if (ids.size) for (const tile of this.tiles.values()) (tile.paintable?.ranges || []).forEach((range, index, ranges) => {
      if (!ids.has(range.record.id)) return;
      const positions = tile.paintable.geometry.attributes.position;
      const start = (index ? ranges[index - 1].end : 0) * 9, end = range.end * 9;
      this.hidden.push({ tile, index, start, saved: positions.array.slice(start, end) });
      positions.array.fill(0, start, end); positions.needsUpdate = true;   // degenerate triangles draw nothing
    });
    // The lifted building's rooftop items go with it (zero-scaled here while it floats).
    if (ids.size) for (const tile of this.tiles.values()) for (const id of ids) for (const [mesh, index] of tile.roofKit?.byRecord.get(id) || []) {
      const array = mesh.instanceMatrix.array;
      this.hiddenKit.push([mesh, index, array.slice(index * 16, index * 16 + 16)]);
      array.fill(0, index * 16, index * 16 + 16); mesh.instanceMatrix.needsUpdate = true;
    }
    this.invalidate();
  }
  /** Model buildings currently loaded, with their tile key. */
  loadedRecords() {
    const out = [];
    for (const [key, tile] of this.tiles) if (tile.state === 'ready') for (const record of tile.data.selectableBuildings) if (!record.primary || record.primary === record) out.push(record);
    return out;
  }
  async init() {
    const response = await fetch('/tiles/manifest.json');
    if (!response.ok) throw new Error(`City manifest: HTTP ${response.status}`);
    this.manifest = await response.json();
    if (!this.manifest?.tiles || this.manifest.tile !== TILE) throw new Error('Invalid city manifest');
  }
  onTile(add, remove) {
    this.listeners.add.push(add); this.listeners.remove.push(remove);
    for (const [key, record] of this.tiles) if (record.state === 'ready') add(key, record.data);
  }
  update(x, z) {
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), cell = `${tx}_${tz}`;
    if (cell !== this.cell) {
      this.cell = cell;
      const candidates = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const key = `${tx + dx}_${tz + dz}`;
        if (this.manifest.tiles[key]) candidates.push({ key, distance: dx * dx + dz * dz });
      }
      candidates.sort((a, b) => a.distance - b.distance);
      this.wanted = new Set(candidates.map(c => c.key));
      for (const key of this.tiles.keys()) if (!this.wanted.has(key)) this.remove(key);
      for (const [id, failure] of this.failures) if (!this.wanted.has(failure.key)) this.failures.delete(id);
      this.queue = candidates.map(c => c.key).filter(key => !this.tiles.has(key));
      if (this.ground) this.fillOpenWater(tx, tz);
    }
    this.pump();
    this.outstanding = this.queue.length + [...this.tiles.values()].filter(r => r.state === 'loading').length;
  }
  // Cells around the camera with no city tile are open water (harbour, rivers): one plain water square each.
  fillOpenWater(tx, tz) {
    this.openWater ??= new Map();
    this.waterGeometry ??= groundGeometry({ header: { res: 1 }, S: { terrain: Float32Array.of(-9, -9, -9, -9) } });
    const keep = new Set();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const key = `${tx + dx}_${tz + dz}`;
      if (this.manifest.tiles[key]) continue;
      keep.add(key);
      if (this.openWater.has(key)) continue;
      const water = new THREE.Mesh(this.waterGeometry, this.groundMaterial);
      water.position.set((tx + dx) * TILE, 0, (tz + dz) * TILE);
      this.scene.add(water); this.openWater.set(key, water);
    }
    for (const [key, water] of this.openWater) if (!keep.has(key)) { this.scene.remove(water); this.openWater.delete(key); }
    this.invalidate();
  }
  pump() {
    while (this.fetching < CONCURRENCY && this.queue.length) {
      const key = this.queue.shift();
      if (this.wanted.has(key) && !this.tiles.has(key)) void this.load(key);
    }
  }
  async load(key) {
    const record = { state: 'loading', abort: new AbortController() };
    this.tiles.set(key, record); this.fetching++;
    const timeout = setTimeout(() => record.abort.abort(), 20000);
    try {
      const file = this.manifest.tiles[key].f;
      if (!/^t_-?\d+_-?\d+\.bin$/.test(file)) throw new Error('Invalid tile path');
      const response = await fetch(`/tiles/${file}`, { signal: record.abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const [buffer, massing] = await Promise.all([response.arrayBuffer(), m64Load(key)]);
      if (this.tiles.get(key) !== record) return;
      const { records, tile } = decodeBuildings(buffer, key, massing);
      const origin = tile.header.origin;
      const { geometry, ranges } = pickingGeometry(records, origin, { parapet: this.facades });
      // Fixed per-face colors give depth without lights, shadow maps or shader effects.
      const positions = geometry.attributes.position, colors = new Float32Array(positions.count * 3);
      let buildingIndex = 0;
      for (let i = 0; i < positions.count; i += 3) {
        while (buildingIndex < ranges.length - 1 && i / 3 >= ranges[buildingIndex].end) buildingIndex++;
        const facade = ranges[buildingIndex]?.record.facade;
        const roof = positions.getY(i) === positions.getY(i + 1) && positions.getY(i + 1) === positions.getY(i + 2);
        const shade = roof ? .65 : Math.abs(positions.getX(i) - positions.getX(i + 1)) > Math.abs(positions.getZ(i) - positions.getZ(i + 1)) ? .8 : 1;
        let rgb = roof ? [.27, .28, .29] : ['r', 'g', 'b'].map(key => ((facade?.[key] ?? 150) / 255) ** 2);

        for (let j = 0; j < 3; j++) colors.set(rgb.map(value => value * shade), (i + j) * 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const group = new THREE.Group(), mesh = new THREE.Mesh(geometry, this.material);
      group.position.set(origin[0], 0, origin[1]); group.add(mesh);
      if (this.light) {
        record.paintable = { geometry, ranges };
        if (this.facades) addFacadeAttributes(geometry, ranges);
        ranges.forEach((range, index) => this.paint(record, index));
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), this.edgeMaterial);
        edges.renderOrder = 1; group.add(edges);
      }
      const ground = this.ground && groundGeometry(tile);
      if (ground) {
        const groundMesh = new THREE.Mesh(ground, this.groundMaterial);
        group.add(groundMesh);
        // The drawn ground shows at once; the photo replaces it when it arrives, and a failed photo leaves it.
        if (this.aerial) loadAerial(origin[0], origin[1], record.abort.signal).then(texture => {
          if (this.tiles.get(key) !== record || !record.group) { texture.dispose(); return; }
          groundMesh.material = aerialMaterial(this.groundMaterial, texture); groundMesh.userData.ownMaterial = true;
          mesh.material = this.roofMaterial(texture); mesh.userData.ownMaterial = true;
          this.invalidate();
        }).catch(() => {});
      }
      const trees = this.trees && treeGroup(tile);
      if (trees) group.add(trees);
      // Rooftop bulkheads and water tanks (same rule as the facades).
      const kit = this.facades && roofKit(records, origin);
      if (kit) { group.add(kit.group); record.roofKit = kit; }
      const roadPositions = [], vertices = tile.S.roadVerts;
      if (vertices && !ground) for (const road of roadsOf(tile)) for (let i = 1; i < road.len; i++) {
        const a = (road.start + i - 1) * 3, b = (road.start + i) * 3;
        if (b + 2 < vertices.length) roadPositions.push(vertices[a], .1, vertices[a + 2], vertices[b], .1, vertices[b + 2]);
      }
      const roads = new THREE.BufferGeometry(); roads.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
      group.add(new THREE.LineSegments(roads, this.roadMaterial));
      record.group = group; record.data = { selectableBuildings: records }; record.state = 'ready';
      this.scene.add(group);
      for (const add of this.listeners.add) add(key, record.data);
      this.invalidate();
    } catch (error) {
      if (this.tiles.get(key) === record) {
        if (record.group) { this.scene.remove(record.group); record.group.traverse(releaseObject); }
        record.state = 'failed';
        this.failures.set(`near:${key}`, { key, message: error.message }); this.invalidate();
      }
    } finally { clearTimeout(timeout); this.fetching--; this.pump(); }
  }
  remove(key) {
    const record = this.tiles.get(key); if (!record) return;
    record.abort.abort();
    if (record.group) {
      this.scene.remove(record.group); record.group.traverse(releaseObject);
      for (const remove of this.listeners.remove) remove(key);
    }
    this.tiles.delete(key); this.invalidate();
  }
  retryFailures() {
    for (const { key } of this.failures.values()) { this.remove(key); if (this.wanted.has(key)) this.queue.push(key); }
    this.failures.clear(); this.pump();
  }
  dispose() {
    this.wanted.clear(); this.queue = [];
    for (const key of this.tiles.keys()) this.remove(key);
    this.material.dispose(); this.roadMaterial.dispose(); this.groundMaterial?.dispose();
    for (const water of this.openWater?.values() || []) this.scene.remove(water);
    this.openWater?.clear(); this.waterGeometry?.dispose();
  }
}

// Per-vertex wall coordinates for the facade shader: distance along each wall and the wall's length (0 on roofs),
// plus the building's floor height, window width and storefront height (x40, metres) and style, packed in bytes.
export function addFacadeAttributes(geometry, ranges) {
  const positions = geometry.attributes.position, count = positions.count;
  const wall = new Float32Array(count * 2), facade = new Uint8Array(count * 4);
  let index = 0;
  for (let i = 0; i < count; i += 3) {
    while (index < ranges.length - 1 && i / 3 >= ranges[index].end) index++;
    const f = ranges[index]?.record.facade || {};
    const packed = [f.floorH || 3.2, f.winW || 1.4, f.storeH || 0].map(m => Math.max(0, Math.min(255, Math.round(m * 40))));
    const roof = positions.getY(i) === positions.getY(i + 1) && positions.getY(i + 1) === positions.getY(i + 2);
    // A parapet stands wholly above the building's roof: marked -1 so the shader draws coping, not windows.
    const top = ranges[index]?.record.height ?? Infinity;
    const parapet = !roof && Math.min(positions.getY(i), positions.getY(i + 1), positions.getY(i + 2)) >= top - .01;
    const ax = positions.getX(i), az = positions.getZ(i);
    const along = [0, 1, 2].map(j => Math.hypot(positions.getX(i + j) - ax, positions.getZ(i + j) - az));
    const length = roof ? 0 : parapet ? -1 : Math.max(...along);
    for (let j = 0; j < 3; j++) {
      wall[(i + j) * 2] = roof || parapet ? 0 : along[j]; wall[(i + j) * 2 + 1] = length;
      facade.set([...packed, f.style ?? 0], (i + j) * 4);
    }
  }
  geometry.setAttribute('aWall', new THREE.BufferAttribute(wall, 2));
  geometry.setAttribute('aFacade', new THREE.BufferAttribute(facade, 4));
}

// Free one tile object's GPU buffers: geometry, instance buffers and a tile's own (aerial) material and photo.
function releaseObject(object) {
  object.geometry?.dispose();
  if (object.isInstancedMesh) object.dispose();
  if (object.userData.ownMaterial) { object.material.map?.dispose(); object.material.dispose(); }
}
