'use strict';
// Device pairing: phone par khula hua Sara (gate cookie) YA ek one-time pairing link 6-digit code
// dikhata hai; APK wahi code bhej kar apna device key leta hai. Device key stateless hai:
//   <id>.<HMAC(SARA_SECRET,'device|<id>')>  — server ko kuch store karne ki zarurat nahi,
//   isliye deploy/restart ke baad bhi chalta rehta hai. Revoke karna ho to sign string ka epoch badlo.

const crypto = require('crypto');

const CODE_TTL_MS = 5 * 60 * 1000;
const TRIES_PER_IP = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_CODES = 20;

const codes = new Map();   // code -> {exp, used, link}
const tries = new Map();   // ip -> {count, first}
let linkBurned = false;    // pairing link ek device pair hone ke baad band

function ipOf(req) {
  return String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || 'x').trim();
}
function allowed(ip) {
  const now = Date.now();
  const r = tries.get(ip);
  if (!r || now - r.first > WINDOW_MS) { tries.set(ip, { count: 1, first: now }); return true; }
  r.count++;
  return r.count <= TRIES_PER_IP;
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let body = '';
  req.on('data', function (c) { body += c; if (body.length > 2048) req.destroy(); });
  req.on('end', function () {
    if (!body.trim()) return cb(null, {});
    try { cb(null, JSON.parse(body)); } catch (e) { cb(new Error('invalid json')); }
  });
}
function sign(id, secret) {
  return crypto.createHmac('sha256', secret).update('device|' + id).digest('hex').slice(0, 40);
}

// code banao: gate cookie ho YA pairing token (one-time link)
function start(req, res, ctx) {
  if (ctx.pairBurned && ctx.pairBurned()) {
    return json(res, 410, { ok: false, error: 'Ye pairing link use ho gaya hai.' });
  }
  readBody(req, function (err, body) {
    if (err) return json(res, 400, { ok: false, error: err.message });
    const token = String((body && body.token) || req.headers['x-sara-pair'] || '').trim();
    const viaLink = !!(token && ctx.pairOk && ctx.pairOk(token));
    if (!viaLink && !ctx.gateOk(req)) {
      return json(res, 401, { ok: false, error: 'Pehle PIN se unlock karo, ya pairing link kholo.' });
    }
    const now = Date.now();
    codes.forEach(function (v, k) { if (v.exp < now) codes.delete(k); });
    if (codes.size >= MAX_CODES) return json(res, 429, { ok: false, error: 'Bahut zyada codes. Thodi der baad try karo.' });
    const code = String(crypto.randomInt(100000, 1000000));
    const exp = now + CODE_TTL_MS;
    codes.set(code, { exp: exp, used: false, link: viaLink });
    json(res, 200, { ok: true, code: code, expiresAt: new Date(exp).toISOString(), ttlSeconds: CODE_TTL_MS / 1000 });
  });
}

// APK code bhej kar device key leta hai
function complete(req, res, ctx) {
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST karo.' });
  const ip = ipOf(req);
  if (!allowed(ip)) return json(res, 429, { ok: false, error: 'Bahut zyada galat koshish. 15 minute baad try karo.' });
  readBody(req, function (err, body) {
    if (err) return json(res, 400, { ok: false, error: err.message });
    const code = String((body && body.code) || '').replace(/\D/g, '').slice(0, 6);
    const rec = codes.get(code);
    if (!rec || rec.used || rec.exp < Date.now()) return json(res, 401, { ok: false, error: 'Code galat ya expire ho gaya.' });
    rec.used = true;
    codes.delete(code);
    if (rec.link && ctx.onLinkUsed) ctx.onLinkUsed();
    const id = crypto.randomBytes(12).toString('hex');
    const key = id + '.' + sign(id, ctx.secret);
    json(res, 200, { ok: true, deviceKey: key, deviceId: id });
  });
}

// /v1/live-token par device key check
function verify(key, secret) {
  const s = String(key || '');
  const dot = s.indexOf('.');
  if (dot <= 0) return false;
  const id = s.slice(0, dot);
  const sig = s.slice(dot + 1);
  const want = sign(id, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function markLinkUsed() { linkBurned = true; }
function isLinkUsed() { return linkBurned; }

module.exports = { start: start, complete: complete, verify: verify, markLinkUsed: markLinkUsed, isLinkUsed: isLinkUsed };
