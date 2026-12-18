'use strict';
// Pairing link flow: token -> code -> device key -> live token -> Live WS setupComplete.
// node test/pair-link.js <baseUrl> <pairToken>
const crypto = require('crypto');
const WebSocket = require('ws');

const BASE = process.argv[2] || 'http://127.0.0.1:4080';
const TOKEN = process.argv[3];

(async () => {
  const out = {};

  const bad = await fetch(BASE + '/api/device/pair/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'wrongtoken' }) });
  out.wrongToken = { status: bad.status };

  const none = await fetch(BASE + '/api/device/pair/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  out.noAuth = { status: none.status };

  const r = await fetch(BASE + '/api/device/pair/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN }) });
  const d = await r.json();
  out.code = { status: r.status, sixDigits: /^\d{6}$/.test(String(d.code || '')), ttlSeconds: d.ttlSeconds };

  const page = await fetch(BASE + '/pair.html?t=' + TOKEN);
  out.page = { status: page.status, hasInstruction: /Sara app me daalo/.test(await page.text()) };

  if (!d.code) { console.log(JSON.stringify(out, null, 1)); process.exit(1); }

  const p = await fetch(BASE + '/v1/device/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d.code }) });
  const pd = await p.json();
  out.paired = { status: p.status, ok: !!pd.ok };

  const after = await fetch(BASE + '/api/device/pair/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN }) });
  out.linkAfterPairing = { status: after.status };

  if (pd.deviceKey) {
    const t = await fetch(BASE + '/v1/live-token', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pd.deviceKey }, body: '{}' });
    const td = await t.json();
    out.mint = { status: t.status, constrained: /Constrained/.test(String(td.wsUrl || '')) };
    if (td.token) {
      out.liveConnect = await new Promise((res) => {
        const ws = new WebSocket(td.wsUrl + '?access_token=' + encodeURIComponent(td.token));
        const to = setTimeout(() => { try { ws.terminate(); } catch (e) {} res({ ok: false, why: 'timeout' }); }, 15000);
        ws.on('open', () => ws.send(JSON.stringify({ setup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } })));
        ws.on('message', (raw) => {
          let m = null; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
          if (m.setupComplete) { clearTimeout(to); try { ws.close(); } catch (e) {} res({ ok: true }); }
          else if (m.error) { clearTimeout(to); try { ws.close(); } catch (e) {} res({ ok: false, error: m.error.message || m.error }); }
        });
        ws.on('close', (c, rr) => { clearTimeout(to); res({ ok: false, closed: c, reason: String(rr).slice(0, 80) }); });
        ws.on('error', (e) => { clearTimeout(to); res({ ok: false, err: e.message }); });
      });
    }
  }

  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
