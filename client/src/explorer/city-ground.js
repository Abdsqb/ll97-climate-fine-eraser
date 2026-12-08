import * as THREE from 'three';
import { unproject } from '../shared/geo.js';

// Climate app ground: land and still water from the tile's terrain grid, and the street surfaces the tile already
// carries (asphalt, sidewalks, lane paint, bus lanes, parks, paths) as flat coloured layers. One mesh per tile, no
// textures; buildings in the lightweight view stand on a level y = 0, so the layers are flattened to match.
const DATUM = 3.2;            // the compiled city's level ground (world y); water is drawn below it
const LAYERS = [
  // section, colour (sRGB), lift above the land (m): far enough apart for the depth buffer at a kilometre
  ['grass', '#b4c79a', .10],
  ['path', '#d6cbb0', .14],
  ['apron', '#cfcac0', .14],
  ['asphalt', '#8d8d8b', .18],
  ['busred', '#b8615a', .24],
  ['paintW', '#f3f1ea', .28],
  ['paintY', '#e0b43c', .28],
  ['sidewalk', '#d9d5cc', .34],
];
// One softening rule for the aerial photo on the ground and on roofs: a little less colour, shadows lifted, a touch of
// the paper tone, so it reads as a calm map photo rather than a harsh satellite image.
export const SOFTEN_AERIAL = `
vec3 softenAerial(vec3 c) {
  vec3 s = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));   // work in display tone, so the lift stays gentle
  float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
  s = mix(vec3(luma), s, 0.85);
  s = 1.0 - (1.0 - s) * 0.93;
  s = mix(s, vec3(0.91, 0.90, 0.87), 0.05);
  return pow(s, vec3(2.2));
}`;
const LAND = new THREE.Color('#e7e3db'), WATER = new THREE.Color('#9fbccb');

// Water is the terrain below the datum; the shoreline is the 0 m contour of the interpolated height, so it stays
// crisp even though the grid is 16 m. The water carries a faint fixed ripple pattern that fades out with distance.
export function groundShader(shader) {
  shader.uniforms.uLand = { value: LAND };
  shader.uniforms.uWater = { value: WATER };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aHeight;\nvarying float vHeight;\nvarying vec2 vWorld;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeight = aHeight; vWorld = (modelMatrix * vec4(position, 1.0)).xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uLand;\nuniform vec3 uWater;\nvarying float vHeight;\nvarying vec2 vWorld;' + SOFTEN_AERIAL)
    .replace('#include <color_fragment>', `#include <color_fragment>
bool terrain = vHeight > -50.0;
float land = terrain ? clamp(vHeight / max(fwidth(vHeight), 1e-3) + 0.5, 0.0, 1.0) : 1.0;
vec2 p = vWorld * vec2(0.11, 0.37);
float ripple = sin(p.x + sin(p.y * 0.7) * 1.3) * sin(p.y + p.x * 0.21);
float fade = 1.0 - smoothstep(0.4, 1.2, length(fwidth(vWorld)));
vec3 water = uWater * (1.0 + ripple * 0.035 * fade) * mix(1.0, 0.94, smoothstep(0.2, 6.0, -vHeight));
#ifdef USE_MAP
  // Aerial photo, softened: less saturation, shadows lifted, a little of the paper tone mixed in. Water stays plain.
  vec3 photo = softenAerial(texture2D(map, vMapUv).rgb);
  diffuseColor.rgb = mix(water, photo, land);
#else
  if (terrain) diffuseColor.rgb = mix(water, uLand, land);
#endif`);
}

export function createGroundMaterial() {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  material.onBeforeCompile = groundShader;
  material.customProgramCacheKey = () => 'll97-ground';
  return material;
}

// New York State orthoimagery (NYS GIS Program Office, 2022 flight), cut to one tile in plain longitude/latitude so
// the photo maps linearly onto the city's equirectangular metres. The image keeps the tile's degree aspect, so the
// server returns exactly the box asked for.
export const AERIAL_SERVICE = 'https://orthos.its.ny.gov/arcgis/rest/services/wms/2022/MapServer/export';
export function aerialUrl(ox, oz, width = 1024) {
  const [west, north] = unproject(ox, oz), [east, south] = unproject(ox + 512, oz + 512);
  const height = Math.round(width * (north - south) / (east - west));
  const params = new URLSearchParams({ bbox: [west, south, east, north].map(v => v.toFixed(7)).join(','), bboxSR: '4326',
    imageSR: '4326', size: `${width},${height}`, format: 'jpg', f: 'image' });
  return `${AERIAL_SERVICE}?${params}`;
}
/** Fetch one tile's aerial photo as a texture; rejects on network failure, abort or a non-image answer. */
export async function loadAerial(ox, oz, signal) {
  const response = await fetch(aerialUrl(ox, oz), { signal });
  if (!response.ok || !(response.headers.get('content-type') || '').startsWith('image/')) throw new Error(`Aerial: HTTP ${response.status}`);
  const url = URL.createObjectURL(await response.blob());
  try {
    const image = new Image(); image.src = url; await image.decode();
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4; texture.needsUpdate = true;
    return texture;
  } finally { URL.revokeObjectURL(url); }
}
export function aerialMaterial(base, texture) {
  const material = base.clone();
  material.map = texture; material.onBeforeCompile = groundShader; material.customProgramCacheKey = () => 'll97-ground';
  return material;
}

/** Ground geometry for one parsed tile, in tile-local metres (place it at the tile's origin). */
export function groundGeometry(tile) {
  const { S, header } = tile;
  const positions = [], colors = [], heights = [];
  const terrain = S.terrain, res = header.res;
  if (terrain && res && terrain.length === (res + 1) ** 2) {
    const n = res + 1, cell = 512 / res;
    const at = (i, j) => terrain[j * n + i] - DATUM + .2;   // land ~ +0.2, water ~ -12
    const push = (i, j) => {
      const h = at(i, j);
      positions.push(i * cell, h > 0 ? 0 : -.6, j * cell); colors.push(1, 1, 1); heights.push(h);
    };
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      push(i, j); push(i, j + 1); push(i + 1, j);
      push(i + 1, j); push(i, j + 1); push(i + 1, j + 1);
    }
  }
  const color = new THREE.Color();
  for (const [name, hex, lift] of LAYERS) {
    const soup = S[name];
    if (!soup?.length || soup.length % 9) continue;
    color.set(hex);
    for (let i = 0; i < soup.length; i += 3) {
      // Flatten to the level ground, keeping raised ramps and decks raised.
      positions.push(soup[i], Math.max(0, soup[i + 1] - DATUM - .2) + lift, soup[i + 2]);
      colors.push(color.r, color.g, color.b); heights.push(-100);
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
  const uv = new Float32Array(positions.length / 3 * 2);
  for (let i = 0, k = 0; i < positions.length; i += 3, k += 2) { uv[k] = positions[i] / 512; uv[k + 1] = 1 - positions[i + 2] / 512; }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}
