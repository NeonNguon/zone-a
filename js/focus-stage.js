// ================================================================
// FocusStage — the shared VR-only "focus stage" for in-headset focus views.
//
// One stage at a time: a dark dim over the WHOLE scene, an anchor in front
// of the visitor at their real eye height, and focus content drawn ON TOP of
// everything (walls, nearby objects, the floor) so nothing can cut or cover
// it. While a stage is open, both lasers can hit ONLY focus content and the
// dim, the laser lines draw above the dim, and a laser click only counts
// from the hand whose trigger was pulled (see guardClicks). Desktop never touches this:
// open() does nothing outside vr-mode.
//
// Used by js/focus-vr.js (the nine Zone A pictures). Designed so the Zone B
// wall, the map and the info terminals can move onto it later.
//
// CONFIG — live from the console, applied at the NEXT open:
//   FocusStage.config.dimOpacity  0.9    how dark the scene goes (0..1)
//   FocusStage.config.distance    1.8    metres ahead of the eyes
//   FocusStage.config.eyeOffset   0      metres above (+) / below (-) eye level
//   FocusStage.config.lock        "body" "body": anchor rides the rig (follows
//                                        stick walking + turning, not the
//                                        head); "head": anchor rides the
//                                        camera (follows the head too)
//
// API
//   FocusStage.open({ distance?, onDimClick?, onClose? }) -> stage | null
//     Opens the stage (closing any other one first, through ITS onClose).
//     null outside vr-mode. distance overrides config.distance for this open.
//     onDimClick: the laser clicked the empty dimmed space.
//     onClose: the stage is being closed from outside (exit-vr, or another
//       open()); the owner should run its own close path (stop audio, ...)
//       and call stage.close(). Without it the stage just closes itself.
//   stage.anchor      A-Frame entity to parent content to. +z faces the eyes,
//                     origin at eye height. Its world pose is live every
//                     frame (stage.getWorldPose(pos, quat) reads it).
//   stage.scale       distance / 1.8: lay content out in metres for a 1.8 m
//                     view and scale by this to keep the same apparent size.
//   stage.distance    the distance actually used.
//   stage.close()     removes dim + anchor, restores lasers. Idempotent.
//   stage.isOpen      false once closed.
//   FocusStage.current          the open stage, or null.
//   FocusStage.onTop(el, order) -> restore()
//     Every mesh under el (now or later: text after its font, images after
//     they load, children added later) draws without depth test/write at
//     renderOrder `order`, i.e. over the dim and the scene. With depth off,
//     layering is by renderOrder ONLY; use FocusStage.ORDER. A nested onTop
//     call wins over an outer one for its own subtree. restore() puts the
//     original material values and renderOrder back.
//   FocusStage.ORDER  { dim, backing, image, control, text, laser }
//   FocusStage.CLICK_CLASS  "focus-clickable" — the class the lasers target
//                           while a stage is open.
// ================================================================
(function () {
  const REF_DISTANCE = 1.8;
  const CLICK_CLASS = "focus-clickable";
  const HANDS = ["rightHand", "leftHand"];
  const ORDER = {
    dim: 1000,
    backing: 1001,
    image: 1002,
    control: 1003,
    text: 1004,
    laser: 1100,
  };

  const config = {
    dimOpacity: 0.9,
    distance: REF_DISTANCE,
    eyeOffset: 0,
    lock: "body",
  };

  let current = null;

  function sceneEl() {
    return document.querySelector("a-scene");
  }

  function refreshRaycasters() {
    HANDS.forEach(function (id) {
      const el = document.getElementById(id);
      const rc = el && el.components && el.components.raycaster;
      if (rc) rc.refreshObjects();
    });
  }

  // ---- on-top drawing ----------------------------------------------------
  // Registrations are enforced right before every render (scene.onBeforeRender
  // runs before three builds its render lists), so meshes that appear later,
  // and materials something else resets (A-Frame's line component flips
  // `transparent` on every update), are caught the same frame.
  //
  // `transparent` is forced on too: three draws ALL opaque objects before
  // ALL transparent ones, so an opaque image with depthTest off would still
  // draw before the (transparent) dim and vanish under it.
  const regs = []; // { getRoot, order, depth, objs: Map, mats: Map }
  let hooked = false;

  function domDepth(el) {
    let d = 0;
    while (el && el.parentNode) {
      d++;
      el = el.parentNode;
    }
    return d;
  }

  function enforce(reg) {
    const root = reg.getRoot();
    if (!root) return;
    root.traverse(function (o) {
      if (!o.material) return;
      if (!reg.objs.has(o)) reg.objs.set(o, o.renderOrder);
      o.renderOrder = reg.order;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(function (m) {
        if (!reg.mats.has(m)) {
          reg.mats.set(m, {
            depthTest: m.depthTest,
            depthWrite: m.depthWrite,
            transparent: m.transparent,
          });
        }
        if (m.depthTest || m.depthWrite || !m.transparent) {
          m.depthTest = false;
          m.depthWrite = false;
          m.transparent = true;
          m.needsUpdate = true;
        }
      });
    });
  }

  function enforceAll() {
    // Shallow first, so a nested registration overrides its subtree.
    for (let i = 0; i < regs.length; i++) enforce(regs[i]);
  }

  function hook() {
    if (hooked) return;
    const scene = sceneEl();
    if (!scene || !scene.object3D) return;
    hooked = true;
    const prev = scene.object3D.onBeforeRender;
    scene.object3D.onBeforeRender = function () {
      if (regs.length) enforceAll();
      return prev.apply(this, arguments);
    };
  }

  function register(getRoot, order, depth) {
    hook();
    const reg = {
      getRoot: getRoot,
      order: order,
      depth: depth,
      objs: new Map(),
      mats: new Map(),
    };
    regs.push(reg);
    regs.sort(function (a, b) {
      return a.depth - b.depth;
    });
    enforceAll();
    let done = false;
    return function restore() {
      if (done) return;
      done = true;
      const i = regs.indexOf(reg);
      if (i >= 0) regs.splice(i, 1);
      reg.objs.forEach(function (ro, o) {
        o.renderOrder = ro;
      });
      reg.mats.forEach(function (v, m) {
        m.depthTest = v.depthTest;
        m.depthWrite = v.depthWrite;
        m.transparent = v.transparent;
        m.needsUpdate = true;
      });
      // A shallower registration still covering these meshes re-applies its
      // own values on the next render.
    };
  }

  function onTop(el, order) {
    return register(
      function () {
        return el.object3D;
      },
      order,
      domDepth(el)
    );
  }

  // ---- lasers -------------------------------------------------------------
  // Swap both hands' targets to focus content only, keep the beam over the
  // dim. lineOpacity just under 1 keeps the line component from resetting
  // its material to opaque on each update (it sets transparent = opacity < 1).
  function takeLasers() {
    const saved = [];
    HANDS.forEach(function (id) {
      const el = document.getElementById(id);
      if (!el || !el.components || !el.components.raycaster) return;
      const rc = el.getAttribute("raycaster") || {};
      saved.push({
        el: el,
        objects: rc.objects,
        lineOpacity: rc.lineOpacity,
        restoreLine: register(
          function () {
            return el.getObject3D("line");
          },
          ORDER.laser,
          0
        ),
      });
      el.setAttribute("raycaster", {
        objects: "." + CLICK_CLASS,
        lineOpacity: Math.min(rc.lineOpacity == null ? 1 : rc.lineOpacity, 0.999),
      });
    });
    refreshRaycasters();
    return function giveBack() {
      saved.forEach(function (s) {
        s.restoreLine();
        s.el.setAttribute("raycaster", {
          objects: s.objects,
          lineOpacity: s.lineOpacity,
        });
      });
      refreshRaycasters();
    };
  }

  // ---- one trigger, one click ----------------------------------------------
  // A-Frame's laser cursors also listen to the XR session's selectstart /
  // selectend, which fire for EITHER controller. So pulling the right
  // trigger makes the LEFT laser click too — on whatever it points at,
  // usually the dim, which closed the view the moment a button was pressed.
  // While a stage is open, a laser click only counts if that hand's own
  // trigger is down or was released a moment ago; the other hand's echo is
  // stopped (capture phase, before any focus content or the dim sees it).
  function guardClicks(scene) {
    const state = {};
    const offs = [];
    HANDS.forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      const s = (state[id] = { down: false, upAt: -Infinity });
      const down = function () {
        s.down = true;
      };
      const up = function () {
        s.down = false;
        s.upAt = performance.now();
      };
      el.addEventListener("triggerdown", down);
      el.addEventListener("triggerup", up);
      offs.push(function () {
        el.removeEventListener("triggerdown", down);
        el.removeEventListener("triggerup", up);
      });
    });
    const onClick = function (e) {
      const c = e.detail && e.detail.cursorEl;
      const s = c && state[c.id];
      if (!s) return; // not one of the lasers
      if (s.down || performance.now() - s.upAt < 400) return;
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    scene.addEventListener("click", onClick, true);
    return function () {
      scene.removeEventListener("click", onClick, true);
      offs.forEach(function (f) {
        f();
      });
    };
  }

  // ---- open ---------------------------------------------------------------
  const _camPos = new THREE.Vector3();
  const _camQuat = new THREE.Quaternion();
  const _euler = new THREE.Euler(0, 0, 0, "YXZ");
  const _q = new THREE.Quaternion();

  function open(opts) {
    opts = opts || {};
    const scene = sceneEl();
    if (!scene || !scene.is("vr-mode")) return null;
    if (current) closeFromOutside(current);

    const cam = document.getElementById("camera");
    const rig = document.getElementById("rig");
    if (!cam || !rig) return null;

    const distance = opts.distance > 0 ? opts.distance : config.distance;
    const lock = config.lock === "head" ? "head" : "body";

    // ---- anchor ----
    const anchor = document.createElement("a-entity");
    anchor.setAttribute("class", "focus-stage-anchor");
    if (lock === "head") {
      anchor.setAttribute("position", `0 ${config.eyeOffset} ${-distance}`);
      cam.appendChild(anchor);
    } else {
      // World pose: ahead along the camera's yaw (pitch/roll ignored, so it
      // works looking straight down too), at the camera's REAL world height,
      // +z turned back toward the eyes.
      cam.object3D.updateMatrixWorld(true);
      cam.object3D.getWorldPosition(_camPos);
      cam.object3D.getWorldQuaternion(_camQuat);
      _euler.setFromQuaternion(_camQuat, "YXZ");
      const yaw = _euler.y;
      const world = new THREE.Vector3(
        _camPos.x - Math.sin(yaw) * distance,
        _camPos.y + config.eyeOffset,
        _camPos.z - Math.cos(yaw) * distance
      );
      const worldQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, yaw, 0, "YXZ")
      );
      // Into the rig's frame (stick-turn rotates it, locomotion moves it).
      rig.object3D.updateMatrixWorld(true);
      const local = rig.object3D.worldToLocal(world.clone());
      rig.object3D.getWorldQuaternion(_q);
      const localQuat = _q.invert().multiply(worldQuat);
      const e = new THREE.Euler().setFromQuaternion(localQuat, "YXZ");
      const deg = THREE.MathUtils.radToDeg;
      anchor.setAttribute("position", `${local.x} ${local.y} ${local.z}`);
      anchor.setAttribute("rotation", `${deg(e.x)} ${deg(e.y)} ${deg(e.z)}`);
      rig.appendChild(anchor);
    }

    // ---- dim ----
    // Centred on the head; drawn over the whole scene (depth off), so even
    // things nearer than the panel go dark. Its radius only matters to the
    // lasers: it must be farther than any focus content, so content is hit
    // first and the dim catches the rest.
    const dim = document.createElement("a-sphere");
    dim.setAttribute("radius", Math.max(6, distance * 3));
    dim.setAttribute("segments-width", 24);
    dim.setAttribute("segments-height", 12);
    dim.setAttribute(
      "material",
      `color: #000000; shader: flat; side: back; transparent: true; ` +
        `opacity: ${config.dimOpacity}; depthTest: false; depthWrite: false; fog: false`
    );
    dim.setAttribute("class", CLICK_CLASS);
    cam.appendChild(dim);

    const stage = {
      anchor: anchor,
      distance: distance,
      scale: distance / REF_DISTANCE,
      lock: lock,
      isOpen: true,
      onClose: opts.onClose || null,
      getWorldPose: function (pos, quat) {
        if (pos) anchor.object3D.getWorldPosition(pos);
        if (quat) anchor.object3D.getWorldQuaternion(quat);
      },
      close: function () {
        if (!stage.isOpen) return;
        stage.isOpen = false;
        if (current === stage) current = null;
        scene.removeEventListener("exit-vr", onExit);
        restoreDim();
        giveBackLasers();
        unguardClicks();
        [anchor, dim].forEach(function (el) {
          if (el.parentNode) el.parentNode.removeChild(el);
        });
      },
    };

    const restoreDim = onTop(dim, ORDER.dim);
    if (opts.onDimClick) {
      dim.addEventListener("click", function () {
        if (stage.isOpen) opts.onDimClick();
      });
    }
    const giveBackLasers = takeLasers();
    const unguardClicks = guardClicks(scene);
    const onExit = function () {
      closeFromOutside(stage);
    };
    scene.addEventListener("exit-vr", onExit);

    current = stage;
    // New focus content needs a raycaster refresh once its meshes exist.
    requestAnimationFrame(refreshRaycasters);
    return stage;
  }

  function closeFromOutside(stage) {
    if (!stage.isOpen) return;
    if (stage.onClose) stage.onClose();
    stage.close(); // in case the owner did not
  }

  window.FocusStage = {
    config: config,
    ORDER: ORDER,
    CLICK_CLASS: CLICK_CLASS,
    REF_DISTANCE: REF_DISTANCE,
    open: open,
    onTop: onTop,
    refreshRaycasters: refreshRaycasters,
    get current() {
      return current;
    },
  };
})();
