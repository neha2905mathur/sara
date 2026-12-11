// Sara ka 3D avatar: three.js + Ready Player Me GLB (morph targets: ARKit + viseme).
// Lip sync = output audio ki amplitude se (jawOpen/mouthOpen/viseme), blink random,
// saans + sir ka halka movement, haath ka gesture, aur mood se expressions.
import * as THREE from 'three';
import { GLTFLoader } from '/vendor/jsm/loaders/GLTFLoader.js';

const MOOD_MS = 7000;      // itne der baad chehra neutral pe wapas
const FPS = 30;

const EXPRESSIONS = {
  neutral: {},
  happy: {
    mouthSmileLeft: 0.62, mouthSmileRight: 0.62, cheekSquintLeft: 0.3, cheekSquintRight: 0.3,
    eyeSquintLeft: 0.18, eyeSquintRight: 0.18, browInnerUp: 0.14,
    mouthUpperUpLeft: 0.12, mouthUpperUpRight: 0.12
  },
  sad: {
    mouthFrownLeft: 0.55, mouthFrownRight: 0.55, browInnerUp: 0.4,
    browDownLeft: 0.22, browDownRight: 0.22,
    eyeLookDownLeft: 0.35, eyeLookDownRight: 0.35, mouthShrugLower: 0.25
  },
  thinking: {
    browDownLeft: 0.4, browInnerUp: 0.22, eyeLookUpLeft: 0.32, eyeLookUpRight: 0.32,
    mouthPucker: 0.32, mouthLeft: 0.28, cheekSquintLeft: 0.12
  },
  surprised: {
    eyeWideLeft: 0.8, eyeWideRight: 0.8, browOuterUpLeft: 0.65, browOuterUpRight: 0.65,
    browInnerUp: 0.5, mouthFunnel: 0.2
  }
};

// jitne morph names hum control karte hain
const MORPHS = ['mouthOpen', 'jawOpen', 'mouthFunnel', 'mouthPucker', 'mouthSmileLeft', 'mouthSmileRight',
  'viseme_aa', 'viseme_E', 'viseme_O', 'eyeBlinkLeft', 'eyeBlinkRight', 'eyesClosed'];

const engine = (function () {
  let container, renderer, scene, camera, clock;
  let model = null, meshes = [], ready = false, failed = null;
  let bones = {};
  let baseRot = {};                     // bones ki original rotation
  let mood = 'neutral', moodUntil = 0;
  let amp = 0, ampSmoothed = 0, speaking = false;
  let t = 0, lastRender = 0;
  let blinkNext = 2.2, blinkAt = -1;
  const cur = {};                       // har morph ki current value
  MORPHS.forEach((n) => { cur[n] = 0; });

  function setMorph(name, value) {
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      const idx = m.morphTargetDictionary && m.morphTargetDictionary[name];
      if (idx === undefined) continue;
      m.morphTargetInfluences[idx] = value;
    }
  }

  function rememberBone(name) {
    const b = bones[name];
    if (b) baseRot[name] = { x: b.rotation.x, y: b.rotation.y, z: b.rotation.z };
  }

  function findBones(root) {
    const want = {
      hips: /^(mixamorig)?Hips$/i, spine: /^(mixamorig)?Spine$/i, spine1: /^(mixamorig)?Spine1$/i,
      spine2: /^(mixamorig)?Spine2$/i, neck: /^(mixamorig)?Neck$/i, head: /^(mixamorig)?Head$/i,
      armL: /^(mixamorig)?LeftArm$/i, armR: /^(mixamorig)?RightArm$/i,
      foreL: /^(mixamorig)?LeftForeArm$/i, foreR: /^(mixamorig)?RightForeArm$/i,
      shL: /^(mixamorig)?LeftShoulder$/i, shR: /^(mixamorig)?RightShoulder$/i,
      handR: /^(mixamorig)?RightHand$/i, handL: /^(mixamorig)?LeftHand$/i
    };
    root.traverse((o) => {
      if (!o.isBone) return;
      Object.keys(want).forEach((k) => {
        if (!bones[k] && want[k].test(o.name)) { bones[k] = o; rememberBone(k); }
      });
    });
  }

  let headWorld = new THREE.Vector3(0, 1.6, 0);


  // ek bone ko world-space direction me ghuma do (A-pose se natural rest pose)
  function aimBone(bone, childBone, targetDir) {
    if (!bone || !childBone) return;
    model.updateMatrixWorld(true);
    const bPos = bone.getWorldPosition(new THREE.Vector3());
    const cPos = childBone.getWorldPosition(new THREE.Vector3());
    const cur = cPos.sub(bPos).normalize();
    const tgt = targetDir.clone().normalize();
    const qDelta = new THREE.Quaternion().setFromUnitVectors(cur, tgt);
    const parentQ = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const parentQInv = parentQ.clone().invert();
    const localDelta = parentQInv.multiply(qDelta).multiply(parentQ);
    bone.quaternion.premultiply(localDelta);
    model.updateMatrixWorld(true);
  }

  function poseArms() {
    // character ka right = world -X (model camera ki taraf dekhta hai)
    aimBone(bones.armR, bones.foreR, new THREE.Vector3(-0.30, -0.95, 0.06));
    aimBone(bones.foreR, bones.handR, new THREE.Vector3(-0.18, -0.95, 0.24));
    aimBone(bones.armL, bones.foreL, new THREE.Vector3(0.30, -0.95, 0.06));
    aimBone(bones.foreL, bones.handL, new THREE.Vector3(0.18, -0.95, 0.24));
  }

  function frameCamera() {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    if (bones.head) bones.head.getWorldPosition(headWorld);
    else headWorld.set((box.min.x + box.max.x) / 2, box.max.y - 0.16, 0);

    // head ke top se chest tak dikhao (haath bhi frame me aayein)
    const top = box.max.y + 0.04;
    const visH = camera.aspect < 1 ? 0.95 : 0.85;
    const fovRad = camera.fov * Math.PI / 180;
    const dist = visH / (2 * Math.tan(fovRad / 2));
    const lookY = top - visH * 0.42;
    camera.position.set(headWorld.x, lookY, headWorld.z + dist);
    camera.lookAt(headWorld.x, lookY, headWorld.z);
    camera.near = 0.05;
    camera.far = 15;
    camera.updateProjectionMatrix();
  }

  function build() {
    container = document.getElementById('avatar');
    if (!container) return;
    container.innerHTML = '<div class="avatar-loading">Sara ka chehra load ho raha hai…</div>';

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (e) {
      failed = 'WebGL is device pe nahi chal raha.';
      container.innerHTML = '<div class="avatar-loading">' + failed + '</div>';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1, 0.1, 12);
    clock = new THREE.Clock();

    const hemi = new THREE.HemisphereLight(0xffe9ff, 0x2a1240, 1.35);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.9, 1.9, 1.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc9a4ff, 1.1);
    fill.position.set(-1.4, 1.2, 0.9);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xff9de2, 0.9);
    rim.position.set(-0.6, 1.6, -1.4);
    scene.add(rim);

    const loader = new GLTFLoader();
    loader.load('/models/sara.glb', (gltf) => {
      model = gltf.scene;
      model.traverse((o) => {
        if (o.isMesh || o.isSkinnedMesh) {
          o.frustumCulled = false;
          if (/glasses/i.test(o.name)) { o.visible = false; return; }
          if (o.morphTargetDictionary) meshes.push(o);
          if (o.material) {
            o.material.envMapIntensity = 0.9;
            o.material.needsUpdate = true;
          }
        }
      });
      findBones(model);
      scene.add(model);
      model.updateMatrixWorld(true);
      poseArms();
      Object.keys(bones).forEach(rememberBone);   // rest pose = naya base
      ready = true;
      frameCamera();
      resize();
      requestAnimationFrame(loop);
    }, undefined, (err) => {
      failed = 'Model load nahi hua.';
      console.error('avatar model load error', err);
      if (container) container.innerHTML = '<div class="avatar-loading">Sara ka chehra load nahi hua.</div>';
    });

    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe(container);
    } else {
      window.addEventListener('resize', resize);
    }
    resize();
  }

  function resize() {
    if (!renderer || !container) return;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h);
    if (camera) {
      camera.aspect = w / h;
      // portrait card me thoda aur door khade raho taaki haath dikhein
      camera.fov = camera.aspect < 1 ? 40 : 32;
      camera.updateProjectionMatrix();
      if (ready) frameCamera();
    }
  }

  function lerp(a, b, k) { return a + (b - a) * k; }

  function updateFace(dt) {
    const now = performance.now();
    if (mood !== 'neutral' && now > moodUntil) mood = 'neutral';

    // ---- lip sync: amplitude -> 3 mouth shapes (band / aadha / khula) ----
    const target = speaking ? Math.min(0.85, amp * 1.35) : 0;
    ampSmoothed = target > ampSmoothed ? lerp(ampSmoothed, target, Math.min(1, dt * 22)) : lerp(ampSmoothed, target, Math.min(1, dt * 9));
    const a = ampSmoothed;

    const syllable = 0.55 + 0.45 * Math.sin(t * 9.3);        // bolne ka natural up-down
    const shapeMix = 0.5 + 0.5 * Math.sin(t * 4.1 + 0.7);    // "aa" vs "oh" ke beech badalta rahe

    // teen mouth shapes: band (a~0), aadha khula (mouthOpen + aa), khula (jaw + aa/oo)
    const soft = Math.pow(a, 1.5);                 // chhote syllable me kam khule
    const jaw = soft * (0.13 + 0.07 * syllable);   // max ~0.16 = aadha khula
    const mouthOpen = soft * 0.2;
    const aa = soft * 0.26 * (0.35 + 0.65 * shapeMix);
    const oo = soft * 0.14 * (1 - shapeMix);
    const ee = soft * 0.13 * (0.5 + 0.5 * Math.sin(t * 11.7 + 2.1));

    // ---- expressions mood se ----
    const ex = EXPRESSIONS[mood] || {};
    const k = Math.min(1, dt * 5);
    const wanted = {
      mouthOpen, jawOpen: jaw, mouthFunnel: oo, mouthPucker: oo * 0.5,
      mouthSmileLeft: 0.08, mouthSmileRight: 0.08,
      viseme_aa: aa, viseme_E: ee, viseme_O: oo,
      eyeBlinkLeft: 0, eyeBlinkRight: 0, eyesClosed: 0
    };
    Object.keys(wanted).forEach((n) => { wanted[n] = Math.max(wanted[n], ex[n] || 0); });

    // ---- blink ----
    if (blinkAt < 0 && t > blinkNext) { blinkAt = t; blinkNext = t + 2.4 + Math.random() * 3.6; }
    if (blinkAt >= 0) {
      const p = (t - blinkAt) / 0.15;
      if (p >= 1) { blinkAt = -1; }
      else {
        const v = Math.sin(Math.PI * Math.max(0, p));
        wanted.eyeBlinkLeft = Math.max(wanted.eyeBlinkLeft, v);
        wanted.eyeBlinkRight = Math.max(wanted.eyeBlinkRight, v);
        wanted.eyesClosed = Math.max(wanted.eyesClosed, v * 0.9);
      }
    }

    Object.keys(wanted).forEach((n) => {
      cur[n] = lerp(cur[n], wanted[n], k);
      setMorph(n, cur[n]);
    });
    // baaki expression morphs (brow, cheek, etc.)
    const expNames = new Set();
    Object.values(EXPRESSIONS).forEach((o) => Object.keys(o).forEach((n) => expNames.add(n)));
    expNames.forEach((n) => {
      if (wanted[n] !== undefined) return;
      const v = ex[n] || 0;
      cur[n] = lerp(cur[n] || 0, v, k);
      setMorph(n, cur[n]);
    });
  }

  function updateBody(dt) {
    const breath = Math.sin(t * 1.5);
    if (bones.spine2 && baseRot.spine2) bones.spine2.rotation.x = baseRot.spine2.x + breath * 0.012;
    if (bones.spine1 && baseRot.spine1) bones.spine1.rotation.z = baseRot.spine1.z + Math.sin(t * 0.6) * 0.008;

    if (bones.head && baseRot.head) {
      const speakBoost = speaking ? 1.5 : 1;
      bones.head.rotation.x = baseRot.head.x + Math.sin(t * 0.77) * 0.035 * speakBoost - 0.02;
      bones.head.rotation.y = baseRot.head.y + Math.sin(t * 0.51 + 0.4) * 0.085 * speakBoost;
      bones.head.rotation.z = baseRot.head.z + Math.sin(t * 0.33 + 1.1) * 0.028;
    }
    if (bones.neck && baseRot.neck) {
      bones.neck.rotation.x = baseRot.neck.x + Math.sin(t * 0.62 + 0.9) * 0.022;
      bones.neck.rotation.y = baseRot.neck.y + Math.sin(t * 0.44) * 0.03;
    }

    // haath: halka sway, bolte waqt chhota gesture
    const gesture = speaking ? Math.sin(t * 2.1) * 0.06 + 0.03 : 0;
    if (bones.armR && baseRot.armR) {
      bones.armR.rotation.z = baseRot.armR.z - Math.sin(t * 0.8) * 0.02 - gesture;
      bones.armR.rotation.x = baseRot.armR.x + Math.sin(t * 1.1 + 0.5) * 0.03;
    }
    if (bones.armL && baseRot.armL) {
      bones.armL.rotation.z = baseRot.armL.z + Math.sin(t * 0.8 + 1.3) * 0.02 + gesture * 0.5;
      bones.armL.rotation.x = baseRot.armL.x + Math.sin(t * 1.05) * 0.025;
    }
    if (bones.foreR && baseRot.foreR) {
      bones.foreR.rotation.y = baseRot.foreR.y + (speaking ? Math.sin(t * 2.4) * 0.05 : 0);
    }
    if (bones.foreL && baseRot.foreL) {
      bones.foreL.rotation.y = baseRot.foreL.y - (speaking ? Math.sin(t * 2.2 + 1) * 0.04 : 0);
    }
    if (bones.shR && baseRot.shR) bones.shR.rotation.z = baseRot.shR.z - breath * 0.006;
    if (bones.shL && baseRot.shL) bones.shL.rotation.z = baseRot.shL.z + breath * 0.006;
  }

  function loop() {
    requestAnimationFrame(loop);
    if (!ready || !renderer) return;
    const now = performance.now();
    if (now - lastRender < 1000 / FPS - 1) return;   // phone pe 30 FPS ka target
    const dt = Math.min(0.1, clock.getDelta() || 0.016);
    lastRender = now;
    t += dt;
    updateFace(dt);
    updateBody(dt);
    renderer.render(scene, camera);
  }

  return {
    init: function () { if (!container && !renderer) build(); },
    setAmplitude: function (v) { amp = v; },
    setSpeaking: function (v) { speaking = !!v; },
    setEmotion: function (m) {
      mood = EXPRESSIONS[m] ? m : 'neutral';
      moodUntil = performance.now() + MOOD_MS;
      const tag = document.getElementById('mood');
      if (tag) tag.textContent = mood;
    },
    // test/debug ke liye
    _debug: function () {
      return {
        ready: ready, failed: failed, mood: mood, speaking: speaking,
        amp: ampSmoothed, meshes: meshes.length,
        bones: Object.keys(bones),
        jaw: cur.jawOpen, mouthOpen: cur.mouthOpen, blink: cur.eyeBlinkLeft,
        smile: cur.mouthSmileLeft
      };
    }
  };
})();

if (window.SaraAvatar && window.SaraAvatar._attach) window.SaraAvatar._attach(engine);
window.SaraAvatar3D = engine;
