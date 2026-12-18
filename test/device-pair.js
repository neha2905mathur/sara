'use strict';
// Device pairing + live token flow test.
// node test/device-pair.js <baseUrl> <setupToken>
const crypto = require('crypto');
const WebSocket = require('ws');

const BASE = process.argv[2] || 'http://127.0.0.1:4070';
const SETUP = process.argv[3] || 'deadbeefdeadbeefdeadbeefdeadbeef';
const MASTER = crypto.createHmac('sha256', process.env.GEMINI_API_KEY || '').update('sara-openai|a0').digest('hex').slice(0, 40);

(async () => {
  const out = {};

  // 1) PIN setup -> cookies
  const salt = 'abcdefgh12345678';
  const verifier = crypto.pbkdf2Sync('123456', salt, 200000, 32, 'sha256').toString('hex');
  const r1 = await fetch(BASE + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: SETUP, salt, verifier }) });
  const setCookie = r1.headers.getSetCookie ? r1.headers.getSetCookie() : [];
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  out.setup = { status: r1.status, cookies: setCookie.length };

  // 2) gate cookie ke saath code
  const r2 = await fetch(BASE + '/api/device/pair/start', { method: 'POST', headers: { cookie } });
  const d2 = await r2.json();
  out.pairStart = { status: r2.status, hasCode: /^\d{6}$/.test(String(d2.code || '')), ttl: d2.ttlSeconds };
  const noCookie = await fetch(BASE + '/api/device/pair/start', { method: 'POST' });
  out.pairStartNoCookie = { status: noCookie.status };

  // 3) code -> device key
  const r3 = await fetch(BASE + '/v1/device/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d2.code }) });
  const d3 = await r3.json();
  out.pairComplete = { status: r3.status, ok: !!d3.ok, keyShape: String(d3.deviceKey || '').split('.').length === 2 };
  const again = await fetch(BASE + '/v1/device/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d2.code }) });
  out.codeSingleUse = { status: again.status };

  // 4) device key se token
  const r4 = await fetch(BASE + '/v1/live-token', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + d3.deviceKey }, body: '{}' });
  const d4 = await r4.json();
  out.mintWithDeviceKey = { status: r4.status, hasToken: !!d4.token, wsUrlConstrained: /Constrained/.test(String(d4.wsUrl || '')) };

  if (d4.token) {
    const ok = await new Promise((res) => {
      const ws = new WebSocket(d4.wsUrl + '?access_token=' + encodeURIComponent(d4.token));
      const t = setTimeout(() => { try { ws.terminate(); } catch (e) {} res({ ok: false, why: 'timeout' }); }, 15000);
      ws.on('open', () => ws.send(JSON.stringify({ setup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } })));
      ws.on('message', (raw) => {
        let m = null; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
        if (m.setupComplete) { clearTimeout(t); try { ws.close(); } catch (e) {} res({ ok: true }); }
        else if (m.error) { clearTimeout(t); try { ws.close(); } catch (e) {} res({ ok: false, error: m.error.message || m.error }); }
      });
      ws.on('close', (c, rr) => { clearTimeout(t); res({ ok: false, closed: c, reason: String(rr).slice(0, 80) }); });
      ws.on('error', (e) => { clearTimeout(t); res({ ok: false, err: e.message }); });
    });
    out.liveConnectWithDeviceKey = ok;
  }

  // 5) galat code + rate limit
  const bad = [];
  for (let i = 0; i < 6; i++) {
    const r = await fetch(BASE + '/v1/device/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '000000' }) });
    bad.push(r.status);
  }
  out.badCodeStatuses = bad;

  // 6) regression: master key se chat
  const r6 = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + MASTER }, body: JSON.stringify({ model: 'sara', messages: [{ role: 'user', content: 'ek shabd bolo' }] }) });
  out.chatWithMaster = { status: r6.status };

  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
