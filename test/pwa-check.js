'use strict';
// PWA check: manifest, service worker, installability.
// node test/pwa-check.js <baseUrl> [setupToken]
const WebSocket = require('ws');
const http = require('http');

const BASE = process.argv[2] || 'http://127.0.0.1:4040';
const TOKEN = process.argv[3] || '';
const CDP_PORT = Number(process.env.CDP_PORT || 9222);

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: CDP_PORT, path: path }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const targets = await httpJson('/json/list');
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 50 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method: method, params: params || {} })); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); }
  });
  await new Promise((r) => ws.on('open', r));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const out = {};
  await send('Page.navigate', { url: BASE + '/gate.html' });
  await new Promise((r) => setTimeout(r, 1500));

  if (TOKEN) {
    const expr = `(async () => {
      const salt = 'abcdefgh12345678';
      const enc = new TextEncoder().encode('123456');
      const km = await crypto.subtle.importKey('raw', enc, 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc2(salt), iterations: 200000, hash: 'SHA-256' }, km, 256);
      function enc2(s) { return new TextEncoder().encode(s); }
      const verifier = Array.prototype.map.call(new Uint8Array(bits), b => ('0' + b.toString(16)).slice(-2)).join('');
      const r = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: '${TOKEN}', salt: salt, verifier: verifier }) });
      return r.status + ' ' + (await r.text());
    })()`;
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    out.setup = r.result && r.result.value;
  }

  await send('Page.navigate', { url: BASE + '/' });
  await new Promise((r) => setTimeout(r, 4000));
  const path = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  out.path = path.result.value;

  const sw = await send('Runtime.evaluate', {
    expression: `(async () => { if (!('serviceWorker' in navigator)) return 'no-sw-api'; const r = await navigator.serviceWorker.getRegistration(); return r ? ('scope=' + r.scope + ' active=' + !!(r.active || r.installing || r.waiting)) : 'not-registered'; })()`,
    awaitPromise: true, returnByValue: true
  });
  out.serviceWorker = sw.result && sw.result.value;

  const man = await send('Page.getAppManifest');
  out.manifestUrl = man.url || '';
  out.manifestErrors = (man.errors || []).map((e) => e.message || e.critical || JSON.stringify(e));
  try { out.manifestName = JSON.parse(man.data || '{}').name; } catch (e) { out.manifestName = null; }

  const inst = await send('Page.getInstallabilityErrors');
  out.installabilityErrors = (inst.installabilityErrors || []).map((e) => e.errorId + (e.errorArguments ? ' ' + JSON.stringify(e.errorArguments) : ''));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot && shot.data) require('fs').writeFileSync('/downloads/sara-pwa-check.png', Buffer.from(shot.data, 'base64'));
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
