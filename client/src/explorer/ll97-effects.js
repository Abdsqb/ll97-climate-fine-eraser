// Visual effects for the climate app: dusk sky, a glowing outline on the selected building,
// roof smoke sized to its remaining fine, and a green burst when the fine is erased.
// Everything is drawn with basic materials so it stays cheap on the lightweight renderer.
import * as THREE from 'three';
import { pickingGeometry } from './picking.js';

const RED = new THREE.Color(0xff3b4f), GREEN = new THREE.Color(0x3ddc84);

function skyTexture() {
  const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 512;
  const g = canvas.getContext('2d'), grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#070b1f'); grad.addColorStop(.45, '#1d2550'); grad.addColorStop(.72, '#4b4673');
  grad.addColorStop(.88, '#b0697a'); grad.addColorStop(1, '#f0a868');
  g.fillStyle = grad; g.fillRect(0, 0, 4, 512);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function puffTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)'); grad.addColorStop(.5, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

export function createClimateEffects({ scene, invalidate = () => {}, lowGpu = false, reduceMotion = false }) {
  // 1. Dusk sky with matching haze on distant blocks.
  scene.background = skyTexture();
  if (scene.fog) { scene.fog.color.set('#3a3d66'); scene.fog.near = 900; scene.fog.far = 2600; }

  const group = new THREE.Group(); group.renderOrder = 11; scene.add(group);
  const edgeMaterial = new THREE.LineBasicMaterial({ color: RED.clone(), transparent: true, opacity: 1, depthWrite: false });
  const smokeMaterial = new THREE.PointsMaterial({ map: puffTexture(), size: 26, sizeAttenuation: true, transparent: true, opacity: .55,
    depthWrite: false, color: 0x9aa0ad });
  const ringMaterial = new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });

  const COUNT = lowGpu ? 60 : 160;
  const smokeGeometry = new THREE.BufferGeometry();
  const positions = new Float32Array(COUNT * 3).fill(-1e5);
  smokeGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const smoke = new THREE.Points(smokeGeometry, smokeMaterial); smoke.frustumCulled = false; group.add(smoke);
  const particles = Array.from({ length: COUNT }, () => ({ age: 1e9, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));

  const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 72), ringMaterial);
  ring.rotation.x = -Math.PI / 2; ring.visible = false; group.add(ring);

  let target = null, edges = null, tone = null, erasedAt = -1e9, last = performance.now(), emitCarry = 0;

  function detach() {
    if (edges) { group.remove(edges); edges.geometry.dispose(); edges = null; }
    target = null; ring.visible = false;
    for (const p of particles) p.age = 1e9;
    positions.fill(-1e5); smokeGeometry.attributes.position.needsUpdate = true;
    invalidate();
  }

  // 2. Outline on the selected building (same footprint geometry as the selection tint).
  function attach(record) {
    detach();
    if (!record) return;
    target = record;
    const { geometry } = pickingGeometry([record], [record.x, record.z]);
    edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), edgeMaterial);
    geometry.dispose();
    edges.position.set(record.x, .2, record.z); edges.renderOrder = 12; edges.visible = tone != null;
    group.add(edges); invalidate();
  }

  // tone: 1 = full 2030 fine … 0 = erased; null = no LL97 data (no outline colour change, no smoke).
  function setTone(next) {
    tone = next;
    edgeMaterial.color.copy(GREEN).lerp(RED, Math.min(1, Math.max(0, next ?? 0)));
    if (edges) edges.visible = next != null;
    invalidate();
  }

  // 4. Erased: a green ring sweeps out from the roof and the outline flares.
  function erased() { if (!reduceMotion) erasedAt = performance.now(); invalidate(); }

  function emit(n) {
    if (!target) return;
    const roof = (target.baseY ?? 0) + target.height;
    const spread = Math.min(30, Math.sqrt(target.footprintArea || 400) / 2.5);
    for (const p of particles) {
      if (n <= 0) break;
      if (p.age < p.life) continue;
      p.age = 0; p.life = 4 + Math.random() * 3;
      p.x = target.x + (Math.random() - .5) * spread; p.y = roof + 2; p.z = target.z + (Math.random() - .5) * spread;
      p.vx = 2 + Math.random() * 2; p.vy = 9 + Math.random() * 6; p.vz = 1 + Math.random() * 2;
      n--;
    }
  }

  /** Call every frame. Returns true while anything is animating (the caller keeps drawing). */
  function update(now = performance.now()) {
    const dt = Math.min(.1, (now - last) / 1000); last = now;
    let active = false;

    // Outline pulse while a fined building is selected.
    if (edges?.visible) {
      const flare = Math.max(0, 1 - (now - erasedAt) / 1200);
      const pulsing = !reduceMotion && (tone > 0 || flare > 0);   // a calm, steady green once erased
      edgeMaterial.opacity = pulsing ? .65 + .35 * Math.sin(now / 320) + flare : 1;
      if (pulsing) active = true;
    }

    // 3. Smoke: emission rate follows the remaining fine; it stops at $0 and the last puffs drift away.
    if (target && !reduceMotion) {
      if (tone > 0) { emitCarry += dt * (lowGpu ? 10 : 26) * Math.min(1, tone * 1.2); const n = Math.floor(emitCarry); emitCarry -= n; emit(n); }
      let alive = 0;
      particles.forEach((p, i) => {
        if (p.age >= p.life) { positions[i * 3 + 1] = -1e5; return; }
        p.age += dt; alive++;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy *= .995;
        positions.set([p.x, p.y, p.z], i * 3);
      });
      smokeGeometry.attributes.position.needsUpdate = true;
      smokeMaterial.size = 26 + 14 * Math.min(1, tone ?? 0);
      if (alive) active = true;
    }

    // Erased ring.
    const k = (now - erasedAt) / 1400;
    if (target && k >= 0 && k < 1) {
      const radius = Math.max(20, Math.sqrt(target.footprintArea || 400)) * (.8 + 3.2 * k);
      ring.visible = true; ring.scale.setScalar(radius);
      ring.position.set(target.x, (target.baseY ?? 0) + target.height + 1, target.z);
      ringMaterial.opacity = 1 - k; active = true;
    } else ring.visible = false;

    if (active) invalidate();
    return active;
  }

  return { attach, detach, setTone, erased, update };
}
