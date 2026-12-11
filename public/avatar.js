'use strict';
// Sara ka 3D chehra (three.js). Ye file sirf patla shim hai: 3D engine (avatar3d.js,
// module) load hone se pehle bhi app.js ke calls yahan buffer ho jaate hain.
(function () {
  var impl = null;
  var state = { amp: 0, speaking: false, mood: 'neutral' };

  window.SaraAvatar = {
    init: function () { if (impl) impl.init(); },
    setAmplitude: function (v) { state.amp = Math.max(0, Math.min(1, Number(v) || 0)); if (impl) impl.setAmplitude(state.amp); },
    setSpeaking: function (v) { state.speaking = !!v; if (impl) impl.setSpeaking(state.speaking); },
    setEmotion: function (m) { state.mood = m || 'neutral'; if (impl) impl.setEmotion(state.mood); },
    currentMood: function () { return state.mood; },
    // avatar3d.js module load hone ke baad khud ko yahan jodta hai
    _attach: function (engine) {
      impl = engine;
      impl.init();
      impl.setAmplitude(state.amp);
      impl.setSpeaking(state.speaking);
      impl.setEmotion(state.mood);
    },
    _state: state
  };
})();
