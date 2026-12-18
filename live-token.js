'use strict';
// POST/GET /v1/live-token — Gemini Live ke liye chhota (ephemeral) auth token deta hai.
// Isse APK/desktop client me long-lived GEMINI key daalne ki zarurat nahi padti.
// Auth: wahi Bearer key jo /v1/chat/completions par hai (GEMINI_API_KEY se derive hoti hai).
// Docs: https://ai.google.dev/gemini-api/docs/ephemeral-tokens  (POST /v1beta/auth_tokens)

const crypto = require('crypto');
const https = require('https');
const devicePair = require('./device-pair');

const GEMINI_HOST = 'generativelanguage.googleapis.com';
const DEFAULT_MODEL = 'gemini-4-live';
// Ephemeral token ke saath sirf CONSTRAINED endpoint chalta hai; normal BidiGenerateContent par
// connection 1008 "Permission denied on the service" se band ho jata hai (test kiya 2026-12-18).
const LIVE_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const MAX_USES = 3;
const MAX_EXPIRE_S = 60 * 60;          // 1 ghanta
const DEFAULT_EXPIRE_S = 30 * 60;      // 30 min (Gemini default)
const DEFAULT_NEW_SESSION_S = 60;      // 1 min

const hits = { min: new Map(), day: { count: 0, start: Date.now() } };
function allowed() {
  const now = Date.now();
  const k = Math.floor(now / 60000);
  const cur = hits.min.get(k) || 0;
  if (cur >= 20) return false;
  hits.min.set(k, cur + 1);
  if (hits.min.size > 240) hits.min.clear();
  if (now - hits.day.start > 24 * 3600 * 1000) hits.day = { count: 0, start: now };
  if (hits.day.count >= 300) return false;
  hits.day.count++;
  return true;
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, cb) {
  let body = '';
  let done = false;
  req.on('data', function (c) {
    body += c;
    if (body.length > 64 * 1024 && !done) { done = true; req.destroy(); cb(new Error('body too large')); }
  });
  req.on('end', function () {
    if (done) return;
    if (!body.trim()) return cb(null, {});
    try { cb(null, JSON.parse(body)); } catch (e) { cb(new Error('invalid json')); }
  });
}

function authOk(req, apiKey, deriveKey, secret) {
  const got = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
  if (!got) return false;
  // 1) device key (APK ke liye) — stateless HMAC, koi storage nahi
  if (secret && devicePair.verify(got, secret)) return true;
  // 2) master key (server-to-server / purane clients)
  const want = deriveKey(apiKey);
  if (!want) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function iso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'); }

function mint(apiKey, payload, cb) {
  const data = Buffer.from(JSON.stringify(payload));
  const req = https.request({
    host: GEMINI_HOST,
    path: '/v1beta/auth_tokens',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'x-goog-api-key': apiKey },
    timeout: 30000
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

function handle(req, res, ctx) {
  const apiKey = ctx.apiKey || '';
  if (!apiKey) return json(res, 503, { error: { message: 'Server pe GEMINI_API_KEY set nahi hai.', type: 'server_error' } });
  if (!authOk(req, apiKey, ctx.deriveKey, ctx.secret)) return json(res, 401, { error: { message: 'Galat ya missing API key.', type: 'authentication_error' } });
  if (req.method !== 'POST' && req.method !== 'GET') return json(res, 405, { error: { message: 'POST karo.', type: 'invalid_request_error' } });
  if (!allowed()) return json(res, 429, { error: { message: 'Bahut zyada token requests. Thodi der baad try karo.', type: 'rate_limit_error' } });

  readBody(req, function (err, body) {
    if (err) return json(res, 400, { error: { message: err.message, type: 'invalid_request_error' } });
    body = body || {};
    const model = String(body.model || DEFAULT_MODEL).replace(/^models\//, '');
    const uses = Math.max(1, Math.min(MAX_USES, Number(body.uses) || 1));
    const expireS = Math.max(60, Math.min(MAX_EXPIRE_S, Number(body.expire_seconds) || DEFAULT_EXPIRE_S));
    const newSessionS = Math.max(10, Math.min(300, Number(body.new_session_seconds) || DEFAULT_NEW_SESSION_S));
    const now = Date.now();

    const payload = {
      uses: uses,
      expireTime: iso(now + expireS * 1000),
      newSessionExpireTime: iso(now + newSessionS * 1000)
    };
    // Optional: setup token ke andar hi fix kar do (system instruction server par hi rahe)
    if (body.lock === true) {
      const modalities = Array.isArray(body.response_modalities) && body.response_modalities.length
        ? body.response_modalities.map(function (m) { return String(m).toUpperCase(); })
        : ['AUDIO'];
      const setup = { model: 'models/' + model, generationConfig: { responseModalities: modalities } };
      if (typeof body.system_instruction === 'string' && body.system_instruction.trim()) {
        setup.systemInstruction = { parts: [{ text: body.system_instruction.slice(0, 8000) }] };
      }
      payload.bidiGenerateContentSetup = setup;
    }

    mint(apiKey, payload, function (e, tok) {
      if (e) return json(res, 502, { error: { message: 'Gemini: ' + e.message, type: 'server_error' } });
      json(res, 200, {
        token: tok.name,
        model: model,
        expiresAt: tok.expireTime || payload.expireTime,
        newSessionExpiresAt: tok.newSessionExpireTime || payload.newSessionExpireTime,
        uses: uses,
        locked: body.lock === true,
        // client isi tarah connect karta hai
        wsUrl: LIVE_WS,
        note: 'BidiGenerateContentConstrained par hi connect karo; token access_token query param me do.',
        authParam: 'access_token',
        authHeader: 'Authorization: Token ' + tok.name,
        apiVersion: 'v1beta'
      });
    });
  });
}

module.exports = { handle: handle };
