'use strict';
// Asli Gemini Live API par latency naapo: speech in -> pehla audio out kitne ms me.
// node test/latency.js <model> <config: old|new> <outPcmPath>
const fs = require('fs');
const WebSocket = require('ws');

const MODEL = process.argv[2] || 'gemini-4-live';
const CONFIG = process.argv[3] || 'new';
const OUT = process.argv[4] || '';
const KEY = process.env.GEMINI_KEY || fs.readFileSync(process.env.KEY_FILE || '/home/sandbox/.vault/sara-google-ai-studio-api-key-6ddfa6/password', 'utf8').trim();

const speech = fs.readFileSync(__dirname + '/sample-speech.pcm');   // 16kHz mono s16le
// aakhri loud sample = user ne bolna kab band kiya (file ke aakhir me ~0.9s silence hai)
let lastLoudMs = 0;
{
  for (let i = 0; i < speech.length / 2; i++) {
    if (Math.abs(speech.readInt16LE(i * 2)) > 800) lastLoudMs = i / 16;   // samples -> ms
  }
}
const CHUNK_BYTES = 640;   // 320 samples = 20ms

function setupMessage() {
  const setup = {
    model: 'models/' + MODEL,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Sulafat' } }, languageCode: 'hi-IN' } },
    systemInstruction: { parts: [{ text: 'Tum Sara ho, Hinglish me 1-2 chhote vaakya me jawab do.' }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {}
  };
  if (CONFIG === 'new') {
    setup.generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
    setup.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        prefixPaddingMs: 40,
        silenceDurationMs: 450
      }
    };
  }
  return { setup: setup };
}

const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(KEY);
const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 60 * 1024 * 1024 });

const out = [];
let tSetup = 0, tFirstSend = 0, tLastSend = 0, tFirstAudio = 0, tFirstTranscript = 0;
let audioBytes = 0, audioChunks = 0, done = false;

function finish(note) {
  if (done) return;
  done = true;
  if (OUT && out.length) fs.writeFileSync(OUT, Buffer.concat(out));
  const res = {
    model: MODEL, config: CONFIG, note: note || 'ok',
    setupMs: tSetup && tFirstSend ? Math.round(tFirstSend - tSetup) : null,
    speechMs: tFirstSend && tLastSend ? Math.round(tLastSend - tFirstSend) : null,
    silenceFedMs: silenceLeft,
    speechEndToFirstAudioMs: tFirstAudio && tLastSend ? Math.round(tFirstAudio - tLastSend) : null,
    speechStartToFirstAudioMs: tFirstAudio && tFirstSend ? Math.round(tFirstAudio - tFirstSend) : null,
    firstTranscriptMs: tFirstTranscript && tLastSend ? Math.round(tFirstTranscript - tLastSend) : null,
    lastLoudMs: Math.round(lastLoudMs),
    userStoppedToFirstAudioMs: tFirstAudio && tFirstSend ? Math.round((tFirstAudio - tFirstSend) - lastLoudMs) : null,
    audioChunks: audioChunks, audioMs: Math.round(audioBytes / 2 / 24000 * 1000),
    outPcm: OUT || null
  };
  console.log(JSON.stringify(res, null, 2));
  try { ws.close(); } catch (e) {}
  process.exit(0);
}

ws.on('open', () => {
  tSetup = Date.now();
  ws.send(JSON.stringify(setupMessage()));
});

let sent = 0, silenceLeft = 0;
const SILENCE = Buffer.alloc(CHUNK_BYTES);   // asli mic ki tarah: bolna band, par stream chalu
function sendAudio() {
  if (sent >= speech.length && !tLastSend) tLastSend = Date.now();   // bolna khatam
  if (sent >= speech.length) {
    if (silenceLeft > 4000) { finish('silence done, no audio'); return; }
    silenceLeft += 20;
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: SILENCE.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }));
    setTimeout(sendAudio, 20);
    return;
  }
  const slice = speech.subarray(sent, Math.min(sent + CHUNK_BYTES, speech.length));
  sent += slice.length;
  ws.send(JSON.stringify({ realtimeInput: { audio: { data: slice.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }));
  setTimeout(sendAudio, 20);   // real-time pacing, jaise mic bhejta hai
}

ws.on('message', (raw) => {
  let msg;
  try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
  if (msg.setupComplete) { tFirstSend = Date.now(); sendAudio(); return; }
  if (msg.error) { console.log(JSON.stringify({ model: MODEL, config: CONFIG, error: msg.error })); process.exit(0); }
  const sc = msg.serverContent;
  if (!sc) return;
  if (sc.inputTranscription && sc.inputTranscription.text && !tFirstTranscript) tFirstTranscript = Date.now();
  const parts = (sc.modelTurn && sc.modelTurn.parts) || [];
  for (const p of parts) {
    if (p.inlineData && p.inlineData.data) {
      if (!tFirstAudio) tFirstAudio = Date.now();
      audioChunks++;
      const buf = Buffer.from(p.inlineData.data, 'base64');
      audioBytes += buf.length;
      out.push(buf);
    }
  }
  if (sc.turnComplete && audioChunks) setTimeout(() => finish('turnComplete'), 300);
});

ws.on('error', (e) => { console.log(JSON.stringify({ model: MODEL, config: CONFIG, error: String(e && e.message) })); process.exit(0); });
ws.on('close', (code, reason) => {
  if (!done) console.log(JSON.stringify({ model: MODEL, config: CONFIG, closed: code, reason: reason.toString().slice(0, 300), audioChunks: audioChunks }));
  process.exit(0);
});
setTimeout(() => finish('timeout'), 40000);
