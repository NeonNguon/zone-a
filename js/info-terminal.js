// ================================================================
// info-terminal — a per-zone reading station: the same pedestal+screen
// furniture as the teleport terminals (shared TerminalKit), whose screen
// shows the zone TITLE and the opening lines of its wall text, faded out at
// the bottom edge to signal there is more. Clicking it opens the full text
// on a large in-scene focus panel:
//
//  - Two presentations, forked on session type like wall-focus:
//    WEB (desktop/mobile) — the #info-focus DOM overlay: the same blurred
//    pale backdrop + Helvetica grammar as the other web focus modes, body
//    scrolling NATIVELY (wheel/trackpad/native scrollbar); backdrop click
//    or Esc dismisses.
//    VR (in-scene) — the Zone A focus view on the shared focus stage
//    (js/focus-stage.js): the scene dims and one dark card opens at the
//    visitor's eye height, drawn over everything and following the rig,
//    with the title and the body in big type, split into pages.
//  - One panel at a time (focused guard; the dim occludes the other
//    terminals); clicking the dim = click-outside-to-close, matching the
//    lightbox behaviour, plus a drawn close button and Esc on desktop.
//  - The VR card: title + accent rule, then the body at bodyFontSize,
//    paginated to fit; a row of the Zone A pill buttons under the card
//    ("‹ previous page · 1 / 3 · next page ›"), × top-right to close. The
//    page is kept across opens so a reader can resume.
//
// The screen is ONE runtime canvas (no image assets, same approach as the
// contact-cue and terrazzo textures), drawn once at init — static, zero
// runtime cost. Fonts are the CSS system stack ("Helvetica Neue", Helvetica,
// Arial) — canvas text handles the Vietnamese diacritics in Zone B.
//
// Content comes from window.ZoneTexts via `key` (a | b | c | d), or from the
// `title` / `text` properties directly for one-off use.
//
// TUNABLES: key/title/text (content); screenWidth/screenHeight/
//   screenHeightAboveFloor/tilt/hitScale (furniture, same knobs as the
//   teleport terminals).
// ================================================================
AFRAME.registerComponent("info-terminal", {
  schema: {
    key: { type: "string", default: "" }, // ZoneTexts key: a | b | c | d
    title: { type: "string", default: "" }, // direct override
    text: { type: "string", default: "" },
    screenWidth: { type: "number", default: 0.52 },
    screenHeight: { type: "number", default: 0.36 },
    screenHeightAboveFloor: { type: "number", default: 1.15 },
    tilt: { type: "number", default: -12 },
    hitScale: { type: "number", default: 2.2 },
    // focus panel
    panelWidth: { type: "number", default: 1.35 }, // no longer read (VR card is CARD_W)
    panelDistance: { type: "number", default: 1.9 }, // no longer read (FocusStage)
    bodyFontSize: { type: "number", default: 44 }, // VR body text, px at 1000 px/m (~3 cm capitals)
    scrollSpeed: { type: "number", default: 700 }, // no longer read (VR pages, no scrolling)
    dimRadius: { type: "number", default: 4 }, // no longer read (FocusStage)
    dimOpacity: { type: "number", default: 0.6 }, // no longer read (FocusStage)
    dur: { type: "number", default: 400 }, // no longer read
  },

  FONT: '"Helvetica Neue", Helvetica, Arial, sans-serif',

  init: function () {
    this.focused = false; // the VR card is open
    this.stage = null; // the open FocusStage (VR)
    this.vr = null; // the VR card's parts while open
    this.pages = null; // body lines per card page (computed on first open)
    this.page = 0; // current page; kept across opens so a reader can resume

    // Resolve content: explicit props win, else the ZoneTexts entry.
    const entry = (window.ZoneTexts && window.ZoneTexts[this.data.key]) || {};
    this.title = this.data.title || entry.title || "";
    this.text = this.data.text || entry.text || "";
    if (!this.title && !this.text) {
      console.warn("info-terminal: no content (key/title/text all empty)");
    }

    this.rig = TerminalKit.build(this.el, {
      canvas: this.makePreviewCanvas(),
      screenWidth: this.data.screenWidth,
      screenHeight: this.data.screenHeight,
      screenHeightAboveFloor: this.data.screenHeightAboveFloor,
      tilt: this.data.tilt,
      hitScale: this.data.hitScale,
    });

    // The click fork, same convention as wall-focus: in-scene panel only in
    // the headset; the DOM overlay everywhere else.
    this.onClick = () => {
      // A HIDDEN terminal does not answer. THREE's raycaster does not skip
      // invisible objects, and a terminal can stand in a sub-space that is
      // switched off (Zone A's, in the corridor 400 m out), where a stray
      // desktop ray from the gallery could still reach its hit box.
      for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return;
      this.open();
    };
    this.rig.hitEl.addEventListener("click", this.onClick);

    // Web overlay dismissal: backdrop click / Esc (bound for the terminal's
    // life; they no-op unless THIS terminal's overlay is open).
    this.overlay = document.getElementById("info-focus");
    this.onOverlayClick = (e) => {
      if (this.webOpen && e.target === this.overlay) this.closeWeb();
    };
    this.onWebKey = (e) => {
      if (this.webOpen && e.key === "Escape") this.closeWeb();
    };
    if (this.overlay) {
      this.overlay.addEventListener("click", this.onOverlayClick);
      window.addEventListener("keydown", this.onWebKey);
    }
  },

  // ================= web (DOM overlay) path =================
  // The click's fork (VR card / web overlay), and its undo: public for the
  // guided tour (js/tour.js), which opens and closes terminals itself.
  open: function () {
    if (this.el.sceneEl.is("vr-mode")) this.openPanel();
    else this.openWeb();
  },
  close: function () {
    if (this.focused) this.closePanel();
    if (this.webOpen) this.closeWeb();
  },

  openWeb: function () {
    if (!this.overlay) return this.openPanel(); // no overlay wired — fall back
    if (this.overlay.classList.contains("visible")) return; // one at a time
    this.webOpen = true;
    document.getElementById("info-focus-title").textContent = this.title;
    const body = document.getElementById("info-focus-text");
    body.textContent = this.text;
    body.scrollTop = 0;
    this.overlay.classList.add("visible");
  },

  closeWeb: function () {
    this.webOpen = false;
    this.overlay.classList.remove("visible");
  },

  // The NEAR screen: title prominently, the first lines of the body small
  // below it, fading to the background over the last rows — "there is more".
  // Same face family as the teleport terminals (dark ground, thin frame).
  makePreviewCanvas: function () {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b0b10";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Title, wrapped if needed (long titles span two lines).
    ctx.fillStyle = "#e8eef8";
    ctx.font = "600 34px " + this.FONT;
    ctx.textBaseline = "alphabetic";
    const titleLines = this.wrapText(ctx, this.title, 512 - 2 * 34);
    let y = 62;
    titleLines.slice(0, 2).forEach((line) => {
      ctx.fillText(line, 34, y);
      y += 42;
    });
    ctx.fillStyle = "#bfe6ff"; // the family's accent rule
    ctx.fillRect(34, y - 24, 90, 3);
    y += 8;

    // Body excerpt, small.
    ctx.fillStyle = "#9fb0c8";
    ctx.font = "17px " + this.FONT;
    const bodyLines = this.wrapText(ctx, this.text, 512 - 2 * 34);
    let i = 0;
    for (; i < bodyLines.length && y < 350; i++) {
      ctx.fillText(bodyLines[i], 34, y);
      y += 25;
    }

    // Fade the bottom edge back to the ground color — ONLY when lines were
    // cut off ("there is more below the fold"). A short text that fits
    // entirely (the triptych's) renders unfaded.
    if (i < bodyLines.length) {
      const fade = ctx.createLinearGradient(0, 250, 0, 352);
      fade.addColorStop(0, "rgba(11, 11, 16, 0)");
      fade.addColorStop(1, "rgba(11, 11, 16, 1)");
      ctx.fillStyle = fade;
      ctx.fillRect(0, 250, canvas.width, 110);
    }

    // Thin frame LAST so the fade never covers it (family face).
    ctx.strokeStyle = "#3a4a66";
    ctx.strokeRect(10.5, 10.5, canvas.width - 21, canvas.height - 21);
    return canvas;
  },

  // Greedy word-wrap via measureText (shared by the preview and the panel).
  wrapText: function (ctx, text, maxWidth) {
    const words = (text || "").split(/\s+/);
    const lines = [];
    let line = "";
    for (const word of words) {
      const probe = line ? line + " " + word : word;
      if (ctx.measureText(probe).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = probe;
      }
    }
    if (line) lines.push(line);
    return lines;
  },

  // ================= VR focus (the Zone A focus view) =================
  // On the shared focus stage (js/focus-stage.js): the scene dims and one
  // dark card opens at the visitor's real eye height, drawn over everything
  // and following the rig. Laid out in metres at the stage's 1.8 m reference
  // distance (scaled with it): the card is CARD_W wide and at most CARD_H
  // tall, centred at eye height — the title (~5 cm capitals) with its accent
  // rule, then the body in big type (bodyFontSize px at 1000 px/m), split
  // into PAGES rather than scrolled. Under the card, one row of the Zone A
  // pill buttons: "‹ previous page", "1 / 3", "next page ›". The × top-right
  // or the dimmed space closes it.
  CARD_W: 1.4,
  CARD_H: 1.5,
  CARD_PAD: 0.08,

  openPanel: function () {
    if (this.focused) return; // one at a time
    const FS = window.FocusStage;
    const stage = FS.open({
      onDimClick: () => this.closePanel(),
      onClose: () => this.closePanel(), // exit-vr / another view opening
    });
    if (!stage) return; // not in a VR session
    this.stage = stage;
    this.focused = true;
    const ui = FS.ui;
    const s = stage.scale;
    const W = this.CARD_W;
    const H = this.CARD_H;
    if (!this.pages) this.paginate();
    this.page = Math.min(this.page || 0, this.pages.length - 1);

    const restores = [];
    const disposables = [];
    const root = document.createElement("a-entity");
    root.setAttribute("scale", `${s} ${s} ${s}`);

    // The text, one canvas the size of the card (transparent: the backing
    // underneath gives the card its colour).
    const text = ui.canvasPlane(W, H, (ctx, w, h) => this.drawPage(ctx, w, h));
    root.appendChild(text.el);
    disposables.push(text);
    restores.push(FS.onTop(text.el, FS.ORDER.text));

    // × close, top-right.
    const CLOSE = 0.12;
    const close = ui.button(CLOSE, CLOSE, "×", () => this.closePanel());
    close.el.setAttribute(
      "position",
      `${W / 2 - 0.05 - CLOSE / 2} ${H / 2 - 0.05 - CLOSE / 2} 0.02`
    );
    root.appendChild(close.el);
    disposables.push(close);
    restores.push(FS.onTop(close.el, FS.ORDER.control));

    // Paging row under the card (only when there is more than one page).
    let bottom = -H / 2;
    let prev = null;
    let next = null;
    let count = null;
    if (this.pages.length > 1) {
      const BTN_W = 0.5;
      const BTN_H = 0.09;
      const rowY = bottom - 0.02 - BTN_H / 2;
      prev = ui.button(BTN_W, BTN_H, "‹  previous page", () => this.turnPage(-1));
      next = ui.button(BTN_W, BTN_H, "next page  ›", () => this.turnPage(1));
      count = ui.label(0.32, BTN_H, "");
      prev.el.setAttribute("position", `${-(0.16 + 0.02 + BTN_W / 2)} ${rowY} 0.02`);
      count.el.setAttribute("position", `0 ${rowY} 0.02`);
      next.el.setAttribute("position", `${0.16 + 0.02 + BTN_W / 2} ${rowY} 0.02`);
      [prev, count, next].forEach((b) => {
        root.appendChild(b.el);
        disposables.push(b);
      });
      restores.push(
        FS.onTop(prev.el, FS.ORDER.control),
        FS.onTop(next.el, FS.ORDER.control),
        FS.onTop(count.el, FS.ORDER.text)
      );
      bottom = rowY - BTN_H / 2 - this.CARD_PAD;
    }

    // One dark backing behind card + row, and the laser no-op plane behind
    // it, so pointing anywhere on the panel never closes it.
    const back = ui.backing(W, H / 2, bottom);
    root.appendChild(back);
    root.appendChild(ui.catcher(W, H / 2, bottom));
    restores.push(FS.onTop(back, FS.ORDER.backing));

    stage.anchor.appendChild(root);
    this.vr = { text: text, prev: prev, next: next, count: count, restores: restores, disposables: disposables };
    this.updatePaging();
    FS.refreshSoon();
  },

  closePanel: function () {
    if (!this.focused) return;
    this.focused = false;
    if (this.vr) {
      this.vr.restores.reverse().forEach((r) => r());
      this.vr.disposables.forEach((d) => d.dispose());
      this.vr = null;
    }
    if (this.stage) {
      const st = this.stage;
      this.stage = null;
      st.close(); // removes the card with the anchor, un-dims, frees the lasers
    }
    window.FocusStage.refreshSoon();
  },

  // Split title + body into card pages once (the text never changes).
  // Each page holds as many whole body lines as fit under the title.
  paginate: function () {
    const ui = window.FocusStage.ui;
    const PX = ui.PX;
    const ctx = document.createElement("canvas").getContext("2d");
    const textW = (this.CARD_W - 2 * this.CARD_PAD) * PX;
    // The title leaves room for the × in the top-right corner.
    ctx.font = "600 " + ui.TITLE_PX + "px " + ui.FONT;
    this.titleLines = ui.wrap(ctx, this.title, textW - 0.16 * PX).slice(0, 2);
    this.titleLH = Math.round(ui.TITLE_PX * 1.2);
    const bodyPx = this.data.bodyFontSize;
    this.bodyLH = Math.round(bodyPx * 1.45);
    this.bodyTop =
      this.CARD_PAD * PX + this.titleLines.length * this.titleLH + 56; // under the rule
    ctx.font = "400 " + bodyPx + "px " + ui.FONT;
    const lines = ui.wrap(ctx, this.text, textW);
    const perPage = Math.max(
      1,
      Math.floor((this.CARD_H * PX - this.bodyTop - this.CARD_PAD * PX) / this.bodyLH)
    );
    this.pages = [];
    for (let i = 0; i < lines.length; i += perPage) {
      this.pages.push(lines.slice(i, i + perPage));
    }
    if (!this.pages.length) this.pages.push([]);
  },

  drawPage: function (ctx, w) {
    const ui = window.FocusStage.ui;
    const x = this.CARD_PAD * ui.PX;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 " + ui.TITLE_PX + "px " + ui.FONT;
    let y = this.CARD_PAD * ui.PX;
    this.titleLines.forEach((line) => {
      y += this.titleLH;
      ctx.fillText(line, x, y - 14);
    });
    ctx.fillStyle = "#ffc400"; // accent rule
    ctx.fillRect(x, y + 10, 120, 5);
    ctx.fillStyle = "#e6e6e6";
    ctx.font = "400 " + this.data.bodyFontSize + "px " + ui.FONT;
    const page = this.pages[this.page] || [];
    page.forEach((line, i) => {
      ctx.fillText(line, x, this.bodyTop + (i + 1) * this.bodyLH - 14);
    });
  },

  turnPage: function (dir) {
    if (!this.vr) return;
    const n = this.pages.length;
    const p = Math.max(0, Math.min(n - 1, this.page + dir));
    if (p === this.page) return;
    this.page = p;
    this.vr.text.redraw((ctx, w, h) => this.drawPage(ctx, w, h));
    this.updatePaging();
  },

  updatePaging: function () {
    if (!this.vr || !this.vr.count) return;
    const n = this.pages.length;
    this.vr.count.set(`${this.page + 1} / ${n}`);
    this.vr.prev.setEnabled(this.page > 0);
    this.vr.next.setEnabled(this.page < n - 1);
  },

  remove: function () {
    if (this.webOpen) this.closeWeb();
    if (this.overlay) {
      this.overlay.removeEventListener("click", this.onOverlayClick);
      window.removeEventListener("keydown", this.onWebKey);
    }
    this.closePanel();
    if (this.rig) {
      this.rig.hitEl.removeEventListener("click", this.onClick);
      this.rig.dispose();
    }
  },
});
