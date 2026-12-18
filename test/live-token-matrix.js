'use strict';
// Matrix: control (normal key) + ephemeral token variants on Live WS.
const crypto = require('crypto');
const WebSocket = require('ws');
const API_KEY = process.env.GEMINI_API_KEY;
const HOST = 'wss://generativelanguage.googleapis.com';
const PATHS = {
  v1beta: '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
  v1alpha: '/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent'
};

function connect(url, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: headers || {} });
    const t = setTimeout(() => { try { ws.terminate(); } catch (e) {} resolve({ ok: false, why: 'timeout' }); }, 15000);
    ws.on('open', () => ws.send(JSON.stringify({ setup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } })));
    ws.on('message', (raw) => {
      let m = null; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.setupComplete) { clearTimeout(t); try { ws.close(); } catch (e) {} resolve({ ok: true }); }
      else if (m.error) { clearTimeout(t); try { ws.close(); } catch (e) {} resolve({ ok: false, error: m.error.message || m.error }); }
    });
    ws.on('close', (c, r) => { clearTimeout(t); resolve({ ok: false, closed: c, reason: String(r).slice(0, 100) }); });
    ws.on('error', (e) => { clearTimeout(t); resolve({ ok: false, err: e.message }); });
  });
}

async function mint() {
  const exp = new Date(Date.now() + 20 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nse = new Date(Date.now() + 2 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
    body: JSON.stringify({ uses: 1, expireTime: exp, newSessionExpireTime: nse })
  });
  return r.json();
}

(async () => {
  const out = {};
  out.control_key_v1beta = await connect(HOST + PATHS.v1beta + '?key=' + encodeURIComponent(API_KEY));
  const t1 = await mint();
  out.token_v1beta_access = await connect(HOST + PATHS.v1beta + '?access_token=' + encodeURIComponent(t1.name));
  const t2 = await mint();
  out.token_v1beta_key = await connect(HOST + PATHS.v1beta + '?key=' + encodeURIComponent(t2.name));
  const t3 = await mint();
  out.token_v1alpha_access = await connect(HOST + PATHS.v1alpha + '?access_token=' + encodeURIComponent(t3.name));
  const t4 = await mint();
  out.token_v1beta_header = await connect(HOST + PATHS.v1beta, { Authorization: 'Token ' + t4.name });
  const t5 = await mint();
  out.token_suffix_only = await connect(HOST + PATHS.v1beta + '?access_token=' + encodeURIComponent(String(t5.name).split('/').pop()));
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
