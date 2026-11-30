// ================================================================
// The guided tour's PROMPT, and its input — Tour.ui for js/tour.js.
//
// ON A SCREEN (desktop / phone): a DOM panel at the bottom centre, above the
// focus overlays (css/tour.css): section and progress ("7 / 27"), the stop's
// label (on desktop, while no overlay is open, "Use the mouse to look
// around" under it), a large Next button, one line under it, and two small
// buttons,
// "Skip section" and "Explore freely". Space, Enter and Right Arrow are Next
// too (desktop shows "or press Space"). Esc / a click outside still close an
// overlay; the tour stays at the stop until Next.
//
// IN THE HEADSET: the same content on a panel built from FocusStage.ui,
// body-locked to the rig, low in front (Tour.config.vrDistance ahead,
// vrDrop below eye level), re-placed after every travel. It draws above
// everything — the focus stage's dim and the travel fade too (so "Loading…"
// reads at full black) — and its two buttons carry both the tour's class and
// the focus stage's, so a laser hits them with or without a view open.
// NEXT in VR is the trigger on either hand, or the A button — unless that
// hand's laser is on a control (a focus-view button or one of the prompt's
// two); then the control gets its click as usual. The trigger is read from
// the session's own selectstart (a real user activation: the film's play()
// needs one) and from the hand's triggerdown, one Next per pull. The
// laser-click guard (js/laser-click-guard.js) keeps working as is: it only
// filters laser CLICKS, and a Next is not one.
//
// While a focus view is open in VR, the panel drops further
// (vrDropFocus), clear of the view's own buttons. On a raised stop (a
// stand's height, over the map) or one with `vrPrompt: "side"`, it stands
// to the LEFT instead (vrSideAngle), a little ABOVE eye level and tilted
// down to face the eyes, so the view below is clear. On stops whose action uses the trigger for clicks in the scene
// (spheres, teleport) it adds a third button, "Next ›".
//
// When the stop's action has finished, the Next button (or the VR continue
// line) pulses gently.
//
// TUNABLES (Tour.config):
//   vrDistance   1.2   metres ahead of the eyes
//   vrDrop       0.55  metres below eye level
//   vrDropFocus  0.95  ...while a focus view is open
//   vrSideAngle  40    side placement: degrees to the left
//   vrSideDistance 1.3 ...metres from the eyes
//   vrSideDrop   -0.3  ...metres below eye level (negative: above)
//   messageMs    4500  how long "You can now explore freely." stays
//   vrMessageMs  3500  ...in the headset (at least; longer text, longer)
//   vrMessageDistance 1.6  the headset's message stands this far ahead, in
//                      the room (not on the visor)
// ================================================================
(function () {
  const Tour = window.Tour;
  Object.assign(Tour.config, {
    vrDistance: 1.2,
    vrDrop: 0.55,
    vrDropFocus: 0.95,
    vrSideAngle: 40,
    vrSideDistance: 1.3,
    vrSideDrop: -0.3, // negative: ABOVE eye level
    messageMs: 4500,
    vrMessageMs: 3500,
    vrMessageDistance: 1.6,
  });

  const TEXT = {
    continueVR: "Pull the trigger to continue",
    continueScreen: "or press Space",
    arrowsVR: "Follow the arrows: pull the trigger to continue",
    arrowsScreen: "Follow the arrows: press Next",
    filmVR: "Pull the trigger to start the film",
    filmScreen: "Press Next to start the film",
    loading: "Loading…",
    teleportVR: "Point at the yellow terminal and pull the trigger to teleport",
    teleportScreen: "Click the yellow terminal to teleport",
    spheresVR: "Point at a sphere and pull the trigger to see its picture",
    spheresScreen: "Click a sphere to see its picture, or press Next to go on",
    closeVR: "Pull the trigger to close the picture",
    closeScreen: "Press Next or Esc to close the picture",
    look: "Use the mouse to look around",
  };
  // The desktop focus overlays (js/focus-desktop.js, wall-focus / map-focus,
  // info-terminal).
  const OVERLAYS = ["focus-overlay", "zoneb-focus", "info-focus"];

  const isPhone = AFRAME.utils.device.isMobile() && !AFRAME.utils.device.isMobileVR();
  let state = null; // the last Tour.state() rendered

  function scene() {
    return document.querySelector("a-scene");
  }
  function inVR() {
    const s = scene();
    return !!(s && s.is("vr-mode"));
  }

  // The one line under the label (or the VR continue line).
  function lineFor(st, vr) {
    if (!st) return { text: "", special: false };
    if (st.special === "loading") return { text: TEXT.loading, special: true };
    if (st.traveling) return { text: "", special: false };
    if (st.special === "arrows") {
      return { text: vr ? TEXT.arrowsVR : TEXT.arrowsScreen, special: true };
    }
    if (st.special === "film") {
      return { text: vr ? TEXT.filmVR : TEXT.filmScreen, special: true };
    }
    if (st.special === "teleport") {
      return { text: vr ? TEXT.teleportVR : TEXT.teleportScreen, special: true };
    }
    if (st.special === "spheres") {
      return { text: vr ? TEXT.spheresVR : TEXT.spheresScreen, special: true };
    }
    if (st.special === "close") {
      return { text: vr ? TEXT.closeVR : TEXT.closeScreen, special: false };
    }
    return { text: vr ? TEXT.continueVR : isPhone ? "" : TEXT.continueScreen, special: false };
  }

  function progress(st) {
    return st && st.index >= 0 ? st.index + 1 + " / " + st.total : "";
  }

  // ==== ON A SCREEN =========================================================
  const dom = {};
  function buildDom() {
    if (dom.root) return;
    const root = document.createElement("div");
    root.id = "tour-prompt";
    root.hidden = true;
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "Guided tour");
    root.innerHTML =
      '<div class="tp-text"><div class="tp-head"><span class="tp-section"></span>' +
      '<span class="tp-progress"></span></div>' +
      '<div class="tp-label" aria-live="polite"></div>' +
      '<div class="tp-look" hidden>' + TEXT.look + "</div></div>" +
      '<button type="button" class="tp-next">Next</button>' +
      '<div class="tp-line"></div>' +
      '<div class="tp-secondary">' +
      '<button type="button" class="tp-skip">Skip section</button>' +
      '<button type="button" class="tp-free">Explore freely</button></div>';
    document.body.appendChild(root);
    dom.root = root;
    dom.section = root.querySelector(".tp-section");
    dom.progress = root.querySelector(".tp-progress");
    dom.label = root.querySelector(".tp-label");
    dom.next = root.querySelector(".tp-next");
    dom.line = root.querySelector(".tp-line");
    dom.look = root.querySelector(".tp-look");
    // A focus overlay opened or closed (by the tour, or by the visitor with
    // Esc / a click outside): the look-around hint follows.
    const mo = new MutationObserver(function () {
      if (Tour.active) Tour.refresh();
    });
    OVERLAYS.forEach(function (id) {
      const o = document.getElementById(id);
      if (o) mo.observe(o, { attributes: true, attributeFilter: ["class"] });
    });
    const press = (fn) => (e) => {
      e.currentTarget.blur(); // so Space / Enter go to the tour, not the button
      fn();
    };
    dom.next.addEventListener("click", press(() => Tour.next()));
    root.querySelector(".tp-skip").addEventListener("click", press(() => Tour.skipSection()));
    root.querySelector(".tp-free").addEventListener("click", press(() => Tour.stop()));

    const msg = document.createElement("div");
    msg.id = "tour-message";
    msg.hidden = true;
    msg.setAttribute("role", "status");
    document.body.appendChild(msg);
    dom.msg = msg;
  }

  function renderDom(st) {
    buildDom();
    const stop = st.stop || {};
    dom.section.textContent = stop.section || "";
    dom.progress.textContent = progress(st);
    dom.label.textContent = st.loading ? TEXT.loading : stop.label || "";
    const line = lineFor(st, false);
    dom.line.textContent = line.text;
    dom.line.classList.toggle("special", line.special);
    dom.next.setAttribute("aria-disabled", st.traveling ? "true" : "false");
    dom.next.classList.toggle("pulse", !!(st.finished && !st.traveling));
    // Desktop only, and only while the visitor can look around: arrived,
    // and no focus overlay open.
    dom.look.hidden = isPhone || st.traveling || st.loading || overlayOpen();
    fitOverlays();
  }

  function overlayOpen() {
    return OVERLAYS.some(function (id) {
      const o = document.getElementById(id);
      return !!(o && o.classList.contains("visible"));
    });
  }

  // The focus overlays keep their content clear of the prompt while a tour
  // runs (css/tour.css reads --tour-prompt-h).
  function fitOverlays() {
    if (dom.root.hidden) return;
    const h = dom.root.offsetHeight;
    if (h) document.body.style.setProperty("--tour-prompt-h", h + 28 + "px");
  }
  window.addEventListener("resize", function () {
    if (dom.root) fitOverlays();
  });

  // Space / Enter / Right Arrow = Next, ahead of everything else on the page
  // (capture phase): the wall's own Right Arrow would otherwise page the
  // overlay a second time. A key aimed at a button is left to that button.
  function onKey(e) {
    if (!Tour.active || inVR() || e.repeat) return;
    const splash = document.getElementById("title-splash");
    if (splash && !splash.classList.contains("dismissed")) return; // help is open
    const key = e.key;
    const isNext = key === " " || key === "Spacebar" || key === "Enter" || key === "ArrowRight";
    if (!isNext) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (tag === "BUTTON" && key !== "ArrowRight") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    Tour.next();
  }
  window.addEventListener("keydown", onKey, true);

  // ==== IN THE HEADSET ======================================================
  const REF = 1.8; // FocusStage's reference distance (its ui sizes)
  const W = 1.3; // panel width at the reference distance
  const ORDER = { backing: 10001, control: 10002, text: 10003 };
  const vr = { root: null };

  function buildVR() {
    if (vr.root || !window.FocusStage) return;
    const rig = document.getElementById("rig");
    if (!rig) return;
    const FS = window.FocusStage;
    const ui = FS.ui;
    const restores = [];
    const disposables = [];

    const root = document.createElement("a-entity");
    root.setAttribute("class", "tour-vr-prompt");
    const s = Tour.config.vrDistance / REF;
    const content = document.createElement("a-entity");
    content.setAttribute("scale", s + " " + s + " " + s);
    root.appendChild(content);

    const text = ui.canvasPlane(W, 0.24, function () {});
    text.el.setAttribute("position", "0 0.075 0");
    const line = ui.canvasPlane(W, 0.08, function () {});
    line.el.setAttribute("position", "0 -0.09 0");

    const BTN_H = 0.09;
    const btnY = -0.2;
    const skip = ui.button(0.4, BTN_H, "Skip section", () => Tour.skipSection());
    const free = ui.button(0.4, BTN_H, "Explore freely", () => Tour.stop());
    // Only on stops where the trigger also clicks things in the scene (the
    // map's spheres, a teleport terminal): moving on is then a button too.
    const next = ui.button(0.4, BTN_H, "Next  ›", () => Tour.next());
    [skip, free, next].forEach(function (b) {
      b.el.classList.add(Tour.CLASS); // hittable outside a view too
    });

    const back = ui.backing(W + 0.06, 0.215, btnY - BTN_H / 2 - 0.05);

    [back, text.el, line.el, skip.el, free.el, next.el].forEach(function (el) {
      content.appendChild(el);
    });
    disposables.push(text, line, skip, free, next);
    restores.push(
      FS.onTop(back, ORDER.backing),
      FS.onTop(skip.el, ORDER.control),
      FS.onTop(free.el, ORDER.control),
      FS.onTop(next.el, ORDER.control),
      FS.onTop(text.el, ORDER.text),
      FS.onTop(line.el, ORDER.text)
    );
    rig.appendChild(root);

    vr.root = root;
    vr.content = content;
    vr.buttons = { skip: skip, free: free, next: next, y: btnY };
    vr.nextShown = null;
    layoutButtons(false);
    vr.text = text;
    vr.line = line;
    vr.restores = restores;
    vr.disposables = disposables;
    vr.stageOpen = !!FS.current;
    vr.placeAt = performance.now() + 250; // once the headset pose is in
    FS.refreshSoon();
  }

  function destroyVR() {
    if (!vr.root) return;
    vr.restores.reverse().forEach(function (r) {
      r();
    });
    vr.disposables.forEach(function (d) {
      d.dispose();
    });
    if (vr.root.parentNode) vr.root.parentNode.removeChild(vr.root);
    vr.root = null;
    if (window.FocusStage) window.FocusStage.refreshSoon();
  }

  // Two buttons, or three with "Next" (its classes come and go with it: an
  // invisible mesh is still in a raycaster's way).
  function layoutButtons(withNext) {
    const b = vr.buttons;
    if (!b || vr.nextShown === withNext) return;
    vr.nextShown = withNext;
    const y = b.y + " 0.01";
    if (withNext) {
      b.skip.el.setAttribute("position", "-0.43 " + y);
      b.free.el.setAttribute("position", "0 " + y);
      b.next.el.setAttribute("position", "0.43 " + y);
      b.next.el.classList.add(Tour.CLASS, window.FocusStage.CLICK_CLASS);
    } else {
      b.skip.el.setAttribute("position", "-0.23 " + y);
      b.free.el.setAttribute("position", "0.23 " + y);
      b.next.el.classList.remove(Tour.CLASS, window.FocusStage.CLICK_CLASS);
    }
    b.next.el.object3D.visible = withNext;
    window.FocusStage.refreshSoon();
  }

  function renderVR(st) {
    if (!vr.root) return;
    layoutButtons(!!st.nextButton);
    const ui = window.FocusStage.ui;
    const stop = st.stop || {};
    const head = [stop.section || "", progress(st)].filter(Boolean).join("   ·   ");
    const label = st.loading ? TEXT.loading : stop.label || "";
    vr.text.redraw(function (ctx, w, h) {
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#9a9a9a";
      ui.fitFont(ctx, head.toUpperCase(), 36, 500, w - 60);
      ctx.fillText(head.toUpperCase(), w / 2, 70);
      ctx.fillStyle = "#ffffff";
      ui.fitFont(ctx, label, ui.TITLE_PX, 600, w - 60);
      ctx.fillText(label, w / 2, 170);
    });
    const line = lineFor(st, true);
    const yellow = line.special || st.finished;
    vr.line.redraw(function (ctx, w, h) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = yellow ? "#ffc400" : "#e6e6e6";
      ui.fitFont(ctx, line.text, 46, 500, w - 60);
      ctx.fillText(line.text, w / 2, h / 2 + 2);
    });
    vr.pulse = !!(st.finished && !st.traveling);
  }

  const _cam = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, "YXZ");

  // Off to the LEFT at eye level instead of low ahead: on stops where the
  // view below is the point (raised over the map), or that ask for it with
  // `vrPrompt: "side"`. Right-handed aiming then never crosses it either.
  function sideStop() {
    const stop = Tour.state().stop;
    const s = stop && stop.stand;
    return !!(stop && (stop.vrPrompt === "side" || (s && Number(s.height || s.vrHeight) > 0)));
  }

  // Ahead of the eyes along the head's yaw, below eye level, tilted back to
  // face them (or to the side, above); in the rig's frame, so it rides the
  // rig (body-locked).
  function placeVR() {
    if (!vr.root) return;
    const camEl = document.getElementById("camera");
    const rig = document.getElementById("rig");
    if (!camEl || !rig) return;
    const c = Tour.config;
    rig.object3D.updateMatrixWorld(true);
    camEl.object3D.getWorldPosition(_cam);
    camEl.object3D.getWorldQuaternion(_q);
    _e.setFromQuaternion(_q, "YXZ");
    vr.stageOpen = !!(window.FocusStage && window.FocusStage.current);
    vr.side = sideStop();
    const yaw = _e.y + (vr.side ? THREE.MathUtils.degToRad(c.vrSideAngle) : 0);
    const drop = vr.side ? c.vrSideDrop : vr.stageOpen ? c.vrDropFocus : c.vrDrop;
    const d = vr.side ? c.vrSideDistance : c.vrDistance;
    const sc = d / REF; // the same apparent size at either distance
    vr.content.object3D.scale.set(sc, sc, sc);
    const world = new THREE.Vector3(
      _cam.x - Math.sin(yaw) * d,
      _cam.y - drop,
      _cam.z - Math.cos(yaw) * d
    );
    const tilt = -Math.atan2(drop, d); // face the eyes (up from below, down from above)
    const worldQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, "YXZ"));
    const local = rig.object3D.worldToLocal(world);
    rig.object3D.getWorldQuaternion(_q);
    const localQuat = _q.invert().multiply(worldQuat);
    vr.root.object3D.position.copy(local);
    vr.root.object3D.quaternion.copy(localQuat);
    vr.placeAt = 0;
  }

  // ---- input ---------------------------------------------------------------
  const HANDS = { right: "rightHand", left: "leftHand" };
  let lastNext = 0;

  // Is this hand's laser on a control right now? (Then its click is the
  // control's, not a Next.)
  function onControl(handId) {
    const el = document.getElementById(handId);
    const rc = el && el.components && el.components.raycaster;
    const hit = rc && rc.intersectedEls && rc.intersectedEls[0];
    if (!hit || !hit.classList) return false;
    const FS = window.FocusStage;
    return (
      hit.classList.contains(Tour.CLASS) ||
      !!(FS && hit.classList.contains(FS.CONTROL_CLASS))
    );
  }

  function vrNext(handId) {
    if (!Tour.active || !inVR()) return;
    if (handId && onControl(handId)) return;
    const now = performance.now();
    if (now - lastNext < 300) return; // selectstart + triggerdown: one pull
    lastNext = now;
    Tour.next();
  }

  let session = null;
  function onSelectStart(e) {
    const hand = e.inputSource && e.inputSource.handedness;
    vrNext(HANDS[hand] || null);
  }
  function hookSession() {
    const s = scene();
    const next = s && (s.xrSession || (s.renderer && s.renderer.xr && s.renderer.xr.getSession()));
    if (next === session) return;
    if (session) session.removeEventListener("selectstart", onSelectStart);
    session = next || null;
    if (session) session.addEventListener("selectstart", onSelectStart);
  }

  function hookHands() {
    Object.keys(HANDS).forEach(function (k) {
      const el = document.getElementById(HANDS[k]);
      if (!el) return;
      el.addEventListener("triggerdown", function () {
        vrNext(HANDS[k]);
      });
    });
    const right = document.getElementById("rightHand");
    if (right) {
      right.addEventListener("abuttondown", function () {
        vrNext(null);
      });
    }
  }

  // ---- messages ------------------------------------------------------------
  let msgTimer = 0;
  let vrToast = null;
  function message(text) {
    clearTimeout(msgTimer);
    if (inVR()) return toastVR(text);
    buildDom();
    dom.msg.textContent = text;
    dom.msg.classList.remove("fading");
    dom.msg.hidden = false;
    msgTimer = setTimeout(function () {
      dom.msg.classList.add("fading");
      msgTimer = setTimeout(function () {
        dom.msg.hidden = true;
      }, 700);
    }, messageTime(text));
  }

  function clearToast() {
    if (!vrToast) return;
    clearInterval(vrToast.fader);
    vrToast.restore();
    vrToast.plane.dispose();
    if (vrToast.el.parentNode) vrToast.el.parentNode.removeChild(vrToast.el);
    vrToast = null;
  }

  function toastVR(text) {
    clearToast();
    const camEl = document.getElementById("camera");
    if (!camEl || !window.FocusStage) return;
    const ui = window.FocusStage.ui;
    // Wrapped to the panel's width: a long message gets more lines.
    const W = 1.4;
    const LINE = 62; // px per line at 46 px type
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = "500 46px " + ui.FONT;
    const lines = ui.wrap(measure, text, W * ui.PX - 140);
    const H = (lines.length * LINE + 50) / ui.PX;
    const plane = ui.canvasPlane(W, H, function (ctx, w, h) {
      ctx.font = "500 46px " + ui.FONT;
      let tw = 0;
      lines.forEach(function (l) {
        tw = Math.max(tw, ctx.measureText(l).width);
      });
      tw = Math.min(w - 8, tw + 100);
      ui.roundRect(ctx, (w - tw) / 2, 4, tw, h - 8, Math.min(44, (h - 8) / 2));
      ctx.fillStyle = "rgba(10, 10, 10, 0.9)";
      ctx.fill();
      ctx.fillStyle = "#f4f4f4";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      lines.forEach(function (l, i) {
        ctx.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * LINE + 2);
      });
    });
    // IN THE ROOM, not on the visor: placed once, vrMessageDistance ahead
    // along the head's yaw at eye level, facing the eyes; it stays there
    // while the head turns, then fades out.
    const d = Tour.config.vrMessageDistance;
    const s = d / REF;
    camEl.object3D.updateMatrixWorld(true);
    camEl.object3D.getWorldPosition(_cam);
    camEl.object3D.getWorldQuaternion(_q);
    _e.setFromQuaternion(_q, "YXZ");
    const yaw = _e.y;
    plane.el.object3D.position.set(
      _cam.x - Math.sin(yaw) * d,
      _cam.y - 0.1,
      _cam.z - Math.cos(yaw) * d
    );
    plane.el.object3D.rotation.set(0, yaw, 0);
    plane.el.object3D.scale.set(s, s, s);
    scene().appendChild(plane.el);
    vrToast = { el: plane.el, plane: plane, restore: window.FocusStage.onTop(plane.el, ORDER.text) };
    msgTimer = setTimeout(fadeToast, messageTime(text, true));
  }

  function fadeToast() {
    if (!vrToast) return;
    const t0 = performance.now();
    const toast = vrToast;
    toast.fader = setInterval(function () {
      const mesh = toast.el.getObject3D("mesh");
      const k = Math.min(1, (performance.now() - t0) / 600);
      if (mesh) mesh.material.opacity = 1 - k;
      if (k >= 1) clearToast();
    }, 30);
  }

  // Long enough to read: messageMs, or longer for a longer message. In the
  // headset a little quicker (vrMessageMs, 220 ms a word).
  function messageTime(text, vrNow) {
    const words = String(text).split(/\s+/).length;
    return vrNow
      ? Math.max(Tour.config.vrMessageMs, words * 220)
      : Math.max(Tour.config.messageMs, words * 400);
  }

  // ==== Tour.ui =============================================================
  function show(on) {
    const vrNow = inVR();
    buildDom();
    dom.root.hidden = !(on && !vrNow);
    document.body.classList.toggle("tour-on", !dom.root.hidden);
    if (on && vrNow) buildVR();
    else destroyVR();
    if (on && state) {
      renderDom(state);
      renderVR(state);
    }
  }

  Tour.ui = {
    render: function (st) {
      state = st;
      if (!st.active) return;
      renderDom(st);
      renderVR(st);
    },
    show: show,
    mode: function (vrNow) {
      hookSession();
      show(Tour.active);
      if (Tour.active) state = Tour.state();
      if (state) {
        renderDom(state);
        renderVR(state);
      }
    },
    place: function () {
      placeVR();
    },
    message: message,
    tick: function (t) {
      if (!vr.root) return;
      if (vr.placeAt && performance.now() >= vr.placeAt) placeVR();
      // A focus view opened or closed: drop clear of it / come back up.
      const open = !!(window.FocusStage && window.FocusStage.current);
      if (open !== vr.stageOpen) {
        if (vr.side) vr.stageOpen = open; // to the side, clear of any view
        else placeVR();
      }
      const mesh = vr.line.el.getObject3D("mesh");
      if (mesh) mesh.material.opacity = vr.pulse ? 0.55 + 0.45 * (0.5 + 0.5 * Math.cos(t / 260)) : 1;
    },
  };

  function init() {
    buildDom();
    hookHands();
    const s = scene();
    if (s) {
      s.addEventListener("enter-vr", hookSession);
      s.addEventListener("exit-vr", function () {
        clearToast();
        hookSession();
      });
    }
  }
  const s0 = scene();
  if (s0 && s0.hasLoaded) init();
  else if (s0) s0.addEventListener("loaded", init, { once: true });
  else document.addEventListener("DOMContentLoaded", function () {
    const s = scene();
    if (s && s.hasLoaded) init();
    else if (s) s.addEventListener("loaded", init, { once: true });
  });
})();
