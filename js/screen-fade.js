// ================================================================
// ScreenFade — the one full-view black fade, shared.
//
// It began as the bench's fade (js/bench-sit.js: sitting down and standing
// up dip to black for a moment); the guided tour (js/tour.js) fades the same
// way between its stops, so the quad lives here now and both use it. Same
// quad, same look: drawn the transition-glitch way (an NDC vertex shader, so
// it covers each eye in VR), on the camera, depth test off, renderOrder
// 10000, built on first use and drawn only while it is not fully clear.
//
// It steps on a SYSTEM tick (systems tick every frame, in and out of a WebXR
// session), not on whichever bench happens to tick first.
//
// API
//   ScreenFade.to(alpha, ms, done?)   fade from where it is now to alpha
//                                     (0 clear .. 1 black) over ms, then
//                                     call done. Replaces any fade in flight
//                                     (that one's done is dropped).
//   ScreenFade.dip(cb, inMs, outMs)   black, cb() at full black, clear again.
//                                     Ignored (returns false) mid-fade: the
//                                     bench's re-click guard.
//   ScreenFade.busy()                 a fade is in flight
//   ScreenFade.alpha                  current opacity
//   ScreenFade.ORDER                  its renderOrder (10000)
// ================================================================
(function () {
  const ORDER = 10000;

  const SF = {
    ORDER: ORDER,
    alpha: 0,
    mesh: null,
    mat: null,
    fade: null, // { from, to, t0, dur, done }

    ensure: function () {
      if (this.mesh) return true;
      const camEl = document.getElementById("camera");
      if (!camEl || !camEl.object3D) return false;
      this.mat = new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 } },
        vertexShader:
          "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader:
          "uniform float uA; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, uA); }",
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = ORDER;
      this.mesh.visible = false;
      camEl.object3D.add(this.mesh);
      return true;
    },

    to: function (alpha, ms, done) {
      if (!this.ensure()) {
        // No camera (cannot happen once the scene exists): no fade, but the
        // caller's sequence must still run.
        this.alpha = alpha;
        if (done) done();
        return;
      }
      this.fade = {
        from: this.alpha,
        to: alpha,
        t0: performance.now(),
        dur: Math.max(1, ms),
        done: done || null,
      };
      this.mesh.visible = true;
    },

    dip: function (cb, inMs, outMs) {
      if (!this.ensure() || this.fade) return false;
      this.to(1, inMs, () => {
        cb();
        this.to(0, outMs);
      });
      return true;
    },

    busy: function () {
      return !!this.fade;
    },

    step: function () {
      const f = this.fade;
      if (!f) return;
      const k = Math.min(1, (performance.now() - f.t0) / f.dur);
      this.alpha = f.from + (f.to - f.from) * k;
      this.mat.uniforms.uA.value = this.alpha;
      if (k < 1) return;
      this.fade = null;
      if (this.alpha <= 0) this.mesh.visible = false;
      if (f.done) f.done();
    },
  };

  AFRAME.registerSystem("screen-fade", {
    tick: function () {
      if (SF.fade) SF.step();
    },
  });

  window.ScreenFade = SF;
})();
