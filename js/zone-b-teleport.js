// ================================================================
// Zone B — teleport terminals: the floor map (relocated ~400 m out, hidden
// while you're in the main exhibition) is reached through a freestanding sign
// on the Zone B park's square, west of the image wall on the approach from the
// hallway mouth; a bright return terminal on EACH of the map's four edges
// brings you back to that same spot (findable from anywhere on the map, each
// topped by a tall beacon over the sphere field).
// Each jump runs the reusable transition-glitch (js/transition.js) and
// executes the actual rig relocation + map visibility flip at the glitch's
// PEAK, so the cut is never visible.
//
// Loaded in <head> AFTER zone-b-map.js and transition.js (it reads the wall's
// and the map's live config, and triggers the camera's glitch component).
//
// Two components:
//   teleport-terminal — the physical object: slim stand + angled screen at
//     standing height, canvas-textured (a cropped detail of the baked Saigon
//     map as destination preview, or a generated dark label screen), with a
//     hover response and a generous invisible hit target for Quest lasers.
//     Purely presentational: the manager below wires what a click does.
//   zone-b-teleport — the manager: derives terminal + spawn positions from
//     the wall's and map's OWN config (no copied numbers), wires clicks to
//     glitch-masked rig teleports, and flips the map root's `shown` toggle.
// ================================================================

// ----------------------------------------------------------------
// teleport-terminal — minimal geometry in the exhibition's language: a dark
// slim stand, a small tilted screen plane (unlit), a soft hover pop + light
// frame so it reads as interactive, and an invisible enlarged hit BOX that
// receives the raycaster (comfortable Quest selection from any approach).
//
// TUNABLES: screenWidth/screenHeight/screenHeightAboveFloor/tilt (geometry),
//   hitScale (hit box = screen size × this, floor to above the screen),
//   screenSrc + cropMin/cropMax (image detail, fractions of the image with
//   y measured from the TOP), label (generated text screen when no src —
//   word-wrapped + shrink-to-fit, so a long label like a work's title stays
//   legible; a short one draws exactly where the single-line version drew).
//
// WAYFINDING (return terminals only): `accent` (a bright colour) turns the dark
//   label screen into a high-contrast, self-lit-looking "way home" screen and,
//   with `beacon:true`, raises a tall unlit pillar + floating `beaconLabel`
//   billboard ABOVE the sphere field so the nearest exit is spottable from
//   anywhere on the map. One accent colour across all four = one clear language.
//   beaconHeight / beaconWidth size the pillar; beaconOffset sets it BEHIND the
//   screen (like a post behind a sign) so it never occludes the label. All
//   flat/unlit — Quest-cheap.
// ----------------------------------------------------------------
// The screen canvases' type stack — the same system Helvetica stack the info
// terminals draw with, so all the screens in the exhibition share one face.
const SCREEN_FONT = "Helvetica, Arial, sans-serif";

// ----------------------------------------------------------------
// drawWrappedLabel — a centred, word-wrapped screen label.
//
// A label screen was originally ONE line drawn at the canvas centre, which is
// all the map's return terminals ("EXIT") ever needed. Zone A V2's booth
// carries a work's TITLE instead ("All the Places I Have Lived", read live from
// ZoneTexts), which overflows the 512 px canvas on one line — so the drawing
// wraps now.
//
// Written so that a label which ALREADY fits on one line is drawn exactly where
// it was drawn before: a single line lands on the canvas centre at the caller's
// unshrunk font size, and the function returns that same y for the caller's
// underline rule. Every existing terminal is therefore pixel-identical.
//
// Wrapping is greedy on spaces and capped at `maxLines`; if the text still does
// not fit (a long word, or more lines than the cap) the font shrinks in 2 px
// steps until it does, down to `minSize`. Returns the y of the LAST line.
// ----------------------------------------------------------------
function drawWrappedLabel(ctx, canvas, text, opts) {
  const maxWidth = canvas.width - opts.padding * 2;
  const words = String(text).split(/\s+/).filter(Boolean);
  let size = opts.fontSize;
  let lines = [];

  // Lay the text out, shrinking until it satisfies BOTH the width and the line
  // cap (or bottoms out at minSize — better a slightly tight screen than none).
  for (;;) {
    ctx.font = opts.weight + " " + size + "px " + opts.family;
    lines = [];
    let line = "";
    words.forEach(function (w) {
      const next = line ? line + " " + w : w;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = w;
      } else {
        line = next;
      }
    });
    if (line) lines.push(line);
    const widest = lines.reduce(function (m, l) {
      return Math.max(m, ctx.measureText(l).width);
    }, 0);
    const fits = lines.length <= opts.maxLines && widest <= maxWidth;
    if (fits || size <= opts.minSize) break;
    size -= 2;
  }

  // Centre the BLOCK on the canvas centre: with one line that IS the canvas
  // centre, which is where the single-line version drew.
  const lineH = size * opts.lineHeight;
  const top = canvas.height / 2 - ((lines.length - 1) * lineH) / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach(function (l, i) {
    ctx.fillText(l, canvas.width / 2, top + i * lineH);
  });
  return top + (lines.length - 1) * lineH;
}

AFRAME.registerComponent("teleport-terminal", {
  schema: {
    label: { type: "string", default: "" }, // text screen (no src)
    screenSrc: { type: "string", default: "" }, // image screen (cover-cropped)
    cropMin: { type: "vec2", default: { x: 0, y: 0 } }, // image fractions, y from top
    cropMax: { type: "vec2", default: { x: 1, y: 1 } },
    screenWidth: { type: "number", default: 0.52 },
    screenHeight: { type: "number", default: 0.36 },
    screenHeightAboveFloor: { type: "number", default: 1.15 },
    tilt: { type: "number", default: -12 }, // screen pitch, deg (top away)
    hitScale: { type: "number", default: 2.2 }, // hit box vs screen size
    // Wayfinding accent + beacon (return terminals). accent "" = plain terminal.
    accent: { type: "color", default: "" }, // bright "way home" colour (screen + beacon)
    // Image screens: a bold frame in this colour over the picture (e.g. the
    // terminals' yellow, so a map screen still reads as a teleport). "" keeps
    // the thin blue-grey frame.
    frame: { type: "color", default: "" },
    // Image screens: a band across the bottom of the picture, in the frame
    // colour (yellow if none), with this text in bold white — e.g. "TO THE
    // MAP", so it reads like the other yellow terminals. "" = no band.
    caption: { type: "string", default: "" },
    beacon: { type: "boolean", default: false }, // raise a tall marker above it
    beaconHeight: { type: "number", default: 3.0 }, // pillar height above floor (m)
    beaconWidth: { type: "number", default: 0.12 }, // pillar cross-section (m)
    beaconLabel: { type: "string", default: "" }, // floating billboard text (e.g. EXIT)
    beaconOffset: { type: "number", default: 0.45 }, // pillar set BEHIND the screen (m)
  },

  init: function () {
    const d = this.data;

    // Furniture (stand / head / bezel / hover rim / screen mesh / hit box)
    // comes from the shared TerminalKit (js/terminal-kit.js) — extracted
    // verbatim from this component, so the look and behaviour are unchanged.
    // This component owns only the screen canvas CONTENT and the teleport.
    //
    // The screen canvas is created ONCE and owned by this component; every
    // draw (init, a later label change, the async image crop) paints into that
    // same canvas so the CanvasTexture TerminalKit wrapped around it stays the
    // texture on the screen mesh.
    this.canvas = document.createElement("canvas");
    this.canvas.width = 512;
    this.canvas.height = 360;
    this.drawScreen();

    this.rig = TerminalKit.build(this.el, {
      canvas: this.canvas,
      screenWidth: d.screenWidth,
      screenHeight: d.screenHeight,
      screenHeightAboveFloor: d.screenHeightAboveFloor,
      tilt: d.tilt,
      hitScale: d.hitScale,
    });
    this.screenTex = this.rig.screenTex;

    // A tall bright beacon above the terminal (return terminals) — built as a
    // DOM child so it inherits the terminal's inward facing set by the manager.
    if (d.beacon) this.buildBeacon();

    // Image screens draw asynchronously once the (browser-cached) image loads.
    if (d.screenSrc) this.loadScreenImage();
  },

  // Redraw the screen when the label (or accent) is set after init. Zone A V2's
  // booth takes its label from ZoneTexts, which only a manager can read, so the
  // manager sets it once the terminal already exists — this is what makes that
  // land on the screen. No live terminal ever changes its label otherwise, so
  // every existing terminal is untouched by this.
  update: function (oldData) {
    if (!this.rig || Object.keys(oldData).length === 0) return; // init drew it
    if (
      oldData.label === this.data.label &&
      oldData.accent === this.data.accent
    ) {
      return;
    }
    this.drawScreen();
    if (this.data.screenSrc) this.loadScreenImage(); // repaints over it, async
    this.screenTex.needsUpdate = true;
  },

  // Draw the screen's content into this.canvas. Three looks: a bright self-lit
  // `accent` "way home" screen (bold white label on the accent colour — reads
  // as glowing on the unlit screen mesh); else a dark generated label
  // (Helvetica, thin accent rule — the data aesthetic); or, once loaded, the
  // image crop (drawn over either by loadScreenImage).
  drawScreen: function () {
    const canvas = this.canvas;
    const ctx = canvas.getContext("2d");
    if (this.data.accent) {
      // Bright wayfinding screen: saturated accent fill + bold white label,
      // framed white — high contrast, unmistakable, self-lit-looking.
      ctx.fillStyle = this.data.accent;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 8;
      ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
      if (this.data.label) {
        ctx.fillStyle = "#ffffff";
        // One short word ("EXIT", "EXHIBITION") stays one centred line at 76px,
        // exactly as before; anything longer wraps rather than running off.
        drawWrappedLabel(ctx, canvas, this.data.label, {
          weight: "700",
          fontSize: 76,
          minSize: 34,
          family: SCREEN_FONT,
          padding: 46, // clears the 8px white frame at 12px inset
          maxLines: 3,
          lineHeight: 1.15,
        });
      }
      return;
    }
    ctx.fillStyle = "#0b0b10";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#3a4a66";
    ctx.strokeRect(10.5, 10.5, canvas.width - 21, canvas.height - 21);
    if (this.data.label) {
      ctx.fillStyle = "#e8eef8";
      // Wraps to 2-3 lines for a long label (Zone A V2's booth shows the work's
      // title); a one-line label lands on the canvas centre as it always did,
      // and the accent rule follows the LAST line, so both cases read right.
      const lastY = drawWrappedLabel(ctx, canvas, this.data.label, {
        weight: "600",
        fontSize: 44,
        minSize: 22,
        family: SCREEN_FONT,
        padding: 40, // clears the thin frame at 10.5px inset
        maxLines: 3,
        lineHeight: 1.2,
      });
      ctx.fillStyle = "#bfe6ff";
      ctx.fillRect(canvas.width / 2 - 60, lastY + 42, 120, 3);
    }
  },

  // A tall, bright, UNLIT wayfinding beacon rising above the sphere field: a
  // slim four-sided pillar (visible from every direction) plus, if beaconLabel
  // is set, a floating text billboard just above it facing the terminal's front
  // (the map centre, where visitors stand). Flat geometry, no lights/shadows —
  // Quest-cheap. A DOM child of the terminal, so it moves/hides/orients with it.
  buildBeacon: function () {
    const d = this.data;
    const col = d.accent || "#ffc400";
    const cont = document.createElement("a-entity");

    // Set the pillar BEHIND the screen (the screen faces +z toward the map
    // centre, so behind = -z): it rises like a post behind the sign and never
    // crosses the label. The billboard shares the same setback, high above.
    const zBack = (-d.beaconOffset).toFixed(3);

    const pillar = document.createElement("a-box");
    pillar.setAttribute("width", d.beaconWidth);
    pillar.setAttribute("depth", d.beaconWidth);
    pillar.setAttribute("height", d.beaconHeight);
    pillar.setAttribute("position", `0 ${(d.beaconHeight / 2).toFixed(3)} ${zBack}`);
    pillar.setAttribute(
      "material",
      `color: ${col}; shader: flat; fog: false`
    );
    cont.appendChild(pillar);

    if (d.beaconLabel) {
      const lbl = document.createElement("a-entity");
      lbl.setAttribute(
        "position",
        `0 ${(d.beaconHeight + 0.35).toFixed(3)} ${zBack}`
      );
      lbl.setAttribute("text", {
        value: d.beaconLabel,
        align: "center",
        color: col,
        width: 6, // large enough to read from across the map
        side: "double",
      });
      cont.appendChild(lbl);
    }

    this.el.appendChild(cont);
    this.beaconEl = cont;
  },

  // Draw the cropMin..cropMax detail of the image onto the screen canvas,
  // COVER-fitted (no squash) — e.g. the central-Saigon detail of the baked
  // map JPEG, so Terminal A previews the destination with no new asset.
  loadScreenImage: function () {
    const d = this.data;
    const img = new Image();
    img.onload = () => {
      const sx = d.cropMin.x * img.width;
      const sy = d.cropMin.y * img.height;
      let sw = (d.cropMax.x - d.cropMin.x) * img.width;
      let sh = (d.cropMax.y - d.cropMin.y) * img.height;
      // Cover-fit: shrink one crop axis to the canvas aspect (centred).
      const want = this.canvas.width / this.canvas.height;
      if (sw / sh > want) {
        const w2 = sh * want;
        return this.drawCrop(img, sx + (sw - w2) / 2, sy, w2, sh);
      }
      const h2 = sw / want;
      this.drawCrop(img, sx, sy + (sh - h2) / 2, sw, h2);
    };
    img.onerror = () => {
      console.warn("teleport-terminal: screen image failed", d.screenSrc);
    };
    img.src = d.screenSrc;
  },

  drawCrop: function (img, sx, sy, sw, sh) {
    const ctx = this.canvas.getContext("2d");
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, this.canvas.width, this.canvas.height);
    if (this.data.caption) {
      // Caption band: the bottom third, solid, with the label centred in it.
      const W = this.canvas.width;
      const H = this.canvas.height;
      const bandH = Math.round(H * 0.34);
      ctx.fillStyle = this.data.frame || "#ffc400";
      ctx.fillRect(0, H - bandH, W, bandH);
      let size = 64;
      ctx.font = `700 ${size}px ${SCREEN_FONT}`;
      while (size > 28 && ctx.measureText(this.data.caption).width > W - 80) {
        size -= 2;
        ctx.font = `700 ${size}px ${SCREEN_FONT}`;
      }
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // Centred in the band, nudged up off the frame along the bottom edge.
      ctx.fillText(this.data.caption, W / 2, H - bandH / 2 - 4);
    }
    if (this.data.frame) {
      // Bold coloured frame: 22px band hugging the screen's edge.
      ctx.strokeStyle = this.data.frame;
      ctx.lineWidth = 22;
      ctx.strokeRect(11, 11, this.canvas.width - 22, this.canvas.height - 22);
      ctx.lineWidth = 1;
    } else {
      // Keep the thin frame over the picture so both terminals share a face.
      ctx.strokeStyle = "#3a4a66";
      ctx.strokeRect(10.5, 10.5, this.canvas.width - 21, this.canvas.height - 21);
    }
    this.screenTex.needsUpdate = true;
  },

  remove: function () {
    if (this.rig) this.rig.dispose();
    if (this.beaconEl && this.beaconEl.parentNode) {
      this.beaconEl.parentNode.removeChild(this.beaconEl);
    }
  },
});

// ----------------------------------------------------------------
// zone-b-teleport — the manager. Owns NO copied coordinates: everything is
// derived live from the wall's config (#zone-b's zone-b-root + #zone-b-wall's
// image-wall) and the map's config (#zone-b-map's root position + map-board),
// and re-derived whenever the map root moves or the board rebuilds — so
// retuning the map offset later can't break arrival points.
//
// Placements (all world-space, derived):
//   Terminal A — a freestanding sign on the Zone B park's square,
//     terminalAOffset from the square's CENTRE (ParkConfig.center(), derived
//     live from the floorplan's hallway) — deliberately not from the wall, so
//     the wall can be moved without taking the sign with it. The default
//     offset puts the sign 10 m WEST of the centre, on the approach axis from
//     the hallway mouth (the wall stands 10 m EAST of it): you meet it walking
//     in. Screen facing -x, toward you as you come.
//   Return terminals — ONE per map edge (near/far/left/right), each `returnInset`
//     inside its edge midpoint (derived live from the board's width/depth + gap),
//     children of the map root so they move/hide with the map; every screen faces
//     the map CENTRE and every one runs the identical return jump.
//   Map spawn — mapSpawnOffset from the near-edge centre, facing +x (across
//     the map, the full sphere field ahead).
//   Return spawn — returnSpawnOffset from Terminal A, facing +x (toward the
//     sign and the wall beyond it, NOT the exhibition's original spawn).
//
// Sequence per jump: glitch trigger -> AT PEAK move rig (visitor-compensated,
// see TeleportRig) + flip map `shown` -> glitch resolves. `busy` +
// transition-glitch's own active-guard block re-triggers mid-flight.
// ----------------------------------------------------------------
AFRAME.registerComponent("zone-b-teleport", {
  schema: {
    // From the park square's centre, not from the wall: -10 puts the sign
    // halfway between the hallway mouth and the centre, on the approach axis,
    // 20 m in front of the wall.
    terminalAOffset: { type: "vec3", default: { x: -10, y: 0, z: 0 } },
    // OR stand Terminal A BESIDE another terminal (a selector): the same turn,
    // `terminalAGap` metres (centre to centre) to that terminal's RIGHT as you
    // face its screen — its own local +x. Overrides terminalAOffset. The return
    // spawn then lands you in front of Terminal A, facing it.
    terminalANextTo: { type: "selector" },
    terminalAGap: { type: "number", default: 1.3 },
    mapSpawnOffset: { type: "vec3", default: { x: -0.6, y: 0, z: 0 } },
    returnSpawnOffset: { type: "vec3", default: { x: -1.6, y: 0, z: 0 } },
    // Each return terminal sits this far INSIDE its map edge (m), lifted returnY
    // above the map plane; all four face the map centre so a visitor among the
    // spheres sees the bright screen. Live-derived from the board (no map size).
    returnInset: { type: "number", default: 0.7 },
    returnY: { type: "number", default: 0.02 },
    // The NEAR (spawn-edge) terminal is the exception: it sits this far BEHIND
    // the arrival spawn (−x) instead of inset into the map, so its tall beacon
    // isn't dead ahead when you teleport in. It still faces the map, so you read
    // its EXIT face when you turn around or walk back to leave.
    nearGap: { type: "number", default: 1.2 },
  },

  init: function () {
    this.busy = false;
    this.mapSpawn = new THREE.Vector3();
    this.returnSpawn = new THREE.Vector3();

    this.termA = this.el.querySelector("#terminal-a");
    this.mapRootEl = document.getElementById("zone-b-map");
    this.boardEl = document.getElementById("zone-b-map-board");
    this.cameraEl = document.getElementById("camera");

    // The return terminals: every teleport-terminal under the map root (each
    // tagged data-edge = near|far|left|right). All are children of the map root,
    // so they relocate/hide with the map, and ALL run the identical return jump.
    this.returnTerminals = this.mapRootEl
      ? Array.prototype.slice.call(
          this.mapRootEl.querySelectorAll("[teleport-terminal]")
        )
      : [];

    this.onClickA = () => this.jump(this.mapSpawn, -90, true);
    // The way you face on landing back from the map (camera convention, -90 =
    // +x); layout() sets it to face Terminal A wherever it stands.
    this.returnFace = -90;
    this.onReturn = () => this.jump(this.returnSpawn, this.returnFace, false);
    if (this.termA) this.termA.addEventListener("click", this.onClickA);
    this.returnTerminals.forEach((t) =>
      t.addEventListener("click", this.onReturn)
    );

    // Re-derive whenever the map root moves, the board (re)builds, or the park
    // (and with it the square Terminal A stands on) rebuilds.
    this.onMapChange = () => this.layout();
    if (this.mapRootEl) {
      this.mapRootEl.addEventListener("zonebmaprootchanged", this.onMapChange);
    }
    if (this.boardEl) {
      this.boardEl.addEventListener("zonebmapbuilt", this.onMapChange);
    }
    this.parkEl = document.getElementById("zone-b-park");
    if (this.parkEl) {
      this.parkEl.addEventListener("zonebparkchanged", this.onMapChange);
    }

    this.layout();
    // Terminal A beside another terminal needs that terminal's FINAL world
    // transform — its zone root may place it after this init — so lay out
    // again once the scene has loaded.
    this.el.sceneEl.addEventListener("loaded", this.onMapChange, { once: true });
  },

  update: function (oldData) {
    if (Object.keys(oldData).length === 0) return; // first update: init did it
    this.layout();
  },

  // The centre of the Zone B park's square in WORLD coords — ParkConfig
  // (js/zone-b-park.js), itself derived live from the floorplan's hallway, so
  // no number is copied here. (It used to be the zoneB ROOM's centre; the room
  // is gone.) Falls back to the wall root's offset if the park is not loaded.
  zoneBCenter: function () {
    const c = window.ParkConfig && window.ParkConfig.center();
    if (c) return c;
    console.warn("zone-b-teleport: no ParkConfig; FALLBACK to wall root");
    const wallRoot = document.getElementById("zone-b");
    const rootAttr = wallRoot && wallRoot.getAttribute("zone-b-root");
    const base = (rootAttr && rootAttr.offset) || { x: 19.2, y: 3, z: -3 };
    return { x: base.x, z: base.z };
  },

  layout: function () {
    const d = this.data;

    // --- Terminal A: a freestanding sign on the park's square, offset from its
    // centre (read live from ParkConfig — no copied numbers), at FLOOR level;
    // screen faces -x (the hallway mouth / return-spawn side).
    let ax, ay, az;
    const next = d.terminalANextTo;
    if (next && next.object3D) {
      // BESIDE another terminal: its turn, terminalAGap along its local +x
      // (its right, as you face its screen). World position and yaw read off
      // the neighbour itself, so it follows wherever that terminal is moved.
      next.object3D.updateWorldMatrix(true, false);
      const p = new THREE.Vector3().setFromMatrixPosition(next.object3D.matrixWorld);
      const q = new THREE.Quaternion();
      next.object3D.getWorldQuaternion(q);
      const yaw = new THREE.Euler().setFromQuaternion(q, "YXZ").y;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      right.y = 0;
      right.normalize();
      ax = p.x + right.x * d.terminalAGap;
      ay = 0;
      az = p.z + right.z * d.terminalAGap;
      if (this.termA) {
        this.termA.setAttribute("position", { x: ax, y: ay, z: az });
        this.termA.setAttribute("rotation", { x: 0, y: THREE.MathUtils.radToDeg(yaw), z: 0 });
      }
      // Back from the map: 1.6 m (the returnSpawnOffset's length) in front of
      // its screen (+z turned by its yaw), facing it.
      const dist = Math.hypot(d.returnSpawnOffset.x, d.returnSpawnOffset.z) || 1.6;
      this.returnSpawn.set(ax + Math.sin(yaw) * dist, 0, az + Math.cos(yaw) * dist);
      this.returnFace = TeleportRig.yawToward(this.returnSpawn, { x: ax, z: az });
    } else {
      const c = this.zoneBCenter();
      ax = c.x + d.terminalAOffset.x;
      ay = 0 + d.terminalAOffset.y;
      az = c.z + d.terminalAOffset.z;
      if (this.termA) {
        this.termA.setAttribute("position", { x: ax, y: ay, z: az });
        this.termA.setAttribute("rotation", "0 -90 0"); // plane normal -> -x
      }
      // --- return spawn: beside Terminal A (the sign in the middle), facing +x
      // toward it — so a jump back lands you at the same spot the sign stands.
      this.returnSpawn.set(
        ax + d.returnSpawnOffset.x,
        0 + d.returnSpawnOffset.y,
        az + d.returnSpawnOffset.z
      );
      this.returnFace = -90;
    }

    // --- map side: near-edge CENTRE from the map root's live position + the
    // board's own gap (the map extends +x from the root; see map-board).
    if (!this.mapRootEl || !this.boardEl) return;
    const m = this.mapRootEl.object3D.position;
    const board = this.boardEl.components["map-board"];
    const gap = board ? board.data.gapBehindWall : 1.0;
    const nearX = m.x + gap;

    this.mapSpawn.set(
      nearX + d.mapSpawnOffset.x,
      m.y + d.mapSpawnOffset.y,
      m.z + d.mapSpawnOffset.z
    );

    // --- return terminals: one on each of the four map edges, derived LIVE
    // from the board's width/depth + gap (no copied map size). The map root
    // carries NO rotation, so root-LOCAL == world-axis offsets from the root:
    //   near edge x = gap, far edge x = gap + depth, z spans ±width/2 around 0.
    // Each terminal sits `returnInset` inside its edge midpoint and yaws so its
    // screen (+z) faces the map CENTRE (cx, 0), where visitors stand. Skipped
    // until the board has built (width/depth set) — a later zonebmapbuilt
    // re-runs this with them present.
    if (!board || board.width == null || board.depth == null) return;
    const bw = board.width;
    const bd = board.depth;
    const cx = gap + bd / 2; // map-centre x, root-local
    const inset = d.returnInset;
    this.returnTerminals.forEach((t) => {
      const edge = t.dataset.edge || "near";
      let px, pz;
      if (edge === "far") {
        px = gap + bd - inset; pz = 0;
      } else if (edge === "left") {
        px = cx; pz = -bw / 2 + inset;
      } else if (edge === "right") {
        px = cx; pz = bw / 2 - inset;
      } else {
        // near / south (the spawn edge): sit BEHIND the arrival spawn (which
        // faces +x into the map) so the beacon is behind the visitor, not
        // blocking the first view. Tracks mapSpawnOffset so it stays behind it.
        px = gap + d.mapSpawnOffset.x - d.nearGap;
        pz = d.mapSpawnOffset.z;
      }
      t.setAttribute("position", { x: px, y: d.returnY, z: pz });
      // Face the map centre: yaw so the screen plane (+z) points inward.
      const yaw = THREE.MathUtils.radToDeg(Math.atan2(cx - px, 0 - pz));
      t.setAttribute("rotation", `0 ${yaw.toFixed(2)} 0`);
    });
  },

  // One glitch-masked jump. The rig move + visibility flip happen at PEAK
  // obscuration; busy (plus the glitch's own active-guard) blocks re-triggers
  // until the view has fully resolved.
  jump: function (target, faceDeg, showMap) {
    if (this.busy) return;
    const glitch =
      this.cameraEl &&
      this.cameraEl.components &&
      this.cameraEl.components["transition-glitch"];
    const cut = () => {
      TeleportRig.go(target, faceDeg);
      this.setMap(showMap);
    };
    if (!glitch) {
      console.warn("zone-b-teleport: no transition-glitch on camera; hard cut");
      cut();
      return;
    }
    this.busy = true;
    glitch.trigger(cut, () => {
      this.busy = false;
    });
  },

  // Everything arriving on (`showMap` true) or leaving the floor map does,
  // apart from moving the visitor: the map shown or hidden, the clamp parked
  // or resumed + resynced, `zonebreturned` on the way back. Run right AFTER
  // the rig has moved. The terminals' jump is TeleportRig.go plus exactly
  // this; the guided tour (js/tour.js) calls it on its own at full black.
  setMap: function (showMap) {
    if (this.mapRootEl) {
      this.mapRootEl.setAttribute("zone-b-map-root", "shown", showMap);
    }
    // Keep the rig-collision clamp from fighting this jump. The map is ~400 m
    // out, far outside the walkable region, so the clamp would drag the rig
    // straight back. Disable it on arrival at the map; re-enable it + resync
    // last-valid on the return jump (the rig has just landed at the return
    // spot, which IS inside the walkable region). Guarded so the teleport
    // still works if the collider isn't present.
    const rigEl = document.getElementById("rig");
    const collider =
      rigEl && rigEl.components && rigEl.components["rig-collision"];
    if (collider) {
      if (showMap) {
        collider.setActive(false); // going to the map — stop clamping
      } else {
        collider.setActive(true); // back in the exhibition — clamp again
        collider.resync(); // seed last-valid to the return spot (no snap-back)
      }
    }
    // Say so, page-wide, when the visitor is back from the map: the park
    // guide (avatar A) has something new to tell them (guide-avatar's doneOn).
    if (!showMap) this.el.sceneEl.emit("zonebreturned", null, false);
  },

  remove: function () {
    if (this.termA) this.termA.removeEventListener("click", this.onClickA);
    this.returnTerminals.forEach((t) =>
      t.removeEventListener("click", this.onReturn)
    );
    if (this.mapRootEl) {
      this.mapRootEl.removeEventListener("zonebmaprootchanged", this.onMapChange);
    }
    if (this.boardEl) {
      this.boardEl.removeEventListener("zonebmapbuilt", this.onMapChange);
    }
    if (this.parkEl) {
      this.parkEl.removeEventListener("zonebparkchanged", this.onMapChange);
    }
    this.el.sceneEl.removeEventListener("loaded", this.onMapChange);
  },
});
