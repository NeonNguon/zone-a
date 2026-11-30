// ================================================================
// The guided tour's ACTIONS — what happens at a stop (js/tour.js runs them;
// js/tour-script.js names them). Each drives an existing component through
// a small public method, the same path a visitor's own click takes, so a
// click does exactly what it did before.
//
//   none                         nothing (js/tour.js)
//   guide   { target, line }     the guide says that line; finished when it
//                                ends. stop() silences him.
//   info    { target }           the info terminal's view for the mode; in
//                                VR Next turns the page while pages remain
//   picture { target, reveal }   a Zone A picture's focus view + its spoken
//                                memory; finished when the memory ends.
//                                reveal: the first Next shows the memory text
//   wall    { target, count }    the wall's / triptych's pictures, one per
//                                Next, through wall-focus's own step (no
//                                re-fly); count omitted = all of the set
//   map     { target, count }    `count` map spheres spread across the map,
//                                one per Next
//   film    { target }           the first Next starts the film (inside the
//                                press: the gesture the video needs), the
//                                next one ends it; finished when it ends
//
// Handlers: { start(stop, onFinished, resume), next() -> consumed?, stop(),
// modal?, prompt()? } — see js/tour.js.
// ================================================================
(function () {
  const Tour = window.Tour;

  function scene() {
    return document.querySelector("a-scene");
  }
  function inVR() {
    const s = scene();
    return !!(s && s.is("vr-mode"));
  }
  function component(stop, name) {
    const sel = stop.action && stop.action.target;
    const el = Tour.resolve(sel);
    let c = el && el.components && el.components[name];
    if (!c && el) {
      // A group (e.g. #zone-b-triptych): the component on a child.
      const inner = el.querySelector("[" + name + "]");
      c = inner && inner.components && inner.components[name];
    }
    if (!c) console.warn("[tour] stop '" + stop.id + "': no " + name + " at " + sel);
    return c || null;
  }

  // Close a wall / map view once it is idle. Their web overlays fly in and
  // out for 0.4 s (`busy`), and a dismiss mid-flight is ignored by the
  // component; this waits the flight out. Returns a cancel function.
  function dismissWhenIdle(c, then) {
    let timer = 0;
    const step = function () {
      if (c.busy) {
        timer = setTimeout(step, 50);
        return;
      }
      c.dismiss();
      if (then) then();
    };
    step();
    return function () {
      clearTimeout(timer);
    };
  }

  // ---- guide ---------------------------------------------------------------
  // His arrows for this line, if any are on the floor now (the prompt's
  // "Follow the arrows" line).
  function arrowsFor(el, line) {
    const out = [];
    document.querySelectorAll("[guide-arrows]").forEach(function (a) {
      const c = a.components && a.components["guide-arrows"];
      if (c && c.data.from === el && c.data.line === line) out.push(c);
    });
    return out;
  }

  Tour.actions.guide = {
    g: null,
    start: function (stop, onFinished) {
      const g = component(stop, "guide-avatar");
      const line = (stop.action && stop.action.line) || "first";
      if (!g || !g.lines || !g.lines[line]) {
        if (g) console.warn("[tour] stop '" + stop.id + "': the guide has no line '" + line + "'");
        onFinished();
        return;
      }
      this.g = g;
      this.line = line;
      this.onSpoke = (e) => {
        if (!e.detail || e.detail.line !== line) return;
        this.unlisten();
        onFinished();
      };
      g.el.addEventListener("guide-avatar-spoke", this.onSpoke);
      g.playVoice(line);
    },
    unlisten: function () {
      if (this.g && this.onSpoke) {
        this.g.el.removeEventListener("guide-avatar-spoke", this.onSpoke);
      }
      this.onSpoke = null;
    },
    next: function () {
      return false;
    },
    stop: function () {
      const g = this.g;
      this.unlisten();
      this.g = null;
      if (g) g.stopVoice();
    },
    prompt: function () {
      if (!this.g) return null;
      const showing = arrowsFor(this.g.el, this.line).some(function (a) {
        return a.shown && !a.dismissed;
      });
      return showing ? "arrows" : null;
    },
  };

  // ---- info ----------------------------------------------------------------
  Tour.actions.info = {
    modal: true,
    c: null,
    start: function (stop, onFinished, resume) {
      const c = component(stop, "info-terminal");
      if (!c) return onFinished();
      this.c = c;
      this.done = onFinished;
      if (!resume) c.page = 0; // the tour reads from the first page
      c.open();
      this.check();
    },
    // Finished once there is nothing more to turn: the last page in VR, at
    // once on the web (one scrolling overlay).
    check: function () {
      const c = this.c;
      if (!c) return;
      if (!c.focused || !c.pages || c.page >= c.pages.length - 1) this.done();
    },
    next: function () {
      const c = this.c;
      if (c && c.focused && c.pages && c.page < c.pages.length - 1) {
        c.turnPage(1);
        this.check();
        return true;
      }
      return false;
    },
    stop: function () {
      if (this.c) this.c.close();
      this.c = null;
    },
  };

  // ---- picture -------------------------------------------------------------
  Tour.actions.picture = {
    modal: true,
    f: null,
    start: function (stop, onFinished, resume) {
      const f = component(stop, "focus-on-click");
      if (!f) return onFinished();
      this.f = f;
      this.reveal = !!(stop.action && stop.action.reveal);
      if (!resume) this.revealed = false;
      this.onEnded = function () {
        onFinished();
      };
      scene().addEventListener("zonea-memory-ended", this.onEnded);
      f.open();
      if (this.revealed) this.showMemory();
    },
    isOpen: function () {
      return inVR()
        ? !!(window.isVRFocusOpen && window.isVRFocusOpen())
        : !!(window.isDesktopFocusOpen && window.isDesktopFocusOpen());
    },
    showMemory: function () {
      if (inVR()) {
        if (window.revealVRMemory) window.revealVRMemory();
      } else if (window.revealDesktopMemory) window.revealDesktopMemory();
    },
    next: function () {
      if (this.f && this.reveal && !this.revealed && this.isOpen()) {
        this.revealed = true;
        this.showMemory();
        return true;
      }
      return false;
    },
    stop: function () {
      if (this.onEnded) scene().removeEventListener("zonea-memory-ended", this.onEnded);
      this.onEnded = null;
      if (!this.f) return;
      this.f = null;
      if (window.closeVRFocus && window.isVRFocusOpen && window.isVRFocusOpen()) {
        window.closeVRFocus();
      }
      if (window.closeDesktopFocus) window.closeDesktopFocus();
      if (window.ZoneA && ZoneA.audio) ZoneA.audio.stop();
    },
  };

  // ---- wall / triptych -----------------------------------------------------
  Tour.actions.wall = {
    modal: true,
    wf: null,
    start: function (stop, onFinished, resume) {
      const wf = component(stop, "wall-focus");
      if (!wf) return onFinished();
      const tiles = wf.tiles();
      if (!tiles.length) {
        console.warn("[tour] stop '" + stop.id + "': the set has no pictures yet");
        return onFinished();
      }
      this.wf = wf;
      this.done = onFinished;
      if (!resume || !this.count) {
        const want = stop.action && stop.action.count;
        this.count = Math.max(1, Math.min(want > 0 ? want : tiles.length, tiles.length));
        this.shown = 1;
      }
      // After a mode swap, open on the picture it was on (its step order is
      // the tile order, from the first).
      wf.openTile(tiles[Math.min(this.shown, tiles.length) - 1]);
      if (this.shown >= this.count) onFinished();
    },
    next: function () {
      const wf = this.wf;
      if (!wf || !wf.focused || this.shown >= this.count) return false;
      if (wf.busy) return true; // mid-swap: this press is spent, not lost
      wf.next();
      this.shown++;
      if (this.shown >= this.count) this.done();
      return true;
    },
    stop: function () {
      if (this.wf) dismissWhenIdle(this.wf);
      this.wf = null;
    },
  };

  // ---- map -----------------------------------------------------------------
  // `count` spheres spread across the map: the one nearest the middle first,
  // then each time the one farthest from all already chosen.
  function spread(targets, count) {
    if (!targets.length) return [];
    const pts = targets.map(function (t) {
      return t.object3D.position;
    });
    let cx = 0;
    let cz = 0;
    pts.forEach(function (p) {
      cx += p.x;
      cz += p.z;
    });
    cx /= pts.length;
    cz /= pts.length;
    let first = 0;
    let best = Infinity;
    pts.forEach(function (p, i) {
      const d = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
      if (d < best) {
        best = d;
        first = i;
      }
    });
    const chosen = [first];
    const minD = pts.map(function (p) {
      return (p.x - pts[first].x) ** 2 + (p.z - pts[first].z) ** 2;
    });
    while (chosen.length < Math.min(count, pts.length)) {
      let k = -1;
      let far = -1;
      minD.forEach(function (d, i) {
        if (chosen.indexOf(i) < 0 && d > far) {
          far = d;
          k = i;
        }
      });
      chosen.push(k);
      pts.forEach(function (p, i) {
        minD[i] = Math.min(minD[i], (p.x - pts[k].x) ** 2 + (p.z - pts[k].z) ** 2);
      });
    }
    return chosen.map(function (i) {
      return targets[i];
    });
  }

  Tour.actions.map = {
    modal: true,
    mf: null,
    start: function (stop, onFinished, resume) {
      const mf = component(stop, "map-focus");
      const board = mf && mf.el.components["map-board"];
      if (!mf || !board) return onFinished();
      this.mf = mf;
      this.done = onFinished;
      if (!resume || !this.picks) {
        const want = (stop.action && stop.action.count) || 5;
        this.picks = spread(board.targets || [], want);
        this.i = 0;
      }
      if (!this.picks.length) return onFinished();
      mf.open(this.picks[this.i]);
      if (this.i >= this.picks.length - 1) onFinished();
    },
    // Close the one showing and open the next: the web reveal flies in and
    // back for 0.4 s each way (`busy`), so each step waits for the overlay
    // to be idle — and free — first.
    openWhenFree: function (t) {
      const mf = this.mf;
      if (!mf) return;
      if (mf.focused && !mf.busy) mf.dismiss();
      if (mf.focused || mf.busy) {
        this.timer = setTimeout(() => this.openWhenFree(t), 50);
        return;
      }
      this.timer = null;
      mf.open(t);
    },
    next: function () {
      const mf = this.mf;
      if (!mf || !this.picks) return false;
      if (this.timer) return true; // still swapping: this press is spent
      if (this.i >= this.picks.length - 1) return false;
      this.i++;
      this.openWhenFree(this.picks[this.i]);
      if (this.i >= this.picks.length - 1) this.done();
      return true;
    },
    stop: function () {
      clearTimeout(this.timer);
      this.timer = null;
      if (this.mf) dismissWhenIdle(this.mf);
      this.mf = null;
    },
  };

  // ---- letting the visitor click -------------------------------------------
  // The tour's raycasters target only Tour.CLASS; these give it to chosen
  // scene objects for one stop, and take it back.
  function grant(els) {
    els.forEach(function (el) {
      el.classList.add(Tour.CLASS);
    });
    if (window.FocusStage) FocusStage.refreshRaycasters();
    const mouse = document.getElementById("mouse-cursor");
    const rc = mouse && mouse.components && mouse.components.raycaster;
    if (rc) rc.refreshObjects();
  }
  function revoke(els) {
    els.forEach(function (el) {
      el.classList.remove(Tour.CLASS);
    });
    if (window.FocusStage) FocusStage.refreshRaycasters();
    const mouse = document.getElementById("mouse-cursor");
    const rc = mouse && mouse.components && mouse.components.raycaster;
    if (rc) rc.refreshObjects();
  }

  // ---- spheres: the visitor clicks the map's spheres themselves --------------
  // Every sphere is clickable for this stop (map-focus answers as it does
  // outside a tour). Next closes the picture that is open; with none open,
  // the tour moves on. Finished once one has been opened.
  Tour.actions.spheres = {
    modal: true,
    nextButton: true,
    mf: null,
    start: function (stop, onFinished) {
      const mf = component(stop, "map-focus");
      const board = mf && mf.el.components["map-board"];
      if (!mf || !board) return onFinished();
      this.mf = mf;
      this.targets = (board.targets || []).slice();
      grant(this.targets);
      this.onOpen = function () {
        if (mf.focused) onFinished();
        Tour.refresh(); // "close the picture" now
      };
      mf.el.addEventListener("click", this.onOpen);
    },
    next: function () {
      const mf = this.mf;
      if (!mf || !mf.focused) return false;
      if (this.isOpen()) dismissWhenIdle(mf, Tour.refresh);
      return true; // closing the picture is this press (or it is closing)
    },
    stop: function () {
      const mf = this.mf;
      this.mf = null;
      if (!mf) return;
      mf.el.removeEventListener("click", this.onOpen);
      revoke(this.targets || []);
      dismissWhenIdle(mf);
    },
    // A picture is open: revealed, and (on the web) its overlay still up —
    // the overlay hides at once, `focused` clears after the fly-back.
    isOpen: function () {
      const mf = this.mf;
      if (!mf || !mf.focused) return false;
      return mf.mode === "vr" || !!(mf.overlay && mf.overlay.classList.contains("visible"));
    },
    prompt: function () {
      if (!this.mf) return null;
      return this.isOpen() ? "close" : "spheres";
    },
  };

  // ---- teleport: the visitor uses a teleport terminal themselves ------------
  // Only that terminal is clickable; its own glitch jump takes them (the
  // zone-b-teleport / zone-a-teleport manager does everything a click does
  // outside a tour). Next does the same jump, as a fallback. Once the glitch
  // has cleared, the tour goes on to the next stop (put that stop where the
  // jump lands, and it needs no fade).
  Tour.actions.teleport = {
    el: null,
    nextButton: true,
    start: function (stop, onFinished) {
      const el = Tour.resolve(stop.action && stop.action.target);
      if (!el) {
        console.warn("[tour] stop '" + stop.id + "': no terminal " + (stop.action && stop.action.target));
        return onFinished();
      }
      this.el = el;
      this.jumping = false;
      this.hits = Array.prototype.slice.call(el.querySelectorAll(".clickable"));
      grant(this.hits);
      this.onClick = () => this.jumped();
      el.addEventListener("click", this.onClick);
      onFinished(); // nothing to wait for: the prompt says what to do
    },
    // The terminal was used (by the visitor's click, or by Next): wait for
    // the jump's glitch to clear, then go on.
    jumped: function () {
      if (this.jumping) return;
      this.jumping = true;
      Tour.traveling = true; // no Next / Skip mid-jump
      const cam = document.getElementById("camera");
      const glitch = cam && cam.components["transition-glitch"];
      const done = () => {
        Tour.traveling = false;
        Tour.advance();
      };
      if (cam && glitch && glitch.active) cam.addEventListener("glitchdone", done, { once: true });
      else setTimeout(done, 0);
    },
    next: function () {
      if (!this.el || this.jumping) return true;
      this.el.emit("click"); // the terminal's own handler jumps
      return true;
    },
    stop: function () {
      if (!this.el) return;
      this.el.removeEventListener("click", this.onClick);
      revoke(this.hits || []);
      this.el = null;
    },
    prompt: function () {
      return this.el && !this.jumping ? "teleport" : null;
    },
  };

  // ---- film ----------------------------------------------------------------
  // Never auto-plays: the video needs a gesture, so the first Next starts it
  // from inside the press handler itself.
  Tour.actions.film = {
    c: null,
    start: function (stop, onFinished) {
      const c = component(stop, "zone-c-root");
      if (!c) return onFinished();
      this.c = c;
      this.playing = false;
      this.onEnded = function () {
        onFinished();
      };
      c.videoEl.addEventListener("ended", this.onEnded);
    },
    next: function () {
      const c = this.c;
      if (!c || this.playing) return false;
      this.playing = true;
      c.activity(); // the control strip, as a click on the screen shows it
      c.startPlayback();
      return true;
    },
    stop: function () {
      const c = this.c;
      this.c = null;
      if (!c) return;
      c.videoEl.removeEventListener("ended", this.onEnded);
      if (this.playing && !c.videoEl.paused) c.videoEl.pause();
      this.playing = false;
    },
    prompt: function () {
      return this.c && !this.playing ? "film" : null;
    },
  };
})();
