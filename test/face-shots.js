'use strict';
// Avatar ke teen state ke screenshots: idle, listening, speaking.
// node test/face-shots.js <baseUrl> <setupToken> <outPrefix>
const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');

const BASE = process.argv[2];
const TOKEN = process.argv[3];
const OUT = process.argv[4] || '/downloads/sara-face';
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
  const errors = [];
  const send = (m, p) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value || a.description).join(' '));
  });
  await new Promise((r) => ws.on('open', r));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    if (s && s.data) fs.writeFileSync(OUT + '-' + name + '.png', Buffer.from(s.data, 'base64'));
  };
  const ev = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  await send('Page.navigate', { url: BASE + '/gate.html' });
  await wait(1200);
  const setup = await ev(`(async () => {
    const salt='abcdefgh12345678';
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode('123456'), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({name:'PBKDF2', salt:new TextEncoder().encode(salt), iterations:200000, hash:'SHA-256'}, km, 256);
    const verifier = Array.prototype.map.call(new Uint8Array(bits), b => ('0'+b.toString(16)).slice(-2)).join('');
    const r = await fetch('/api/setup', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({token:'${TOKEN}', salt:salt, verifier:verifier})});
    return r.status;
  })()`);

  await send('Page.navigate', { url: BASE + '/' });
  await wait(3500);
  const info = await ev(`(() => {
    const w = document.getElementById('avatar');
    const img = w && w.querySelector('img');
    return JSON.stringify({ cls: w && w.className, imgLoaded: !!(img && img.complete && img.naturalWidth), natural: img && img.naturalWidth, has3d: !!window.SaraAvatar3D });
  })()`);
  await shot('idle');

  await ev(`window.SaraAvatar.setListening(true); 'ok'`);
  await wait(1400);
  await shot('listening');

  await ev(`window.SaraAvatar.setListening(false); window.SaraAvatar.setSpeaking(true); window.__t=0;
    window.__iv = setInterval(function(){ window.__t += 0.08; window.SaraAvatar.setAmplitude(0.5 + 0.45*Math.abs(Math.sin(window.__t*2.4))); }, 60); 'ok'`);
  await wait(1400);
  await shot('speaking');
  const state = await ev(`JSON.stringify({ amp: window.SaraAvatar._state.amp, speaking: window.SaraAvatar._state.speaking, cls: document.getElementById('avatar').className })`);

  console.log(JSON.stringify({ setupStatus: setup.result && setup.result.value, page: JSON.parse(info.result.value), speakingState: JSON.parse(state.result.value), errors: errors.slice(0, 5) }, null, 1));
  process.exit(0);
})();
