// Bakes the MTA subway GTFS (https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip, unzipped) into the explorer's
// compact route file: one simplified centreline per route and direction 0, in the city's metre coordinates, plus
// parent stations. Usage: node tools/transit/bake-subway.mjs <gtfs dir> client/src/explorer/subway-routes.json
import fs from 'node:fs';
import { project } from '../../client/src/shared/geo.js';

const [dir, out] = process.argv.slice(2);
const csv = name => {
  const [head, ...rows] = fs.readFileSync(`${dir}/${name}`, 'utf8').trim().split(/\r?\n/);
  const keys = head.split(',');
  return rows.map(row => {
    const cells = []; let cell = '', quoted = false;
    for (const ch of row) {
      if (ch === '"') quoted = !quoted; else if (ch === ',' && !quoted) { cells.push(cell); cell = ''; } else cell += ch;
    }
    cells.push(cell);
    return Object.fromEntries(keys.map((key, i) => [key, cells[i]]));
  });
};
const shapes = new Map();
for (const p of csv('shapes.txt')) {
  if (!shapes.has(p.shape_id)) shapes.set(p.shape_id, []);
  shapes.get(p.shape_id).push([+p.shape_pt_sequence, +p.shape_pt_lon, +p.shape_pt_lat]);
}
const routes = new Map(csv('routes.txt').map(r => [r.route_id, r]));
// Longest direction-0 shape per route: the full line, not a short-turn variant.
const best = new Map();
for (const trip of csv('trips.txt')) {
  if (trip.direction_id !== '0' || !shapes.has(trip.shape_id)) continue;
  const n = shapes.get(trip.shape_id).length;
  if (!best.has(trip.route_id) || n > best.get(trip.route_id).n) best.set(trip.route_id, { id: trip.shape_id, n });
}
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  let index = 0, max = 0;
  const [ax, az] = points[0], [bx, bz] = points[points.length - 1], len = Math.hypot(bx - ax, bz - az) || 1;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.abs((bx - ax) * (az - points[i][1]) - (ax - points[i][0]) * (bz - az)) / len;
    if (d > max) { max = d; index = i; }
  }
  if (max <= tolerance) return [points[0], points[points.length - 1]];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
const lines = [];
for (const [routeId, { id }] of [...best].sort()) {
  const route = routes.get(routeId);
  const points = shapes.get(id).sort((a, b) => a[0] - b[0]).map(([, lon, lat]) => project(lon, lat));
  const flat = simplify(points, 3).flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
  lines.push({ route: route.route_short_name || routeId, color: `#${route.route_color || '808183'}`, pts: flat });
}
const stations = csv('stops.txt').filter(s => s.location_type === '1').map(s => {
  const [x, z] = project(+s.stop_lon, +s.stop_lat);
  return { name: s.stop_name, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
});
fs.writeFileSync(out, JSON.stringify({ source: 'MTA NYCT GTFS static (subway)', lines, stations }));
console.log(lines.length, 'routes', stations.length, 'stations', fs.statSync(out).size, 'bytes');
