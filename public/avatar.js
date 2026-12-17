'use strict';
// Sara ka chehra: ek hi image + halki zinda-feel animation.
// app.js in teen methods ko bulata hai: setAmplitude / setSpeaking / setEmotion (+ setListening).
// Sab kuch CSS class aur ek CSS variable (--amp) se hota hai, koi 3D engine nahi.
(function () {
  var wrap = null;
  var state = { amp: 0, target: 0, speaking: false, listening: false, mood: 'neutral' };
  var raf = 0;

  function paint() {
    if (!wrap) return;
    wrap.classList.toggle('speaking', state.speaking);
    wrap.classList.toggle('listening', state.listening && !state.speaking);
    wrap.dataset.mood = state.mood;
    wrap.style.setProperty('--amp', state.amp.toFixed(3));
  }

  // amplitude ko thoda smooth karke CSS ko do (audio level 0..1)
  function tick() {
    state.amp += (state.target - state.amp) * 0.25;
    if (Math.abs(state.target - state.amp) < 0.004) {
      state.amp = state.target;
      raf = 0;
      paint();
      return;
    }
    paint();
    raf = requestAnimationFrame(tick);
  }
  function kick() { if (!raf) raf = requestAnimationFrame(tick); }

  window.SaraAvatar = {
    init: function () {
      wrap = document.getElementById('avatar');
      if (wrap) {
        var img = wrap.querySelector('img');
        if (img) { img.decoding = 'async'; img.draggable = false; }
      }
      paint();
    },
    setAmplitude: function (v) {
      state.target = Math.max(0, Math.min(1, Number(v) || 0));
      kick();
    },
    setSpeaking: function (v) {
      var s = !!v;
      if (s === state.speaking) return;
      state.speaking = s;
      if (!s) { state.target = 0; kick(); }
      paint();
    },
    setListening: function (v) {
      var l = !!v;
      if (l === state.listening) return;
      state.listening = l;
      paint();
    },
    setEmotion: function (m) {
      state.mood = m || 'neutral';
      paint();
    },
    currentMood: function () { return state.mood; },
    _state: state
  };
})();
