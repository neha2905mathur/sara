'use strict';
// Variants: ephemeral token ko Live WS par kaise bhejein.
const crypto = require('crypto');
const WebSocket = require('ws');

const BASE = process.argv[2] || 'http://127.0.0.1:4060';
const KEY = crypto.createHmac('sha256', process.env.GEMINI_API_KEY).update('sara-openai|a0').digest('hex').slice(0, 40);
const HOSTPATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

async function mint(extra) {
  const r = await fetch(BASE + '/v1/live-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify(Object.assign({ model: 'gemini-4-live', expire_seconds: 300 }, extra || {}))
  });
  return r.json();
}

function tryConnect(url, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: headers || {} });
    const t = setTimeout(() => { try { ws.terminate(); } catch (e) {} resolve({ ok: false, why: 'timeout' }); }, 15000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ setup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } }));
    });
    ws.on('message', (raw) => {
      let m = null; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.setupComplete) { clearTimeout(t); try { ws.close(); } catch (e) {} resolve({ ok: true }); }
      else if (m.error) { clearTimeout(t); try { ws.close(); } catch (e) {} resolve({ ok: false, error: m.error }); }
    });
    ws.on('close', (c, r) => { clearTimeout(t); resolve({ ok: false, closed: c, reason: String(r).slice(0, 120) }); });
    ws.on('error', (e) => { clearTimeout(t); resolve({ ok: false, err: e.message }); });
  });
}

(async () => {
  const tok = await mint({});
  const name = tok.token;
  const out = { tokenShape: String(name).slice(0, 14) + '…', len: String(name).length };
  out.rawQuery = await tryConnect('wss://generativelanguage.googleapis.com' + HOSTPATH + '?access_token=' + name);
  const tok2 = await mint({});
  out.headerToken = await tryConnect('wss://generativelanguage.googleapis.com' + HOSTPATH, { Authorization: 'Token ' + tok2.token });
  const tok3 = await mint({ lock: true });
  out.lockedRawQuery = await tryConnect('wss://generativelanguage.googleapis.com' + HOSTPATH + '?access_token=' + tok3.token);
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
