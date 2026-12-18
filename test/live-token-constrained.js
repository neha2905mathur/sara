'use strict';
// Constrained endpoint test: ephemeral token ke saath BidiGenerateContentConstrained.
const WebSocket = require('ws');
const KEY = process.env.GEMINI_API_KEY;
const C = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
function iso(ms) { return new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, 'Z'); }
async function mint(extra) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify(Object.assign({ uses: 1, expireTime: iso(20 * 60 * 1000), newSessionExpireTime: iso(2 * 60 * 1000) }, extra || {}))
  });
  return r.json();
}
function conn(tok, sendSetup) {
  return new Promise((res) => {
    const ws = new WebSocket(C + '?access_token=' + encodeURIComponent(tok));
    const t = setTimeout(() => { try { ws.terminate(); } catch (e) {} res({ ok: false, why: 'timeout' }); }, 15000);
    ws.on('open', () => { if (sendSetup) ws.send(JSON.stringify({ setup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } })); });
    ws.on('message', (raw) => {
      let m = null; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.setupComplete) { clearTimeout(t); try { ws.close(); } catch (e) {} res({ ok: true }); }
      else if (m.error) { clearTimeout(t); try { ws.close(); } catch (e) {} res({ ok: false, error: m.error.message || m.error }); }
    });
    ws.on('close', (c, r) => { clearTimeout(t); res({ ok: false, closed: c, reason: String(r).slice(0, 90) }); });
    ws.on('error', (e) => { clearTimeout(t); res({ ok: false, err: e.message }); });
  });
}
(async () => {
  const out = {};
  const t1 = await mint();
  out.clientSetup = await conn(t1.name, true);
  const t2 = await mint();
  out.noSetup = await conn(t2.name, false);
  const t3 = await mint({ bidiGenerateContentSetup: { model: 'models/gemini-4-live', generationConfig: { responseModalities: ['AUDIO'] } } });
  out.tokenSetup = await conn(t3.name, true);
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
