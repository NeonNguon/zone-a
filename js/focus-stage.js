// ================================================================
// FocusStage — the shared VR-only "focus stage" for in-headset focus views.
//
// One stage at a time: a dark dim over the WHOLE scene, an anchor in front
// of the visitor at their real eye height, and focus content drawn ON TOP of
// everything (walls, nearby objects, the floor) so nothing can cut or cover
// it. While a stage is open, both lasers can hit ONLY focus content and the
// dim, and the laser lines draw above the dim. (That a laser click only
// counts from the hand whose trigger was pulled is scene-wide now: see
// js/laser-click-guard.js.) Desktop never touches this:
// open() does nothing outside vr-mode.
//
// Used by every in-headset focus view: js/focus-vr.js (the nine Zone A
// pictures), wall-focus in js/zone-b.js (the Zone B wall and the triptych),
// map-focus in js/zone-b-map.js, and js/info-terminal.js.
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
//   stage.fly(obj, { worldScale, offset?, dur?, onArrive? }) -> flyer
//     Flies an existing object (its parent stays put) into the anchor at a
//     uniform world scale, keeps it pinned there (it follows the rig), and
//     flyer.back(home, dur?, onDone?) returns it to a captured LOCAL
//     transform { pos, quat, scale }. flyer.stop(); flyer.moving.
//   FocusStage.ui     canvasPlane / caption / button / label / backing / catcher / wrap /
//                     fitFont / roundRect + PX, FONT, TITLE_PX, SMALL_PX:
//                     the shared look (canvas text, ~5 cm titles at 1.8 m).
//   FocusStage.refreshSoon()  nudge the laser target lists after a change.
//   FocusStage.ORDER  { dim, backing, image, control, text, laser }
//   FocusStage.CLICK_CLASS  "focus-clickable" — the class the lasers target
//                           while a stage is open.
//   FocusStage.CONTROL_CLASS  "focus-control" — also on every button / ×
//                           (ui.button sets it): what is a control.
// ================================================================
(function () {
  const REF_DISTANCE = 1.8;
  const CLICK_CLASS = "focus-clickable";
  // Marks the CONTROLS among the focus content (buttons, the × box), as
  // against the picture, the card, the catcher and the dim: during the
  // guided tour a trigger on anything else is its "Next" (js/tour-ui.js).
  const CONTROL_CLASS = "focus-control";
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
      fly: function (obj, flyOpts) {
        return makeFlyer(stage, obj, flyOpts || {});
      },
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
        [anchor, dim].forEach(function (el) {
          if (el.parentNode) el.parentNode.removeChild(el);
        });
      },
    };

    const restoreDim = onTop(dim, ORDER.dim);
    if (opts.onDimClick) {
      dim.addEventListener("click", function () {
        // During the guided tour the tour owns closing (js/tour.js): a
        // trigger on the empty dim is its "Next", not "close".
        if (window.Tour && window.Tour.active) return;
        if (stage.isOpen) opts.onDimClick();
      });
    }
    const giveBackLasers = takeLasers();
    const onExit = function () {
      closeFromOutside(stage);
    };
    scene.addEventListener("exit-vr", onExit);

    current = stage;
    // New focus content needs a raycaster refresh once its meshes exist.
    refreshSoon();
    return stage;
  }

  // ---- flying existing objects into the stage ------------------------------
  // stage.fly(obj, { worldScale, offset?, dur?, onArrive? }) -> flyer
  //   Animates obj (any Object3D whose PARENT stays put) from where it is now
  //   to the anchor — offset (anchor-local metres) and a uniform WORLD scale —
  //   then keeps it pinned there every frame (so it follows the rig), until
  //   flyer.back(home, dur?, onDone?) flies it to `home` (a captured LOCAL
  //   transform { pos, quat, scale }) and stops. flyer.stop() stops at once.
  //   flyer.moving: true while flying in or back.
  // The tween runs on the focus-stage system's tick (window rAF does not
  // fire in a WebXR session on the Quest).
  const flyers = new Set();
  // A-Frame ticks systems every frame (in and out of a WebXR session).
  // scene.addBehavior() would NOT do: it only ticks behaviours whose `name`
  // is a registered component.
  AFRAME.registerSystem("focus-stage", {
    tick: function (t, dt) {
      if (!flyers.size) return;
      flyers.forEach(function (f) {
        f.step(dt / 1000);
      });
    },
  });
  const _mA = new THREE.Matrix4();
  const _mP = new THREE.Matrix4();
  const _mO = new THREE.Matrix4();
  const _one = new THREE.Quaternion();
  const _sv = new THREE.Vector3();

  function ease(u) {
    return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  }

  function anchorPoseIn(stage, obj, f, outP, outQ, outS) {
    const a = stage.anchor.object3D;
    a.updateWorldMatrix(true, false);
    _mO.compose(f.offset, _one, _sv.setScalar(f.worldScale));
    _mA.multiplyMatrices(a.matrixWorld, _mO);
    const parent = obj.parent;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      _mP.copy(parent.matrixWorld).invert();
      _mA.premultiply(_mP);
    }
    _mA.decompose(outP, outQ, outS);
  }

  function makeFlyer(stage, obj, opts) {
    const f = {
      obj: obj,
      offset: opts.offset ? opts.offset.clone() : new THREE.Vector3(),
      worldScale: opts.worldScale || 1,
      phase: "in",
      t: 0,
      dur: Math.max(0.001, (opts.dur == null ? 450 : opts.dur) / 1000),
      from: {
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      },
      to: {
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        scale: new THREE.Vector3(),
      },
      onArrive: opts.onArrive || null,
      onDone: null,
      get moving() {
        return f.phase === "in" || f.phase === "out";
      },
      step: function (dt) {
        if (f.phase === "in" || f.phase === "held") {
          if (!stage.isOpen) return; // owner will call back()/stop()
          anchorPoseIn(stage, obj, f, f.to.pos, f.to.quat, f.to.scale);
        }
        if (f.phase === "held") {
          obj.position.copy(f.to.pos);
          obj.quaternion.copy(f.to.quat);
          obj.scale.copy(f.to.scale);
          return;
        }
        f.t += dt;
        const u = Math.min(f.t / f.dur, 1);
        const e = ease(u);
        obj.position.lerpVectors(f.from.pos, f.to.pos, e);
        obj.quaternion.copy(f.from.quat).slerp(f.to.quat, e);
        obj.scale.lerpVectors(f.from.scale, f.to.scale, e);
        if (u < 1) return;
        if (f.phase === "in") {
          f.phase = "held";
          if (f.onArrive) f.onArrive();
        } else {
          f.stop();
          if (f.onDone) f.onDone();
        }
      },
      back: function (home, dur, onDone) {
        f.from = {
          pos: obj.position.clone(),
          quat: obj.quaternion.clone(),
          scale: obj.scale.clone(),
        };
        f.to = {
          pos: home.pos.clone(),
          quat: home.quat.clone(),
          scale: home.scale.clone(),
        };
        if (dur != null) f.dur = Math.max(0.001, dur / 1000);
        f.t = 0;
        f.phase = "out";
        f.onDone = onDone || null;
        flyers.add(f);
      },
      stop: function () {
        f.phase = "stopped";
        flyers.delete(f);
      },
    };
    flyers.add(f);
    return f;
  }

  // ---- UI helpers shared by the focus views ---------------------------------
  // Canvas-drawn planes: exact letter heights, any characters the system font
  // has (Vietnamese diacritics included), one texture per plane.
  const PX = 1000; // canvas pixels per metre at the reference distance
  const FONT = "Roboto, Helvetica, Arial, sans-serif";
  const TITLE_PX = 70; // ~5 cm capitals (cap height ~0.71 em)
  const SMALL_PX = 49; // ~3.5 cm capitals

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Sets ctx.font to `weight px FONT`, shrinking (to 60%) to fit maxW.
  function fitFont(ctx, text, px, weight, maxW) {
    let size = px;
    ctx.font = weight + " " + size + "px " + FONT;
    while (size > px * 0.6 && ctx.measureText(text).width > maxW) {
      size -= 2;
      ctx.font = weight + " " + size + "px " + FONT;
    }
  }

  function wrap(ctx, text, maxW) {
    const out = [];
    String(text || "")
      .split(/\n/)
      .forEach(function (para) {
        let line = "";
        para.split(/\s+/).forEach(function (w) {
          if (!w) return;
          const t = line ? line + " " + w : w;
          if (line && ctx.measureText(t).width > maxW) {
            out.push(line);
            line = w;
          } else line = t;
        });
        out.push(line);
      });
    return out;
  }

  // An entity whose face is a canvas (wM x hM metres at PX px/m).
  // draw(ctx, w, h) paints it; returns { el, canvas, redraw(draw), dispose() }.
  function canvasPlane(wM, hM, draw) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(wM * PX));
    canvas.height = Math.max(2, Math.round(hM * PX));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const r = sceneEl() && sceneEl().renderer;
    if (r) tex.anisotropy = r.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      toneMapped: false,
      fog: false,
    });
    const geo = new THREE.PlaneGeometry(wM, hM);
    const el = document.createElement("a-entity");
    el.setObject3D("mesh", new THREE.Mesh(geo, mat));
    function redraw(fn) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      fn(ctx, canvas.width, canvas.height);
      tex.needsUpdate = true;
    }
    redraw(draw);
    return {
      el: el,
      canvas: canvas,
      redraw: redraw,
      dispose: function () {
        tex.dispose();
        mat.dispose();
        geo.dispose();
      },
    };
  }

  // The caption strip under a picture: title, then year, then an optional
  // quieter hint row (e.g. "X previous · 12 / 100 · next A"). widthM wide;
  // p.height is CAPTION_H (+ CAPTION_HINT_H with a hint row). p.set() redraws.
  const CAPTION_H = 0.16;
  const CAPTION_HINT_H = 0.07;
  function caption(widthM, lines) {
    const withHint = !!(lines && lines.hint != null);
    let cur = Object.assign({ title: "", year: "", hint: "" }, lines);
    function draw(ctx, w) {
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#ffffff";
      fitFont(ctx, cur.title, TITLE_PX, 600, w - 60);
      ctx.fillText(cur.title, w / 2, 62);
      if (cur.year) {
        ctx.fillStyle = "#b9b9b9";
        ctx.font = "400 " + SMALL_PX + "px " + FONT;
        ctx.fillText(cur.year, w / 2, 132);
      }
      if (withHint && cur.hint) {
        ctx.fillStyle = "#8f8f8f";
        fitFont(ctx, cur.hint, 40, 400, w - 60);
        ctx.fillText(cur.hint, w / 2, 202);
      }
    }
    const h = CAPTION_H + (withHint ? CAPTION_HINT_H : 0);
    const p = canvasPlane(widthM, h, draw);
    p.height = h;
    p.set = function (next) {
      cur = Object.assign(cur, next);
      p.redraw(draw);
    };
    return p;
  }

  // A pill button (the Zone A "reveal memory" look): dark, rounded, label
  // centred at ~3.5 cm capitals; lights up (yellow outline) while a laser is
  // on it. wM x hM metres. Returns the canvasPlane plus setLabel(t) and
  // setEnabled(on) (disabled = dimmed, still a laser no-op so a click on it
  // never falls through to the dim).
  function button(wM, hM, label, onClick) {
    let text = label;
    let hover = 0;
    let enabled = true;
    function draw(ctx, w, h) {
      const lit = hover && enabled;
      roundRect(ctx, 4, 4, w - 8, h - 8, h / 2 - 4);
      ctx.fillStyle = lit ? "#4a4a4a" : "#2a2a2a";
      ctx.fill();
      ctx.strokeStyle = lit ? "#ffc400" : "#5a5a5a";
      ctx.lineWidth = lit ? 7 : 3;
      ctx.stroke();
      ctx.fillStyle = enabled ? (lit ? "#ffffff" : "#eaeaea") : "#6a6a6a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitFont(ctx, text, SMALL_PX, 500, w - 40);
      ctx.fillText(text, w / 2, h / 2 + 2);
    }
    const p = canvasPlane(wM, hM, draw);
    p.el.setAttribute("class", CLICK_CLASS + " " + CONTROL_CLASS);
    p.el.addEventListener("click", function () {
      if (enabled) onClick();
    });
    p.el.addEventListener("mouseenter", function () {
      hover++;
      p.redraw(draw);
    });
    p.el.addEventListener("mouseleave", function () {
      hover = Math.max(0, hover - 1);
      p.redraw(draw);
    });
    p.setLabel = function (t) {
      text = t;
      p.redraw(draw);
    };
    p.setEnabled = function (on) {
      enabled = !!on;
      p.redraw(draw);
    };
    return p;
  }

  // A one-line centred text label (not clickable), e.g. "44 / 100".
  function label(wM, hM, text, px, color) {
    let cur = text;
    function draw(ctx, w, h) {
      ctx.fillStyle = color || "#b9b9b9";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitFont(ctx, cur, px || SMALL_PX, 400, w - 20);
      ctx.fillText(cur, w / 2, h / 2 + 2);
    }
    const p = canvasPlane(wM, hM, draw);
    p.set = function (t) {
      cur = t;
      p.redraw(draw);
    };
    return p;
  }

  // A plain dark backing panel (looks only) and an invisible laser no-op
  // plane 0.1 m behind, both spanning x +-w/2 and y bottom..top.
  function backing(w, top, bottom) {
    const b = document.createElement("a-plane");
    b.setAttribute("width", w);
    b.setAttribute("height", top - bottom);
    b.setAttribute("position", "0 " + (top + bottom) / 2 + " -0.01");
    b.setAttribute(
      "material",
      "color: #111111; shader: flat; opacity: 0.96; transparent: true; fog: false"
    );
    return b;
  }
  function catcher(w, top, bottom) {
    const c = document.createElement("a-plane");
    c.setAttribute("width", w);
    c.setAttribute("height", top - bottom);
    c.setAttribute("position", "0 " + (top + bottom) / 2 + " -0.1");
    c.setAttribute("material", "visible: false");
    c.setAttribute("class", CLICK_CLASS);
    return c;
  }

  // The raycaster lists refresh on DOM changes by themselves; this nudges
  // them once new meshes exist (a timer: rAF stalls during a WebXR session).
  function refreshSoon() {
    setTimeout(refreshRaycasters, 50);
  }

  function closeFromOutside(stage) {
    if (!stage.isOpen) return;
    if (stage.onClose) stage.onClose();
    stage.close(); // in case the owner did not
  }

  // Close whatever view is open, through its owner's own close path (the
  // end screen clears the way with it). No-op when none is.
  function closeCurrent() {
    if (current) closeFromOutside(current);
  }

  window.FocusStage = {
    closeCurrent: closeCurrent,
    config: config,
    ORDER: ORDER,
    CLICK_CLASS: CLICK_CLASS,
    CONTROL_CLASS: CONTROL_CLASS,
    REF_DISTANCE: REF_DISTANCE,
    open: open,
    onTop: onTop,
    refreshRaycasters: refreshRaycasters,
    refreshSoon: refreshSoon,
    ui: {
      PX: PX,
      FONT: FONT,
      TITLE_PX: TITLE_PX,
      SMALL_PX: SMALL_PX,
      CAPTION_H: CAPTION_H,
      CAPTION_HINT_H: CAPTION_HINT_H,
      roundRect: roundRect,
      fitFont: fitFont,
      wrap: wrap,
      canvasPlane: canvasPlane,
      caption: caption,
      button: button,
      label: label,
      backing: backing,
      catcher: catcher,
    },
    get current() {
      return current;
    },
  };
})();
