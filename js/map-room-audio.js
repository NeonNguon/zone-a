// ================================================================
// map-room-audio — the Zone B map room's sound: a vast, resonant hall.
//
// Three things, all only while the map room is showing:
//
//   THE HALL       A cathedral-sized reverb: a ConvolverNode on an impulse
//                  response GENERATED here (no file) — a few early
//                  reflections, then a diffuse tail decaying to -60 dB over
//                  `reverbTime` seconds after a `preDelay` (the distance to
//                  the walls), darkening as it decays the way stone halls
//                  swallow the highs first. Different noise per ear, so it
//                  surrounds rather than sitting in the head.
//
//   THE VOICE      The bed (audio/spheric_futuristic.wav, ElevenLabs) is sent
//                  into the hall, and its DRY part comes from a point circling
//                  high overhead — `orbitHeight` up, `orbitRadius` out from
//                  wherever you stand, one lap every `orbitPeriod` seconds —
//                  so it drifts slowly round and over you while the hall
//                  itself stays put. Its level is flat over that distance
//                  (refDistance beyond the orbit): only the direction moves.
//
//   YOUR STEPS AND THE SPHERES   Footsteps (js/walk-feel.js) are sent into the
//                  hall too, so every step on the map rings out; and opening a
//                  sphere's picture plays a soft bell (one note of a major
//                  pentatonic per sphere, so neighbours differ but always
//                  agree), dry and into the hall. Both through the hook
//                  window.MapRoomSound, which does nothing outside the room.
//
// THE GATE is the room's own visibility. The teleport shows the map assembly
// on arrival and hides it on the way back (zone-b-map-root `shown`, a pure
// object3D.visible flip), so "is #zone-b-map visible" is exactly "is the
// visitor in the map room". Everything fades up on arrival and down on
// leaving; the bed's element is paused once the fade has run.
//
// The same three rules as the park's and the corridor's recordings (see
// js/zone-b-audio.js for the long versions):
//   STREAMED, NOT DECODED — the bed is an HTMLAudioElement into
//     PositionalAudio.setMediaElementSource, never resident as PCM.
//   THE LISTENER IS SHARED — AudioKit.getListener() (js/audio.js); the hall
//     returns into its input, so it follows the page's master level.
//   AND IT NEEDS A GESTURE — built on the first one; the teleport click into
//     the room always is one.
//
// LIFECYCLE NAMES: nothing here is called play() or pause(). Those are
// A-Frame's own component lifecycle methods, called on every component when
// the scene starts; overriding play() once crashed scene start-up and stopped
// every entity after the map from ticking.
//
// WAV, not mp3: mp3 pads the start and end with silence, which a 33 s loop
// would repeat as an audible gap.
//
// TUNABLES (index.html, on #zone-b-map) — by ear, in this order:
//   reverbLevel   how much hall you hear (its return level)
//   reverbTime / preDelay   how big: decay seconds / ms before the walls answer
//   volume        the bed overall;  dry  its circling direct part (0 = hall only)
//   orbitHeight / orbitRadius / orbitPeriod   where and how slowly it circles
//   stepsReverb   how much of each footstep goes into the hall
//   chimeVolume / chimeReverb   the sphere bell, dry / into the hall
//   fadeIn / fadeOut, enabled
// ================================================================
AFRAME.registerComponent("map-room-audio", {
  schema: {
    enabled: { type: "boolean", default: true },
    src: { type: "string", default: "audio/spheric_futuristic.wav" },

    // ---- the hall ----
    reverbLevel: { type: "number", default: 0.8 },
    reverbTime: { type: "number", default: 5.5 }, // s to -60 dB
    preDelay: { type: "number", default: 0.08 }, // s before the tail

    // ---- the bed ----
    volume: { type: "number", default: 0.25 },
    dry: { type: "number", default: 0.5 }, // circling direct part, x volume
    wet: { type: "number", default: 1.0 }, // sent into the hall, x volume

    // ---- the orbit (world metres / seconds) ----
    orbitHeight: { type: "number", default: 12 },
    orbitRadius: { type: "number", default: 10 },
    orbitPeriod: { type: "number", default: 75 },

    // ---- what else rings in the hall ----
    stepsReverb: { type: "number", default: 0.5 },
    chimeVolume: { type: "number", default: 0.1 },
    chimeReverb: { type: "number", default: 0.35 },

    fadeIn: { type: "number", default: 2.5 },
    fadeOut: { type: "number", default: 1.0 },
  },

  // Major pentatonic from C5 (Hz): the sphere bell's notes.
  NOTES: [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5],

  init: function () {
    this.built = false;
    this.open = false; // is the map room showing
    this.gestured = false;
    this.media = null; // the bed's HTMLAudioElement
    this._cam = new THREE.Vector3();

    // The hook for walk-feel (steps) and map-focus (the bell). Inert outside
    // the room and before the graph exists.
    const self = this;
    window.MapRoomSound = {
      send: function (node, kind) { self.send(node, kind); },
      chime: function (index) { self.chime(index); },
    };

    this.onGesture = () => {
      this.gestured = true;
      AudioKit.resume();
      this.dropGesture();
    };
    this.gestureEvents = ["pointerdown", "mousedown", "touchstart", "keydown"];
    this.dropGesture = () =>
      this.gestureEvents.forEach((t) => window.removeEventListener(t, this.onGesture, true));
    this.gestureEvents.forEach((t) => window.addEventListener(t, this.onGesture, true));

    // Leaving the tab is leaving the room, as far as sound goes.
    this.onVisibility = () => {
      if (!this.built) return;
      if (document.hidden) this.media.pause();
      else if (this.open) this.startMedia();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
  },

  // ---------------------------------------------------------------
  // THE GRAPH, built once on the first visit after a gesture:
  //   hallIn -> convolver -> hallOut -> listener input
  //   bed element -> PositionalAudio (circling, dry) -> listener
  //               \-> bedSend -> hallIn
  // ---------------------------------------------------------------
  build: function () {
    if (this.built) return true;
    if (typeof THREE === "undefined" || typeof AudioKit === "undefined") return false;
    AudioKit.resume();
    const listener = AudioKit.getListener();
    if (!listener) {
      console.warn("[map room audio] no AudioListener yet; the map room will be silent");
      return false;
    }
    const ctx = listener.context;
    const d = this.data;
    this.ctx = ctx;

    // The hall.
    this.hallIn = ctx.createGain();
    this.conv = ctx.createConvolver();
    this.conv.normalize = true;
    this.conv.buffer = this.impulse(ctx, d.reverbTime, d.preDelay);
    this.hallOut = ctx.createGain();
    this.hallOut.gain.value = 0;
    this.hallIn.connect(this.conv);
    this.conv.connect(this.hallOut);
    this.hallOut.connect(listener.getInput());

    // The bed: streamed, positional, on a holder that circles overhead.
    const el = new Audio();
    el.src = d.src;
    el.loop = true;
    el.preload = "auto";
    el.crossOrigin = null; // same origin
    const audio = new THREE.PositionalAudio(listener);
    audio.setMediaElementSource(el);
    // Flat over the orbit's distance (~16 m): only the direction moves.
    audio.setDistanceModel("inverse");
    audio.setRefDistance(40);
    audio.setRolloffFactor(1);
    audio.gain.gain.value = 0;
    this.holder = new THREE.Object3D();
    this.holder.add(audio);
    this.el.sceneEl.object3D.add(this.holder); // world space: it follows the camera
    this.bedSend = ctx.createGain();
    this.bedSend.gain.value = 0;
    audio.source.connect(this.bedSend);
    this.bedSend.connect(this.hallIn);

    this.media = el;
    this.audio = audio;
    this.built = true;
    console.log(
      `[map room audio] built — hall ${d.reverbTime} s / pre ${d.preDelay * 1000} ms, ` +
        `${d.src} circling ${d.orbitRadius} m out, ${d.orbitHeight} m up, every ${d.orbitPeriod} s`
    );
    return true;
  },

  // THE HALL'S IMPULSE RESPONSE: stereo noise, an envelope falling 60 dB over
  // `secs`, a one-pole low-pass that closes as it decays (bright early, dark
  // late), a handful of early reflections just after the pre-delay, and a
  // 20 ms fade-in so the tail does not click.
  impulse: function (ctx, secs, pre) {
    const rate = ctx.sampleRate;
    const p0 = Math.floor(rate * pre);
    const n = p0 + Math.ceil(rate * secs);
    const buf = ctx.createBuffer(2, n, rate);
    for (let c = 0; c < 2; c++) {
      const out = buf.getChannelData(c);
      for (let k = 0; k < 6; k++) {
        const i = p0 + Math.floor(rate * (0.008 + Math.random() * 0.11));
        if (i < n) out[i] += (Math.random() < 0.5 ? -1 : 1) * (0.5 - k * 0.05);
      }
      let y = 0;
      for (let i = p0; i < n; i++) {
        const t = (i - p0) / rate;
        const env = Math.exp((-6.9 * t) / secs);
        const a = 0.85 - 0.7 * Math.min(1, t / secs);
        y += a * (Math.random() * 2 - 1 - y);
        out[i] += y * env * Math.min(1, t / 0.02);
      }
    }
    return buf;
  },

  // ---------------------------------------------------------------
  // The hook's two calls.
  // ---------------------------------------------------------------
  // A sound's node into the hall (its dry path is the caller's own).
  send: function (node, kind) {
    if (!this.built || !this.open || !node) return;
    const amount = kind === "steps" ? this.data.stepsReverb : 1;
    if (amount <= 0) return;
    const g = this.ctx.createGain();
    g.gain.value = amount;
    node.connect(g);
    g.connect(this.hallIn);
  },

  // A soft bell: three partials, a 4 ms attack, ~1.6 s decay; the note from
  // the sphere's index. Dry at chimeVolume, the rest into the hall.
  chime: function (index) {
    if (!this.built || !this.open) return;
    const ctx = this.ctx;
    if (ctx.state !== "running") return;
    const d = this.data;
    const now = ctx.currentTime;
    const f0 = this.NOTES[Math.abs(index | 0) % this.NOTES.length];
    const out = ctx.createGain();
    out.gain.value = 1;
    const dry = ctx.createGain();
    dry.gain.value = d.chimeVolume;
    out.connect(dry);
    dry.connect(AudioKit.getListener().getInput());
    const wet = ctx.createGain();
    wet.gain.value = d.chimeReverb;
    out.connect(wet);
    wet.connect(this.hallIn);
    [
      [1, 1.0, 1.6],
      [2.01, 0.35, 0.9],
      [3.0, 0.12, 0.5],
    ].forEach(([ratio, amp, decay]) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f0 * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(amp, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      o.connect(g).connect(out);
      o.start(now);
      o.stop(now + decay + 0.05);
    });
  },

  // ---------------------------------------------------------------
  // The gate, and the orbit.
  // ---------------------------------------------------------------
  // Visible only if the root AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  ramp: function (param, to, secs) {
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(to, now + Math.max(0.01, secs));
  },

  levels: function (secs) {
    const d = this.data;
    const on = this.open && d.enabled ? 1 : 0;
    this.ramp(this.audio.gain.gain, d.volume * d.dry * on, secs);
    this.ramp(this.bedSend.gain, d.volume * d.wet * on, secs);
    this.ramp(this.hallOut.gain, d.reverbLevel * on, secs);
  },

  // NOT `play`: see LIFECYCLE NAMES in the header.
  startMedia: function () {
    if (!this.media) return;
    const p = this.media.play();
    if (p && p.catch) p.catch(function () {}); // autoplay refusal: stay silent
  },

  tick: function (t) {
    if (!this.data.enabled) return;
    const want = this.inRoom();
    if (want && !this.built) {
      if (!this.gestured || !this.build()) return;
    }
    if (!this.built) return;

    if (want !== this.open) {
      this.open = want;
      clearTimeout(this.pauseTimer);
      if (want) this.startMedia();
      this.levels(want ? this.data.fadeIn : this.data.fadeOut);
      // Paused only after the fade has run, or it would cut off mid-breath.
      if (!want) {
        this.pauseTimer = setTimeout(() => {
          if (!this.open) this.media.pause();
        }, this.data.fadeOut * 1000 + 120);
      }
    }

    if (!this.open) return;
    // THE ORBIT: round the camera, high overhead.
    const cam = this.el.sceneEl.camera;
    if (!cam) return;
    cam.getWorldPosition(this._cam);
    const d = this.data;
    const a = ((t / 1000) * 2 * Math.PI) / Math.max(1, d.orbitPeriod);
    this.holder.position.set(
      this._cam.x + d.orbitRadius * Math.cos(a),
      d.orbitHeight,
      this._cam.z + d.orbitRadius * Math.sin(a)
    );
  },

  // Retuning by hand should not need a reload.
  update: function (oldData) {
    if (!this.built || !Object.keys(oldData).length) return;
    const d = this.data;
    if (d.reverbTime !== oldData.reverbTime || d.preDelay !== oldData.preDelay) {
      this.conv.buffer = this.impulse(this.ctx, d.reverbTime, d.preDelay);
    }
    if (!d.enabled && this.open) this.open = false;
    this.levels(0.2);
  },

  remove: function () {
    this.dropGesture();
    document.removeEventListener("visibilitychange", this.onVisibility);
    clearTimeout(this.pauseTimer);
    window.MapRoomSound = null;
    if (this.media) {
      this.media.pause();
      this.media.src = "";
    }
    if (this.holder && this.holder.parent) this.holder.parent.remove(this.holder);
    if (this.hallOut) this.hallOut.disconnect();
    this.built = false;
  },
});
