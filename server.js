'use strict';
// Sara - real-time voice companion. Node server: static files + Gemini Live WebSocket proxy.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 10000);
const API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const API_VERSION = (process.env.GEMINI_API_VERSION || 'v1beta').trim();
const DEFAULT_MODEL = (process.env.GEMINI_MODEL || 'gemini-4-live').trim();
const UPSTREAM_HOST = 'generativelanguage.googleapis.com';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MOCK_MODE = (process.env.SARA_MOCK || '').toLowerCase();   // '' = real, '1' = sine mock, 'pcm' = recorded reply mock
const MOCK = MOCK_MODE === '1' || MOCK_MODE === 'pcm';
const PIN = (process.env.SARA_PIN || '').trim();   // 4-digit code; khaali = gate band
const GATE_COOKIE = 'sara_gate';
const GATE_MAX_AGE = 60 * 60 * 24 * 30;           // 30 din
function gateToken() {
  return crypto.createHmac('sha256', PIN + '|sara-gate-v1').update('ok').digest('hex').slice(0, 32);
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers && req.headers.cookie;
  if (!raw) return out;
  raw.split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function gateOk(req) {
  if (!PIN) return true;
  return parseCookies(req)[GATE_COOKIE] === gateToken();
}
const unlockTries = new Map();   // ip -> {count, first}
function unlockAllowed(ip) {
  const now = Date.now();
  const rec = unlockTries.get(ip);
  if (!rec || now - rec.first > 10 * 60 * 1000) { unlockTries.set(ip, { count: 1, first: now }); return true; }
  rec.count++;
  return rec.count <= 8;
}

const BUILD_ID = String(Date.now());   // har deploy/restart pe naya -> phone purana cache nahi dikhayega
const MAX_SESSION_MS = 9.5 * 60 * 1000; // Live audio session ~15 min; WebSocket connection ~10 min

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.ico': 'image/x-icon'
};

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function handleRequest(req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { return send(res, 400, 'bad request'); }
  if (url.pathname === '/healthz') {
    return send(res, 200, JSON.stringify({ ok: true, hasKey: !!API_KEY, model: DEFAULT_MODEL, mock: MOCK, gate: !!PIN }), 'application/json');
  }
  if (url.pathname === '/api/config') {
    return send(res, 200, JSON.stringify({
      hasServerKey: !!API_KEY,
      build: BUILD_ID,
      model: DEFAULT_MODEL,
      apiVersion: API_VERSION,
      voices: ['Sulafat', 'Aoede', 'Kore', 'Puck', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Zephyr']
    }), 'application/json');
  }
  if (url.pathname === '/api/unlock') {
    if (req.method !== 'POST') return send(res, 405, 'method not allowed');
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'x';
    if (!unlockAllowed(ip)) return send(res, 429, JSON.stringify({ ok: false, error: 'Bahut zyada koshish. 10 minute baad try karo.' }), 'application/json');
    let body = '';
    req.on('data', function (c) { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', function () {
      let pin = '';
      try { pin = String(JSON.parse(body || '{}').pin || '').trim(); } catch (e) {}
      if (!PIN) return send(res, 200, JSON.stringify({ ok: true, gate: false }), 'application/json');
      if (pin && pin === PIN) {
        const cookie = GATE_COOKIE + '=' + gateToken() + '; Path=/; Max-Age=' + GATE_MAX_AGE + '; HttpOnly; SameSite=Lax' + (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': cookie, 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true }));
      }
      return send(res, 401, JSON.stringify({ ok: false, error: 'PIN galat hai.' }), 'application/json');
    });
    return;
  }
  let p = url.pathname;
  try { p = decodeURIComponent(p); } catch (e) { return send(res, 400, 'bad request'); }
  if (p === '/' || p === '') p = '/index.html';
  if ((p === '/index.html' || p === '/preview.html') && !gateOk(req)) {
    res.writeHead(302, { Location: '/gate.html', 'Cache-Control': 'no-store' });
    return res.end();
  }
  const rel = path.normalize(p).replace(/^([.]{2}[/\\])+/, '').replace(/^[/\\]+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'not found');
    const ext = path.extname(file).toLowerCase();
    // HTML/JS/CSS/manifest: hamesha revalidate. Model + vendor libs: 1 din (URL me ?v= hota hai).
    const longCache = ext === '.glb' || ext === '.bin' || file.includes(path.sep + 'vendor' + path.sep) || ext === '.png' || ext === '.svg';
    const cache = longCache ? 'public, max-age=86400' : 'no-store, must-revalidate';
    if (ext === '.html') data = Buffer.from(data.toString('utf8').replace(/__BUILD__/g, BUILD_ID));
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  });
}

function mockSine(ms, freq, rate) {
  const n = Math.floor(rate * ms / 1000);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.sin(2 * Math.PI * freq * i / rate) * 0.22 * (1 - i / n);
    buf.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return buf.toString('base64');
}

let MOCK_PCM = null;
try {
  const p = path.join(__dirname, 'test', 'reply.pcm');
  if (fs.existsSync(p)) MOCK_PCM = fs.readFileSync(p);
} catch (e) { MOCK_PCM = null; }

function handleMockPcm(client) {
  let replied = false;
  client.send(JSON.stringify({ setupComplete: {} }));
  client.on('message', (data) => {
    let msg = null;
    try { msg = JSON.parse(data.toString()); } catch (e) { return; }
    if (replied) return;
    const isAudio = !!(msg.realtimeInput && msg.realtimeInput.audio);
    const isText = !!(msg.clientContent);
    if (!isAudio && !isText) return;
    replied = true;
    const pcm = MOCK_PCM;
    const CH = 4800;                      // 200ms @24kHz
    const total = Math.floor(pcm.length / 2);
    let offset = 0, sentChunks = 0;
    const text = 'Haan Anshul, main sun rahi hoon. Aaj kaisa din tha?';
    client.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'Haan Anshul, batao na.' } } }));
    function next() {
      if (client.readyState !== WebSocket.OPEN) return;
      if (offset >= total) {
        client.send(JSON.stringify({ serverContent: { turnComplete: true } }));
        return;
      }
      const n = Math.min(CH, total - offset);
      const b64 = pcm.subarray(offset * 2, (offset + n) * 2).toString('base64');
      offset += n;
      const sc = { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: b64 } }] } };
      if (offset - n === 0) sc.outputTranscription = { text: text };
      client.send(JSON.stringify({ serverContent: sc }));

      sentChunks++;
      // network: normally real-time se thoda tez, par har 5th chunk ke baad 450ms ka hiccup
      const delay = (sentChunks % 4 === 0) ? 300 : (110 + Math.random() * 60);
      setTimeout(next, delay);
    }
    setTimeout(next, 120);
  });
}

function handleMock(client) {
  let replied = false;
  client.send(JSON.stringify({ setupComplete: {} }));
  client.on('message', (data) => {
    let msg = null;
    try { msg = JSON.parse(data.toString()); } catch (e) { return; }
    if (replied) return;
    const isAudio = !!(msg.realtimeInput && msg.realtimeInput.audio);
    const isText = !!(msg.clientContent);
    if (!isAudio && !isText) return;
    replied = true;
    client.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'Haan Anshul, batao na.' } } }));
    const text = 'Haan Anshul, main sun rahi hoon. Aaj kaisa din tha?';
    const pieces = [text.slice(0, 16), text.slice(16, 34), text.slice(34)];
    let i = 0;
    const tick = setInterval(() => {
      if (client.readyState !== WebSocket.OPEN || i >= 3) { clearInterval(tick); return; }
      client.send(JSON.stringify({
        serverContent: {
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: mockSine(180, 220 + i * 40, 24000) } }] },
          outputTranscription: { text: pieces[i] }
        }
      }));
      i++;
      if (i === 3) {
        setTimeout(() => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ serverContent: { turnComplete: true } }));
          }
        }, 250);
        clearInterval(tick);
      }
    }, 220);
  });
}

function onConnection(client) {
  if (MOCK_MODE === 'pcm') { if (MOCK_PCM) handleMockPcm(client); else handleMock(client); return; }
  if (MOCK_MODE === '1') { handleMock(client); return; }
  if (!API_KEY) {
    try { client.send(JSON.stringify({ saraError: 'Server pe GEMINI_API_KEY set nahi hai.' })); } catch (e) {}
    client.close();
    return;
  }
  const upstreamUrl = 'wss://' + UPSTREAM_HOST + '/ws/google.ai.generativelanguage.' + API_VERSION +
    '.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(API_KEY);
  const upstream = new WebSocket(upstreamUrl, { perMessageDeflate: false });
  let closed = false;

  const hardStop = setTimeout(() => {
    try { client.send(JSON.stringify({ saraError: 'Session ki limit aa gayi. Mic dobara dabao, nayi baat-cheet shuru hogi.' })); } catch (e) {}
    try { client.close(1000, 'session limit'); } catch (e) {}
    try { upstream.close(); } catch (e) {}
  }, MAX_SESSION_MS);

  const closeAll = () => {
    if (closed) return;
    closed = true;
    clearTimeout(hardStop);
    try { if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.close(); } catch (e) {}
    try { if (client.readyState === WebSocket.OPEN) client.close(); } catch (e) {}
  };

  client.on('message', (data, isBinary) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
  });
  upstream.on('message', (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
  });
  upstream.on('open', () => {
    try { client.send(JSON.stringify({ saraInfo: 'upstream connected' })); } catch (e) {}
  });
  upstream.on('close', (code, reason) => {
    const r = reason ? reason.toString().slice(0, 400) : '';
    try {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ saraError: 'Gemini session band ho gaya.', code: code, reason: r }));
      }
    } catch (e) {}
    closeAll();
  });
  upstream.on('error', (err) => {
    try {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ saraError: 'Gemini se connect nahi ho paya: ' + (err && err.message ? err.message : 'unknown') }));
      }
    } catch (e) {}
    closeAll();
  });
  client.on('close', closeAll);
  client.on('error', closeAll);

  const ping = setInterval(() => {
    try { if (client.readyState === WebSocket.OPEN) client.ping(); } catch (e) {}
    try { if (upstream.readyState === WebSocket.OPEN) upstream.ping(); } catch (e) {}
  }, 25000);
  client.on('close', () => clearInterval(ping));
}

function createServer() {
  const srv = http.createServer(handleRequest);
  const wss = new WebSocketServer({ server: srv, path: '/live', maxPayload: 8 * 1024 * 1024 });
  wss.on('connection', function (client, req) {
    if (!gateOk(req)) {
      try { client.send(JSON.stringify({ saraError: 'Pehle PIN se unlock karo.' })); } catch (e) {}
      try { client.close(1008, 'locked'); } catch (e) {}
      return;
    }
    onConnection(client);
  });
  return srv;
}

function start(port) {
  const srv = createServer();
  srv.on('error', (e) => console.log('listen error on ' + port + ': ' + e.message));
  srv.listen(port, '0.0.0.0', () => {
    console.log('Sara listening on 0.0.0.0:' + port + ' | key set: ' + !!API_KEY + ' | model: ' + DEFAULT_MODEL + ' | api: ' + API_VERSION + ' | mock: ' + MOCK);
  });
  return srv;
}

start(PORT);
if (PORT !== 10000) start(10000);
