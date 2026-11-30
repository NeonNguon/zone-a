// ================================================================
// controls-sign — the permanent "how to get around" sign in the foyer.
// WORLD-FIXED beside the title card, facing spawn, and it never dissolves:
// it is there for whoever arrives later, takes the headset off and on, or
// forgets which stick does what.
//
// ONE OPAQUE PANEL, drawn as a single canvas texture: heading, the control
// lines (verbatim from ZoneTexts.controls in js/zone-texts.js — the same
// source the start screen reads), the shared line, and in VR a simple line
// diagram of the two controllers marking left stick / right stick / trigger.
// Opaque on purpose: no transparency, so none of the sorting trouble the
// title card has to pin down with renderOrder (see js/title.js).
//
// Shows the VR text while in VR and the computer text otherwise. It redraws
// ONLY on enter-vr / exit-vr — no tick, zero per-frame cost. The panel's
// height follows its content (the VR side, with the diagram, is taller);
// its centre stays at `offset`.
//
// Type is sized for a Quest at ~3 m: body text is 66 px on a 1024 px/m
// canvas, i.e. letters ~6.5 cm tall (cap height ~4.7 cm, ~0.9° at 3 m).
//
// TUNABLES (same pattern as js/title.js — adjust live, no code edits):
//   offset (vec3)  — the panel centre, world coordinates.
//   rotationY (deg) — yaw; the default turns its face toward spawn (origin).
//   scale          — uniform scale of the whole sign.
// ================================================================
(function () {
  const PX_PER_M = 1024;
  const W = 2048; // canvas width -> 2.0 m panel
  const PAD = 90;
  const FONT = "Roboto, Helvetica, Arial, sans-serif";
  const BG = "#0a0a0a";
  const INK = "#f4f4f4";
  const SOFT = "#c9c9c9";
  const QUIET = "#969696";
  const ACCENT = "#ffc400"; // the yellow of the teleport terminals

  const HEAD_PX = 104;
  const TAG_PX = 52;
  const BODY_PX = 66;
  const BODY_LH = 88;
  const ENTRY_GAP = 22;
  const LABEL_W = 580;
  const SHARED_PX = 58;
  const SHARED_LH = 80;
  const DIAGRAM_H = 500;

  // Greedy word wrap at the context's current font.
  function wrap(ctx, text, maxW) {
    const words = text.split(/\s+/);
    const lines = [];
    let line = "";
    words.forEach((w) => {
      const t = line ? line + " " + w : w;
      if (line && ctx.measureText(t).width > maxW) {
        lines.push(line);
        line = w;
      } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // The two controllers, seen from the front: ring face with the stick on it,
  // handle below, trigger tab on the inner side. Sticks and triggers in the
  // accent colour, labelled with leader lines.
  function drawDiagram(ctx, y0) {
    const faceY = y0 + 150;
    const faceR = 105;
    const handleW = 120;
    const handleTop = y0 + 205;
    const handleH = 230;
    const trigY = y0 + 262;
    const sides = [
      { cx: W / 2 - 330, dir: -1 }, // left controller (inner side is +x)
      { cx: W / 2 + 330, dir: 1 }, // right controller (inner side is -x)
    ];
    ctx.lineWidth = 8;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const trigTips = [];
    sides.forEach(({ cx, dir }) => {
      // Trigger tab, on the inner side of the handle just under the face.
      const inner = cx - dir * (handleW / 2);
      const tabX = dir < 0 ? inner - 10 : inner - 48;
      roundRect(ctx, tabX, trigY, 58, 74, 16);
      ctx.fillStyle = ACCENT;
      ctx.fill();
      trigTips.push({ x: inner - dir * 48, y: trigY + 37 });
      // Handle.
      roundRect(ctx, cx - handleW / 2, handleTop, handleW, handleH, 50);
      ctx.fillStyle = BG;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Face ring (covers the handle's top edge).
      ctx.beginPath();
      ctx.arc(cx, faceY, faceR, 0, Math.PI * 2);
      ctx.fillStyle = BG;
      ctx.fill();
      ctx.stroke();
      // Stick.
      ctx.beginPath();
      ctx.arc(cx, faceY, 40, 0, Math.PI * 2);
      ctx.fillStyle = ACCENT;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, faceY, 20, 0, Math.PI * 2);
      ctx.fillStyle = BG;
      ctx.fill();
    });

    // Labels: name in white, what it does in grey underneath.
    function label(x, y, align, name, does) {
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = INK;
      ctx.font = `600 ${BODY_PX}px ${FONT}`;
      ctx.fillText(name, x, y);
      ctx.fillStyle = SOFT;
      ctx.font = `400 ${BODY_PX - 6}px ${FONT}`;
      ctx.fillText(does, x, y + 72);
    }
    function leader(x1, y1, x2, y2) {
      ctx.strokeStyle = QUIET;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    const [L, R] = sides;
    leader(L.cx - 48, faceY, L.cx - faceR - 60, faceY);
    label(L.cx - faceR - 80, faceY + 4, "right", "Left stick", "walk");
    leader(R.cx + 48, faceY, R.cx + faceR + 60, faceY);
    label(R.cx + faceR + 80, faceY + 4, "left", "Right stick", "turn");
    const tlY = y0 + 400;
    leader(trigTips[0].x + 12, trigTips[0].y + 20, W / 2 - 120, tlY - 60);
    leader(trigTips[1].x - 12, trigTips[1].y + 20, W / 2 + 120, tlY - 60);
    label(W / 2, tlY, "center", "Trigger", "interact");
  }

  // Lays out (and, with draw = true, paints) one mode's sign. Returns the
  // content height in px, so the canvas can be sized before painting.
  function layout(ctx, mode, draw) {
    const T = window.ZoneTexts.controls;
    const block = mode === "vr" ? T.vr : T.computer;
    let y = PAD;

    // Heading + mode tag.
    y += HEAD_PX;
    if (draw) {
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.fillStyle = INK;
      ctx.font = `600 ${HEAD_PX}px ${FONT}`;
      ctx.fillText("How to get around", PAD, y);
      ctx.textAlign = "right";
      ctx.fillStyle = ACCENT;
      ctx.font = `600 ${TAG_PX}px ${FONT}`;
      ctx.fillText(block.heading.toUpperCase(), W - PAD, y);
    }
    y += 50;

    if (mode === "vr") {
      if (draw) drawDiagram(ctx, y);
      y += DIAGRAM_H;
    }

    // Control lines: bold label column, wrapped text column.
    const textX = PAD + LABEL_W;
    const textW = W - PAD - textX;
    block.lines.forEach(([lab, text], i) => {
      if (i) y += ENTRY_GAP;
      ctx.font = `400 ${BODY_PX}px ${FONT}`;
      const rows = wrap(ctx, text, textW);
      if (draw) {
        ctx.textAlign = "left";
        ctx.fillStyle = INK;
        ctx.font = `600 ${BODY_PX}px ${FONT}`;
        ctx.fillText(lab + ":", PAD, y + BODY_PX);
        ctx.fillStyle = SOFT;
        ctx.font = `400 ${BODY_PX}px ${FONT}`;
        rows.forEach((r, k) => ctx.fillText(r, textX, y + BODY_PX + k * BODY_LH));
      }
      y += rows.length * BODY_LH;
    });

    // Divider, then the shared line.
    y += 40;
    if (draw) {
      ctx.fillStyle = "#3a3a3a";
      ctx.fillRect(PAD, y, W - 2 * PAD, 4);
    }
    y += 44;
    ctx.font = `400 ${SHARED_PX}px ${FONT}`;
    const rows = wrap(ctx, T.shared, W - 2 * PAD);
    if (draw) {
      ctx.textAlign = "left";
      ctx.fillStyle = QUIET;
      rows.forEach((r, k) => ctx.fillText(r, PAD, y + SHARED_PX + k * SHARED_LH));
    }
    y += rows.length * SHARED_LH;
    return y + PAD;
  }

  AFRAME.registerComponent("controls-sign", {
    schema: {
      offset: { type: "vec3", default: { x: 3.1, y: 1.5, z: -3.1 } },
      rotationY: { type: "number", default: -45 },
      scale: { type: "number", default: 1 },
    },

    init: function () {
      this.canvas = document.createElement("canvas");
      this.canvas.width = W;
      this.mode = null;

      this.material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        fog: false,
        toneMapped: false,
      });
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
      // The back: a plain dark panel, so walking round it shows no mirror text.
      this.back = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0x0a0a0a, fog: false })
      );
      this.back.rotation.y = Math.PI;
      this.el.setObject3D("mesh", this.mesh);
      this.mesh.add(this.back);

      this.onModeChange = () => this.redraw();
      this.el.sceneEl.addEventListener("enter-vr", this.onModeChange);
      this.el.sceneEl.addEventListener("exit-vr", this.onModeChange);
      this.redraw();
    },

    update: function () {
      const d = this.data;
      this.el.object3D.position.set(d.offset.x, d.offset.y, d.offset.z);
      this.el.object3D.rotation.set(0, THREE.MathUtils.degToRad(d.rotationY), 0);
      this.el.object3D.scale.setScalar(d.scale);
    },

    redraw: function () {
      const mode = this.el.sceneEl.is("vr-mode") ? "vr" : "computer";
      if (mode === this.mode) return;
      this.mode = mode;

      const ctx = this.canvas.getContext("2d");
      const h = Math.ceil(layout(ctx, mode, false));
      this.canvas.height = h; // resets the context
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, h);
      layout(ctx, mode, true);

      // A resized canvas needs a fresh texture (three keeps the old size).
      if (this.texture) this.texture.dispose();
      this.texture = new THREE.CanvasTexture(this.canvas);
      this.texture.colorSpace = THREE.SRGBColorSpace;
      const r = this.el.sceneEl.renderer;
      if (r) this.texture.anisotropy = r.capabilities.getMaxAnisotropy();
      this.material.map = this.texture;
      this.material.needsUpdate = true;

      const wM = W / PX_PER_M;
      const hM = h / PX_PER_M;
      this.mesh.scale.set(wM, hM, 1);
    },

    remove: function () {
      this.el.sceneEl.removeEventListener("enter-vr", this.onModeChange);
      this.el.sceneEl.removeEventListener("exit-vr", this.onModeChange);
      this.el.removeObject3D("mesh");
      this.mesh.geometry.dispose();
      this.back.geometry.dispose();
      this.back.material.dispose();
      this.material.dispose();
      if (this.texture) this.texture.dispose();
    },
  });
})();
