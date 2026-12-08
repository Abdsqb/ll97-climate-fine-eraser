import * as THREE from 'three';

// Climate app transit layer: every subway route as a coloured ribbon on the street grid (MTA GTFS centrelines, baked
// by tools/transit/bake-subway.mjs), station dots, and the elevated lines' steel decks and column bents in 3D.
// Three meshes for the whole city, no textures. `?transit=0` leaves it out.
const DATUM = 3.2;
const ROUTE_Y = .5;

function ribbon(points, width, y, color, positions, colors, extend = 0) {
  const half = width / 2;
  for (let i = 0; i + 3 < points.length; i += 2) {
    let ax = points[i], az = points[i + 1], bx = points[i + 2], bz = points[i + 3];
    const length = Math.hypot(bx - ax, bz - az);
    if (length < .01) continue;
    const dx = (bx - ax) / length, dz = (bz - az) / length, nx = -dz * half, nz = dx * half;
    // Each segment runs on by half a width so the corners close without join geometry.
    ax -= dx * extend; az -= dz * extend; bx += dx * extend; bz += dz * extend;
    positions.push(ax + nx, y, az + nz, bx + nx, y, bz + nz, ax - nx, y, az - nz,
      ax - nx, y, az - nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz);
    for (let k = 0; k < 6; k++) colors.push(color.r, color.g, color.b);
  }
}
function disc(x, z, radius, y, color, positions, colors) {
  const steps = 14;
  for (let k = 0; k < steps; k++) {
    const a = k / steps * Math.PI * 2, b = (k + 1) / steps * Math.PI * 2;
    positions.push(x, y, z, x + Math.cos(b) * radius, y, z + Math.sin(b) * radius, x + Math.cos(a) * radius, y, z + Math.sin(a) * radius);
    for (let j = 0; j < 3; j++) colors.push(color.r, color.g, color.b);
  }
}
// An upright box from y0 to y1 centred on (x, z), turned by rot; sides shaded by facing.
function box(x, z, rot, sx, sz, y0, y1, color, positions, colors) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const corner = (u, v) => [x + u * c - v * s, z + u * s + v * c];
  const p = [corner(-sx, -sz), corner(sx, -sz), corner(sx, sz), corner(-sx, sz)];
  for (let k = 0; k < 4; k++) {
    const [ax, az] = p[k], [bx, bz] = p[(k + 1) % 4], shade = k % 2 ? .78 : .92;
    positions.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
    for (let j = 0; j < 6; j++) colors.push(color.r * shade, color.g * shade, color.b * shade);
  }
  const [a, b, d, e] = p;
  positions.push(a[0], y1, a[1], b[0], y1, b[1], d[0], y1, d[1], a[0], y1, a[1], d[0], y1, d[1], e[0], y1, e[1]);
  for (let j = 0; j < 6; j++) colors.push(color.r, color.g, color.b);
}
function mesh(positions, colors, material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Mesh(geometry, material);
}

export function routeGeometry(lines, stations) {
  const positions = [], colors = [], color = new THREE.Color();
  // White casing under every route, then the route colours, then the stations on top.
  color.set('#fbfaf7');
  for (const line of lines) ribbon(line.pts, 9, ROUTE_Y, color, positions, colors, 4.5);
  for (const line of lines) { color.set(line.color); ribbon(line.pts, 5, ROUTE_Y, color, positions, colors, 2.5); }
  for (const station of stations) {
    color.set('#222222'); disc(station.x, station.z, 10, ROUTE_Y, color, positions, colors);
    color.set('#ffffff'); disc(station.x, station.z, 6.5, ROUTE_Y, color, positions, colors);
  }
  return { positions, colors };
}

export function elevatedGeometry(elevated) {
  const positions = [], colors = [], steel = new THREE.Color('#5d6862');
  for (const track of elevated.tracks || []) {
    const pts = track.pts || [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < .01) continue;
      const y = (ay + by) / 2 - DATUM;
      box((ax + bx) / 2, (az + bz) / 2, Math.atan2(bz - az, bx - ax), length / 2 + .3, 2.2, y - 1.1, y, steel, positions, colors);
    }
  }
  for (const bent of elevated.bents || []) {
    if (![bent.x, bent.z, bent.y0, bent.y1].every(Number.isFinite)) continue;
    const c = Math.cos(bent.rot || 0), s = Math.sin(bent.rot || 0), y1 = bent.y1 - DATUM;
    // Two columns either side of the track and the cap beam across them.
    for (const offset of [-(bent.a || 3), bent.b || 3]) box(bent.x - s * offset, bent.z + c * offset, bent.rot || 0, .35, .35, 0, y1, steel, positions, colors);
    box(bent.x, bent.z, (bent.rot || 0) + Math.PI / 2, ((bent.a || 3) + (bent.b || 3)) / 2 + .4, .4, y1 - .8, y1, steel, positions, colors);
  }
  return { positions, colors };
}

export async function addTransit(scene, invalidate) {
  if (new URLSearchParams(location.search).get('transit') === '0') return null;
  const group = new THREE.Group(); group.name = 'transit';
  const { default: routes } = await import('./subway-routes.json');
  const { positions, colors } = routeGeometry(routes.lines, routes.stations);
  const overlay = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthWrite: false });
  const routeMesh = mesh(positions, colors, overlay);
  routeMesh.renderOrder = 2; routeMesh.frustumCulled = false;
  group.add(routeMesh);
  scene.add(group); invalidate();
  try {
    const response = await fetch('/data/elevated.json');
    if (response.ok) {
      const el = elevatedGeometry(await response.json());
      if (el.positions.length) {
        const structure = mesh(el.positions, el.colors, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
        structure.frustumCulled = false; group.add(structure); invalidate();
      }
    }
  } catch { /* the elevated structures are decoration; the routes stand without them */ }
  return group;
}
