// ================================================================
// EndScreen — "Thank You For Visiting" and the credits, when the visitor
// clicks the foyer's End terminal (js/end-terminal.js emits
// `exhibitionend`). The words are ZoneTexts.end (js/zone-texts.js).
//
// OPENING clears the way and quiets the room:
//   - a running guided tour is stopped (quietly: no "explore freely" note);
//   - any open focus view / info panel is closed;
//   - walking is locked like the tour locks it (desktop: wasd-controls off,
//     mouse-look untouched; VR: the sticks ignore input, js/components.js);
//   - the sound fades out over audioFadeMs (AudioKit.fadeMaster: the one
//     listener's master level, so everything routed through it — guides,
//     park and corridor ambience, the film's sound, footsteps), a memory
//     being read stops, the film pauses if it is playing and the lottery
//     screen is held paused;
//   - the view fades to black (ScreenFade, fadeMs); at full black a seated
//     visitor is let go of the bench, and the end screen appears: a page
//     over the scene on a screen (views.dom), a panel in the black in the
//     headset (views.vr).
// CLOSING ("Back to exhibition") puts all of it back as it was: the view
// fades back in where the visitor stands, walking, the raycasters and the
// sound return (the film plays on if it was playing), and the End terminal
// can be clicked again.
// Entering or leaving the headset while it is open swaps the view.
// The scene gets `endscreenshown` / `endscreenhidden`.
//
// TUNABLES (EndScreen.config, live):
//   fadeMs       1000  the fade to black and back, and the page's own fade
//   audioFadeMs  1500  sound out on opening
//   audioBackMs  1000  sound back on closing
//   vrDistance   2.2   m: the headset panel, ahead of the eyes
//   vrWidth      1.7   m: its width (its height follows the text)
//   vrResolution 1200  canvas px per metre
//   vrTitleSize  0.085 m, vrBodySize 0.04 m: type sizes
//   vrLineHeight 1.5   x the type size
// ================================================================
(function () {
  const config = {
    fadeMs: 1000,
    audioFadeMs: 1500,
    audioBackMs: 1000,
    // The headset's panel (views.vr). Sizes in metres, in the world.
    vrDistance: 2.2, // ahead of the eyes
    vrWidth: 1.7, // the panel's width
    vrResolution: 1200, // canvas pixels per metre (legibility on the Quest)
    vrTitleSize: 0.085, // the title's type size
    vrBodySize: 0.04, // the credits' type size
    vrLineHeight: 1.5, // line spacing, x the type size
  };

  let isOpen = false;
  let shown = null; // "dom" | "vr" — the view on show now
  let saved = null; // what opening changed, to put back
  let token = 0;

  function scene() {
    return document.querySelector("a-scene");
  }
  function inVR() {
    const s = scene();
    return !!(s && s.is("vr-mode"));
  }
  function emit(name) {
    const s = scene();
    if (s) s.emit(name, null, false);
  }
  function comps(name) {
    const out = [];
    document.querySelectorAll("[" + name + "]").forEach(function (el) {
      const c = el.components && el.components[name];
      if (c) out.push(c);
    });
    return out;
  }

  const EndScreen = {
    config: config,
    views: {}, // dom / vr: { show(), hide(instant) }
    isOpen: function () {
      return isOpen;
    },
    open: open,
    close: close,
  };
  window.EndScreen = EndScreen;

  // ---- clearing the way ----------------------------------------------------
  function closeViews() {
    if (window.FocusStage && FocusStage.closeCurrent) FocusStage.closeCurrent();
    if (window.closeDesktopFocus) window.closeDesktopFocus();
    comps("info-terminal").forEach(function (c) {
      c.close();
    });
    comps("wall-focus").concat(comps("map-focus")).forEach(function (c) {
      if (c.dismiss) c.dismiss();
    });
  }

  function releaseSeat() {
    if (typeof BenchSit === "undefined" || !BenchSit.seated) return;
    const cam = document.getElementById("camera");
    const p = new THREE.Vector3();
    if (cam) cam.object3D.getWorldPosition(p);
    BenchSit.seated.release(p);
  }

  function film() {
    const el = document.getElementById("zone-c");
    return el && el.components && el.components["zone-c-root"];
  }

  // ---- the views -----------------------------------------------------------
  function show() {
    const mode = inVR() ? "vr" : "dom";
    const v = EndScreen.views[mode];
    shown = mode;
    if (v) v.show();
  }
  function hide(instant) {
    const v = shown && EndScreen.views[shown];
    shown = null;
    if (v) v.hide(instant);
  }

  // ---- open / close --------------------------------------------------------
  function open() {
    if (isOpen) return;
    isOpen = true;
    const my = ++token;

    if (window.Tour && Tour.active) Tour.stop({ silent: true });
    closeViews();

    const cam = document.getElementById("camera");
    const wasd = cam && cam.components["wasd-controls"];
    saved = {
      wasd: wasd ? wasd.data.enabled !== false : null,
      master: 1,
      filmPlaying: false,
    };
    if (wasd) cam.setAttribute("wasd-controls", "enabled", false);

    // The sound.
    if (window.AudioKit) saved.master = AudioKit.fadeMaster(0, config.audioFadeMs);
    if (window.ZoneA && ZoneA.audio) ZoneA.audio.stop();
    const f = film();
    if (f && f.videoEl && !f.videoEl.paused) {
      saved.filmPlaying = true;
      f.videoEl.pause();
    }
    comps("video-screen").forEach(function (c) {
      if (c.hold) c.hold(true);
    });

    // To black, then the end screen.
    ScreenFade.to(1, config.fadeMs, function () {
      if (my !== token || !isOpen) return;
      releaseSeat();
      show();
      emit("endscreenshown");
    });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    token++;
    hide(false);

    const cam = document.getElementById("camera");
    if (cam && cam.components["wasd-controls"] && saved && saved.wasd !== null) {
      cam.setAttribute("wasd-controls", "enabled", saved.wasd);
    }
    if (window.AudioKit && saved) AudioKit.fadeMaster(saved.master, config.audioBackMs);
    const f = film();
    if (saved && saved.filmPlaying && f && f.videoEl) {
      const p = f.videoEl.play(); // inside the click on "Back to exhibition"
      if (p && p.catch) p.catch(function () {});
    }
    comps("video-screen").forEach(function (c) {
      if (c.hold) c.hold(false);
    });
    saved = null;

    ScreenFade.to(0, config.fadeMs);
    emit("endscreenhidden");
  }

  // ---- on a screen: the page (#end-splash) ----------------------------------
  // The start screen's look (index.html's .splash-screen rules), filled once
  // from ZoneTexts.end, with the build stamp the start screen shows. Fades
  // in and out over 1 s like the start screen; Esc closes it too.
  const dom = {
    el: null,
    hideTimer: 0,
    build: function () {
      if (this.el) return this.el;
      const el = document.getElementById("end-splash");
      if (!el) return null;
      const t = (window.ZoneTexts && ZoneTexts.end) || { title: "", blocks: [] };
      document.getElementById("end-title").textContent = t.title;
      const credits = document.getElementById("end-credits");
      credits.innerHTML = "";
      t.blocks.forEach(function (lines) {
        const p = document.createElement("p");
        lines.forEach(function (line, i) {
          if (i) p.appendChild(document.createElement("br"));
          p.appendChild(document.createTextNode(line));
        });
        credits.appendChild(p);
      });
      const stamp = document.getElementById("build-stamp");
      document.getElementById("end-build").textContent = stamp ? stamp.textContent : "";
      document.getElementById("end-back").addEventListener("click", function (e) {
        e.currentTarget.blur();
        EndScreen.close();
      });
      document.getElementById("end-restart").addEventListener("click", function () {
        location.reload();
      });
      this.el = el;
      return el;
    },
    show: function () {
      const el = this.build();
      if (!el) return;
      clearTimeout(this.hideTimer);
      el.scrollTop = 0;
      el.style.display = "";
      void el.offsetWidth; // so removing the class fades it in
      el.classList.remove("dismissed");
      document.getElementById("end-back").focus();
    },
    hide: function (instant) {
      const el = this.el;
      if (!el) return;
      el.classList.add("dismissed");
      clearTimeout(this.hideTimer);
      if (instant) el.style.display = "none";
      else
        this.hideTimer = setTimeout(function () {
          el.style.display = "none";
        }, config.fadeMs + 100);
    },
  };
  EndScreen.views.dom = dom;
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && isOpen && shown === "dom") EndScreen.close();
  });

  // ---- in the headset: the panel ---------------------------------------------
  // Placed ONCE at open, vrDistance ahead at eye height, facing the visitor,
  // WORLD-FIXED. The rest stays black: the panel, its buttons, and both
  // controllers with their lasers are drawn over ScreenFade's quad
  // (FocusStage.onTop, renderOrder above ScreenFade.ORDER, depth off), and
  // the fade stays at full black behind them. All the text is one canvas
  // (the info terminals' drawing: the system font stack, wrapped), sized to
  // fit: no scrolling, no pages. Two FocusStage pill buttons below, each
  // with a larger invisible hit area; while it is open both lasers can hit
  // only those (`.end-clickable`), so a trigger on the empty black does
  // nothing. Everything is put back on hide.
  const VR_CLASS = "end-clickable";
  const HANDS = ["rightHand", "leftHand"];
  const ORDER = { backing: 10010, text: 10011, control: 10012, hands: 10020 };

  const vr = {
    root: null,
    restores: [],
    disposables: [],
    savedRays: [],

    // The whole text as one canvas plane: { el, height } (metres).
    textPanel: function () {
      const c = config;
      const ui = FocusStage.ui;
      const t = (window.ZoneTexts && ZoneTexts.end) || { title: "", blocks: [] };
      const px = c.vrResolution;
      const pad = 0.1 * px;
      const W = Math.round(c.vrWidth * px);
      const inner = W - 2 * pad;
      const titlePx = Math.round(c.vrTitleSize * px);
      const bodyPx = Math.round(c.vrBodySize * px);
      const bodyLH = Math.round(bodyPx * c.vrLineHeight);
      const gap = Math.round(bodyPx * 0.9); // between blocks
      const m = document.createElement("canvas").getContext("2d");
      m.font = "600 " + titlePx + "px " + ui.FONT;
      const titleLines = ui.wrap(m, t.title, inner);
      m.font = "400 " + bodyPx + "px " + ui.FONT;
      const blocks = t.blocks.map(function (lines) {
        let out = [];
        lines.forEach(function (l) {
          out = out.concat(ui.wrap(m, l, inner));
        });
        return out;
      });
      const titleLH = Math.round(titlePx * 1.25);
      let H = pad + titleLines.length * titleLH + Math.round(bodyPx * 1.2);
      blocks.forEach(function (b, i) {
        H += b.length * bodyLH + (i ? gap : 0);
      });
      H = Math.round(H + pad);

      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ui.roundRect(ctx, 0, 0, W, H, 0.04 * px);
      ctx.fillStyle = "rgba(14, 14, 14, 0.96)";
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      let y = pad;
      ctx.fillStyle = "#f4f4f4";
      ctx.font = "600 " + titlePx + "px " + ui.FONT;
      titleLines.forEach(function (l) {
        y += titleLH;
        ctx.fillText(l, W / 2, y - titleLH * 0.2);
      });
      y += Math.round(bodyPx * 1.2);
      ctx.fillStyle = "#c9c9c9";
      ctx.font = "400 " + bodyPx + "px " + ui.FONT;
      blocks.forEach(function (b, i) {
        if (i) y += gap;
        b.forEach(function (l) {
          y += bodyLH;
          ctx.fillText(l, W / 2, y - bodyLH * 0.28);
        });
      });

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const r = scene().renderer;
      if (r) tex.anisotropy = r.capabilities.getMaxAnisotropy();
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, fog: false });
      const geo = new THREE.PlaneGeometry(W / px, H / px);
      const el = document.createElement("a-entity");
      el.setObject3D("mesh", new THREE.Mesh(geo, mat));
      this.disposables.push({
        dispose: function () {
          tex.dispose();
          mat.dispose();
          geo.dispose();
        },
      });
      return { el: el, height: H / px };
    },

    // A FocusStage pill button, scaled for the distance, with a larger
    // invisible hit area behind it that does the same thing.
    button: function (label, onClick, x, y, s) {
      const ui = FocusStage.ui;
      const BW = 0.5;
      const BH = 0.11;
      const holder = document.createElement("a-entity");
      holder.setAttribute("position", x + " " + y + " 0.01");
      holder.setAttribute("scale", s + " " + s + " " + s);
      const b = ui.button(BW, BH, label, onClick);
      b.el.classList.add(VR_CLASS);
      holder.appendChild(b.el);
      const hit = document.createElement("a-plane");
      hit.setAttribute("width", BW * 1.25);
      hit.setAttribute("height", BH * 2);
      hit.setAttribute("position", "0 0 -0.005");
      hit.setAttribute("material", "visible: false");
      hit.setAttribute("class", VR_CLASS);
      hit.addEventListener("click", onClick);
      holder.appendChild(hit);
      this.disposables.push(b);
      this.restores.push(FocusStage.onTop(b.el, ORDER.control));
      return holder;
    },

    show: function () {
      if (this.root || !window.FocusStage) return;
      const c = config;
      const sceneEl = scene();
      const camEl = document.getElementById("camera");
      if (!sceneEl || !camEl) return;

      const root = document.createElement("a-entity");
      root.setAttribute("class", "end-screen-panel");
      const text = this.textPanel();
      root.appendChild(text.el);
      this.restores.push(FocusStage.onTop(text.el, ORDER.text));

      // The buttons: the same apparent size as the focus views' at 1.8 m.
      const s = c.vrDistance / FocusStage.REF_DISTANCE;
      const by = -text.height / 2 - 0.1 * s;
      const half = (0.5 * s) / 2 + 0.03;
      root.appendChild(this.button("Back to exhibition", function () {
        EndScreen.close();
      }, -half, by, s));
      root.appendChild(this.button("Leave VR", function () {
        sceneEl.exitVR();
      }, half, by, s));

      // Where: vrDistance ahead along the head's yaw, the panel's middle at
      // eye height, turned to face the eyes. Once: it stays put.
      camEl.object3D.updateMatrixWorld(true);
      const p = camEl.object3D.getWorldPosition(new THREE.Vector3());
      const q = camEl.object3D.getWorldQuaternion(new THREE.Quaternion());
      const yaw = new THREE.Euler().setFromQuaternion(q, "YXZ").y;
      root.object3D.position.set(
        p.x - Math.sin(yaw) * c.vrDistance,
        p.y,
        p.z - Math.cos(yaw) * c.vrDistance
      );
      root.object3D.rotation.set(0, yaw, 0);
      sceneEl.appendChild(root);
      this.root = root;

      // The lasers: only the panel's buttons, and drawn over the black.
      this.savedRays = [];
      HANDS.forEach((id) => {
        const el = document.getElementById(id);
        if (!el || !el.components || !el.components.raycaster) return;
        this.savedRays.push({ el: el, objects: el.getAttribute("raycaster").objects });
        el.setAttribute("raycaster", "objects", "." + VR_CLASS);
        this.restores.push(FocusStage.onTop(el, ORDER.hands));
      });
      FocusStage.refreshSoon();
    },

    hide: function () {
      if (!this.root) return;
      this.restores.reverse().forEach(function (r) {
        r();
      });
      this.restores = [];
      this.savedRays.forEach(function (r) {
        r.el.setAttribute("raycaster", "objects", r.objects);
      });
      this.savedRays = [];
      if (this.root.parentNode) this.root.parentNode.removeChild(this.root);
      this.root = null;
      this.disposables.forEach(function (d) {
        d.dispose();
      });
      this.disposables = [];
      if (window.FocusStage) FocusStage.refreshSoon();
    },
  };
  EndScreen.views.vr = vr;

  // Into or out of the headset while open: the other mode's view, at once,
  // still over black.
  function onModeChange() {
    if (!isOpen || !shown) return;
    hide(true);
    ScreenFade.to(1, 1);
    // A beat, so the headset's pose (or the page) is in place first.
    setTimeout(function () {
      if (isOpen && !shown) show();
    }, 300);
  }

  function init() {
    const s = scene();
    if (!s) return;
    s.addEventListener("exhibitionend", open);
    s.addEventListener("enter-vr", onModeChange);
    s.addEventListener("exit-vr", onModeChange);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
