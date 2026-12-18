'use strict';
// Test: /v1/live-token se token lo, phir usi token se Live WS connect karke setupComplete dekho.
// node test/live-token.js <baseUrl>   (GEMINI_API_KEY env me)
const crypto = require('crypto');
const WebSocket = require('ws');

const BASE = process.argv[2] || 'http://127.0.0.1:4060';
const KEY = crypto.createHmac('sha256', process.env.GEMINI_API_KEY).update('sara-openai|a0').digest('hex').slice(0, 40);
const WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

(async () => {
  const out = {};

  const noauth = await fetch(BASE + '/v1/live-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  out.noauth = { status: noauth.status, body: (await noauth.text()).slice(0, 160) };

  const r = await fetch(BASE + '/v1/live-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ model: 'gemini-4-live', uses: 1, expire_seconds: 300, new_session_seconds: 60 })
  });
  const tok = await r.json();
  out.mint = { status: r.status, keys: Object.keys(tok), model: tok.model, uses: tok.uses, expiresAt: tok.expiresAt, newSessionExpiresAt: tok.newSessionExpiresAt, tokenPrefix: String(tok.token || '').slice(0, 12) };
  if (r.status !== 200) { out.mint.body = tok; console.log(JSON.stringify(out, null, 1)); process.exit(1); }

  // token ko as API key use karo: access_token query param
  const ws = new WebSocket((tok.wsUrl || WS) + '?access_token=' + encodeURIComponent(tok.token));
  const result = await new Promise((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, why: 'timeout' }), 20000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ setup: { model: 'models/' + (tok.model || 'gemini-4-live'), generationConfig: { responseModalities: ['AUDIO'] } } }));
    });
    ws.on('message', (raw) => {
      let m = null;
      try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.setupComplete) { clearTimeout(t); resolve({ ok: true, setupComplete: true }); }
      else if (m.error || m.saraError) { clearTimeout(t); resolve({ ok: false, error: m.error || m.saraError }); }
    });
    ws.on('close', (code, reason) => { clearTimeout(t); resolve({ ok: false, closed: code, reason: String(reason).slice(0, 200) }); });
    ws.on('error', (e) => { clearTimeout(t); resolve({ ok: false, error: e.message }); });
  });
  try { ws.close(); } catch (e) {}
  out.liveConnect = result;
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
