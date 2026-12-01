// ================================================================
// Tour — the guided tour: the whole exhibition as a sequence of stops.
//
// For visitors with no game or VR experience. They press ONE button (Next)
// and look around; the tour moves them between stops (a fade to black, a
// jump, a fade back) and runs each stop's action (a guide speaking, a focus
// view opening, the film). Outside a tour nothing here does anything: free
// exploring on desktop and in VR is exactly as it was.
//
// THE STOPS are plain data in js/tour-script.js (window.TourScript), one
// array, with the format explained at its top. The actions a stop can run
// are a table, Tour.actions (js/tour-actions.js fills it):
//   Tour.actions[type] = {
//     start(stop, onFinished, resume)
//                              run it; call onFinished() when it is done.
//                              resume: the same stop restarted after a mode
//                              swap — carry on where it was
//     next() -> true           a Next press it wants (turn a page, show the
//                              next picture); false: the tour moves on
//     stop()                   end it now (close the view, stop the voice)
//     modal                    true: a view that differs per mode, restarted
//                              on enter-vr / exit-vr
//     prompt()                 optional: "arrows" | "film" | null, a special
//                              line for the prompt (js/tour-ui.js)
//   }
//
// API
//   Tour.start(index = 0)  start (or restart) at that stop
//   Tour.next()            the visitor's Next: the action's next() first;
//                          otherwise stop it, travel on, start the next one
//   Tour.skipSection()     on to the first stop of the next section
//   Tour.stop()            "Explore freely": end the tour where you stand
//   Tour.advance()         on to the next stop without the action's next()
//                          (an action that moved the visitor itself)
//   Tour.active / Tour.index / Tour.traveling / Tour.finished
//   Tour.travel(stop, done)  ALL movement between stops goes through here
//
// MOVEMENT is one function, Tour.travel, dispatching on Tour.config.travel to
// Tour.travelModes[name](plan, done). Only "fade" exists: black, arrive,
// clear. A "glide" mode can be added as another entry that calls
// Tour.arrive(plan, cb) (or its own movement plus the same space switch) —
// neither the engine nor the script changes.
//
// WHILE A TOUR RUNS (all restored by Tour.stop()):
//   - wasd-controls is off (look-controls untouched); in VR smooth-locomotion
//     and stick-turn ignore the sticks (js/components.js reads Tour.active);
//   - the desktop mouse cursor's and both lasers' raycasters target only
//     `.tour-clickable` (the VR prompt's buttons), so the scene is not
//     clickable. FocusStage still takes the lasers over while a view is open
//     (`.focus-clickable`, which the prompt's buttons also carry); once it
//     gives them back, the tick below puts the tour's target back;
//   - FocusStage ignores a click on the dim (js/focus-stage.js);
//   - the guides never speak unprompted (js/guide-avatar.js).
//
// TUNABLES (Tour.config, live from the console):
//   travel     "fade"  how the tour moves you between stops
//   fadeMs     450     each way, ms
//   vrPlatformRadius 0.75  the platform under a raised visitor (below)
//   raisedPitch 25     on a screen, degrees the view tilts down there
//   nearEnough 0.3     metres: a stop this close in the same space is not
//                      travelled to (no fade)
// ================================================================
(function () {
  const TOUR_CLASS = "tour-clickable";
  const TOUR_SEL = "." + TOUR_CLASS;
  const HANDS = ["rightHand", "leftHand"];

  const Tour = {
    CLASS: TOUR_CLASS,
    config: {
      travel: "fade",
      fadeMs: 450,
      nearEnough: 0.3,
      vrPlatformRadius: 0.75,
      raisedPitch: 25,
    },
    actions: {},
    travelModes: {},
    // The spaces a stop can be in. js/tour.js knows only "main" by itself;
    // the sub-spaces register below (PART 2) with
    //   { isCurrent(), ready(), whenReady(cb), enter(), leave(), walkable(x, z) }
    spaces: {},
    active: false,
    index: -1,
    traveling: false,
    loading: false,
    finished: false,
    handler: null, // the running stop's action handler
    ui: null, // the prompt (js/tour-ui.js): render / show / place / message / tick
  };
  window.Tour = Tour;

  let token = 0; // bumped on every stop change, so stale callbacks drop out
  let pendingStop = null; // Tour.stop() asked for mid-travel
  const savedRays = new Map(); // raycaster entity -> its own objects selector
  let savedWasd = null;

  // ---- helpers -------------------------------------------------------------
  function scene() {
    return document.querySelector("a-scene");
  }
  function list() {
    return Array.isArray(window.TourScript) ? window.TourScript : [];
  }
  function current() {
    return list()[Tour.index] || null;
  }
  function emit(name, detail) {
    const s = scene();
    if (s) s.emit(name, detail || null, false);
  }
  function ui(method) {
    const u = Tour.ui;
    if (!u || typeof u[method] !== "function") return;
    try {
      u[method].apply(u, Array.prototype.slice.call(arguments, 1));
    } catch (e) {
      console.error("[tour] prompt " + method + " failed", e);
    }
  }
  function render() {
    ui("render", Tour.state());
  }
  function collider() {
    const rig = document.getElementById("rig");
    return rig && rig.components && rig.components["rig-collision"];
  }
  function inVR() {
    const s = scene();
    return !!(s && s.is("vr-mode"));
  }

  // Redraw the prompt now (an action whose state changed by itself).
  Tour.refresh = function () {
    if (Tour.active) render();
  };

  Tour.state = function () {
    const stop = current();
    const h = Tour.handler;
    let special = null;
    if (Tour.loading) special = "loading";
    else if (!Tour.traveling && h && typeof h.prompt === "function") {
      try {
        special = h.prompt() || null;
      } catch (e) {
        special = null;
      }
    }
    return {
      active: Tour.active,
      index: Tour.index,
      total: list().length,
      stop: stop,
      traveling: Tour.traveling,
      loading: Tour.loading,
      finished: Tour.finished,
      special: special,
      // The action uses the trigger for clicks in the scene: the VR prompt
      // shows its own "Next" button too.
      nextButton: !!(h && h.nextButton && !Tour.traveling),
      vr: inVR(),
    };
  };

  // ---- where things are ----------------------------------------------------
  // A selector, resolved to the ENTITY it means. "#atpihl-3" names an <img>
  // in <a-assets>; the stop means the picture hanging in the corridor that
  // shows it (focus-on-click marks the hung ones, never a focus view's copy).
  Tour.resolve = function (sel) {
    if (!sel) return null;
    let el = null;
    try {
      el = document.querySelector(sel);
    } catch (e) {
      return null;
    }
    if (el && el.tagName === "IMG") {
      return document.querySelector('[focus-on-click][src="' + sel + '"]');
    }
    return el;
  };

  function parseXYZ(str) {
    const n = String(str || "")
      .trim()
      .split(/\s+/)
      .map(Number);
    return new THREE.Vector3(n[0] || 0, n[1] || 0, n[2] || 0);
  }

  // The stop's stand, resolved NOW (layouts move; the corridor's pictures do
  // not exist until it is built): { pos, face } or null. See tour-script.js
  // for the three forms. `bearing` is a compass bearing FROM the target TO
  // the visitor: 0 north (-z), 90 east (+x), 180 south (+z), 270 west (-x).
  // `look` (optional, any form with a target) faces another object instead.
  Tour.resolveStand = function (stop, quiet) {
    const s = stop && stop.stand;
    if (!s) return null;
    const out = { pos: new THREE.Vector3(), face: 0 };
    if (s.pos != null) {
      out.pos.copy(parseXYZ(s.pos));
      out.face = Number(s.face) || 0;
    } else {
      const el = Tour.resolve(s.target);
      if (!el || !el.object3D) {
        if (!quiet) console.warn("[tour] stop '" + stop.id + "': no target " + s.target);
        return null;
      }
      el.object3D.updateMatrixWorld(true);
      const p = el.object3D.getWorldPosition(new THREE.Vector3());
      if (s.front != null) {
        const q = el.object3D.getWorldQuaternion(new THREE.Quaternion());
        const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        f.y = 0;
        if (f.lengthSq() < 1e-6) f.set(0, 0, 1);
        f.normalize();
        out.pos.set(p.x + f.x * s.front, 0, p.z + f.z * s.front);
      } else {
        const b = THREE.MathUtils.degToRad(Number(s.bearing) || 0);
        const d = s.distance != null ? Number(s.distance) : 2;
        out.pos.set(p.x + Math.sin(b) * d, 0, p.z - Math.cos(b) * d);
      }
      let look = p;
      if (s.look) {
        const lel = Tour.resolve(s.look);
        if (lel && lel.object3D) look = lel.object3D.getWorldPosition(new THREE.Vector3());
        else if (!quiet) console.warn("[tour] stop '" + stop.id + "': no look target " + s.look);
      }
      out.face = TeleportRig.yawToward(out.pos, look);
    }
    // `turn`: look that many degrees further LEFT (negative: right) than the
    // stand's own facing, e.g. to frame two things rather than centre one.
    if (s.turn) out.face += Number(s.turn);
    if (!quiet) {
      const sp = Tour.spaces[stop.space || "main"];
      if (sp && sp.walkable && !sp.walkable(out.pos.x, out.pos.z)) {
        console.warn(
          "[tour] stop '" + stop.id + "': its stand (" + out.pos.x.toFixed(2) + ", " +
            out.pos.z.toFixed(2) + ") is not walkable in space '" + (stop.space || "main") + "'"
        );
      }
    }
    return out;
  };

  // ---- spaces --------------------------------------------------------------
  Tour.spaces.main = {
    isCurrent: function () {
      return true; // the fallback: whatever no sub-space claims
    },
    ready: function () {
      return true;
    },
    whenReady: function (cb) {
      cb();
    },
    enter: function () {},
    leave: function () {},
    walkable: function (x, z) {
      const c = collider();
      return !c || c.isWalkable(x, z);
    },
  };

  // THE SUB-SPACES, parked 400 m out. Entering and leaving runs the same
  // side effects the booths and map terminals run (zone-a-teleport's
  // setCorridor, zone-b-teleport's setMap), minus their glitch and their
  // fixed landing spot: the tour moves the visitor itself.
  function comp(id, name) {
    const el = document.getElementById(id);
    return (el && el.components && el.components[name]) || null;
  }
  function onceOn(id, event, cb) {
    const el = document.getElementById(id);
    if (!el) return cb();
    el.addEventListener(event, cb, { once: true });
  }

  Tour.spaces.corridor = {
    isCurrent: function () {
      const c = comp("zone-a-corridor", "corridor-root");
      return !!(c && c.data.shown);
    },
    ready: function () {
      const c = comp("zone-a-corridor", "corridor-root");
      return !!(c && c.built);
    },
    whenReady: function (cb) {
      onceOn("zone-a-corridor", "zoneacorridorbuilt", cb);
    },
    enter: function () {
      const t = comp("zone-a-teleport", "zone-a-teleport");
      if (t) t.setCorridor(true);
    },
    leave: function () {
      const t = comp("zone-a-teleport", "zone-a-teleport");
      if (t) t.setCorridor(false);
    },
    walkable: function (x, z) {
      const c = collider();
      return !c || c.isWalkable(x, z);
    },
  };

  Tour.spaces.map = {
    isCurrent: function () {
      const c = comp("zone-b-map", "zone-b-map-root");
      return !!(c && c.data.shown);
    },
    ready: function () {
      const b = comp("zone-b-map-board", "map-board");
      return !!(b && b.built);
    },
    whenReady: function (cb) {
      onceOn("zone-b-map-board", "zonebmapbuilt", cb);
    },
    enter: function () {
      const t = comp("zone-b-teleport", "zone-b-teleport");
      if (t) t.setMap(true);
    },
    leave: function () {
      const t = comp("zone-b-teleport", "zone-b-teleport");
      if (t) t.setMap(false);
    },
    // Not in the walkable union (the clamp is parked out there): the board's
    // own footprint, plus a margin for the arrival edge in front of it.
    walkable: function (x, z) {
      const root = document.getElementById("zone-b-map");
      const b = comp("zone-b-map-board", "map-board");
      if (!root || !b || b.width == null) return true;
      const m = root.object3D.position;
      const gap = b.data.gapBehindWall;
      const margin = 1.5;
      return (
        x >= m.x + gap - margin &&
        x <= m.x + gap + b.depth + margin &&
        Math.abs(z - m.z) <= b.width / 2 + margin
      );
    },
  };

  Tour.currentSpace = function () {
    const names = Object.keys(Tour.spaces);
    for (let i = 0; i < names.length; i++) {
      const sp = Tour.spaces[names[i]];
      if (names[i] !== "main" && sp.isCurrent && sp.isCurrent()) return names[i];
    }
    return "main";
  };

  function space(name) {
    return Tour.spaces[name] || Tour.spaces.main;
  }

  // From one space to another at full black. Sub-spaces hang off main, so
  // corridor <-> map goes through main: leave the one, enter the other.
  // Both run AFTER the rig has moved (their collider resync reads where the
  // visitor now stands), exactly as the booths' own cuts do.
  function switchSpace(from, to) {
    if (from === to) return;
    if (from !== "main") space(from).leave();
    if (to !== "main") space(to).enter();
  }

  // A stop with `clearArrows: true` takes every guide's arrows off the floor
  // on arrival (at full black, so they are simply gone): their own dismiss,
  // so they stay gone. Otherwise the tour leaves arrows to their own rules.
  function clearArrows() {
    document.querySelectorAll("[guide-arrows]").forEach(function (el) {
      const a = el.components && el.components["guide-arrows"];
      if (a) a.dismiss();
    });
  }

  // After every move: the clamp on and seeded at the new spot, the way the
  // existing teleports leave it — or parked on the map, which is not walkable.
  // ---- raised stops ---------------------------------------------------------
  // A stand's `height` lifts the visitor that many metres at that stop, onto
  // a small dark platform (so there is something solid underfoot), for an
  // overview — the floor map. In VR and on a screen alike. Done inside the
  // fade like every move. Every other stop and Tour.stop() put the visitor
  // back on the floor. (`vrHeight`, its first name, still works.)
  function vrHeightOf(stop) {
    const s = stop && stop.stand;
    const h = s ? Number(s.height != null ? s.height : s.vrHeight) : 0;
    return h > 0 ? h : 0;
  }
  function rigY() {
    const rig = document.getElementById("rig");
    return rig ? rig.object3D.position.y : 0;
  }
  let platform = null;
  function showPlatform(pos) {
    const sc = scene();
    if (!sc) return;
    if (!platform) {
      const r = Tour.config.vrPlatformRadius;
      platform = new THREE.Group();
      const top = new THREE.Mesh(
        new THREE.CircleGeometry(r, 48),
        new THREE.MeshBasicMaterial({ color: 0x222222, side: THREE.DoubleSide })
      );
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(r - 0.04, r, 48),
        new THREE.MeshBasicMaterial({ color: 0x9a9a9a, side: THREE.DoubleSide })
      );
      rim.position.y = 0.002;
      // A little thickness, so from the edge it reads as a slab, not a sheet.
      const side = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, 0.08, 48, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x444444, side: THREE.DoubleSide })
      );
      side.position.y = -0.04;
      [top, rim].forEach(function (m) {
        m.rotation.x = -Math.PI / 2;
      });
      platform.add(top, rim, side);
      sc.object3D.add(platform);
    }
    platform.position.set(pos.x, pos.y - 0.005, pos.z);
    platform.visible = true;
  }
  function hidePlatform() {
    if (platform) platform.visible = false;
  }
  // Straight back to the floor (no fade: the caller has one, or a mode swap).
  function toFloor() {
    const rig = document.getElementById("rig");
    if (rig) rig.object3D.position.y = 0;
    hidePlatform();
    levelView();
  }

  // ON A SCREEN the view is also tilted down onto what is below
  // (Tour.config.raisedPitch) on a raised stop, and levelled again after.
  // In VR the head does that itself.
  let pitched = false;
  function lookControls() {
    const cam = document.getElementById("camera");
    return cam && cam.components && cam.components["look-controls"];
  }
  function pitchView() {
    const lc = lookControls();
    if (inVR() || !lc || !lc.pitchObject) return;
    lc.pitchObject.rotation.x = THREE.MathUtils.degToRad(-Tour.config.raisedPitch);
    pitched = true;
  }
  function levelView() {
    if (!pitched) return;
    pitched = false;
    const lc = lookControls();
    if (lc && lc.pitchObject && !inVR()) lc.pitchObject.rotation.x = 0;
  }

  function settleCollision(spaceName) {
    const c = collider();
    if (!c) return;
    if (spaceName === "map") {
      c.setActive(false);
    } else {
      c.setActive(true);
      c.resync();
    }
  }

  // A seated visitor is let go of the bench first (the bench's own release:
  // rig back to floor level, seat cleared).
  function releaseSeat() {
    if (typeof BenchSit === "undefined" || !BenchSit.seated) return;
    const camEl = document.getElementById("camera");
    const p = new THREE.Vector3();
    if (camEl) camEl.object3D.getWorldPosition(p);
    BenchSit.seated.release(p);
  }

  // ---- travel --------------------------------------------------------------
  // The arrival itself, at full black: let go of the bench, wait for the
  // destination space if it is not built yet ("Loading…"), resolve the
  // stand, move, switch space, settle the clamp. done() once there.
  Tour.arrive = function (plan, done) {
    releaseSeat();
    const dest = space(plan.to);
    const go = () => {
      Tour.loading = false;
      const st = Tour.resolveStand(plan.stop);
      const h = vrHeightOf(plan.stop);
      if (st) {
        if (h) st.pos.y = h; // TeleportRig.go puts the rig at this height
        TeleportRig.go(st.pos, st.face);
        if (h) {
          showPlatform(st.pos);
          pitchView();
        } else {
          hidePlatform();
          levelView();
        }
      } else if (!h) toFloor();
      else if (plan.from !== plan.to) {
        console.warn("[tour] stop '" + plan.stop.id + "' changes space but has no stand");
      }
      switchSpace(plan.from, plan.to);
      settleCollision(plan.to);
      if (plan.stop.clearArrows) clearArrows();
      ui("place");
      emit("tourarrive", { stop: plan.stop });
      done();
    };
    if (dest.ready()) return go();
    Tour.loading = true;
    render();
    dest.whenReady(go);
  };

  Tour.travelModes.fade = function (plan, done) {
    const ms = Tour.config.fadeMs;
    ScreenFade.to(1, ms, function () {
      Tour.arrive(plan, function () {
        ScreenFade.to(0, ms, done);
      });
    });
  };

  Tour.travel = function (stop, done) {
    const from = Tour.currentSpace();
    const to = stop.space || "main";
    // Already there (same space, within nearEnough): no fade at all.
    if (from === to && space(to).ready()) {
      const st = Tour.resolveStand(stop, true);
      if (!st && !stop.stand) return done();
      if (st) {
        const cam = document.getElementById("camera");
        const p = cam.object3D.getWorldPosition(new THREE.Vector3());
        const dx = p.x - st.pos.x;
        const dz = p.z - st.pos.z;
        const n = Tour.config.nearEnough;
        const sameHeight = Math.abs(rigY() - vrHeightOf(stop)) < 0.05;
        if (dx * dx + dz * dz <= n * n && sameHeight) return done();
      }
    }
    const mode = Tour.travelModes[Tour.config.travel] || Tour.travelModes.fade;
    Tour.traveling = true;
    render();
    mode({ stop: stop, from: from, to: to }, function () {
      Tour.traveling = false;
      done();
    });
  };

  // ---- actions -------------------------------------------------------------
  const NONE = {
    start: function (stop, onFinished) {
      onFinished();
    },
    next: function () {
      return false;
    },
    stop: function () {},
  };
  Tour.actions.none = NONE;

  function handlerFor(stop) {
    const type = (stop && stop.action && stop.action.type) || "none";
    const h = Tour.actions[type];
    if (!h) console.warn("[tour] stop '" + (stop && stop.id) + "': no action '" + type + "'");
    return h || NONE;
  }

  // resume: the same stop again after a mode swap (enter-vr / exit-vr), so
  // a handler can carry on where it was (the wall's picture, the page).
  function startAction(resume) {
    const stop = current();
    if (!stop) return;
    const my = token;
    const h = handlerFor(stop);
    Tour.handler = h;
    Tour.finished = false;
    try {
      h.start(
        stop,
        function () {
          if (my !== token || !Tour.active) return;
          Tour.finished = true;
          render();
        },
        !!resume
      );
    } catch (e) {
      console.error("[tour] stop '" + stop.id + "' failed to start", e);
      Tour.finished = true;
    }
    render();
  }

  function stopAction() {
    const h = Tour.handler;
    Tour.handler = null;
    if (!h) return;
    try {
      h.stop();
    } catch (e) {
      console.error("[tour] stopping an action failed", e);
    }
  }

  function goTo(i) {
    stopAction();
    token++;
    const all = list();
    if (i >= all.length) {
      Tour.stop({ completed: true });
      return;
    }
    Tour.index = Math.max(0, i);
    Tour.finished = false;
    const my = token;
    const stop = all[Tour.index];
    render();
    Tour.travel(stop, function () {
      if (pendingStop) {
        const opts = pendingStop;
        pendingStop = null;
        Tour.stop(opts);
        return;
      }
      if (my !== token || !Tour.active) return;
      startAction();
    });
  }

  // ---- the visitor's buttons ----------------------------------------------
  Tour.next = function () {
    if (!Tour.active) return;
    if (window.AudioKit) AudioKit.resume(); // inside the press: the gesture
    if (Tour.traveling) return;
    const h = Tour.handler;
    if (h && h.next) {
      let used = false;
      try {
        used = !!h.next();
      } catch (e) {
        console.error("[tour] next() failed", e);
      }
      if (used) {
        render();
        return;
      }
    }
    goTo(Tour.index + 1);
  };

  // On to the next stop WITHOUT asking the current action first: for an
  // action that has moved the visitor itself (a teleport terminal's own
  // jump) and is done. An "Explore freely" pressed during that jump is
  // honoured here.
  Tour.advance = function () {
    if (!Tour.active) return;
    if (pendingStop) {
      const opts = pendingStop;
      pendingStop = null;
      Tour.traveling = false;
      Tour.stop(opts);
      return;
    }
    if (Tour.traveling) return;
    goTo(Tour.index + 1);
  };

  Tour.skipSection = function () {
    if (!Tour.active) return;
    if (window.AudioKit) AudioKit.resume();
    if (Tour.traveling) return;
    const all = list();
    const here = all[Tour.index];
    // The first stop of the next section — or an earlier stop marked
    // `skipPoint: true` (a place Skip also stops at, within a section).
    let j = Tour.index + 1;
    while (j < all.length && here && all[j].section === here.section && !all[j].skipPoint) j++;
    goTo(j);
  };

  Tour.start = function (index) {
    const all = list();
    if (!all.length) {
      console.warn("[tour] no stops (js/tour-script.js)");
      return;
    }
    if (Tour.traveling) return;
    Tour.unlockMedia(); // inside the click that starts it, when there is one
    index = Math.max(0, Math.min(all.length - 1, index | 0));
    if (!Tour.active) {
      Tour.active = true;
      pendingStop = null;
      lock();
      ui("show", true);
      emit("tourstart");
    }
    goTo(index);
  };

  Tour.stop = function (opts) {
    if (!Tour.active) return;
    opts = opts || {};
    if (Tour.traveling) {
      pendingStop = opts; // arrive first, so the visitor is left somewhere whole
      return;
    }
    stopAction();
    token++;
    // Raised over the map: back down to the floor, inside a short fade.
    if (platform && platform.visible) {
      if (!ScreenFade.dip(toFloor, 300, 300)) toFloor();
    }
    Tour.active = false;
    Tour.loading = false;
    Tour.finished = false;
    Tour.index = -1;
    unlock();
    ui("show", false);
    // opts.silent: no message (the end screen stops a running tour itself).
    if (opts.silent) {
      emit("tourend", { completed: false });
      return;
    }
    // The End terminal is mentioned only if it is there (it appears once
    // all three works have been visited: a skipped section can mean not).
    const endEl = document.getElementById("end-terminal");
    const endShown = !!(endEl && endEl.object3D.visible);
    ui(
      "message",
      opts.completed && !endShown
        ? "That was the last stop. You can now explore freely."
        : opts.completed
        ? inVR()
          ? "That was the last stop. You can now explore freely, or point at the End terminal in front of you and pull the trigger to leave the exhibition."
          : "That was the last stop. You can now explore freely or click the End terminal in front of you to leave the exhibition."
        : "You can now explore freely."
    );
    emit("tourend", { completed: !!opts.completed });
  };

  // ---- the lock ------------------------------------------------------------
  function rayEls() {
    const out = [];
    const mouse = document.getElementById("mouse-cursor");
    if (mouse) out.push(mouse);
    HANDS.forEach(function (id) {
      const el = document.getElementById(id);
      if (el) out.push(el);
    });
    return out;
  }

  function isHand(el) {
    return HANDS.indexOf(el.id) >= 0;
  }

  // Every frame (and at lock / unlock): the raycasters target what the tour
  // wants. While a focus view is open the hands are FocusStage's; when it
  // gives them back (to whatever it saved), this puts the tour's target back.
  function syncRays() {
    const stageOpen = !!(window.FocusStage && window.FocusStage.current);
    rayEls().forEach(function (el) {
      const rc = el.components && el.components.raycaster;
      if (!rc) return;
      if (stageOpen && isHand(el)) return;
      const cur = rc.data.objects;
      if (Tour.active) {
        if (cur === TOUR_SEL) return;
        if (!savedRays.has(el)) {
          const focus = window.FocusStage ? "." + window.FocusStage.CLICK_CLASS : "";
          savedRays.set(el, cur && cur !== focus ? cur : ".clickable");
        }
        el.setAttribute("raycaster", "objects", TOUR_SEL);
        rc.refreshObjects();
      } else if (cur === TOUR_SEL) {
        el.setAttribute("raycaster", "objects", savedRays.get(el) || ".clickable");
        savedRays.delete(el);
        rc.refreshObjects();
      }
    });
  }

  function lock() {
    const cam = document.getElementById("camera");
    if (cam && cam.components["wasd-controls"]) {
      savedWasd = cam.getAttribute("wasd-controls").enabled !== false;
      cam.setAttribute("wasd-controls", "enabled", false);
    }
    syncRays();
  }

  function unlock() {
    const cam = document.getElementById("camera");
    if (cam && cam.components["wasd-controls"] && savedWasd !== null) {
      cam.setAttribute("wasd-controls", "enabled", savedWasd);
    }
    savedWasd = null;
    syncRays();
  }

  // ---- media ---------------------------------------------------------------
  // Quest and iOS start media only inside a user gesture, and the tour starts
  // media after a fade. So inside the click that starts the tour, every
  // REUSED element the tour later starts from code is played and paused once
  // (silently): each guide's voice, the memories' one element, the
  // corridor's tracks. The film is started inside a Next press instead.
  Tour.unlockMedia = function () {
    try {
      if (window.AudioKit) AudioKit.resume();
      document.querySelectorAll("[guide-avatar]").forEach(function (el) {
        const g = el.components && el.components["guide-avatar"];
        if (g && g.unlockVoice) g.unlockVoice();
      });
      if (window.ZoneA && ZoneA.audio && ZoneA.audio.unlock) ZoneA.audio.unlock();
      const cor = document.getElementById("zone-a-corridor");
      const ca = cor && cor.components && cor.components["corridor-audio"];
      if (ca && ca.unlock) ca.unlock();
    } catch (e) {
      console.warn("[tour] media unlock", e);
    }
  };

  // ---- modes ---------------------------------------------------------------
  // Entering or leaving the headset mid-tour: the prompt swaps, and a view
  // that differs per mode is stopped and started again in the new one.
  function onModeChange() {
    if (!Tour.active) return;
    ui("mode", inVR());
    setTimeout(function () {
      if (!Tour.active || Tour.traveling) return;
      const h = Tour.handler;
      const stop = current();
      // A raised stop: the head's height inside the rig changes with the mode,
      // so stand the visitor on the platform again.
      const want = vrHeightOf(stop);
      if (want) {
        const st = Tour.resolveStand(stop, true);
        if (st) {
          st.pos.y = want;
          TeleportRig.go(st.pos, st.face);
          showPlatform(st.pos);
          ui("place");
        }
      } else if (platform && platform.visible) {
        toFloor();
        ui("place");
      }
      if (h && h.modal && stop) {
        stopAction();
        startAction(true);
      }
      render();
    }, 0);
  }

  function init() {
    const s = scene();
    if (!s) return;
    s.addEventListener("enter-vr", onModeChange);
    s.addEventListener("exit-vr", onModeChange);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  AFRAME.registerSystem("tour", {
    tick: function (t, dt) {
      if (Tour.active || savedRays.size) syncRays();
      if (Tour.active) ui("tick", t, dt);
    },
  });
})();
