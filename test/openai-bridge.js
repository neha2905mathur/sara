'use strict';
// Local test: OpenAI bridge (auth, chat, tools, image, stream)
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:4033';
const KEY = crypto.createHmac('sha256', process.env.GEMINI_API_KEY).update('sara-openai|a0').digest('hex').slice(0, 40);

function post(body, opts) {
  opts = opts || {};
  const headers = { 'Content-Type': 'application/json' };
  if (!opts.noAuth) headers.Authorization = 'Bearer ' + KEY;
  return fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: headers, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, text: await r.text() }));
}

(async () => {
  const out = {};
  out.noauth = await post({ messages: [{ role: 'user', content: 'hi' }] }, { noAuth: true });

  const tools = [{
    type: 'function',
    function: {
      name: 'open_app', description: 'Open an app on the desktop',
      parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }
    }
  }];
  out.tools = await post({ model: 'sara', messages: [{ role: 'user', content: 'calculator kholo' }], tools: tools });

  const png = fs.readFileSync('/tmp/blue.png').toString('base64');
  out.image = await post({
    model: 'sara',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'screenshot me kya color hai? ek shabd.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }] }]
  });

  out.stream = await post({ model: 'sara', stream: true, messages: [{ role: 'user', content: 'do shabd bolo' }] });

  // tool result round trip: assistant tool_calls -> tool message -> answer
  const first = JSON.parse(out.tools.text);
  const tc = first.choices[0].message.tool_calls;
  if (tc && tc[0]) {
    out.toolRound = await post({
      model: 'sara',
      messages: [
        { role: 'user', content: 'calculator kholo' },
        { role: 'assistant', content: null, tool_calls: tc },
        { role: 'tool', tool_call_id: tc[0].id, content: JSON.stringify({ ok: true }) }
      ]
    });
  }
  console.log(JSON.stringify(out, null, 1).slice(0, 4000));
})();
