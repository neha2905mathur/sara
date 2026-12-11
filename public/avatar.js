'use strict';
// Sara ka chehra: pure SVG + JS. Lip sync audio amplitude se, expressions mood se.
(function () {
  var MARKUP = [
    '<svg id="saraSvg" viewBox="0 0 320 310" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Sara">',
    '<defs>',
    '<linearGradient id="shirt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b4fd0"/><stop offset="1" stop-color="#5a2a8f"/></linearGradient>',
    '<radialGradient id="glow" cx="50%" cy="45%" r="60%"><stop offset="0" stop-color="#c46bff" stop-opacity=".35"/><stop offset="1" stop-color="#c46bff" stop-opacity="0"/></radialGradient>',
    '</defs>',
    '<circle cx="160" cy="150" r="150" fill="url(#glow)"/>',
    '<g id="saraBody">',
    '  <path d="M52,310 C62,246 106,220 160,220 C214,220 258,246 268,310 Z" fill="url(#shirt)"/>',
    '  <path d="M132,224 q28,26 56,0 q-28,14 -56,0 Z" fill="#efe0ff" opacity=".75"/>',
    '  <rect x="145" y="190" width="30" height="38" rx="14" fill="#e9b795"/>',
    '  <ellipse cx="160" cy="140" rx="80" ry="88" fill="#2a1832"/>',
    '  <ellipse cx="98" cy="150" rx="9" ry="13" fill="#f3c7a5"/>',
    '  <ellipse cx="222" cy="150" rx="9" ry="13" fill="#f3c7a5"/>',
    '  <ellipse cx="160" cy="142" rx="62" ry="70" fill="#f8d0b0"/>',
    '  <path d="M96,124 C104,66 216,64 224,122 C214,94 190,84 160,86 C130,88 106,100 96,124 Z" fill="#2a1832"/>',
    '  <path d="M96,120 C86,168 90,206 104,222 C92,190 90,150 96,120 Z" fill="#2a1832"/>',
    '  <path d="M224,120 C234,168 230,206 216,222 C228,190 230,150 224,120 Z" fill="#2a1832"/>',
    '  <g id="browL"><path d="M122,116 q18,-9 34,-2" stroke="#3d2433" stroke-width="5" stroke-linecap="round" fill="none"/></g>',
    '  <g id="browR"><path d="M198,116 q-18,-9 -34,-2" stroke="#3d2433" stroke-width="5" stroke-linecap="round" fill="none"/></g>',
    '  <g id="eyeL"><ellipse cx="134" cy="142" rx="14" ry="12" fill="#fffdfb"/><circle id="pupilL" cx="134" cy="143" r="6.5" fill="#37203a"/><circle cx="131.5" cy="140.5" r="2" fill="#fff"/>',
    '    <ellipse id="lidL" cx="134" cy="130" rx="14" ry="12" fill="#f8d0b0"/></g>',
    '  <g id="eyeR"><ellipse cx="186" cy="142" rx="14" ry="12" fill="#fffdfb"/><circle id="pupilR" cx="186" cy="143" r="6.5" fill="#37203a"/><circle cx="183.5" cy="140.5" r="2" fill="#fff"/>',
    '    <ellipse id="lidR" cx="186" cy="130" rx="14" ry="12" fill="#f8d0b0"/></g>',
    '  <ellipse id="blushL" cx="116" cy="172" rx="15" ry="8" fill="#f2749b" opacity=".3"/>',
    '  <ellipse id="blushR" cx="204" cy="172" rx="15" ry="8" fill="#f2749b" opacity=".3"/>',
    '  <path d="M160,152 q5,12 -3,16" stroke="#dc9d7e" stroke-width="3" fill="none" stroke-linecap="round"/>',
    '  <path id="mouth" d="M144,188 q16,6 32,0 q-16,14 -32,0 Z" fill="#8d2f4d"/>',
    '  <path id="teeth" d="M148,188 q12,4 24,0 q-12,6 -24,0 Z" fill="#fff" opacity="0"/>',
    '  <g id="armL"><path d="M78,300 C68,270 74,246 92,234" stroke="#f3c7a5" stroke-width="17" stroke-linecap="round" fill="none"/></g>',
    '  <g id="armR"><path d="M242,300 C252,270 246,246 228,234" stroke="#f3c7a5" stroke-width="17" stroke-linecap="round" fill="none"/></g>',
    '</g>',
    '</svg>'
  ].join('');

  var MOODS = {
    neutral:   { brow: 0,  curve: 0.18, eye: 1.0,  pupil: 1.0, blush: 0.30, tilt: 0 },
    happy:     { brow: -3, curve: 0.95, eye: 0.62, pupil: 1.0, blush: 0.75, tilt: -2 },
    sad:       { brow: 7,  curve: -0.85, eye: 0.88, pupil: 1.05, blush: 0.18, tilt: 3 },
    thinking:  { brow: -6, curve: -0.05, eye: 0.92, pupil: 0.9, blush: 0.25, tilt: -4 },
    surprised: { brow: -8, curve: 0.0,  eye: 1.3,  pupil: 0.78, blush: 0.55, tilt: 0 }
  };

  var els = {};
  var mood = 'neutral';
  var cur = Object.assign({}, MOODS.neutral);
  var amp = 0, ampTarget = 0;
  var speaking = false;
  var blink = 0, nextBlink = 1200, t0 = 0;
  var emotionUntil = 0;
  var started = false;

  function pick(id) { return document.getElementById(id); }

  function init() {
    if (started) return;
    var root = pick('avatar');
    if (!root) return;
    root.innerHTML = MARKUP;
    ['saraSvg', 'saraBody', 'browL', 'browR', 'eyeL', 'eyeR', 'lidL', 'lidR', 'pupilL', 'pupilR', 'blushL', 'blushR', 'mouth', 'teeth', 'armL', 'armR'].forEach(function (id) {
      els[id] = pick(id);
    });
    started = true;
    t0 = performance.now();
    requestAnimationFrame(loop);
  }

  function lerp(a, b, k) { return a + (b - a) * k; }

  function loop(now) {
    var t = (now - t0) / 1000;
    var target = MOODS[mood] || MOODS.neutral;

    // mood wapas neutral (agar kuch der se koi text nahi aaya)
    if (emotionUntil && now > emotionUntil) { mood = 'neutral'; emotionUntil = 0; }

    var k = 0.12;
    cur.brow = lerp(cur.brow, target.brow, k);
    cur.curve = lerp(cur.curve, target.curve, k);
    cur.eye = lerp(cur.eye, target.eye, k);
    cur.pupil = lerp(cur.pupil, target.pupil, k);
    cur.blush = lerp(cur.blush, target.blush, k);
    cur.tilt = lerp(cur.tilt, target.tilt, k);

    // breathing + speaking bob
    var breathe = Math.sin(t * 1.1) * 1.8;
    var bob = speaking ? Math.sin(t * 7) * 1.2 : 0;
    els.saraBody.setAttribute('transform', 'translate(0,' + (breathe + bob).toFixed(2) + ') rotate(' + (cur.tilt + Math.sin(t * 0.5) * 0.6).toFixed(2) + ' 160 250)');

    // blink
    if (now > nextBlink) { blink = 1; nextBlink = now + 2200 + Math.random() * 4200; }
    if (blink > 0) blink = Math.max(0, blink - 0.16);
    var lidClose = Math.max(0, 1 - blink);
    var lidScale = Math.min(1, lidClose * 1.0 + (1 - cur.eye) * 0.55);
    ['lidL', 'lidR'].forEach(function (id) {
      var el = els[id];
      if (!el) return;
      var cy = 130;
      el.setAttribute('transform', 'translate(0,' + cy + ') scale(1,' + lidScale.toFixed(3) + ') translate(0,' + (-cy) + ')');
    });

    // pupils halka idhar-udhar
    var dx = Math.sin(t * 0.7) * 1.4, dy = Math.cos(t * 0.9) * 0.9;
    els.pupilL.setAttribute('cx', (134 + dx).toFixed(2));
    els.pupilL.setAttribute('cy', (143 + dy).toFixed(2));
    els.pupilR.setAttribute('cx', (186 + dx).toFixed(2));
    els.pupilR.setAttribute('cy', (143 + dy).toFixed(2));
    var pr = 6.5 * cur.pupil;
    els.pupilL.setAttribute('r', pr.toFixed(2));
    els.pupilR.setAttribute('r', pr.toFixed(2));

    // brows
    els.browL.setAttribute('transform', 'translate(0,' + cur.brow.toFixed(2) + ') rotate(' + (-cur.brow * 0.6).toFixed(2) + ' 138 116)');
    els.browR.setAttribute('transform', 'translate(0,' + cur.brow.toFixed(2) + ') rotate(' + (cur.brow * 0.6).toFixed(2) + ' 182 116)');

    // blush
    els.blushL.setAttribute('opacity', cur.blush.toFixed(2));
    els.blushR.setAttribute('opacity', cur.blush.toFixed(2));

    // mouth: amplitude = khulna, curve = smile
    amp = lerp(amp, ampTarget, ampTarget > amp ? 0.45 : 0.12);
    var open = Math.min(1, amp * 1.8);
    var curve = cur.curve;
    var cy0 = 188, hw = 16;
    var topCurve = cy0 + curve * 4;
    var bottom = cy0 + 3 + open * 22 + Math.max(0, curve) * 3;
    var d = 'M' + (160 - hw) + ',' + cy0 +
      ' Q160,' + (topCurve - 2) + ' ' + (160 + hw) + ',' + cy0 +
      ' Q160,' + bottom.toFixed(2) + ' ' + (160 - hw) + ',' + cy0 + ' Z';
    els.mouth.setAttribute('d', d);
    els.teeth.setAttribute('opacity', open > 0.35 ? Math.min(0.85, (open - 0.35) * 2).toFixed(2) : '0');

    // haath halka sway
    var sway = Math.sin(t * 0.9) * 2.5 + (speaking ? Math.sin(t * 3.1) * 3 : 0);
    els.armL.setAttribute('transform', 'rotate(' + (-sway).toFixed(2) + ' 84 300)');
    els.armR.setAttribute('transform', 'rotate(' + sway.toFixed(2) + ' 236 300)');

    requestAnimationFrame(loop);
  }

  window.SaraAvatar = {
    init: init,
    setAmplitude: function (v) { ampTarget = Math.max(0, Math.min(1, v)); },
    setSpeaking: function (v) { speaking = !!v; },
    setEmotion: function (name) {
      if (!MOODS[name]) name = 'neutral';
      mood = name;
      emotionUntil = performance.now() + 7000;
      var tag = document.getElementById('mood');
      if (tag) tag.textContent = name;
    },
    currentMood: function () { return mood; }
  };
})();
