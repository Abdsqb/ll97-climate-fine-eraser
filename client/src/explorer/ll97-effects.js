// Visual effects for the climate app: light backdrop, a glowing outline on the selected building,
// and a green burst when its fine is erased.
// Everything is drawn with basic materials so it stays cheap on the lightweight renderer.
import * as THREE from 'three';
import { pickingGeometry } from './picking.js';

const RED = new THREE.Color(0xd62828), AMBER = new THREE.Color(0xf59e0b), GREEN = new THREE.Color(0x3ddc84);

/** Fine colour: green only once the fine is $0; otherwise amber (almost there) blending to red (full fine). */
export function toneColor(target, tone) {
  return tone <= 0 ? target.copy(GREEN) : target.copy(AMBER).lerp(RED, Math.min(1, tone));
}

export function createClimateEffects({ scene, invalidate = () => {}, reduceMotion = false }) {
  // Light, paper-like backdrop (architectural-model look); distant blocks fade into it.
  scene.background = new THREE.Color('#ebe8e2');
  if (scene.fog) { scene.fog.color.set('#ebe8e2'); scene.fog.near = 1100; scene.fog.far = 2800; }

  const group = new THREE.Group(); group.renderOrder = 11; scene.add(group);
  const edgeMaterial = new THREE.LineBasicMaterial({ color: RED.clone(), transparent: true, opacity: 1, depthWrite: false });
  const ringMaterial = new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 72), ringMaterial);
  ring.rotation.x = -Math.PI / 2; ring.visible = false; group.add(ring);

  let target = null, edges = null, tone = null, erasedAt = -1e9, lift = 0, focused = false;

  function detach() {
    if (edges) { group.remove(edges); edges.geometry.dispose(); edges = null; }
    target = null; ring.visible = false;
    invalidate();
  }

  // Outline on the selected building (same footprint geometry as the selection tint).
  function attach(record) {
    detach();
    if (!record) return;
    target = record;
    const { geometry } = pickingGeometry(record.levels || [record], [record.x, record.z]);
    edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), edgeMaterial);
    geometry.dispose();
    edges.position.set(record.x, .2 + lift, record.z); edges.renderOrder = focused ? 54 : 12; edges.visible = tone != null;
    group.add(edges); invalidate();
  }

  // tone: 1 = full 2030 fine … 0 = erased; null = no LL97 data (outline hidden).
  function setTone(next) {
    tone = next;
    toneColor(edgeMaterial.color, Math.max(0, next ?? 0));
    if (edges) edges.visible = next != null;
    invalidate();
  }

  // Erased: a green ring sweeps out from the roof and the outline flares.
  function erased() { if (!reduceMotion) erasedAt = performance.now(); invalidate(); }

  /** Call every frame. Returns true while anything is animating (the caller keeps drawing). */
  function update(now = performance.now()) {
    let active = false;
    if (edges?.visible) {
      const flare = Math.max(0, 1 - (now - erasedAt) / 1200);
      const pulsing = !reduceMotion && (tone > 0 || flare > 0);   // a calm, steady green once erased
      edgeMaterial.opacity = pulsing ? .65 + .35 * Math.sin(now / 320) + flare : 1;
      if (pulsing) active = true;
    }
    const k = (now - erasedAt) / 1400;
    if (target && k >= 0 && k < 1) {
      const radius = Math.max(20, Math.sqrt(target.footprintArea || 400)) * (.8 + 3.2 * k);
      ring.visible = true; ring.scale.setScalar(radius);
      ring.position.set(target.x, (target.baseY ?? 0) + (target.topHeight ?? target.height) + 1 + lift, target.z);
      ringMaterial.opacity = 1 - k; active = true;
    } else ring.visible = false;
    if (active) invalidate();
    return active;
  }

  // Focus view: the outline rises with the lifted building and draws over the dimmed city.
  function setLift(next, isFocused) {
    lift = next; focused = isFocused;
    if (edges) { edges.position.y = .2 + lift; edges.renderOrder = focused ? 54 : 12; }
    ring.renderOrder = focused ? 54 : 0;
  }

  return { attach, detach, setTone, erased, update, setLift };
}
