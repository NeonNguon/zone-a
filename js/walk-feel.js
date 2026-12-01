// ================================================================
// walk-feel — the feel of walking: footsteps (desktop and VR) and a subtle
// head bob (DESKTOP ONLY). On #rig.
//
// Free walking used to feel like gliding on rails. Both effects here are
// driven by ONE number, the horizontal distance actually walked, so the
// step sound and the bob stay in step and both stop the instant the visitor
// stops.
//
// WHAT COUNTS AS WALKING
//   Desktop  the camera entity's horizontal movement in the world: that is
//            what wasd-controls moves (its local position), measured AFTER
//            rig-collision has had its say, so pushing into a wall without
//            moving counts for nothing.
//   VR       stick locomotion only: the RIG's horizontal movement, minus
//            whatever stick-turn shifted it by to pivot round the head (it
//            records that: shiftX / shiftZ, js/components.js). Walking in
//            the real playspace moves the camera inside the rig, not the
//            rig, so it never counts — real feet already make their sound.
//   Measured in tock, i.e. after every tick of the frame (locomotion,
//   wasd, the collision clamp), so it is the movement that really
//   happened.
//   Never counted: jumps. While the screen fade (benches, the tour) or the
//   teleport glitch is running, on enter-vr / exit-vr, and on any single
//   frame that moved further than a walking step could (maxSpeed), the
//   baseline is simply reset. Nothing at all while seated on a bench or
//   while the guided tour runs (Tour.active).
//
// COST: standing still, one distance check a frame.
//
// TUNABLES (setAttribute on #rig, live):
//   steps      true   footstep sounds
//   bob        true   desktop head bob
//   stride     0.7    metres per step in VR (stick walking at 2 m/s)
//   screenStride 2.2  metres per step on a screen (wasd walks at ~5 m/s)
//   bobHeight  0.05   metres, the bob's depth (off under prefers-reduced-motion)
//   volume     0.3    footstep level (the guides and memories play at ~1)
//   outdoorSounds  audio/steps/park-1..11.wav      steps on the park's ground
//   indoorSounds   audio/steps/terrazzo-1..8.wav   steps indoors (rooms,
//                  hallways, the apartment building, the map)
//   sounds     ""     comma-separated files used EVERYWHERE instead of the
//                     two above; all empty = synthesised steps
//   maxSpeed   15     m/s; anything faster in one frame is a jump, not a step
// ================================================================
AFRAME.registerComponent("walk-feel", {
  schema: {
    steps: { type: "boolean", default: true },
    bob: { type: "boolean", default: true },
    stride: { type: "number", default: 0.7 }, // VR: stick walking, 2 m/s
    // On a screen wasd-controls walks faster (~5 m/s, index.html): a step
    // every 0.7 m would be a drum roll, so a screen's stride is longer
    // (~2.3 steps/s at full speed).
    screenStride: { type: "number", default: 2.2 },
    bobHeight: { type: "number", default: 0.05 },
    volume: { type: "number", default: 0.3 },
    // The recorded footsteps (cut by tools/cut-steps.py): park ground
    // outdoors, terrazzo indoors (see ground()). `sounds`, when set, is used
    // everywhere instead. All three empty: the synthesised step.
    sounds: { type: "string", default: "" },
    outdoorSounds: { type: "string", default: "audio/steps/park-1.wav, audio/steps/park-2.wav, audio/steps/park-3.wav, audio/steps/park-4.wav, audio/steps/park-5.wav, audio/steps/park-6.wav, audio/steps/park-7.wav, audio/steps/park-8.wav, audio/steps/park-9.wav, audio/steps/park-10.wav, audio/steps/park-11.wav" },
    indoorSounds: { type: "string", default: "audio/steps/terrazzo-1.wav, audio/steps/terrazzo-2.wav, audio/steps/terrazzo-3.wav, audio/steps/terrazzo-4.wav, audio/steps/terrazzo-5.wav, audio/steps/terrazzo-6.wav, audio/steps/terrazzo-7.wav, audio/steps/terrazzo-8.wav" },
    maxSpeed: { type: "number", default: 15 },
  },

  init: function () {
    this.camEl = document.getElementById("camera");
    this.turner = null; // stick-turn, found on first use
    this.last = new THREE.Vector3();
    this.cur = new THREE.Vector3();
    this._shift = new THREE.Vector3();
    this.hasLast = false;
    this.walked = 0; // metres walked since the current walk began
    this.steps = 0; // footfalls this visit (for the console)
    this.total = 0; // metres walked this visit (for the console)
    this.walking = false;
    this.stillFor = 0; // ms without movement

    // The bob (desktop only): its current offset, and whether the visitor
    // asked the system for less motion.
    this.bobY = 0;
    this.reducedMotion = false;
    if (window.matchMedia) {
      this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reducedMotion = this.motionQuery.matches;
      this.onMotionPref = (e) => {
        this.reducedMotion = e.matches;
        if (e.matches) this.resetBob();
      };
      if (this.motionQuery.addEventListener) {
        this.motionQuery.addEventListener("change", this.onMotionPref);
      }
    }

    // Load the recorded steps once the visitor is in (decoding needs no
    // running context, only the context itself), so the first step is
    // never silent.
    this.sets = {}; // file list -> { buffers, last }
    this.onStart = () => this.preload();
    if (this.el.sceneEl.exhibitionStarted) this.preload();
    else this.el.sceneEl.addEventListener("exhibitionstart", this.onStart, { once: true });

    this.onModeSwitch = () => {
      this.hasLast = false; // the measured thing changes: new baseline
      this.endWalk();
      this.resetBob(); // NO camera offset in VR, from the very first frame
    };
    this.el.sceneEl.addEventListener("enter-vr", this.onModeSwitch);
    this.el.sceneEl.addEventListener("exit-vr", this.onModeSwitch);
  },

  update: function () {
    if (!this.data.bob) this.resetBob();
  },

  remove: function () {
    this.el.sceneEl.removeEventListener("enter-vr", this.onModeSwitch);
    this.el.sceneEl.removeEventListener("exit-vr", this.onModeSwitch);
    this.el.sceneEl.removeEventListener("exhibitionstart", this.onStart);
    if (this.motionQuery && this.motionQuery.removeEventListener) {
      this.motionQuery.removeEventListener("change", this.onMotionPref);
    }
    this.endWalk();
    this.resetBob();
  },

  // Is something other than walking moving the visitor right now?
  jumping: function () {
    if (window.ScreenFade && window.ScreenFade.busy()) return true;
    const g = this.camEl && this.camEl.components["transition-glitch"];
    return !!(g && g.active);
  },

  // Where the walking is measured, in world x/z (see the header).
  sample: function (vr, out) {
    if (vr) {
      const p = this.el.object3D.position; // the rig is a scene child
      out.set(p.x, 0, p.z);
    } else {
      this.camEl.object3D.getWorldPosition(out);
      out.y = 0;
    }
    return out;
  },

  // stick-turn's shift since last frame (VR), consumed.
  turnShift: function (out) {
    if (!this.turner) {
      const el = document.querySelector("[stick-turn]");
      this.turner = (el && el.components["stick-turn"]) || null;
    }
    const t = this.turner;
    if (!t) return out.set(0, 0, 0);
    out.set(t.shiftX || 0, 0, t.shiftZ || 0);
    t.shiftX = 0;
    t.shiftZ = 0;
    return out;
  },

  tock: function (time, dt) {
    if (!this.camEl) return;
    const vr = this.el.sceneEl.is("vr-mode");
    const p = this.sample(vr, this.cur);
    const shift = this.turnShift(this._shift);
    if (!this.hasLast) {
      this.last.copy(p);
      this.hasLast = true;
      return;
    }
    let dx = p.x - this.last.x - (vr ? shift.x : 0);
    let dz = p.z - this.last.z - (vr ? shift.z : 0);
    this.last.copy(p);
    if (this.bobY !== 0) this.settleBob(dt, vr); // only while it is off rest
    if (dx === 0 && dz === 0) return this.still(dt);

    const d = Math.sqrt(dx * dx + dz * dz);
    const seated = typeof BenchSit !== "undefined" && !!BenchSit.seated;
    const touring = !!(window.Tour && window.Tour.active);
    // A walking step's worth for this frame — the frame time capped at
    // 100 ms, so a long stall (a hidden tab coming back) never stretches it
    // to cover a jump: at most ~0.65 m.
    const limit = (this.data.maxSpeed * Math.min(Math.max(dt || 16, 16), 100)) / 1000 + 0.05;
    if (seated || touring || this.jumping() || d > limit) {
      this.endWalk(); // a jump or a lock: no step, no bob
      return;
    }
    if (d < 1e-4) return this.still(dt); // turning rounding, head jitter
    this.step(d, vr);
  },

  strideFor: function (vr) {
    return Math.max(0.1, vr ? this.data.stride : this.data.screenStride);
  },

  // Moved d metres by walking this frame. A walk starts half a stride
  // before its first footfall, so the first step comes soon, not a whole
  // stride in; every stride after that is a footfall.
  step: function (d, vr) {
    this.stillFor = 0;
    const stride = this.strideFor(vr);
    if (!this.walking) {
      this.walking = true;
      this.walked = stride / 2;
    }
    const before = Math.floor(this.walked / stride);
    this.walked += d;
    this.total += d;
    if (Math.floor(this.walked / stride) > before) this.footfall(vr);
    this.bob(vr, stride);
  },

  // ---- head bob (desktop only) --------------------------------------------
  // WHERE: on the three.js camera INSIDE #camera (A-Frame's camera component
  // makes it a child of the entity, at local 0 0 0), never on the entity or
  // the rig. Everything that reads or writes heights — bench-sit (the
  // entity's y), TeleportRig, rig-collision, the focus stage's anchor, the
  // audio listener, walk-feel's own measuring — uses the entity or the rig,
  // so none of it ever sees the bob; only the rendered view moves.
  // SHAPE: vertical only; one down-up cycle per step, lowest at the
  // footfall: -bobHeight x (0.5 + 0.5 cos(2 pi x phase)), phase = walked /
  // stride (0 at a footfall). A walk starts at phase 0.5, the top, and the
  // depth eases in over its first step.
  // NEVER IN VR: no offset at all in vr-mode, and enter-vr zeroes it.
  bobOK: function (vr) {
    return !vr && this.data.bob && !this.reducedMotion && this.data.bobHeight > 0;
  },

  viewCam: function () {
    return this.camEl && this.camEl.getObject3D("camera");
  },

  bob: function (vr, stride) {
    if (!this.bobOK(vr)) return;
    const cam = this.viewCam();
    if (!cam) return;
    const phase = this.walked / stride;
    const ease = Math.min(1, Math.max(0, phase - 0.5)); // over the first step
    const e = ease * ease * (3 - 2 * ease); // smooth
    this.bobY = -this.data.bobHeight * e * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase));
    cam.position.y = this.bobY;
  },

  // Stopped (or a jump): glide back to rest, then exactly rest.
  settleBob: function (dt, vr) {
    const cam = this.viewCam();
    if (vr || !cam) return this.resetBob();
    if (this.walking) return; // walking: bob() owns it
    this.bobY *= Math.exp(-(dt || 16) / 70);
    if (Math.abs(this.bobY) < 0.0005) return this.resetBob();
    cam.position.y = this.bobY;
  },

  resetBob: function () {
    this.bobY = 0;
    const cam = this.viewCam();
    if (cam) cam.position.y = 0;
  },

  // One foot down.
  footfall: function (vr) {
    this.steps++;
    if (this.data.steps) this.playStep(vr);
  },

  // ---- footsteps ----------------------------------------------------------
  // Non-positional, through AudioKit's one AudioContext (js/audio.js) into
  // its listener's input, so it follows the page's master level; never a
  // second context. Silent until that context is running (it resumes in
  // the visitor's first click). With `sounds` set, one of those files at
  // random (never the same twice running); without, a synthesised
  // footfall: a short low thump of filtered noise with a fast decay, and a
  // fainter scuff over it. Either way each step varies a little in pitch
  // and level, and alternates slightly left / right.
  audio: function () {
    const listener = window.AudioKit && AudioKit.getListener();
    const ctx = listener && listener.context;
    if (!ctx || ctx.state !== "running") return null;
    return { ctx: ctx, out: listener.getInput() };
  },

  playStep: function (vr) {
    const a = this.audio();
    if (!a) return;
    const ctx = a.ctx;
    const now = ctx.currentTime;
    this.side = this.side === 1 ? -1 : 1;
    const rand = (lo, hi) => lo + Math.random() * (hi - lo);
    const level = this.data.volume * rand(0.8, 1);
    const rate = rand(0.9, 1.1);

    // The step's own little chain: [source] -> gain -> pan -> listener.
    const gain = ctx.createGain();
    let tail = gain;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = 0.12 * this.side;
      gain.connect(pan);
      tail = pan;
    }
    tail.connect(a.out);
    // In the map room, every step also rings in its hall (js/map-room-audio.js;
    // the hook does nothing anywhere else).
    if (window.MapRoomSound) window.MapRoomSound.send(tail, "steps");

    const list = this.listFor(vr);
    const files = this.files(list);
    if (files.length) {
      const buf = this.pickBuffer(ctx, list);
      if (!buf) return; // still loading: this step is silent, not synthesised
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      gain.gain.value = level;
      src.connect(gain);
      src.start(now);
      return;
    }

    // Synthesised: a low thump and a faint scuff, from one noise buffer.
    const noise = this.noiseBuffer(ctx);
    const voice = (type, freq, q, peak, decay) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.playbackRate.value = rate;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq * rate;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.006); // soft attack
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      src.connect(f).connect(g).connect(gain);
      src.start(now, Math.random() * 0.1);
      src.stop(now + decay + 0.02);
    };
    gain.gain.value = level;
    // (Low-passed noise is quiet: these gains bring a step to ~16 dB under
    // the guides' voices at volume 0.3.)
    voice("lowpass", rand(220, 300), 0.9, 5.0, rand(0.11, 0.15)); // the heel
    voice("bandpass", rand(1100, 1500), 0.7, 0.8, rand(0.06, 0.09)); // the scuff
  },

  // White noise, 0.25 s, made once per context.
  noiseBuffer: function (ctx) {
    if (this._noise && this._noise.ctx === ctx) return this._noise.buf;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.25), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    this._noise = { ctx: ctx, buf: buf };
    return buf;
  },

  files: function (list) {
    return String(list || "")
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean);
  },

  // INDOORS: in the apartment building or on the map (both sub-spaces), or
  // inside one of the floorplan's rooms or hallways (rig-collision's own
  // walkable rectangles, tagged room:… / hall:…). Anywhere else on the main
  // floor — the park's square and lawn — is OUTDOORS.
  indoors: function () {
    const shown = (id, name) => {
      const el = document.getElementById(id);
      const c = el && el.components && el.components[name];
      return !!(c && c.data.shown);
    };
    if (shown("zone-a-corridor", "corridor-root") || shown("zone-b-map", "zone-b-map-root")) {
      return true;
    }
    const col = this.el.components["rig-collision"];
    const rects = col && col.rects;
    if (!rects) return true;
    const p = this.camEl.object3D.getWorldPosition(this._probe || (this._probe = new THREE.Vector3()));
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (!r.tag || !(r.tag.indexOf("room:") === 0 || r.tag.indexOf("hall:") === 0)) continue;
      // A little margin: the walkable rects stop a body-width short of walls.
      if (p.x >= r.x0 - 0.5 && p.x <= r.x1 + 0.5 && p.z >= r.z0 - 0.5 && p.z <= r.z1 + 0.5) {
        return true;
      }
    }
    return false;
  },

  // The file list for this footfall.
  listFor: function () {
    if (this.data.sounds) return this.data.sounds;
    return this.indoors() ? this.data.indoorSounds : this.data.outdoorSounds;
  },

  preload: function () {
    const listener = window.AudioKit && AudioKit.getListener();
    const ctx = listener && listener.context;
    if (!ctx) return;
    [this.data.sounds, this.data.outdoorSounds, this.data.indoorSounds].forEach((l) => {
      if (l) this.loadSet(ctx, l);
    });
  },

  // One file list's decoded buffers, loading (fetch + decode) on first use.
  loadSet: function (ctx, list) {
    if (this.sets[list]) return this.sets[list];
    const files = this.files(list);
    const set = { buffers: files.map(() => null), last: -1 };
    this.sets[list] = set;
    files.forEach((url, i) => {
      fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .then((buf) => (set.buffers[i] = buf))
        .catch((e) => console.warn("walk-feel: could not load " + url, e));
    });
    return set;
  },

  // A decoded buffer from the list, never the same as last time; null
  // while none has loaded yet.
  pickBuffer: function (ctx, list) {
    const set = this.loadSet(ctx, list);
    const ready = [];
    set.buffers.forEach((b, i) => {
      if (b && (i !== set.last || set.buffers.length === 1)) ready.push(i);
    });
    if (!ready.length) return null;
    const i = ready[Math.floor(Math.random() * ready.length)];
    set.last = i;
    return set.buffers[i];
  },

  still: function (dt) {
    if (!this.walking) return;
    this.stillFor += dt || 16;
    if (this.stillFor > 120) this.endWalk(); // stopped
  },

  endWalk: function () {
    this.walking = false;
    this.stillFor = 0;
  },
});
