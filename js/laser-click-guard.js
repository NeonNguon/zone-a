// ================================================================
// Laser click guard — one trigger, one click (VR only).
//
// A-Frame's laser cursors (laser-controls on #leftHand / #rightHand) click
// on their own hand's triggerup, but ALSO on the XR session's selectstart /
// selectend — and those fire for EITHER controller. So pulling the right
// trigger made the LEFT laser click too, on whatever it happened to point at
// (a bench, the guide, a terminal, the focus view's dim).
//
// This guard drops those echoes everywhere in the scene: a click fired by a
// laser only counts if that hand's own trigger is down or was released a
// moment ago. It listens in the capture phase on the scene, so the echo is
// stopped before any entity sees it. Clicks from anything else (the desktop
// mouse cursor) carry no laser hand and pass untouched, so desktop is
// unaffected.
//
// Tunable: LaserClickGuard.graceMs (default 400) — how long after a hand's
// triggerup its click still counts (the session's selectend and the
// gamepad's triggerup arrive in either order). LaserClickGuard.enabled
// (default true) switches it off from the console.
// ================================================================
(function () {
  const HANDS = ["rightHand", "leftHand"];
  const state = {};
  const guard = { graceMs: 400, enabled: true };
  window.LaserClickGuard = guard;

  function install() {
    const scene = document.querySelector("a-scene");
    if (!scene) return;

    HANDS.forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      const s = (state[id] = { down: false, upAt: -Infinity });
      el.addEventListener("triggerdown", function () {
        s.down = true;
      });
      el.addEventListener("triggerup", function () {
        s.down = false;
        s.upAt = performance.now();
      });
    });

    scene.addEventListener(
      "click",
      function (e) {
        if (!guard.enabled) return;
        const c = e.detail && e.detail.cursorEl;
        const s = c && state[c.id];
        if (!s) return; // not one of the lasers
        if (s.down || performance.now() - s.upAt < guard.graceMs) return;
        e.stopImmediatePropagation();
        e.stopPropagation();
      },
      true
    );
  }

  // The hands exist once the scene has parsed; listen from load onward.
  function whenSceneReady() {
    const scene = document.querySelector("a-scene");
    if (!scene) return;
    if (scene.hasLoaded) install();
    else scene.addEventListener("loaded", install, { once: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", whenSceneReady);
  } else {
    whenSceneReady();
  }
})();
