'use strict';
const crypto = require('crypto');
const http = require('http');
const WebSocket = require('ws');
const BASE = process.argv[2] || 'http://127.0.0.1:3200';
const TOKEN = process.argv[3];
let cookies = {};
function req(method, path, body) {
  return new Promise((resolve) => {
    const u = new URL(BASE + path);
    const data = body ? JSON.stringify(body) : null;
    const headers = {};
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const cookieStr = Object.keys(cookies).map((k) => k + '=' + cookies[k]).join('; ');
    if (cookieStr) headers.Cookie = cookieStr;
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => {
        (res.headers['set-cookie'] || []).forEach((c) => {
          const kv = c.split(';')[0];
          const i = kv.indexOf('=');
          cookies[kv.slice(0, i)] = kv.slice(i + 1);
        });
        resolve({ status: res.statusCode, body: d, location: res.headers.location });
      });
    });
    r.on('error', (e) => resolve({ status: 0, body: String(e.message) }));
    if (data) r.write(data);
    r.end();
  });
}
function derive(pin, salt) { return crypto.pbkdf2Sync(pin, salt, 200000, 32, 'sha256').toString('hex'); }
function wsTest(withCookies) {
  return new Promise((resolve) => {
    const cookieStr = Object.keys(cookies).map((k) => k + '=' + cookies[k]).join('; ');
    const ws = new WebSocket(BASE.replace('http', 'ws') + '/live', withCookies ? { headers: { Cookie: cookieStr } } : {});
    let closed = null;
    ws.on('open', () => ws.send(JSON.stringify({ setup: { model: 'models/x' } })));
    ws.on('message', () => {});
    ws.on('close', (c) => { closed = c; resolve(closed); });
    ws.on('error', () => {});
    setTimeout(() => { try { ws.close(); } catch (e) {} resolve(closed || 'open'); }, 2500);
  });
}
(async () => {
  const out = {};
  out.rootBefore = (await req('GET', '/')).status;
  const salt = 'a1b2c3d4e5f6a7b8';
  const verifier = derive('246813', salt);
  out.setupWrongToken = (await req('POST', '/api/setup', { token: 'wrong', salt, verifier })).status;
  out.setupOk = (await req('POST', '/api/setup', { token: TOKEN, salt, verifier })).status;
  out.rootAfterSetup = (await req('GET', '/')).status;
  out.setupSecondTime = (await req('POST', '/api/setup', { token: TOKEN, salt, verifier })).status;
  out.gateInfo = JSON.parse((await req('GET', '/api/gate')).body);
  out.unlockWrong = (await req('POST', '/api/unlock', { verifier: derive('999999', salt) })).status;
  out.unlockRight = (await req('POST', '/api/unlock', { verifier })).status;
  out.wsWithCookies = await wsTest(true);
  const saved = cookies; cookies = {};
  out.wsNoCookies = await wsTest(false);
  cookies = saved;
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
