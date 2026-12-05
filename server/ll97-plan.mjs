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

let workingModel = null;   // a model this key has been seen to accept

async function openaiError(response) {
  try { const body = await response.json(); return body?.error?.message || `HTTP ${response.status}`; }
  catch { return `HTTP ${response.status}`; }
}

// If the configured model is unavailable to this key, pick a general GPT model the key can list.
async function fallbackModel(apiKey, fetchImpl, tried) {
  const response = await fetchImpl('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) return null;
  const ids = ((await response.json()).data || []).map(m => m.id).filter(id => /^(gpt|o\d)/.test(id) && !/(audio|realtime|image|tts|transcribe|search|codex|embedding|instruct|preview|\d{4}-\d{2}-\d{2})/.test(id) && !tried.has(id));
  const rank = id => (/mini/.test(id) ? 0 : /nano/.test(id) ? 1 : 2);
  ids.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
  return ids[0] || null;
}

async function askModel(model, building, apiKey, fetchImpl) {
  const response = await fetchImpl(API_URL, {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, store: false, max_output_tokens: 3000,
      instructions: INSTRUCTIONS,
      input: 'Building data as JSON. Return the plan as JSON.\n' + JSON.stringify(profile(building)),
    }),
  });
  if (!response.ok) return { ok: false, status: response.status, message: await openaiError(response) };
  const body = await response.json();
  const text = (body.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('').trim();
  const json = text.match(/\{[\s\S]*\}/);
  if (!json) return { ok: false, status: 502, message: body.status === 'incomplete' ? 'model ran out of output tokens' : 'model returned no JSON' };
  return { ok: true, out: JSON.parse(json[0]) };
}

const INSTRUCTIONS = 'You are an NYC building decarbonization advisor. Choose upgrades ONLY from upgrade_options to bring the 2030 Local Law 97 fine to $0 at the lowest sensible cost. Never invent numbers; the app computes costs and savings. Reply with a JSON object only, no other text: {"selected": [ids in recommended order], "reasons": {"id": "one sentence on why it fits THIS building"}, "summary": "two short sentences"}.';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
let geminiModel = null;

// Gemini fallback: picks a "flash" model this key can use (or GEMINI_MODEL), then asks for the same JSON.
async function askGemini(building, { apiKey, model, fetchImpl }) {
  const headers = { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' };
  let use = model || geminiModel;
  if (!use) {
    const response = await fetchImpl(`${GEMINI}/models?pageSize=200`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Gemini ${response.status}: ${await openaiError(response)}`);
    const names = ((await response.json()).models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !/(image|tts|audio|live|embedding|vision|thinking|exp|preview)/.test(m.name))
      .map(m => m.name.replace(/^models\//, ''));
    const rank = n => (/flash-lite/.test(n) ? 1 : /flash/.test(n) ? 0 : 2);
    names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
    use = names[0];
    if (!use) throw new Error('Gemini: no usable model for this key');
  }
  const response = await fetchImpl(`${GEMINI}/models/${encodeURIComponent(use)}:generateContent`, {
    method: 'POST', headers, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
      contents: [{ role: 'user', parts: [{ text: 'Building data as JSON. Return the plan as JSON.\n' + JSON.stringify(profile(building)) }] }],
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    }),
  });
  if (!response.ok) throw new Error(`Gemini ${response.status}: ${String(await openaiError(response)).slice(0, 160)}`);
  const body = await response.json();
  const text = (body.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  const json = text.match(/\{[\s\S]*\}/);
  if (!json) throw new Error('Gemini returned no JSON');
  geminiModel = use;
  return { out: JSON.parse(json[0]), model: use };
}

async function askOpenAI(building, { apiKey, model, fetchImpl }) {
  let use = workingModel || model;
  const tried = new Set([use]);
  let result = await askModel(use, building, apiKey, fetchImpl);
  if (!result.ok && [400, 403, 404].includes(result.status) && /model/i.test(result.message)) {
    const next = await fallbackModel(apiKey, fetchImpl, tried);
    if (next) { use = next; result = await askModel(use, building, apiKey, fetchImpl); }
  }
  if (!result.ok) throw new Error(`OpenAI ${result.status}: ${String(result.message).slice(0, 160)}`);
  workingModel = use;
  return { out: result.out, model: use };
}

const GROQ = 'https://api.groq.com/openai/v1';
let groqModel = null;

// Groq free tier (OpenAI-compatible). Tries the best chat models this key lists (or GROQ_MODEL), reading JSON from plain text.
async function askGroq(building, { apiKey, model, fetchImpl }) {
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  let candidates = model ? [model] : groqModel ? [groqModel] : null;
  if (!candidates) {
    const response = await fetchImpl(`${GROQ}/models`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Groq ${response.status}: ${await openaiError(response)}`);
    const ids = ((await response.json()).data || []).filter(m => m.active !== false).map(m => m.id)
      .filter(id => !/(whisper|tts|guard|speech|audio|vision|embed|compound|safeguard)/i.test(id));
    const prefer = [/llama-3\.3-70b/, /gpt-oss-120b/, /llama-4/, /qwen/, /gpt-oss/, /kimi/, /llama/];
    const rank = id => { const i = prefer.findIndex(re => re.test(id)); return i < 0 ? prefer.length : i; };
    candidates = ids.sort((a, b) => rank(a) - rank(b)).slice(0, 3);
    if (!candidates.length) throw new Error('Groq: no usable model for this key');
  }
  const failures = [];
  for (const use of candidates) {
    const response = await fetchImpl(`${GROQ}/chat/completions`, {
      method: 'POST', headers, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ model: use, temperature: 0.2, max_tokens: 2500,
        ...(/gpt-oss/.test(use) ? { reasoning_effort: 'low' } : {}),
        messages: [{ role: 'system', content: INSTRUCTIONS }, { role: 'user', content: 'Building data as JSON. Return ONLY the plan as a JSON object.\n' + JSON.stringify(profile(building)) }] }),
    });
    let text = '';
    if (response.ok) text = (await response.json()).choices?.[0]?.message?.content || '';
    else {
      const body = await response.json().catch(() => ({}));
      text = body?.error?.failed_generation || '';   // the model's answer, even when Groq rejected its format
      if (!text) { failures.push(`${use} ${response.status}: ${String(body?.error?.message || '').slice(0, 120)}`); continue; }
    }
    const json = text.match(/\{[\s\S]*\}/);
    try { if (json) { const out = JSON.parse(json[0]); groqModel = use; return { out, model: use }; } } catch { /* try the next model */ }
    failures.push(`${use}: reply was not valid JSON`);
  }
  throw new Error(`Groq: ${failures.join('; ')}`);
}

function toPlan(building, { out, model }, provider) {
  const valid = new Set(UPGRADES.map(u => u.id));
  const selected = (Array.isArray(out?.selected) ? out.selected : []).filter(id => valid.has(id));
  if (!selected.length) return null;
  const reasons = {};
  for (const id of selected) if (typeof out.reasons?.[id] === 'string') reasons[id] = out.reasons[id].slice(0, 300);
  return { source: 'ai', provider, model, selected, reasons, summary: String(out.summary || '').slice(0, 600) };
}

/** The model picks upgrade ids and explains them; every number is computed by ll97.js. Groq first, then OpenAI, then Gemini. */
export async function planUpgrades(building, {
  apiKey = process.env.OPENAI_API_KEY, model = process.env.OPENAI_MODEL || 'gpt-6-astra',
  geminiKey = process.env.GEMINI_API_KEY, geminiModelName = process.env.GEMINI_MODEL,
  groqKey = process.env.GROQ_API_KEY, groqModelName = process.env.GROQ_MODEL, fetchImpl = fetch,
} = {}) {
  const errors = [];
  if (groqKey?.trim()) {
    try { const plan = toPlan(building, await askGroq(building, { apiKey: groqKey, model: groqModelName, fetchImpl }), 'groq'); if (plan) return plan; }
    catch (reason) { errors.push(reason.message); }
  }
  if (apiKey?.trim()) {
    try { const plan = toPlan(building, await askOpenAI(building, { apiKey, model, fetchImpl }), 'openai'); if (plan) return plan; }
    catch (reason) { errors.push(reason.message); }
  }
  if (geminiKey?.trim()) {
    try { const plan = toPlan(building, await askGemini(building, { apiKey: geminiKey, model: geminiModelName, fetchImpl }), 'gemini'); if (plan) return plan; }
    catch (reason) { errors.push(reason.message); }
  }
  // Local diagnostics: which providers were tried and why each failed (never the keys themselves).
  try {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync('.cache', { recursive: true });
    writeFileSync('.cache/ll97-ai-last.txt', `${new Date().toISOString()}\nopenai key: ${!!apiKey?.trim()} · groq key: ${!!groqKey?.trim()} · gemini key: ${!!geminiKey?.trim()}\n${errors.join('\n') || 'no provider errors'}\n`);
  } catch { /* read-only hosting: skip */ }
  if (errors.length) throw Object.assign(new Error(errors.join(' · ')), { status: 502 });
  return rulePlan(building);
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
