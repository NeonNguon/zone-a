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
//   (the VR panel's: see js/end-screen.js's views.vr)
// ================================================================
(function () {
  const config = {
    fadeMs: 1000,
    audioFadeMs: 1500,
    audioBackMs: 1000,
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
