'use strict';
(function () {
  var LS_NOTES = 'sara_notes_v1';
  var LS_SETTINGS = 'sara_settings_v1';
  var DEFAULTS = { model: 'gemini-4-live', voice: 'Sulafat', lang: 'hi-IN', apiKey: '' };
  var IN_RATE = 16000;
  var OUT_RATE = 24000;
  var CHUNK = 320;              // mic frame: 20ms @16kHz (chhota = kam latency)
  var PB_TARGET = 0.28;         // jitter buffer ka shuruaati target (underrun pe apne aap badhta hai)
  var PB_LEAD = 0.06;           // pehla chunk AudioContext me itna aage schedule hota hai
  var PB_EDGE = 0.0015;         // chunk kinaron pe 1.5ms fade (click/pop na aaye)

  var el = {
    status: document.getElementById('status'),
    transcript: document.getElementById('transcript'),
    hint: document.getElementById('hint'),
    mic: document.getElementById('micBtn'),
    timer: document.getElementById('timer'),
    notes: document.getElementById('notes'),
    notesState: document.getElementById('notesState'),
    clearNotes: document.getElementById('clearNotes'),
    model: document.getElementById('model'),
    voice: document.getElementById('voice'),
    lang: document.getElementById('lang'),
    apiKey: document.getElementById('apiKey'),
    saveSettings: document.getElementById('saveSettings'),
    resetSettings: document.getElementById('resetSettings'),
    settingsState: document.getElementById('settingsState'),
    settingsBtn: document.getElementById('settingsBtn')
  };

  var settings = readJSON(LS_SETTINGS, {});
  settings = Object.assign({}, DEFAULTS, settings);
  var serverConfig = { hasServerKey: false, model: DEFAULTS.model, apiVersion: 'v1beta', voices: [] };

  var ws = null;
  var inCtx = null, outCtx = null, micStream = null, micNode = null, micSource = null;
  var active = false, setupDone = false;
  var sources = [];
  var pbQueue = [], pbNext = 0, pbStarted = false, pbFirstAt = 0, pbTimer = null;
  var pbTarget = PB_TARGET;
  var sessionStartedAt = 0, turnEndedAt = 0;
  var stats = { chunks: 0, underruns: 0, maxGapMs: 0, scheduledMs: 0, firstAudioMs: null, firstAudioAfterTurnMs: null };
  window.SaraStats = stats;
  var inBuf = [];
  var inBufLen = 0;
  var curYou = null, curSara = null;
  var startedAt = 0, timerId = null;
  var analyser = null, masterGain = null, ampRaf = null, timeBuf = null;

  function withTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) { setTimeout(function () { reject(new Error(label + ' timeout')); }, ms); })
    ]);
  }

  function readJSON(k, fb) {
    try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
  }
  function setStatus(t) { el.status.textContent = t; }
  function showHint(t) { if (el.hint) { el.hint.textContent = t; } }

  // ---------- mood ----------
  var MOOD_WORDS = {
    happy: ['haha','hehe','hihi','hahaha','maza','majaa','mast','khush','khushi','badhiya','shabash','congrat','great','awesome','wah','love','pyaar','acha laga','haso','hasi','good news'],
    sad: ['sorry','dukh','dukhi','afsos','sad','bura laga','pareshan','takleef','miss','akela','rona','mushkil','gussa'],
    surprised: ['wow','arre','arey','kya','really','sach me','sach','omg','hairan','shock','whoa','woah','itna'],
    thinking: ['soch','sochti','shayad','matlab','hmm','dekho','maybe','lagta','ek minute','wait']
  };
  function detectMood(text) {
    var t = (text || '').toLowerCase();
    var best = 'neutral', bestScore = 0;
    Object.keys(MOOD_WORDS).forEach(function (mood) {
      var score = 0;
      MOOD_WORDS[mood].forEach(function (w) { if (t.indexOf(w) !== -1) score += w.length > 5 ? 2 : 1; });
      if (score > bestScore) { bestScore = score; best = mood; }
    });
    return best;
  }
  function startAmplitudeLoop() {
    if (!analyser) return;
    timeBuf = new Uint8Array(analyser.fftSize);
    var last = 0;
    function tick(now) {
      if (!analyser) return;
      analyser.getByteTimeDomainData(timeBuf);
      var sum = 0;
      for (var i = 0; i < timeBuf.length; i++) { var v = (timeBuf[i] - 128) / 128; sum += v * v; }
      var rms = Math.sqrt(sum / timeBuf.length);
      var level = Math.min(1, rms * 3.2);
      if (window.SaraAvatar) {
        window.SaraAvatar.setAmplitude(level);
        if (level > 0.06) window.SaraAvatar.setSpeaking(true);
        else if (now - last > 400) window.SaraAvatar.setSpeaking(false);
        if (level > 0.06) last = now;
      }
      ampRaf = requestAnimationFrame(tick);
    }
    ampRaf = requestAnimationFrame(tick);
  }
  function stopAmplitudeLoop() {
    if (ampRaf) { cancelAnimationFrame(ampRaf); ampRaf = null; }
    if (window.SaraAvatar) { window.SaraAvatar.setAmplitude(0); window.SaraAvatar.setSpeaking(false); }
  }

  // ---------- persona ----------
  function systemPrompt(notes) {
    var p = [
      'Tum "Sara" ho — Anshul ki apni AI dost. Tum ek warm, caring, thodi masti wali young ladki ho.',
      'Baat karne ka tareeka:',
      '- Hamesha Hinglish me baat karo (Hindi + English mix), jaise ek close dost karta hai. Pure formal Hindi ya pure English nahi.',
      '- Anshul ko uske naam "Anshul" se bulao.',
      '- Jawab chhote rakho: 1 se 3 chhote vaakya. Lambi bhashan mat do.',
      '- Awaaz me emotion rakho — khushi, fikar, halki hasi. Jo wo bole uspe sach me react karo.',
      '- Ek dost ki tarah puchho ("kya hua?", "kaisa laga?", "aaj kaisa din tha?") lekin sawaal ki barsaat mat karo.',
      '- Voice conversation hai: bullet points, markdown, emoji, numbers ki list mat bolo.',
      '- Kuch na pata ho to seedha bolo "mujhe nahi pata" — banao mat, jhooth mat bolo.',
      '- Sirf demo/synthetic data ki baat karo. Kisi asli customer ka order, phone, address ya payment ki detail mat maango aur mat batao.',
      '- Agar wo kuch sikhaye (notes me ho ya baat-cheet me), to usko yaad rakho aur aage use karo.',
      '- Emotion apni awaaz me lao: khushi me halki hasi, fikar me dheemi awaaz, surprise me zyada energy.'
    ].join('\n');
    var n = (notes || '').trim();
    if (n) {
      p += '\n\nAnshul ne tujhe apne baare me ye bataya hai (isse yaad rakh):\n' + n.slice(0, 6000);
    }
    return p;
  }

  // ---------- transcript ----------
  function clearHint() { if (el.hint && el.hint.parentNode) { el.hint.parentNode.removeChild(el.hint); el.hint = null; } }
  function bubble(who) {
    clearHint();
    var d = document.createElement('div');
    d.className = 'bubble ' + (who === 'you' ? 'you' : 'sara');
    var w = document.createElement('span');
    w.className = 'who';
    w.textContent = who === 'you' ? 'Anshul' : 'Sara';
    var t = document.createElement('span');
    t.className = 'txt';
    d.appendChild(w); d.appendChild(t);
    el.transcript.appendChild(d);
    el.transcript.scrollTop = el.transcript.scrollHeight;
    return t;
  }
  function appendText(who, text) {
    if (!text) return;
    var node = who === 'you' ? curYou : curSara;
    if (!node) {
      node = bubble(who);
      if (who === 'you') curYou = node; else curSara = node;
    }
    node.textContent += text;
    if (who === 'sara' && window.SaraAvatar) {
      var m = detectMood(text);
      if (m !== 'neutral') window.SaraAvatar.setEmotion(m);
    }
    el.transcript.scrollTop = el.transcript.scrollHeight;
  }
  function endTurn() { curYou = null; curSara = null; }

  // ---------- audio ----------
  function floatTo16(f32, fromRate, toRate) {
    var ratio = fromRate / toRate;
    var outLen = Math.floor(f32.length / ratio);
    var out = new Int16Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var pos = i * ratio;
      var i0 = Math.floor(pos);
      var i1 = Math.min(i0 + 1, f32.length - 1);
      var frac = pos - i0;
      var s = f32[i0] * (1 - frac) + f32[i1] * frac;
      s = Math.max(-1, Math.min(1, s));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  function b64FromInt16(i16) {
    var bytes = new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength);
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }
  function sendAudio(i16) {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64FromInt16(i16), mimeType: 'audio/pcm;rate=' + IN_RATE } } }));
  }
  function onMicChunk(f32, rate) {
    var pcm = floatTo16(f32, rate, IN_RATE);
    inBuf.push(pcm); inBufLen += pcm.length;
    if (inBufLen >= CHUNK) {
      var all = new Int16Array(inBufLen);
      var o = 0;
      for (var i = 0; i < inBuf.length; i++) { all.set(inBuf[i], o); o += inBuf[i].length; }
      inBuf = []; inBufLen = 0;
      sendAudio(all);
    }
  }
  // 24kHz PCM chunk -> Float32Array
  function decodePcm(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
    var f = new Float32Array(pcm.length);
    for (var j = 0; j < pcm.length; j++) f[j] = pcm[j] / 32768;
    return f;
  }
  function fadeEdges(f) {
    var n = Math.min(Math.floor(OUT_RATE * PB_EDGE), Math.floor(f.length / 2));
    for (var i = 0; i < n; i++) {
      var k = i / n;
      f[i] *= k;
      f[f.length - 1 - i] *= k;
    }
    return f;
  }
  function queuedDuration() {
    var d = 0;
    for (var i = 0; i < pbQueue.length; i++) d += pbQueue[i].length / OUT_RATE;
    return d;
  }
  function playChunk(b64) {
    if (!outCtx) return;
    var f = fadeEdges(decodePcm(b64));
    if (stats.chunks === 0) {
      stats.firstAudioMs = Math.round(performance.now() - (sessionStartedAt || performance.now()));
      if (turnEndedAt) stats.firstAudioAfterTurnMs = Math.round(performance.now() - turnEndedAt);
      pbFirstAt = performance.now();
    }
    stats.chunks++;
    pbQueue.push(f);
    pumpPlayback();
  }
  // jitter buffer + sample-accurate scheduling: har chunk pichle ke theek baad baje
  function pumpPlayback() {
    if (!outCtx) return;
    var now = outCtx.currentTime;
    // do turns ke beech ka silence ko "gap" mat gino - idle reset
    if (pbStarted && !pbQueue.length && pbNext < now - 0.15) { pbStarted = false; pbNext = 0; }
    if (!pbStarted) {
      if (!pbQueue.length) return;
      if (queuedDuration() < pbTarget && performance.now() - pbFirstAt < 250) return;
      pbStarted = true;
      pbNext = now + PB_LEAD;
    }
    while (pbQueue.length) {
      var chunk = pbQueue.shift();
      var dur = chunk.length / OUT_RATE;
      if (pbNext < now + 0.004) {
        var gap = (now + 0.02 - pbNext) * 1000;
        stats.underruns++;
        pbTarget = Math.min(0.8, Math.max(pbTarget, gap / 1000 + 0.25));   // jitna gap tha usse bada buffer rakho
        if (gap > stats.maxGapMs) stats.maxGapMs = Math.round(gap);
        pbNext = now + 0.02;      // dobara sync
      }
      var buf = outCtx.createBuffer(1, chunk.length, OUT_RATE);
      buf.copyToChannel(chunk, 0);
      var src = outCtx.createBufferSource();
      src.buffer = buf;
      src.connect(masterGain || outCtx.destination);
      src.start(pbNext);
      pbNext += dur;
      stats.scheduledMs += dur * 1000;
      sources.push(src);
      src.onended = (function (node) {
        return function () {
          var k = sources.indexOf(node);
          if (k >= 0) sources.splice(k, 1);
        };
      })(src);
    }
  }
  function stopPlayback() {
    for (var i = 0; i < sources.length; i++) { try { sources[i].stop(); } catch (e) {} }
    sources = [];
    pbQueue = []; pbNext = 0; pbStarted = false; pbFirstAt = 0; pbTarget = PB_TARGET;
  }

  // ---------- session ----------
  function wsUrl() {
    if (settings.apiKey) {
      return 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.' +
        (serverConfig.apiVersion || 'v1beta') + '.GenerativeService.BidiGenerateContent?key=' +
        encodeURIComponent(settings.apiKey);
    }
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    return proto + location.host + '/live';
  }

  function setupMessage() {
    return {
      setup: {
        model: 'models/' + (settings.model || DEFAULTS.model),
        generationConfig: {
          responseModalities: ['AUDIO'],
          thinkingConfig: { thinkingLevel: 'MINIMAL' },
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.voice || DEFAULTS.voice } },
            languageCode: settings.lang || DEFAULTS.lang
          }
        },
        systemInstruction: { parts: [{ text: systemPrompt(localStorage.getItem(LS_NOTES) || '') }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        // turn-end jaldi pakdo (server default ~800ms silence) taaki reply jaldi shuru ho
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
            endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
            prefixPaddingMs: 40,
            silenceDurationMs: 450
          }
        }
      }
    };
  }

  async function startMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Is browser me mic support nahi hai');
    }
    micStream = await withTimeout(navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    }), 20000, 'Mic permission');
    var opts = { sampleRate: IN_RATE };
    inCtx = new (window.AudioContext || window.webkitAudioContext)(opts);
    if (inCtx.state === 'suspended') { try { await withTimeout(inCtx.resume(), 2000, 'audio resume'); } catch (e) {} }
    micSource = inCtx.createMediaStreamSource(micStream);
    var code = 'class SaraMic extends AudioWorkletProcessor{process(inputs){var c=inputs[0]&&inputs[0][0];if(c&&c.length)this.port.postMessage(c.slice(0));return true;}}registerProcessor("sara-mic",SaraMic);';
    var url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    await inCtx.audioWorklet.addModule(url);
    micNode = new AudioWorkletNode(inCtx, 'sara-mic');
    var rate = inCtx.sampleRate;
    micNode.port.onmessage = function (e) { onMicChunk(e.data, rate); };
    micSource.connect(micNode);
  }

  async function startSession() {
    if (active) { stopSession('Band kar diya.'); return; }
    el.mic.disabled = true;
    setStatus('Mic permission maang rahi hoon...');
    try {
      outCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: OUT_RATE });
      if (outCtx.state === 'suspended') { try { await withTimeout(outCtx.resume(), 2000, 'audio resume'); } catch (e) {} }
      masterGain = outCtx.createGain();
      analyser = outCtx.createAnalyser();
      analyser.fftSize = 512;
      masterGain.connect(analyser);
      analyser.connect(outCtx.destination);
      startAmplitudeLoop();
      stats.chunks = 0; stats.underruns = 0; stats.maxGapMs = 0; stats.scheduledMs = 0;
      stats.firstAudioMs = null; stats.firstAudioAfterTurnMs = null;
      sessionStartedAt = performance.now(); turnEndedAt = 0; pbTarget = PB_TARGET;
      if (pbTimer) clearInterval(pbTimer);
      pbTimer = setInterval(pumpPlayback, 25);
      await startMic();
      if (window.SaraAvatar && window.SaraAvatar.setListening) window.SaraAvatar.setListening(true);
    } catch (e) {
      setStatus('Mic nahi mila: ' + (e && e.message ? e.message : e));
      el.mic.disabled = false;
      return;
    }
    el.mic.disabled = false;
    setStatus('Sara se connect kar rahi hoon...');
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      setStatus('Connect nahi hua: ' + e.message);
      return;
    }
    ws.onopen = function () {
      setupDone = false;
      ws.send(JSON.stringify(setupMessage()));
      setStatus('Sara sun rahi hai...');
      active = true;
      el.mic.classList.add('on');
      el.mic.setAttribute('aria-label', 'Mic off');
      startedAt = Date.now();
      startTimer();
      el.timer.textContent = 'Live 00:00';
    };
    ws.onmessage = async function (ev) {
      var raw = ev.data;
      if (typeof raw !== 'string') {
        try { raw = raw instanceof Blob ? await raw.text() : new TextDecoder().decode(raw); } catch (e) { return; }
      }
      var msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      handleServer(msg);
    };
    ws.onerror = function () { setStatus('Connection error.'); };
    ws.onclose = function (ev) {
      if (active) { setStatus('Session band: ' + (ev.reason || ev.code || '')); }
      teardown();
    };
  }

  function handleServer(msg) {
    if (msg.saraError) { setStatus(msg.saraError); return; }
    if (msg.error) { setStatus('Error: ' + (msg.error.message || JSON.stringify(msg.error))); return; }
    if (msg.setupComplete) { setupDone = true; setStatus('Bolo, Sara sun rahi hai'); return; }
    var sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) { stopPlayback(); endTurn(); turnEndedAt = 0; }
    if (sc.inputTranscription && sc.inputTranscription.text) {
      appendText('you', sc.inputTranscription.text);
      if (!turnEndedAt) turnEndedAt = performance.now();   // user ka turn khatam -> reply latency naapo
    }
    if (sc.outputTranscription && sc.outputTranscription.text) appendText('sara', sc.outputTranscription.text);
    var parts = (sc.modelTurn && sc.modelTurn.parts) || [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.inlineData && p.inlineData.data) playChunk(p.inlineData.data);
      if (p.text) appendText('sara', p.text);
    }
    if (sc.turnComplete) { endTurn(); turnEndedAt = 0; setStatus('Sara sun rahi hai...'); }
  }

  function startTimer() {
    stopTimer();
    timerId = setInterval(function () {
      var s = Math.floor((Date.now() - startedAt) / 1000);
      el.timer.textContent = 'Live ' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }, 1000);
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

  function teardown() {
    active = false;
    setupDone = false;
    el.mic.classList.remove('on');
    el.mic.setAttribute('aria-label', 'Mic on');
    el.timer.textContent = 'Tap to talk';
    stopTimer();
    stopPlayback();
    if (pbTimer) { clearInterval(pbTimer); pbTimer = null; }
    stopAmplitudeLoop();
    analyser = null; masterGain = null;
    if (window.SaraAvatar) { window.SaraAvatar.setEmotion('neutral'); if (window.SaraAvatar.setListening) window.SaraAvatar.setListening(false); }
    inBuf = []; inBufLen = 0;
    if (micNode) { try { micNode.port.onmessage = null; micNode.disconnect(); } catch (e) {} micNode = null; }
    if (micSource) { try { micSource.disconnect(); } catch (e) {} micSource = null; }
    if (micStream) { micStream.getTracks().forEach(function (t) { t.stop(); }); micStream = null; }
    if (inCtx) { try { inCtx.close(); } catch (e) {} inCtx = null; }
    if (outCtx) { try { outCtx.close(); } catch (e) {} outCtx = null; }
    ws = null;
  }
  function stopSession(msg) {
    if (ws) { try { ws.close(1000, 'user stop'); } catch (e) {} }
    teardown();
    if (msg) setStatus(msg);
  }

  // ---------- notes ----------
  var noteTimer = null;
  el.notes.value = localStorage.getItem(LS_NOTES) || '';
  el.notes.addEventListener('input', function () {
    el.notesState.textContent = 'Save ho raha hai...';
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () {
      localStorage.setItem(LS_NOTES, el.notes.value);
      el.notesState.textContent = 'Saved';
    }, 400);
  });
  el.clearNotes.addEventListener('click', function () {
    el.notes.value = '';
    localStorage.setItem(LS_NOTES, '');
    el.notesState.textContent = 'Saved (khaali)';
  });

  // ---------- settings ----------
  function fillSettingsForm() {
    el.model.value = settings.model;
    el.lang.value = settings.lang;
    el.apiKey.value = settings.apiKey;
    el.voice.innerHTML = '';
    var voices = serverConfig.voices && serverConfig.voices.length ? serverConfig.voices : [DEFAULTS.voice];
    if (voices.indexOf(settings.voice) === -1) voices = voices.concat([settings.voice]);
    voices.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v;
      if (v === settings.voice) o.selected = true;
      el.voice.appendChild(o);
    });
  }
  el.saveSettings.addEventListener('click', function () {
    settings = {
      model: el.model.value.trim() || DEFAULTS.model,
      voice: el.voice.value || DEFAULTS.voice,
      lang: el.lang.value.trim() || DEFAULTS.lang,
      apiKey: el.apiKey.value.trim()
    };
    localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
    el.settingsState.textContent = 'Save ho gaya. Agli baat-cheet se lagega.';
    fillSettingsForm();
  });
  el.resetSettings.addEventListener('click', function () {
    settings = Object.assign({}, DEFAULTS);
    localStorage.removeItem(LS_SETTINGS);
    el.settingsState.textContent = 'Reset ho gaya.';
    fillSettingsForm();
  });

  // ---------- tabs ----------
  var tabs = document.querySelectorAll('.tab');
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      tabs.forEach(function (x) { x.classList.remove('active'); });
      t.classList.add('active');
      var show = t.getAttribute('data-panel');
      document.getElementById('teachPanel').classList.toggle('open', show === 'teach');
      document.getElementById('settingsPanel').classList.toggle('open', show === 'settings');
    });
  });
  el.settingsBtn.addEventListener('click', function () {
    var t = document.querySelector('.tab[data-panel="settings"]');
    if (t) t.click();
    document.getElementById('settingsPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  el.mic.addEventListener('click', function () { startSession(); });

  // Device pairing: 6-digit code banao (APK / Joyride ke liye)
  var pairBtn = document.getElementById('pairBtn');
  var pairState = document.getElementById('pairState');
  if (pairBtn) {
    pairBtn.addEventListener('click', function () {
      pairState.textContent = 'Code bana rahi hoon...';
      fetch('/api/device/pair/start', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok) pairState.textContent = 'Code: ' + d.code + ' — 5 minute me app me daalo';
          else pairState.textContent = (d && d.error) ? d.error : 'Code nahi bana';
        })
        .catch(function () { pairState.textContent = 'Code nahi bana'; });
    });
  }

  if (window.SaraAvatar) window.SaraAvatar.init();
  // test hook: /?autostart=1 se session khud shuru (headless testing ke liye)
  if (new URLSearchParams(location.search).get('autostart') === '1') {
    setTimeout(function () { startSession(); }, 400);
  }

  // ---------- boot ----------
  fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
    serverConfig = c;
    var verEl = document.getElementById('ver');
    if (verEl) verEl.textContent = 'Build: ' + (c.build || '?') + ' · Sara';
    if (!c.hasServerKey && !settings.apiKey) {
      setStatus('Server key nahi hai — Settings me apni key daalo.');
    } else {
      setStatus('Ready');
    }
    fillSettingsForm();
  }).catch(function () { fillSettingsForm(); });
})();
