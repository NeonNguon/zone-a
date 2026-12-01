// ================================================================
// map-room-audio — a quiet background bed for the Zone B map room.
//
// One looping track (audio/spheric_futuristic.wav), NOT positional: it is the
// room's air, the same everywhere on the map, rather than a sound coming from
// somewhere. Sits on #zone-b-map, the map room's root.
//
// THE GATE is the room's own visibility. The teleport shows the map assembly
// on arrival and hides it on the way back (zone-b-map-root `shown`, a pure
// object3D.visible flip), so "is #zone-b-map visible" is exactly "is the
// visitor in the map room". The bed fades up on arrival and down on leaving,
// and the element is paused once the fade has run.
//
// The same three rules as the park's and the corridor's recordings (see
// js/zone-b-audio.js for the long versions):
//   STREAMED, NOT DECODED — an HTMLAudioElement into
//     THREE.Audio.setMediaElementSource, so the file is never resident as PCM.
//   THE LISTENER IS SHARED — AudioKit.getListener() (js/audio.js).
//   AND IT NEEDS A GESTURE — built on the first one; the teleport click into
//     the room always is one.
//
// WAV, not mp3, on purpose: mp3 pads the start and end with a few ms of
// silence, which a 33 s loop would repeat as an audible gap. The WAV loops
// clean. Nothing is fetched until the first visit to the room.
//
// TUNABLES (index.html, on #zone-b-map):
//   volume   how loud the bed is — quiet by default, under everything
//   fadeIn / fadeOut   seconds
//   enabled  false silences it without removing it
// ================================================================
AFRAME.registerComponent("map-room-audio", {
  schema: {
    enabled: { type: "boolean", default: true },
    src: { type: "string", default: "audio/spheric_futuristic.wav" },
    volume: { type: "number", default: 0.25 },
    fadeIn: { type: "number", default: 2.5 },
    fadeOut: { type: "number", default: 1.0 },
  },

  init: function () {
    // TEMPORARY DEBUG SWITCH (remove after the VR bisect): ?nomapsound turns
    // the whole component off — no gesture listeners, no tick work.
    this.debugOff = /[?&]nomapsound(?![a-z])/.test(location.search) || (function(){try{return localStorage.getItem('debug-nomapsound')==='1'}catch(e){return false}})();
    if (this.debugOff) {
      console.log("[map room audio] off (?nomapsound)");
      this.dropGesture = function () {};
      this.onVisibility = function () {};
      return;
    }
    this.built = false;
    this.open = false; // is the map room showing
    this.gestured = false;
    this.el_ = null; // the HTMLAudioElement
    this.audio = null; // the THREE.Audio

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
      if (document.hidden) this.el_.pause();
      else if (this.open) this.play();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
  },

  build: function () {
    if (this.built) return true;
    if (typeof THREE === "undefined" || typeof AudioKit === "undefined") return false;
    AudioKit.resume();
    const listener = AudioKit.getListener();
    if (!listener) {
      console.warn("[map room audio] no AudioListener yet; the map room will be silent");
      return false;
    }
    const el = new Audio();
    el.src = this.data.src;
    el.loop = true;
    el.preload = "auto";
    el.crossOrigin = null; // same origin
    const audio = new THREE.Audio(listener);
    audio.setMediaElementSource(el);
    audio.gain.gain.value = 0; // faded up by the gate
    this.el_ = el;
    this.audio = audio;
    this.built = true;
    console.log(`[map room audio] built — ${this.data.src} at volume ${this.data.volume}`);
    return true;
  },

  // Visible only if the root AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  ramp: function (to, secs) {
    const g = this.audio.gain.gain;
    const now = this.audio.context.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(to, now + Math.max(0.01, secs));
  },

  play: function () {
    const p = this.el_.play();
    if (p && p.catch) p.catch(function () {}); // autoplay refusal: stay silent
  },

  tick: function () {
    if (this.debugOff || !this.data.enabled) return;
    const want = this.inRoom();
    if (want && !this.built) {
      if (!this.gestured || !this.build()) return;
    }
    if (!this.built || want === this.open) return;
    this.open = want;
    clearTimeout(this.pauseTimer);
    if (want) {
      this.play();
      this.ramp(this.data.volume, this.data.fadeIn);
    } else {
      this.ramp(0, this.data.fadeOut);
      // Paused only after the fade has run, or it would cut off mid-breath.
      this.pauseTimer = setTimeout(() => {
        if (!this.open) this.el_.pause();
      }, this.data.fadeOut * 1000 + 120);
    }
  },

  // Retuning by hand (volume, enabled) should not need a reload.
  update: function (oldData) {
    if (!this.built || !Object.keys(oldData).length) return;
    if (!this.data.enabled && this.open) {
      this.open = false;
      this.ramp(0, this.data.fadeOut);
    } else if (this.open) {
      this.ramp(this.data.volume, 0.2);
    }
  },

  remove: function () {
    this.dropGesture();
    document.removeEventListener("visibilitychange", this.onVisibility);
    clearTimeout(this.pauseTimer);
    if (this.el_) {
      this.el_.pause();
      this.el_.src = "";
    }
    this.built = false;
  },
});
