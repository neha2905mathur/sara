'use strict';
// Drive headless Chrome over CDP: navigate, wait real seconds, read state, screenshot.
// node test/cdp.js <url> <waitMs> <screenshotPath>
const WebSocket = require('ws');

function httpJson(path) {
  return new Promise((resolve, reject) => {
    require('http').get({ host: '127.0.0.1', port: 9222, path: path }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const url = process.argv[2];
  const waitMs = Number(process.argv[3] || 6000);
  const shotPath = process.argv[4] || '';
  const vw = Number(process.argv[5] || 390);
  const vh = Number(process.argv[6] || 844);
  const dsf = Number(process.argv[7] || 2);
  const targets = await httpJson('/json/list');
  const page = targets.find((t) => t.type === 'page');
  if (!page) { console.error('no page target'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 50 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const logs = [];
  const errors = [];
  function send(method, params) {
    return new Promise((resolve) => {
      const myId = ++id;
      pending.set(myId, resolve);
      ws.send(JSON.stringify({ id: myId, method: method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push((m.params.args || []).map((a) => a.value !== undefined ? a.value : a.description).join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push(m.params.entry.text);
    }
  });
  await new Promise((r) => ws.on('open', r));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: dsf, mobile: dsf >= 2 });
  await send('Page.navigate', { url: url });
  await new Promise((r) => setTimeout(r, waitMs));
  const state = await send('Runtime.evaluate', {
    expression: `(() => {
      const b = [...document.querySelectorAll('.bubble')].map(x => ({ who: x.querySelector('.who').textContent, text: x.querySelector('.txt').textContent }));
      const mouth = document.getElementById('mouth');
      const lid = document.getElementById('lidL');
      return JSON.stringify({
        status: (document.getElementById('status')||{}).textContent,
        timer: (document.getElementById('timer')||{}).textContent,
        bubbles: b,
        mood: (document.getElementById('mood')||{}).textContent,
        mouthD: mouth ? mouth.getAttribute('d') : null,
        lidTransform: lid ? lid.getAttribute('transform') : null,
        micOn: !!(document.getElementById('micBtn')||{}).classList && document.getElementById('micBtn').classList.contains('on'),
        avatar3d: window.SaraAvatar3D ? window.SaraAvatar3D._debug() : null,
        stats: window.SaraStats || null
      });
    })()`,
    returnByValue: true
  });
  // jab Sara bol rahi ho tab screenshot lo (muh khula ho)
  if (process.env.SHOT_WHEN_SPEAKING === '1') {
    for (let i = 0; i < 80; i++) {
      const j = await send('Runtime.evaluate', { expression: 'window.SaraAvatar3D ? window.SaraAvatar3D._debug().jaw : 0', returnByValue: true });
      const v = j && j.result ? Number(j.result.value) : 0;
      if (v > 0.12) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  let out = {};
  try { out = JSON.parse(state.result.value); } catch (e) { out = { evalError: state }; }
  if (shotPath) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    require('fs').writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  }
  console.log(JSON.stringify(Object.assign(out, { console: logs.slice(-12), errors: errors.slice(-8), shot: shotPath }), null, 2));
  process.exit(0);
})();
