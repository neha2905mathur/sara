'use strict';
// Setup page ka browser test: node test/setup-ui.js <baseUrl> <token> <pin> <shot>
const WebSocket = require('ws');
const fs = require('fs');
const BASE = process.argv[2], TOKEN = process.argv[3], PIN = process.argv[4], SHOT = process.argv[5] || '';
function httpJson(path) {
  return new Promise((resolve, reject) => {
    require('http').get({ host: '127.0.0.1', port: 9222, path }, (res) => {
      let d = ''; res.on('data', (c) => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
(async () => {
  const t = await httpJson('/json/list');
  const page = t.find((x) => x.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 50 * 1024 * 1024 });
  let id = 0; const pending = new Map(); const errs = [];
  const send = (m, p) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.text);
  });
  await new Promise((r) => ws.on('open', r));
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const out = {};
  await send('Page.navigate', { url: BASE + '/setup.html?t=' + encodeURIComponent(TOKEN) });
  await new Promise((r) => setTimeout(r, 2500));
  const before = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  out.startPath = before.result.value;
  await send('Runtime.evaluate', { expression: `(() => { document.getElementById('pin1').value='${PIN}'; document.getElementById('pin2').value='${PIN}'; document.getElementById('go').click(); return 'clicked'; })()`, returnByValue: true });
  await new Promise((r) => setTimeout(r, 5000));
  const after = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  out.afterSetupPath = after.result.value;
  const st = await send('Runtime.evaluate', { expression: `(() => JSON.stringify({ status: (document.getElementById('status')||{}).textContent, err: (document.getElementById('err')||{}).textContent }))()`, returnByValue: true });
  out.state = JSON.parse(st.result.value);
  if (SHOT) { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOT, Buffer.from(s.data, 'base64')); }
  out.errors = errs.slice(-4);
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
