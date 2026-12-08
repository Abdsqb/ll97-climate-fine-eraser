import * as THREE from 'three';
import { pickingGeometry } from './picking.js';
import { facadeShader } from './lite-streamer.js';

// Climate app focus view: the selected building rises out of the city and everything else dims behind it.
// Draw order after the normal scene: a full-screen dark veil (50), the building's shadow on the ground (51), then the
// lifted copy with a fresh depth buffer (52) so nothing in front can hide it; the selection tint and outline follow (53+).
export const FOCUS_ORDER = { veil: 50, shadow: 51, building: 52, overlay: 53, outline: 54 };
const VEIL_ALPHA = .55, DURATION = 650;

/** How far a building rises: about an eighth of its height, between 8 m and 30 m. */
export function liftFor(height) { return Math.min(30, Math.max(8, (height || 0) * .12)); }
const ease = k => 1 - Math.pow(1 - k, 3);

export function createFocus({ scene, streamer, invalidate = () => {}, reduceMotion = false }) {
  const veilMaterial = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform float uAlpha; void main() { gl_FragColor = vec4(0.07, 0.09, 0.11, uAlpha); }',
  });
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), veilMaterial);
  veil.frustumCulled = false; veil.renderOrder = FOCUS_ORDER.veil; veil.visible = false;
  scene.add(veil);
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  let material = null, building = null, shadow = null, record = null, start = 0, lift = 0;

  function buildingMaterial() {
    if (material) return material;
    material = streamer.material.clone();
    material.transparent = true; material.depthWrite = true;   // drawn in the transparent pass, after the veil
    if (streamer.facades) { material.onBeforeCompile = facadeShader; material.customProgramCacheKey = () => 'll97-focus'; }
    return material;
  }
  function detach() {
    if (building) { scene.remove(building); building.geometry.dispose(); building = null; }
    if (shadow) { scene.remove(shadow); shadow.geometry.dispose(); shadow = null; }
    if (record) streamer.setHidden?.(null);
    record = null; lift = 0; veil.visible = false; veilMaterial.uniforms.uAlpha.value = 0;
    invalidate();
  }
  function attach(next) {
    detach();
    if (!next || !streamer.buildingCopy) return;
    record = next; start = performance.now();
    building = new THREE.Mesh(streamer.buildingCopy(record), buildingMaterial());
    building.position.set(record.x, record.baseY ?? 0, record.z);
    building.renderOrder = FOCUS_ORDER.building; building.frustumCulled = false;
    building.onBeforeRender = renderer => renderer.clearDepth();
    // The footprint, flat on the ground, darkens as the building leaves it.
    const flat = pickingGeometry((record.levels || [record]).map(r => ({ ...r, baseY: 0, height: .01 })), [record.x, record.z]).geometry;
    shadow = new THREE.Mesh(flat, shadowMaterial);
    shadow.position.set(record.x, .5, record.z); shadow.scale.set(1.04, 1, 1.04); shadow.renderOrder = FOCUS_ORDER.shadow;
    streamer.setHidden?.(record);
    veil.visible = true;
    scene.add(shadow, building);
    invalidate();
  }
  /** Call every frame; returns the current lift in metres (0 with nothing focused) and keeps drawing while it moves. */
  function update(now = performance.now()) {
    if (!record) return 0;
    const k = reduceMotion ? 1 : Math.min(1, (now - start) / DURATION), p = ease(k);
    lift = liftFor(record.topHeight ?? record.height) * p;
    building.position.y = (record.baseY ?? 0) + lift;
    veilMaterial.uniforms.uAlpha.value = VEIL_ALPHA * p;
    shadowMaterial.opacity = .35 * p;
    if (k < 1) invalidate();
    return lift;
  }
  return { attach, detach, update, get lift() { return lift; }, get active() { return !!record; } };
}
