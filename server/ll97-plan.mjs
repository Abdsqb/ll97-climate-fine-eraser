import { UPGRADES, analyze, upgradeImpact, rulePlan } from '../client/src/explorer/ll97.js';

const API_URL = 'https://api.openai.com/v1/responses';
const MAX_BODY = 50_000;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > MAX_BODY) { reject(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); } });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(Object.assign(new Error('Invalid JSON.'), { status: 400 })); } });
    req.on('error', reject);
  });
}

function profile(b) {
  const a = analyze(b, []);
  return {
    building: { address: b.address, borough: b.borough, type: b.type, floor_area_sf: b.gfa, units: b.units || null, energy_star: b.energyStar, fuels: b.fuels, water_kgal: b.waterKgal },
    fine_2024_usd: Math.round(a.fine2024.fine ?? 0), fine_2030_usd: Math.round(a.fine2030.fine ?? 0), tons_over_2030: +(a.fine2030.over ?? 0).toFixed(1),
    upgrade_options: UPGRADES.map(u => {
      const i = upgradeImpact(b, u);
      return { id: u.id, name: u.name, cost_usd: Math.round(i.cost), co2_cut_tons_2030: +i.co2.toFixed(1), water_saved_kgal: Math.round(i.waterSaved), payback_years: i.paybackYears && +i.paybackYears.toFixed(1) };
    }),
  };
}

/** The model picks upgrade ids and explains them; every number is computed by ll97.js. */
export async function planUpgrades(building, { apiKey = process.env.OPENAI_API_KEY, model = process.env.OPENAI_MODEL || 'gpt-6-astra', fetchImpl = fetch } = {}) {
  if (!apiKey?.trim()) return rulePlan(building);
  const response = await fetchImpl(API_URL, {
    method: 'POST', signal: AbortSignal.timeout(45000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, store: false, max_output_tokens: 900,
      instructions: 'You are an NYC building decarbonization advisor. Choose upgrades ONLY from upgrade_options to bring the 2030 Local Law 97 fine to $0 at the lowest sensible cost. Never invent numbers; the app computes costs and savings. Reply with JSON only: {"selected": [ids in recommended order], "reasons": {"id": "one sentence on why it fits THIS building"}, "summary": "two short sentences"}.',
      input: JSON.stringify(profile(building)),
      text: { format: { type: 'json_object' } },
    }),
  });
  if (!response.ok) throw Object.assign(new Error(`GPT service returned ${response.status}`), { status: 502 });
  const body = await response.json();
  const text = (body.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('').trim();
  const out = JSON.parse(text);
  const valid = new Set(UPGRADES.map(u => u.id));
  const selected = (Array.isArray(out.selected) ? out.selected : []).filter(id => valid.has(id));
  if (!selected.length) return rulePlan(building);
  const reasons = {};
  for (const id of selected) if (typeof out.reasons?.[id] === 'string') reasons[id] = out.reasons[id].slice(0, 300);
  return { source: 'ai', model, selected, reasons, summary: String(out.summary || '').slice(0, 600) };
}

function validBuilding(b) {
  const n = v => Number.isFinite(v) && v >= 0;
  return b && typeof b === 'object' && n(b.gfa) && b.gfa > 0 && typeof b.type === 'string' && b.fuels && ['elecKwh', 'gas', 'oil2', 'oil4', 'steam'].every(k => n(b.fuels[k]));
}

export function createLl97PlanMiddleware(options = {}) {
  return async (req, res, next = () => {}) => {
    if (new URL(req.url, 'http://localhost').pathname !== '/api/ll97-plan') return next();
    const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: { message: 'Use POST.' } }); }
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: { message: 'Use this application.' } });
    let building;
    try { ({ building } = await readBody(req)); } catch (reason) { return send(reason.status || 400, { error: { message: reason.message } }); }
    if (!validBuilding(building)) return send(400, { error: { message: 'Send { building } from the LL84 lookup.' } });
    try { send(200, await planUpgrades(building, options)); }
    catch (reason) { send(200, { ...rulePlan(building), warning: `AI unavailable (${reason.message}); showing recommended upgrades.` }); }
  };
}
