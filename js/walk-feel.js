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
//   screenStride 4.5  metres per step on a screen (wasd walks at ~11 m/s)
//   bobHeight  0.025  metres, the bob's depth
//   volume     0.3    footstep level (the guides and memories play at ~1)
//   sounds     ""     comma-separated audio files; "" = synthesised steps
//   maxSpeed   15     m/s; anything faster in one frame is a jump, not a step
// ================================================================
AFRAME.registerComponent("walk-feel", {
  schema: {
    steps: { type: "boolean", default: true },
    bob: { type: "boolean", default: true },
    stride: { type: "number", default: 0.7 }, // VR: stick walking, 2 m/s
    // On a screen wasd-controls walks at ~11 m/s: a step every 0.7 m would be
    // a drum roll, so a screen's stride is longer (~2.5 steps/s at speed).
    screenStride: { type: "number", default: 4.5 },
    bobHeight: { type: "number", default: 0.025 },
    volume: { type: "number", default: 0.3 },
    sounds: { type: "string", default: "" },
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

    this.onModeSwitch = () => {
      this.hasLast = false; // the measured thing changes: new baseline
      this.endWalk();
    };
    this.el.sceneEl.addEventListener("enter-vr", this.onModeSwitch);
    this.el.sceneEl.addEventListener("exit-vr", this.onModeSwitch);
  },

  remove: function () {
    this.el.sceneEl.removeEventListener("enter-vr", this.onModeSwitch);
    this.el.sceneEl.removeEventListener("exit-vr", this.onModeSwitch);
    this.endWalk();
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
  },

  // One foot down.
  footfall: function (vr) {
    this.steps++;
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
