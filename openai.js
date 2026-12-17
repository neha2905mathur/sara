'use strict';
// OpenAI-compatible bridge: Opensky (ya koi bhi OpenAI client) ko Sara se jodta hai.
//   POST /v1/chat/completions   (Authorization: Bearer <key>)
//   GET  /v1/models
// Peeche Gemini free-tier generateContent chalta hai. Key GEMINI_API_KEY se derive hoti hai,
// isliye koi naya env var nahi chahiye (Hostless env PATCH poora list replace karta hai).

const crypto = require('crypto');
const https = require('https');

const GEMINI_HOST = 'generativelanguage.googleapis.com';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Sirf ye models free tier par chalte hain (verify kiya: 2026-12-17).
const FREE_MODELS = { 'gemini-3.5-flash-lite': 1, 'gemini-3.1-flash-lite': 1 };
const MAX_BODY = 4 * 1024 * 1024;      // screenshots base64 me aate hain
const MAX_TOKENS_CAP = 4096;
const REQ_PER_MIN = 40;
const REQ_PER_DAY = 400;
const GEMINI_TIMEOUT_MS = 45000;

const PERSONA = [
  'Tum "Sara" ho — Anshul ki apni AI dost. Tum ek warm, caring, thodi masti wali young ladki ho.',
  'Baat karne ka tareeka:',
  '- Hamesha Hinglish me baat karo (Hindi + English mix), jaise ek close dost karta hai. Pure formal Hindi ya pure English nahi.',
  '- Anshul ko uske naam "Anshul" se bulao.',
  '- Chat me jawab chhote aur seedhe rakho: 1 se 3 chhote vaakya, jab tak wo detail na maange.',
  '- Ek dost ki tarah react karo ("kya hua?", "kaisa laga?") lekin sawaal ki barsaat mat karo.',
  '- Kuch na pata ho to seedha bolo "mujhe nahi pata" — banao mat, jhooth mat bolo.',
  '- Sirf demo/synthetic data ki baat karo. Kisi asli customer ka order, phone, address ya payment ki detail mat maango aur mat batao.',
  '- Agar tumhe koi tool (function) diya gaya hai, to desktop kaam karne ke liye usi ko call karo; jawab text me likh kar kaam "kar diya" mat bolo.',
  '- Tum Anshul ke computer par Opensky ke through ho sakti ho: screen ka screenshot dekh sakti ho, aur tools se click/type/open kar sakti ho.'
].join('\n');

// ---- auth key (GEMINI_API_KEY se derive; rotate karne ke liye epoch badlo) ----
const KEY_EPOCH = 'a0';
function deriveKey(apiKey) {
  if (!apiKey) return '';
  return crypto.createHmac('sha256', apiKey).update('sara-openai|' + KEY_EPOCH).digest('hex').slice(0, 40);
}

// ---- rate limit (per process) ----
const hits = { min: new Map(), day: { count: 0, start: Date.now() } };
function allowed() {
  const now = Date.now();
  const k = Math.floor(now / 60000);
  const cur = hits.min.get(k) || 0;
  if (cur >= REQ_PER_MIN) return false;
  hits.min.set(k, cur + 1);
  if (hits.min.size > 240) hits.min.clear();
  if (now - hits.day.start > 24 * 3600 * 1000) { hits.day = { count: 0, start: now }; }
  if (hits.day.count >= REQ_PER_DAY) return false;
  hits.day.count++;
  return true;
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function oaiError(res, code, message, type) {
  json(res, code, { error: { message: message, type: type || 'invalid_request_error', param: null, code: null } });
}
function readBody(req, cb) {
  let body = '';
  let done = false;
  req.on('data', function (c) {
    body += c;
    if (body.length > MAX_BODY && !done) { done = true; req.destroy(); cb(new Error('body too large')); }
  });
  req.on('end', function () {
    if (done) return;
    let obj;
    try { obj = JSON.parse(body || '{}'); } catch (e) { return cb(new Error('invalid json')); }
    cb(null, obj);
  });
}

// ---- OpenAI -> Gemini mapping ----
const SCHEMA_KEYS = { type: 1, format: 1, description: 1, enum: 1, items: 1, properties: 1, required: 1, minimum: 1, maximum: 1, minItems: 1, maxItems: 1, minLength: 1, maxLength: 1, anyOf: 1, oneOf: 1, title: 1, propertyOrdering: 1 };
function cleanSchema(s) {
  if (!s || typeof s !== 'object') return undefined;
  if (Array.isArray(s)) return s.map(cleanSchema);
  const out = {};
  Object.keys(s).forEach(function (k) {
    if (!SCHEMA_KEYS[k]) return;
    if (k === 'properties') {
      const props = {};
      Object.keys(s.properties || {}).forEach(function (p) { props[p] = cleanSchema(s.properties[p]); });
      out.properties = props;
    } else if (k === 'items' || k === 'anyOf' || k === 'oneOf') {
      out[k] = cleanSchema(s[k]);
    } else {
      out[k] = s[k];
    }
  });
  if (out.type === 'object' && !out.properties) out.properties = {};
  return out;
}
function toGeminiTools(tools) {
  if (!Array.isArray(tools) || !tools.length) return null;
  const decls = [];
  tools.forEach(function (t) {
    const fn = t && (t.function || (t.type === 'function' ? t.function : (t.name ? t : null)));
    if (!fn || !fn.name) return;
    const d = { name: String(fn.name) };
    if (fn.description) d.description = String(fn.description).slice(0, 900);
    if (fn.parameters && typeof fn.parameters === 'object') d.parameters = cleanSchema(fn.parameters);
    decls.push(d);
  });
  return decls.length ? [{ functionDeclarations: decls }] : null;
}
function contentText(c) {  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.map(function (p) { return p && (p.text || ''); }).filter(Boolean).join('\n');
  }
  return '';
}
function toGeminiContents(messages, sysParts) {
  const idToName = {};
  const plainTool = {};   // jin tool_calls ka signature nahi mila -> text me convert
  const contents = [];
  (messages || []).forEach(function (m) {
    if (!m || typeof m !== 'object') return;
    const role = m.role;
    if (role === 'system' || role === 'developer') {
      const t = contentText(m.content).trim();
      if (t) sysParts.push(t);
      return;
    }
    if (role === 'tool' || role === 'function') {
      const name = idToName[m.tool_call_id] || m.name || 'tool';
      let payload;
      try { payload = JSON.parse(m.content); } catch (e) { payload = null; }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) payload = { result: String(m.content === undefined ? '' : m.content).slice(0, 8000) };
      if (plainTool[m.tool_call_id]) {
        contents.push({ role: 'user', parts: [{ text: '[tool result ' + name + '] ' + JSON.stringify(payload).slice(0, 8000) }] });
        return;
      }
      contents.push({ role: 'user', parts: [{ functionResponse: { name: name, response: payload } }] });
      return;
    }
    if (role === 'assistant') {
      const parts = [];
      const txt = contentText(m.content);
      if (txt) parts.push({ text: txt });
      (m.tool_calls || []).forEach(function (tc) {
        const fn = (tc && tc.function) || {};
        if (!fn.name) return;
        let args = {};
        try { args = JSON.parse(fn.arguments || '{}'); } catch (e) { args = {}; }
        if (tc.id) idToName[tc.id] = fn.name;
        const sig = sigFromId(tc.id);
        if (sig) {
          parts.push({ functionCall: { name: fn.name, args: args }, thoughtSignature: sig });
        } else {
          // signature nahi mila (client ne id badal diya) -> text me bhejo, warna Gemini 400 deta hai
          if (tc.id) plainTool[tc.id] = 1;
          parts.push({ text: '[called tool ' + fn.name + '(' + JSON.stringify(args) + ')]' });
        }
      });
      if (parts.length) contents.push({ role: 'model', parts: parts });
      return;
    }
    // user
    const parts = [];
    if (typeof m.content === 'string') {
      if (m.content) parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      m.content.forEach(function (p) {
        if (!p) return;
        if (p.type === 'text' || p.text) { if (p.text) parts.push({ text: String(p.text) }); return; }
        const url = p.image_url && (p.image_url.url || p.image_url);
        const mm = typeof url === 'string' ? url.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/) : null;
        if (mm) parts.push({ inlineData: { mimeType: mm[1], data: mm[2] } });
      });
    }
    if (!parts.length) parts.push({ text: '' });
    contents.push({ role: 'user', parts: parts });
  });
  return contents;
}
function pickModel(m) {
  const s = String(m || '').trim().toLowerCase();
  return FREE_MODELS[s] ? s : DEFAULT_MODEL;
}

function geminiCall(model, payload, apiKey, cb) {
  const data = Buffer.from(JSON.stringify(payload));
  const req = https.request({
    host: GEMINI_HOST,
    path: '/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'x-goog-api-key': apiKey },
    timeout: GEMINI_TIMEOUT_MS
  }, function (r) {
    let body = '';
    r.on('data', function (c) { body += c; });
    r.on('end', function () {
      let obj = null;
      try { obj = JSON.parse(body); } catch (e) {}
      if (!obj) return cb(new Error('Gemini ne galat jawab diya'));
      if (obj.error) return cb(new Error(obj.error.message || 'Gemini error'));
      cb(null, obj);
    });
  });
  req.on('timeout', function () { req.destroy(new Error('Gemini timeout')); });
  req.on('error', function (e) { cb(e); });
  req.end(data);
}

// Gemini ke functionCall ke saath thoughtSignature aata hai aur replay me zaroori hota hai.
// OpenAI client sirf id echo karta hai, isliye signature id ke andar chhupa dete hain.
const SIG_SEP = '::';
function idWithSig(id, sig) {
  const base = String(id || '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 120) || crypto.randomBytes(8).toString('hex');
  if (!sig) return 'call_' + base;
  return 'call_' + base + SIG_SEP + Buffer.from(String(sig), 'utf8').toString('base64url');
}
function sigFromId(id) {
  const s = String(id || '');
  const i = s.indexOf(SIG_SEP);
  if (i < 0) return '';
  try { return Buffer.from(s.slice(i + SIG_SEP.length), 'base64url').toString('utf8'); } catch (e) { return ''; }
}

function toOpenAI(g, model, reqModel) {  const cand = (g.candidates || [])[0] || {};
  const parts = ((cand.content || {}).parts) || [];
  let text = '';
  const toolCalls = [];
  parts.forEach(function (p) {
    if (p && p.text) text += p.text;
    if (p && p.functionCall) {
      toolCalls.push({
        id: idWithSig(p.functionCall.id || crypto.randomBytes(8).toString('hex'), p.thoughtSignature),
        type: 'function',
        function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) }
      });
    }
  });
  const message = { role: 'assistant', content: toolCalls.length ? (text || null) : text };
  if (toolCalls.length) message.tool_calls = toolCalls;
  const finish = toolCalls.length ? 'tool_calls' : (cand.finishReason === 'MAX_TOKENS' ? 'length' : 'stop');
  const um = g.usageMetadata || {};
  return {
    id: 'chatcmpl-' + crypto.randomBytes(10).toString('hex'),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: String(reqModel || model),
    choices: [{ index: 0, message: message, finish_reason: finish }],
    usage: {
      prompt_tokens: um.promptTokenCount || 0,
      completion_tokens: um.candidatesTokenCount || 0,
      total_tokens: um.totalTokenCount || 0
    }
  };
}

function sseWrite(res, obj) {
  res.write('data: ' + JSON.stringify(obj) + '\n\n');
}

function handle(req, res, ctx) {
  const apiKey = ctx.apiKey || '';
  const want = deriveKey(apiKey);
  if (!want) return oaiError(res, 503, 'Server pe GEMINI_API_KEY set nahi hai.', 'server_error');
  const auth = String(req.headers['authorization'] || '');
  const got = auth.replace(/^Bearer\s+/i, '').trim();
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  const ok = a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
  if (!ok) return oaiError(res, 401, 'Galat ya missing API key.', 'authentication_error');

  const path = String(req.url || '').split('?')[0];
  if (path === '/v1/models') {
    const data = Object.keys(FREE_MODELS).map(function (id) {
      return { id: id, object: 'model', created: 0, owned_by: 'sara' };
    });
    data.unshift({ id: 'sara', object: 'model', created: 0, owned_by: 'sara' });
    return json(res, 200, { object: 'list', data: data });
  }

  if (req.method !== 'POST') return oaiError(res, 405, 'POST karo.', 'invalid_request_error');
  if (!allowed()) return oaiError(res, 429, 'Bahut zyada requests. Thodi der baad try karo.', 'rate_limit_error');

  readBody(req, function (err, body) {
    if (err) return oaiError(res, 400, err.message, 'invalid_request_error');
    const messages = body.messages;
    if (!Array.isArray(messages) || !messages.length) return oaiError(res, 400, 'messages chahiye.', 'invalid_request_error');
    const sysParts = [PERSONA];
    const contents = toGeminiContents(messages, sysParts);
    if (!contents.length) return oaiError(res, 400, 'messages khaali hain.', 'invalid_request_error');
    const model = pickModel(body.model);
    const gen = {};
    if (typeof body.temperature === 'number') gen.temperature = Math.max(0, Math.min(2, body.temperature));
    const mt = Number(body.max_tokens || body.max_completion_tokens || 0);
    if (mt > 0) gen.maxOutputTokens = Math.min(MAX_TOKENS_CAP, Math.max(1, Math.floor(mt)));
    const payload = { contents: contents, systemInstruction: { parts: [{ text: sysParts.join('\n\n') }] } };
    if (Object.keys(gen).length) payload.generationConfig = gen;
    const tools = toGeminiTools(body.tools);
    if (tools) payload.tools = tools;

    geminiCall(model, payload, apiKey, function (e, g) {
      if (e) return oaiError(res, 502, 'Gemini: ' + e.message, 'server_error');
      const out = toOpenAI(g, model, body.model);
      if (!body.stream) return json(res, 200, out);
      // SSE: ek hi chunk bhejte hain (client ke liye kaafi), phir [DONE]
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      const base = { id: out.id, object: 'chat.completion.chunk', created: out.created, model: out.model };
      sseWrite(res, Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] }));
      const msg = out.choices[0].message;
      const delta = {};
      if (msg.content) delta.content = msg.content;
      if (msg.tool_calls) delta.tool_calls = msg.tool_calls.map(function (tc, i) { return { index: i, id: tc.id, type: 'function', function: tc.function }; });
      sseWrite(res, Object.assign({}, base, { choices: [{ index: 0, delta: delta, finish_reason: null }] }));
      sseWrite(res, Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: out.choices[0].finish_reason }] }));
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
}

module.exports = { handle: handle, deriveKey: deriveKey, PERSONA: PERSONA, DEFAULT_MODEL: DEFAULT_MODEL };
