import * as THREE from 'three';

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
    .replace('#include <common>', '#include <common>\nuniform vec3 uLand;\nuniform vec3 uWater;\nvarying float vHeight;\nvarying vec2 vWorld;')
    .replace('#include <color_fragment>', `#include <color_fragment>
if (vHeight > -50.0) {
  float land = clamp(vHeight / max(fwidth(vHeight), 1e-3) + 0.5, 0.0, 1.0);
  vec2 p = vWorld * vec2(0.11, 0.37);
  float ripple = sin(p.x + sin(p.y * 0.7) * 1.3) * sin(p.y + p.x * 0.21);
  float fade = 1.0 - smoothstep(0.4, 1.2, length(fwidth(vWorld)));
  vec3 water = uWater * (1.0 + ripple * 0.035 * fade) * mix(1.0, 0.94, smoothstep(0.2, 6.0, -vHeight));
  diffuseColor.rgb = mix(water, uLand, land);
}`);
}

export function createGroundMaterial() {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  material.onBeforeCompile = groundShader;
  material.customProgramCacheKey = () => 'll97-ground';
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
  return geometry;
}
