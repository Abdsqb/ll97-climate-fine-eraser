import { UPGRADES, analyze, upgradeImpact, rulePlan, completePlan, combinedCuts, PRICE_NOTE } from '../client/src/explorer/ll97.js';

// LL97 AI routes. The AI only chooses and explains; every number comes from client/src/explorer/ll97.js.
//   POST /api/ll97-plan  { building }            -> plan that reaches $0 where possible
//   POST /api/ll97-memo  { building, selected }  -> one-page board memo using only computed figures
// Providers, in order: Groq (free tier) -> OpenAI -> Gemini. Without any key: rule-based plan / template memo.

const MAX_BODY = 50_000;
const OPENAI = 'https://api.openai.com/v1', GROQ = 'https://api.groq.com/openai/v1', GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const chosenModel = { openai: null, groq: null, gemini: null };   // models these keys have been seen to accept

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > MAX_BODY) { reject(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); } });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(Object.assign(new Error('Invalid JSON.'), { status: 400 })); } });
    req.on('error', reject);
  });
}

async function errorText(response) {
  try { const body = await response.json(); return body?.error?.message || `HTTP ${response.status}`; }
  catch { return `HTTP ${response.status}`; }
}
const jsonFrom = text => { const m = String(text || '').match(/\{[\s\S]*\}/); if (!m) throw new Error('reply was not JSON'); return JSON.parse(m[0]); };

// ---------- providers: each returns { text, model } for a system + user prompt ----------

async function groqText({ system, user, json }, { apiKey, model, fetchImpl }) {
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  let candidates = model ? [model] : chosenModel.groq ? [chosenModel.groq] : null;
  if (!candidates) {
    const response = await fetchImpl(`${GROQ}/models`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Groq ${response.status}: ${await errorText(response)}`);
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
      body: JSON.stringify({ model: use, temperature: 0.2, max_tokens: 2500, ...(/gpt-oss/.test(use) ? { reasoning_effort: 'low' } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    let text = '';
    if (response.ok) text = (await response.json()).choices?.[0]?.message?.content || '';
    else {
      const body = await response.json().catch(() => ({}));
      text = body?.error?.failed_generation || '';
      if (!text) { failures.push(`${use} ${response.status}: ${String(body?.error?.message || '').slice(0, 120)}`); continue; }
    }
    if (!text.trim() || (json && !/\{[\s\S]*\}/.test(text))) { failures.push(`${use}: empty or non-JSON reply`); continue; }
    chosenModel.groq = use;
    return { text, model: use };
  }
  throw new Error(`Groq: ${failures.join('; ')}`);
}

async function openaiFallbackModel(apiKey, fetchImpl, tried) {
  const response = await fetchImpl(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) return null;
  const ids = ((await response.json()).data || []).map(m => m.id).filter(id => /^(gpt|o\d)/.test(id) && !/(audio|realtime|image|tts|transcribe|search|codex|embedding|instruct|preview|\d{4}-\d{2}-\d{2})/.test(id) && !tried.has(id));
  const rank = id => (/mini/.test(id) ? 0 : /nano/.test(id) ? 1 : 2);
  ids.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
  return ids[0] || null;
}

async function openaiText({ system, user }, { apiKey, model, fetchImpl }) {
  const call = async use => {
    const response = await fetchImpl(`${OPENAI}/responses`, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: use, store: false, max_output_tokens: 3000, instructions: system, input: user }),
    });
    if (!response.ok) return { ok: false, status: response.status, message: await errorText(response) };
    const body = await response.json();
    const text = (body.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('').trim();
    return text ? { ok: true, text } : { ok: false, status: 502, message: body.status === 'incomplete' ? 'ran out of output tokens' : 'empty reply' };
  };
  let use = chosenModel.openai || model;
  let result = await call(use);
  if (!result.ok && [400, 403, 404].includes(result.status) && /model/i.test(result.message)) {
    const next = await openaiFallbackModel(apiKey, fetchImpl, new Set([use]));
    if (next) { use = next; result = await call(use); }
  }
  if (!result.ok) throw new Error(`OpenAI ${result.status}: ${String(result.message).slice(0, 160)}`);
  chosenModel.openai = use;
  return { text: result.text, model: use };
}

async function geminiText({ system, user, json }, { apiKey, model, fetchImpl }) {
  const headers = { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' };
  let use = model || chosenModel.gemini;
  if (!use) {
    const response = await fetchImpl(`${GEMINI}/models?pageSize=200`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Gemini ${response.status}: ${await errorText(response)}`);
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
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.3, ...(json ? { responseMimeType: 'application/json' } : {}) } }),
  });
  if (!response.ok) throw new Error(`Gemini ${response.status}: ${String(await errorText(response)).slice(0, 160)}`);
  const text = ((await response.json()).candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  if (!text.trim()) throw new Error('Gemini: empty reply');
  chosenModel.gemini = use;
  return { text, model: use };
}

function keysFrom(options) {
  return {
    groq: { apiKey: options.groqKey ?? process.env.GROQ_API_KEY, model: options.groqModelName ?? process.env.GROQ_MODEL },
    openai: { apiKey: options.apiKey ?? process.env.OPENAI_API_KEY, model: options.model ?? (process.env.OPENAI_MODEL || 'gpt-6-astra') },
    gemini: { apiKey: options.geminiKey ?? process.env.GEMINI_API_KEY, model: options.geminiModelName ?? process.env.GEMINI_MODEL },
  };
}

/** Ask the first provider that answers (Groq -> OpenAI -> Gemini). Optional `accept` validates the reply. */
async function askAI(prompt, options = {}, accept = text => text) {
  const fetchImpl = options.fetchImpl || fetch, keys = keysFrom(options), errors = [];
  const providers = [['groq', groqText], ['openai', openaiText], ['gemini', geminiText]];
  for (const [name, ask] of providers) {
    if (!keys[name].apiKey?.trim()) continue;
    try { const { text, model } = await ask(prompt, { ...keys[name], fetchImpl }); return { provider: name, model, value: accept(text) }; }
    catch (reason) { errors.push(reason.message); }
  }
  // Local diagnostics: which providers were tried and why each failed (never the keys).
  try {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync('.cache', { recursive: true });
    writeFileSync('.cache/ll97-ai-last.txt', `${new Date().toISOString()}\nkeys: groq ${!!keys.groq.apiKey?.trim()} · openai ${!!keys.openai.apiKey?.trim()} · gemini ${!!keys.gemini.apiKey?.trim()}\n${errors.join('\n') || 'no provider errors'}\n`);
  } catch { /* read-only hosting */ }
  if (errors.length) throw Object.assign(new Error(errors.join(' · ')), { status: 502 });
  return null;   // no keys configured
}

// ---------- plan ----------

const money = x => Math.round(x);
const tons = x => +x.toFixed(1);

function profile(b) {
  const a = analyze(b, []);
  return {
    building: { address: b.address, borough: b.borough, type: b.type, floor_area_sf: b.gfa, units: b.units || null, energy_star: b.energyStar, fuels: b.fuels, water_kgal: b.waterKgal || null },
    fine_2024_usd: money(a.fine2024.fine ?? 0), fine_2030_usd: money(a.fine2030.fine ?? 0), tons_over_2030: tons(a.fine2030.over ?? 0),
    upgrade_options: UPGRADES.map(u => {
      const i = upgradeImpact(b, u);
      return { id: u.id, name: u.name, cost_usd: money(i.cost), co2_cut_tons_if_done_alone: tons(i.co2), energy_bill_saving_usd_per_yr: money(i.energySaved), fine_avoided_usd_per_yr_if_done_alone: money(i.fineAvoided) };
    }),
  };
}

const PICK = 'You are an NYC building decarbonization advisor. Choose upgrades ONLY from upgrade_options to bring the 2030 Local Law 97 fine to $0 at the lowest sensible cost. Reply with a JSON object only: {"selected": [upgrade ids in recommended order]}.';
const EXPLAIN = 'You explain a finished Local Law 97 upgrade plan to a building owner. Use ONLY the numbers given in the JSON; never compute or invent figures. Each upgrade\'s co2_cut_tons is its share of the COMBINED cut, after the upgrades listed before it. Reply with a JSON object only: {"reasons": {"<id>": "one sentence on why it fits THIS building"}, "summary": "two short sentences about the combined result"}.';

/** AI picks -> the app completes the plan to $0 -> AI explains the completed plan using the combined cut. */
export async function planUpgrades(building, options = {}) {
  const valid = new Set(UPGRADES.map(u => u.id));
  const picked = await askAI({ system: PICK, user: 'Building data as JSON:\n' + JSON.stringify(profile(building)), json: true }, options, text => {
    const ids = (jsonFrom(text).selected || []).filter(id => valid.has(id));
    if (!ids.length) throw new Error('no valid upgrade ids');
    return ids;
  });
  const base = picked ? { source: 'ai', provider: picked.provider, model: picked.model, selected: picked.value } : rulePlan(building);
  const { selected, added } = completePlan(building, base.selected);
  const combined = combinedCuts(building, selected);
  const notes = Object.fromEntries(selected.map(id => [id, UPGRADES.find(u => u.id === id).note]));
  if (!picked) return { ...base, selected, added, reasons: { ...notes, ...base.reasons }, combined };

  const facts = {
    building: profile(building).building,
    fine_2030_before_usd: money(combined.fineBefore), fine_2030_after_plan_usd: money(combined.fineAfter),
    total_co2_cut_tons: tons(combined.totalCo2), total_cost_usd: money(combined.totalCost),
    plan: combined.steps.map(s => ({ id: s.id, name: s.name, cost_usd: money(s.cost), co2_cut_tons: tons(s.co2), added_by_app_to_reach_zero: added.includes(s.id) })),
  };
  let explained = null;
  try {
    explained = (await askAI({ system: EXPLAIN, user: 'Finished plan as JSON:\n' + JSON.stringify(facts), json: true }, options, text => {
      const out = jsonFrom(text);
      if (typeof out.summary !== 'string') throw new Error('no summary');
      return out;
    }))?.value;
  } catch { /* keep the picks; fall back to the fixed notes */ }
  const reasons = {};
  for (const id of selected) reasons[id] = typeof explained?.reasons?.[id] === 'string' ? explained.reasons[id].slice(0, 300) : notes[id];
  return { ...base, selected, added, reasons, summary: String(explained?.summary || '').slice(0, 600), combined };
}

// ---------- memo ----------

const usd = x => '$' + Math.round(x).toLocaleString('en-US');

export function memoFacts(b, selected) {
  const { selected: ids } = { selected: [...new Set(selected)].filter(id => UPGRADES.some(u => u.id === id)) };
  const combined = combinedCuts(b, ids), a = analyze(b, ids);
  return {
    building: `${b.address}${b.borough ? `, ${b.borough}` : ''}`, property_type: b.type, floor_area_sq_ft: Math.round(b.gfa).toLocaleString('en-US'),
    apartments: b.units || null,
    fine_today: usd(a.fine2024.fine ?? 0), fine_2030_before: usd(combined.fineBefore), fine_2030_after_plan: usd(combined.fineAfter),
    fine_per_apartment_per_month_before: a.perUnitMonth2030 != null ? usd(a.perUnitMonth2030) : null,
    plan: combined.steps.map(s => {
      const i = upgradeImpact(b, UPGRADES.find(u => u.id === s.id));
      return { upgrade: s.name, cost: usd(s.cost), co2_cut_tons_per_year: Math.round(s.co2).toLocaleString('en-US'),
        payback_years: i.paybackYears ? (Math.round(i.paybackYears * 10) / 10).toString() : 'no payback from savings alone' };
    }),
    total_cost: usd(combined.totalCost), total_co2_cut_tons_per_year: Math.round(combined.totalCo2).toLocaleString('en-US'),
    cleaner_air: a.cleanAir, price_note: PRICE_NOTE,
  };
}

export function templateMemo(f) {
  return [
    `BOARD MEMO: Local Law 97 plan for ${f.building}`, '',
    'Situation',
    `${f.building} (${f.property_type}, ${f.floor_area_sq_ft} sq ft) pays ${f.fine_today} a year under today's limits. Under the stricter 2030 limits, its estimated fine is ${f.fine_2030_before} a year${f.fine_per_apartment_per_month_before ? `, about ${f.fine_per_apartment_per_month_before} per apartment per month` : ''}.`, '',
    'Proposed plan',
    ...f.plan.map(p => `- ${p.upgrade}: ${p.cost}, cuts ${p.co2_cut_tons_per_year} t CO2e a year, payback ${p.payback_years}${/^\d/.test(p.payback_years) ? ' years' : ''}`),
    `Total cost: ${f.total_cost}. Total cut: ${f.total_co2_cut_tons_per_year} t CO2e a year. 2030 fine after the plan: ${f.fine_2030_after_plan}.`,
    ...(f.cleaner_air ? ['Replacing on-site gas or oil burning also means cleaner air for residents.'] : []), '',
    'Next steps',
    '1. Contact NYC Accelerator, the city\'s free program for Local Law 97 planning.',
    '2. Commission an energy audit to confirm these estimates.',
    '3. Approve a budget to design the first upgrades.', '',
    `All figures are planning estimates from public LL84 data, not an engineering study. ${f.price_note}`,
  ].join('\n');
}

// Every number in the memo must come from the facts (plus harmless ones: years, law numbers, list numbers).
export function usesOnlyGivenNumbers(memo, facts) {
  const allowed = new Set(['97', '84', '2024', '2029', '2030', '2034', '1', '2', '3', '4', '5', '0']);
  const add = v => { if (v != null) for (const m of String(v).match(/\d[\d,]*(\.\d+)?/g) || []) allowed.add(m.replace(/,/g, '')); };
  JSON.stringify(facts, (k, v) => { if (typeof v === 'string' || typeof v === 'number') add(v); return v; });
  return (memo.match(/\d[\d,]*(\.\d+)?/g) || []).map(m => m.replace(/,/g, '').replace(/\.0+$/, '')).every(m => allowed.has(m) || allowed.has(m + '.0'));
}

const MEMO = 'Write a one-page plain-text memo to a co-op or condo board about a Local Law 97 upgrade plan. Use ONLY the figures in the JSON, written exactly as given; do not calculate, round, convert or add any number. Sections with short plain headings: Situation (today\'s fine and the 2030 fine), Proposed plan (each upgrade with its cost and payback), Totals (total cost and the 2030 fine after the plan), Next steps. Next steps must include: "Contact NYC Accelerator, the city\'s free program for Local Law 97 planning." End with one line saying the figures are planning estimates from public data, not an engineering study. No markdown symbols (#, **).';

export async function writeMemo(building, selected, options = {}) {
  const facts = memoFacts(building, selected);
  try {
    const result = await askAI({ system: MEMO, user: JSON.stringify(facts), json: false }, options, text => {
      const memo = text.replace(/\*\*|^#+\s*/gm, '').trim();
      if (memo.length < 200) throw new Error('memo too short');
      if (!usesOnlyGivenNumbers(memo, facts)) throw new Error('memo contained figures that were not provided');
      return memo;
    });
    if (result) return { memo: result.value, source: 'ai', provider: result.provider, model: result.model };
  } catch (reason) { return { memo: templateMemo(facts), source: 'template', warning: reason.message }; }
  return { memo: templateMemo(facts), source: 'template' };
}

// ---------- HTTP ----------

function validBuilding(b) {
  const n = v => Number.isFinite(v) && v >= 0;
  return b && typeof b === 'object' && n(b.gfa) && b.gfa > 0 && typeof b.type === 'string' && b.fuels && ['elecKwh', 'gas', 'oil2', 'oil4', 'steam'].every(k => n(b.fuels[k]));
}

export function createLl97PlanMiddleware(options = {}) {
  return async (req, res, next = () => {}) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path !== '/api/ll97-plan' && path !== '/api/ll97-memo') return next();
    const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: { message: 'Use POST.' } }); }
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: { message: 'Use this application.' } });
    let body;
    try { body = await readBody(req); } catch (reason) { return send(reason.status || 400, { error: { message: reason.message } }); }
    if (!validBuilding(body.building)) return send(400, { error: { message: 'Send { building } from the LL84 lookup.' } });
    if (path === '/api/ll97-memo') {
      if (!Array.isArray(body.selected) || !body.selected.length) return send(400, { error: { message: 'Choose at least one upgrade first.' } });
      return send(200, await writeMemo(body.building, body.selected, options));
    }
    try { send(200, await planUpgrades(body.building, options)); }
    catch (reason) {
      const fallback = rulePlan(body.building), done = completePlan(body.building, fallback.selected);
      send(200, { ...fallback, ...done, combined: combinedCuts(body.building, done.selected), warning: `AI unavailable (${reason.message}); showing recommended upgrades.` });
    }
  };
}
