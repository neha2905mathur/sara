'use strict';
// Sara ka chehra: pure SVG + JS. Lip sync audio amplitude se, expressions mood se.
(function () {
  var MARKUP = [
    '<svg id="saraSvg" viewBox="0 0 320 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Sara">',
    '<defs>',
    '<linearGradient id="shirt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9a5be0"/><stop offset="1" stop-color="#552582"/></linearGradient>',
    '<linearGradient id="hairG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a1f4d"/><stop offset="1" stop-color="#20102c"/></linearGradient>',
    '<radialGradient id="glow" cx="50%" cy="45%" r="60%"><stop offset="0" stop-color="#c46bff" stop-opacity=".32"/><stop offset="1" stop-color="#c46bff" stop-opacity="0"/></radialGradient>',
    '</defs>',
    '<circle cx="160" cy="150" r="155" fill="url(#glow)"/>',
    '<g id="saraBody">',
    '  <path d="M70,252 C60,276 56,300 54,320 L266,320 C264,300 260,276 250,252 Z" fill="#f0c3a2"/>',
    '  <g id="handL"><ellipse cx="60" cy="306" rx="16" ry="18" fill="#f7cfb1"/></g>',
    '  <g id="handR"><ellipse cx="260" cy="306" rx="16" ry="18" fill="#f7cfb1"/></g>',
    '  <path d="M44,320 C52,262 104,236 160,236 C216,236 268,262 276,320 Z" fill="url(#shirt)"/>',
    '  <path d="M136,238 q24,22 48,0 q-24,12 -48,0 Z" fill="#efe0ff" opacity=".7"/>',
    '  <rect x="146" y="196" width="28" height="40" rx="13" fill="#e9b795"/>',
    '  <path d="M104,116 C88,166 90,222 102,258 L128,258 C114,214 110,160 112,120 Z" fill="url(#hairG)"/>',
    '  <path d="M216,116 C232,166 230,222 218,258 L192,258 C206,214 210,160 208,120 Z" fill="url(#hairG)"/>',
    '  <ellipse cx="160" cy="132" rx="76" ry="88" fill="url(#hairG)"/>',
    '  <ellipse cx="102" cy="144" rx="8" ry="12" fill="#f7cfb1"/>',
    '  <ellipse cx="218" cy="144" rx="8" ry="12" fill="#f7cfb1"/>',
    '  <ellipse cx="160" cy="138" rx="56" ry="64" fill="#fbd6b8"/>',
    '  <path d="M104,116 C112,70 154,56 178,58 C206,60 218,80 220,114 C210,92 194,82 172,86 C148,91 122,98 104,116 Z" fill="url(#hairG)"/>',
    '  <path d="M112,80 C130,66 168,62 190,70 C168,72 138,80 122,94 Z" fill="#5a3a72" opacity=".55"/>',
    '  <path d="M100,112 C92,150 96,188 108,204 C98,176 96,142 100,112 Z" fill="url(#hairG)"/>',
    '  <path d="M220,112 C228,150 224,188 212,204 C222,176 224,142 220,112 Z" fill="url(#hairG)"/>',
    '  <g id="browL"><path d="M122,112 q15,-7 29,-1" stroke="#4a2b3a" stroke-width="4" stroke-linecap="round" fill="none"/></g>',
    '  <g id="browR"><path d="M198,112 q-15,-7 -29,-1" stroke="#4a2b3a" stroke-width="4" stroke-linecap="round" fill="none"/></g>',
    '  <g id="eyeL"><ellipse cx="133" cy="139" rx="16" ry="13" fill="#fffdfb"/><circle id="pupilL" cx="133" cy="140" r="7.5" fill="#3a2340"/><circle cx="130.5" cy="137" r="2.2" fill="#fff"/>',
    '    <ellipse id="lidL" cx="133" cy="126" rx="16" ry="13" fill="#fbd6b8"/></g>',
    '  <g id="eyeR"><ellipse cx="187" cy="139" rx="16" ry="13" fill="#fffdfb"/><circle id="pupilR" cx="187" cy="140" r="7.5" fill="#3a2340"/><circle cx="184.5" cy="137" r="2.2" fill="#fff"/>',
    '    <ellipse id="lidR" cx="187" cy="126" rx="16" ry="13" fill="#fbd6b8"/></g>',
    '  <path d="M120,132 q-4,-4 -7,-3" stroke="#4a2b3a" stroke-width="2.4" stroke-linecap="round" fill="none"/>',
    '  <path d="M200,132 q4,-4 7,-3" stroke="#4a2b3a" stroke-width="2.4" stroke-linecap="round" fill="none"/>',
    '  <ellipse id="blushL" cx="115" cy="164" rx="14" ry="7" fill="#f2749b" opacity=".3"/>',
    '  <ellipse id="blushR" cx="205" cy="164" rx="14" ry="7" fill="#f2749b" opacity=".3"/>',
    '  <path d="M160,146 q4,10 -2,14" stroke="#dc9d7e" stroke-width="3" fill="none" stroke-linecap="round"/>',
    '  <path id="mouth" d="M143,182 q17,6 34,0 q-17,14 -34,0 Z" fill="#8d2f4d"/>',
    '  <path id="teeth" d="M147,182 q13,4 26,0 q-13,6 -26,0 Z" fill="#fff" opacity="0"/>',
    '</g>',
    '</svg>'
  ].join('');

  var MOODS = {
    neutral:   { brow: 0,  curve: 0.42, eye: 1.0,  pupil: 1.0, blush: 0.30, tilt: 0 },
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
    ['saraSvg', 'saraBody', 'browL', 'browR', 'eyeL', 'eyeR', 'lidL', 'lidR', 'pupilL', 'pupilR', 'blushL', 'blushR', 'mouth', 'teeth', 'handL', 'handR'].forEach(function (id) {
      els[id] = pick(id);
    });
    started = true;
    t0 = performance.now();
    nextBlink = t0 + 1800 + Math.random() * 2500;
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
    var lidScale = Math.min(1, blink + Math.max(0, 1 - cur.eye) * 0.6);
    ['lidL', 'lidR'].forEach(function (id) {
      var el = els[id];
      if (!el) return;
      var cy = 126;
      el.setAttribute('transform', 'translate(0,' + cy + ') scale(1,' + lidScale.toFixed(3) + ') translate(0,' + (-cy) + ')');
    });

    // pupils halka idhar-udhar
    var dx = Math.sin(t * 0.7) * 1.4, dy = Math.cos(t * 0.9) * 0.9;
    els.pupilL.setAttribute('cx', (133 + dx).toFixed(2));
    els.pupilL.setAttribute('cy', (140 + dy).toFixed(2));
    els.pupilR.setAttribute('cx', (187 + dx).toFixed(2));
    els.pupilR.setAttribute('cy', (140 + dy).toFixed(2));
    var pr = 7.5 * cur.pupil;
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
    var cy0 = 182, hw = 17;
    var topCurve = cy0 + curve * 3.5;
    var bottom = cy0 + 4 + open * 24 + Math.max(0, curve) * 6;
    var d = 'M' + (160 - hw) + ',' + cy0 +
      ' Q160,' + (topCurve - 2) + ' ' + (160 + hw) + ',' + cy0 +
      ' Q160,' + bottom.toFixed(2) + ' ' + (160 - hw) + ',' + cy0 + ' Z';
    els.mouth.setAttribute('d', d);
    els.teeth.setAttribute('opacity', open > 0.35 ? Math.min(0.85, (open - 0.35) * 2).toFixed(2) : '0');

    // haath halka sway
    var sway = Math.sin(t * 0.9) * 2.2 + (speaking ? Math.sin(t * 3.1) * 2.6 : 0);
    if (els.handL) els.handL.setAttribute('transform', 'rotate(' + (-sway).toFixed(2) + ' 60 320)');
    if (els.handR) els.handR.setAttribute('transform', 'rotate(' + sway.toFixed(2) + ' 260 320)');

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
