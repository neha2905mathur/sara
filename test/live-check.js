'use strict';
// Live API check: connects (directly or through the Sara proxy), sends a text turn, reports what came back.
// Usage: GEMINI_API_KEY=... node test/live-check.js [wsUrl] [model]
const WebSocket = require('ws');

const key = process.env.GEMINI_API_KEY || '';
const target = process.argv[2] || '';
const model = process.env.GEMINI_MODEL || 'gemini-4-live';
const version = process.env.GEMINI_API_VERSION || 'v1beta';
const url = target && target.startsWith('ws')
  ? target
  : 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.' + version +
    '.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(key);

const out = { url: url.split('?')[0], setupComplete: false, audioChunks: 0, audioBytes: 0, inputText: '', outputText: '', errors: [] };
const ws = new WebSocket(url, { perMessageDeflate: false });
const t0 = Date.now();

function done(code) {
  console.log(JSON.stringify(Object.assign({}, out, { ms: Date.now() - t0 }), null, 2));
  try { ws.close(); } catch (e) {}
  process.exit(code);
}

ws.on('open', () => {
  ws.send(JSON.stringify({
    setup: {
      model: 'models/' + model,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Sulafat' } },
          languageCode: 'hi-IN'
        }
      },
      systemInstruction: { parts: [{ text: 'Tum Sara ho, Anshul ki Hinglish dost. 1-2 chhote vaakya me jawab do.' }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {}
    }
  }));
});

ws.on('message', (raw) => {
  const text = raw.toString();
  let msg;
  try { msg = JSON.parse(text); } catch (e) { out.errors.push('non-json frame'); return; }
  if (msg.saraError) { out.errors.push(msg.saraError); return done(2); }
  if (msg.error) { out.errors.push('api: ' + (msg.error.message || JSON.stringify(msg.error))); return done(2); }
  if (msg.setupComplete) {
    out.setupComplete = true;
    ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: 'Hi Sara, tum kaise ho?' }] }], turnComplete: true } }));
    return;
  }
  const sc = msg.serverContent;
  if (!sc) return;
  if (sc.inputTranscription && sc.inputTranscription.text) out.inputText += sc.inputTranscription.text;
  if (sc.outputTranscription && sc.outputTranscription.text) out.outputText += sc.outputTranscription.text;
  const parts = (sc.modelTurn && sc.modelTurn.parts) || [];
  for (const p of parts) {
    if (p.inlineData && p.inlineData.data) { out.audioChunks++; out.audioBytes += Math.floor(p.inlineData.data.length * 3 / 4); }
    if (p.text) out.outputText += p.text;
  }
  if (sc.turnComplete) setTimeout(() => done(out.audioBytes > 0 ? 0 : 3), 300);
});

ws.on('error', (e) => { out.errors.push('ws error: ' + e.message); done(2); });
ws.on('close', (code, reason) => {
  if (!out.setupComplete || !out.audioBytes) {
    out.errors.push('closed ' + code + ' ' + (reason ? reason.toString().slice(0, 300) : ''));
    done(4);
  }
});
setTimeout(() => { out.errors.push('timeout'); done(5); }, 30000);
