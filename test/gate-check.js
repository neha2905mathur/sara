'use strict';
// PIN gate + app end-to-end: gate page -> PIN -> app -> session -> screenshot
// node test/gate-check.js <pin> <shotPath>
const WebSocket = require('ws');
const fs = require('fs');

const PIN = process.argv[2];
const SHOT = process.argv[3] || '';

function httpJson(path) {
  return new Promise((resolve, reject) => {
    require('http').get({ host: '127.0.0.1', port: 9222, path }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const targets = await httpJson('/json/list');
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 50 * 1024 * 1024 });
  let id = 0; const pending = new Map(); const errors = [];
  function send(method, params) {
    return new Promise((resolve) => { const myId = ++id; pending.set(myId, resolve); ws.send(JSON.stringify({ id: myId, method, params: params || {} })); });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  });
  await new Promise((r) => ws.on('open', r));
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const out = {};
  await send('Page.navigate', { url: 'https://sara-ai.hostless.app/' });
  await new Promise((r) => setTimeout(r, 3500));
  let loc = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  out.gateRedirectedTo = loc.result.value;

  // gate page: PIN daalo aur submit karo
  await send('Runtime.evaluate', { expression: `(() => { const i = document.getElementById('pin'); if (!i) return 'no-input'; i.value = '${PIN}'; document.getElementById('go').click(); return 'clicked'; })()`, returnByValue: true });
  await new Promise((r) => setTimeout(r, 4000));
  loc = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  out.afterPin = loc.result.value;

  // app load + autostart session (test hook)
  await send('Page.navigate', { url: 'https://sara-ai.hostless.app/?autostart=1' });
  await new Promise((r) => setTimeout(r, 12000));
  const st = await send('Runtime.evaluate', {
    expression: `(() => JSON.stringify({
      status: (document.getElementById('status')||{}).textContent,
      stats: window.SaraStats || null,
      avatar: window.SaraAvatar3D ? window.SaraAvatar3D._debug() : null,
      bubbles: [...document.querySelectorAll('.bubble')].slice(-2).map(b => b.querySelector('.txt').textContent),
      privacy: !!document.querySelector('.privacy-line'),
      privacyText: (document.querySelector('.privacy-line')||{}).textContent,
      notesNote: (document.querySelector('#teachPanel .panel-note')||{}).textContent,
      warn: !!document.querySelector('.panel-note.warn')
    }))()`, returnByValue: true
  });
  try { out.app = JSON.parse(st.result.value); } catch (e) { out.app = st; }

  if (SHOT) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));
  }
  out.errors = errors.slice(-5);
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
