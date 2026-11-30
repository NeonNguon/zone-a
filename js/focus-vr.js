// ================================================================
// VR in-scene focus view for the nine Zone A pictures (headset only).
//
// Built from A-Frame entities and canvas textures — no HTML/CSS, which can't
// render in the headset. openVRFocus() is called by the click fork ONLY when
// sceneEl.is('vr-mode'); the desktop overlay path is never touched.
//
// It stands on the shared focus stage (js/focus-stage.js):
//  - The stage dims the WHOLE scene (a dark sphere drawn over everything,
//    near objects included) and gives an anchor in front of the visitor at
//    their REAL eye height (seated on a bench, standing, in the corridor).
//  - Everything here is drawn on top (FocusStage.onTop), so walls, the floor
//    and nearby objects can never cut or cover the panel.
//  - By default the anchor rides the rig: stick walking and turning carry
//    the panel along, head movement does not (FocusStage.config.lock).
//  - While it is open the lasers hit only this view and the dim: pointing
//    into the dimmed space and pulling the trigger closes it.
//
// Layout, in metres at the stage's 1.8 m reference distance (scaled by
// stage.scale, so a closer stage — the corridor apartments — looks the same):
//  - the picture, 1.1 m square, centred at eye height;
//  - directly beneath it one compact strip (~0.3 m): title, year, then ONE
//    row with "reveal memory" and the audio toggle side by side;
//  - one dark backing behind both, 0.08 m margin; nothing lower than 0.92 m
//    below eye height.
// "reveal memory" swaps the picture for a dark card centred on the picture
// (at most 1.4 × 1.5 m) whose text size is chosen from the memory's length
// so it always fits; its × returns to the picture. The spoken memory plays on
// open and keeps playing across that toggle; closing stops it.
//
// Entities are BUILT on open and REMOVED on close, so nothing stays
// clickable when it shouldn't and the memory state resets each time.
//
// Per-space override (unchanged contract): a sub-space may set
//   window.ZoneA.focusVR = { distance: <m> };
// read AT OPEN TIME and passed to the stage — the corridor apartments use a
// shorter distance so the panel stands inside the room. (Its old `dimRadius`
// is ignored now: the stage's dim covers everything.)
// ================================================================
(function () {
  const PX = 1000; // canvas pixels per metre (at the reference distance)
  const FONT = "Roboto, Helvetica, Arial, sans-serif";
  // Cap height is ~0.71 em in these faces.
  const TITLE_PX = 70; // ~5 cm capitals
  const SMALL_PX = 49; // ~3.5 cm capitals (year, button labels)

  const IMG = 1.1; // picture size (square)
  const MARGIN = 0.08; // backing margin around picture + strip
  const PANEL_W = IMG + 2 * MARGIN; // 1.26
  const STRIP_TOP = -IMG / 2 - 0.02; // strip text plane top edge
  const STRIP_H = 0.16; // title + year
  const BTN_W = 0.5;
  const BTN_H = 0.09;
  const BTN_GAP = 0.04;
  const BTN_Y = STRIP_TOP - STRIP_H - 0.015 - BTN_H / 2; // row centre
  const BACK_TOP = IMG / 2 + MARGIN;
  const BACK_BOTTOM = BTN_Y - BTN_H / 2 - MARGIN; // -0.92: above the -1.0 limit

  const CARD_MAX_W = 1.4;
  const CARD_MAX_H = 1.5;
  const CARD_PAD = 0.08;
  const CARD_TOP_PAD = 0.2; // clears the × box
  const CLOSE_SIZE = 0.12;

  let stage = null;
  let rootEl = null; // content group under stage.anchor (scaled)
  let memoryEl = null;
  let currentEntry = null;
  let imageStateEls = []; // { el, cls }
  let restores = []; // FocusStage.onTop undo functions
  let disposables = []; // three objects to dispose on close

  const CLICK = () => window.FocusStage.CLICK_CLASS;
  const ORDER = () => window.FocusStage.ORDER;

  function onTop(el, order) {
    restores.push(window.FocusStage.onTop(el, order));
  }

  // A flat plane whose face is a canvas, as an A-Frame entity (so it can
  // carry the laser class and be shown/hidden). draw(ctx, w, h) paints it;
  // the returned redraw() repaints with a new draw function.
  function canvasPlane(wM, hM, draw) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(wM * PX);
    canvas.height = Math.round(hM * PX);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const r = document.querySelector("a-scene").renderer;
    if (r) tex.anisotropy = r.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      toneMapped: false,
      fog: false,
    });
    const geo = new THREE.PlaneGeometry(wM, hM);
    const mesh = new THREE.Mesh(geo, mat);
    disposables.push(tex, mat, geo);
    const el = document.createElement("a-entity");
    el.setObject3D("mesh", mesh);
    function paint(fn) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      fn(ctx, canvas.width, canvas.height);
      tex.needsUpdate = true;
    }
    paint(draw);
    return { el: el, redraw: paint };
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

  // Text at `px`, shrunk (to 60%) if it is wider than maxW.
  function fitFont(ctx, text, px, weight, maxW) {
    let size = px;
    ctx.font = `${weight} ${size}px ${FONT}`;
    while (size > px * 0.6 && ctx.measureText(text).width > maxW) {
      size -= 2;
      ctx.font = `${weight} ${size}px ${FONT}`;
    }
  }

  function wrap(ctx, text, maxW) {
    const out = [];
    String(text)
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

  // A button: rounded dark pill with a centred label. It lights up while a
  // laser is on it (mouseenter/mouseleave from the cursor), so the visitor
  // sees what the trigger will press.
  function button(label, onClick) {
    let text = label;
    let hover = 0; // lasers currently on it (both hands may be)
    function draw(ctx, w, h) {
      roundRect(ctx, 4, 4, w - 8, h - 8, h / 2 - 4);
      ctx.fillStyle = hover ? "#4a4a4a" : "#2a2a2a";
      ctx.fill();
      ctx.strokeStyle = hover ? "#ffc400" : "#5a5a5a";
      ctx.lineWidth = hover ? 7 : 3;
      ctx.stroke();
      ctx.fillStyle = hover ? "#ffffff" : "#eaeaea";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitFont(ctx, text, SMALL_PX, 500, w - 40);
      ctx.fillText(text, w / 2, h / 2 + 2);
    }
    const p = canvasPlane(BTN_W, BTN_H, draw);
    p.el.setAttribute("class", CLICK());
    p.el.addEventListener("click", onClick);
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
    return p;
  }

  function setImageStateVisible(on) {
    imageStateEls.forEach(function (rec) {
      rec.el.setAttribute("visible", on);
      if (rec.cls) {
        if (on) rec.el.setAttribute("class", rec.cls);
        else rec.el.removeAttribute("class");
      }
    });
  }

  function focusDistance() {
    const o = (window.ZoneA && window.ZoneA.focusVR) || {};
    return o.distance > 0 ? o.distance : undefined; // stage default otherwise
  }

  window.openVRFocus = function (stem, assetId) {
    if (stage) closeVRFocus(); // never stack two focus views

    stage = window.FocusStage.open({
      distance: focusDistance(),
      onDimClick: closeVRFocus,
      onClose: closeVRFocus,
    });
    if (!stage) return; // not in VR

    currentEntry = ZoneA.getEntry(stem);
    const title = currentEntry ? currentEntry.title : stem;
    const year = currentEntry ? String(currentEntry.year || "") : "";
    const hasMemory = !!(currentEntry && currentEntry.memory);

    rootEl = document.createElement("a-entity");
    rootEl.setAttribute("scale", `${stage.scale} ${stage.scale} ${stage.scale}`);
    imageStateEls = [];

    // Backing: one dark panel behind picture + strip (looks only).
    const backing = document.createElement("a-plane");
    backing.setAttribute("width", PANEL_W);
    backing.setAttribute("height", BACK_TOP - BACK_BOTTOM);
    backing.setAttribute("position", `0 ${(BACK_TOP + BACK_BOTTOM) / 2} -0.01`);
    backing.setAttribute(
      "material",
      "color: #111111; shader: flat; opacity: 0.96; transparent: true; fog: false"
    );
    rootEl.appendChild(backing);
    imageStateEls.push({ el: backing, cls: null });
    onTop(backing, ORDER().backing);

    // The laser no-op behind the whole panel: an invisible plane 0.1 m back,
    // so pointing anywhere on the panel never falls through to the dim (which
    // would close the view), while every control sits clearly in front of it
    // and always wins the hit.
    const catcher = document.createElement("a-plane");
    catcher.setAttribute("width", PANEL_W);
    catcher.setAttribute("height", BACK_TOP - BACK_BOTTOM);
    catcher.setAttribute("position", `0 ${(BACK_TOP + BACK_BOTTOM) / 2} -0.1`);
    catcher.setAttribute("material", "visible: false");
    catcher.setAttribute("class", CLICK());
    rootEl.appendChild(catcher);
    imageStateEls.push({ el: catcher, cls: CLICK() });

    // The picture — the same preloaded asset, by id.
    const img = document.createElement("a-image");
    img.setAttribute("src", assetId);
    img.setAttribute("width", IMG);
    img.setAttribute("height", IMG);
    img.setAttribute("class", CLICK()); // no-op: don't close
    rootEl.appendChild(img);
    imageStateEls.push({ el: img, cls: CLICK() });
    onTop(img, ORDER().image);

    // Strip text: title over year, in one canvas.
    const strip = canvasPlane(PANEL_W, STRIP_H, function (ctx, w) {
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#ffffff";
      fitFont(ctx, title, TITLE_PX, 600, w - 60);
      ctx.fillText(title, w / 2, 62);
      if (year) {
        ctx.fillStyle = "#b9b9b9";
        ctx.font = `400 ${SMALL_PX}px ${FONT}`;
        ctx.fillText(year, w / 2, 132);
      }
    });
    strip.el.setAttribute("position", `0 ${STRIP_TOP - STRIP_H / 2} 0`);
    rootEl.appendChild(strip.el);
    imageStateEls.push({ el: strip.el, cls: null });
    onTop(strip.el, ORDER().text);

    // Button row: reveal memory (if there is one) + audio, side by side.
    const buttons = [];
    if (hasMemory) buttons.push(button("reveal memory", showMemory));
    const audioBtn = button("Stop audio", function () {
      ZoneA.audio.toggle();
    });
    buttons.push(audioBtn);
    const rowW = buttons.length * BTN_W + (buttons.length - 1) * BTN_GAP;
    buttons.forEach(function (b, i) {
      const x = -rowW / 2 + BTN_W / 2 + i * (BTN_W + BTN_GAP);
      b.el.setAttribute("position", `${x} ${BTN_Y} 0.02`);
      rootEl.appendChild(b.el);
      imageStateEls.push({ el: b.el, cls: CLICK() });
      onTop(b.el, ORDER().control);
    });

    stage.anchor.appendChild(rootEl);

    // Play this picture's spoken memory from the start. One reused audio
    // element: switching pictures (closeVRFocus first) stops the previous one.
    ZoneA.audio.setOnChange(function (playing) {
      audioBtn.setLabel(playing ? "Stop audio" : "Replay audio");
    });
    ZoneA.audio.playFor(stem);

    requestAnimationFrame(window.FocusStage.refreshRaycasters);
  };

  // MEMORY STATE: the picture group hides; a dark card, centred on the
  // picture, carries the memory text, sized so the text always fits.
  function showMemory() {
    if (memoryEl || !stage) return;
    if (!currentEntry || !currentEntry.memory) return;
    setImageStateVisible(false);

    // Pick the largest text size whose wrapped lines fit the card's text
    // area; the card then shrinks to the text (never past the max).
    const textW = (CARD_MAX_W - 2 * CARD_PAD) * PX;
    const maxTextH = (CARD_MAX_H - CARD_TOP_PAD - CARD_PAD) * PX;
    const measure = document.createElement("canvas").getContext("2d");
    let size = 60;
    let lines;
    for (; size >= 12; size -= 2) {
      measure.font = `400 ${size}px ${FONT}`;
      lines = wrap(measure, currentEntry.memory, textW);
      if (lines.length * size * 1.4 <= maxTextH) break;
    }
    const lh = size * 1.4;
    const cardH = Math.max(
      0.5,
      CARD_TOP_PAD + CARD_PAD + (lines.length * lh) / PX
    );

    const card = canvasPlane(CARD_MAX_W, cardH, function (ctx, w, h) {
      roundRect(ctx, 0, 0, w, h, 24);
      ctx.fillStyle = "#111111";
      ctx.fill();
      ctx.fillStyle = "#e6e6e6";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `400 ${size}px ${FONT}`;
      const x = CARD_PAD * PX;
      const y0 = CARD_TOP_PAD * PX;
      lines.forEach(function (l, i) {
        ctx.fillText(l, x, y0 + i * lh + (lh - size) / 2);
      });
    });
    memoryEl = card.el;
    memoryEl.setAttribute("class", CLICK()); // no-op: don't fall through
    memoryEl.setAttribute("position", "0 0 0.01");

    // × back to the picture, top-right.
    const close = canvasPlane(CLOSE_SIZE, CLOSE_SIZE, function (ctx, w, h) {
      roundRect(ctx, 2, 2, w - 4, h - 4, 18);
      ctx.fillStyle = "#2a2a2a";
      ctx.fill();
      ctx.strokeStyle = "#eaeaea";
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      const m = w * 0.32;
      ctx.beginPath();
      ctx.moveTo(m, m);
      ctx.lineTo(w - m, h - m);
      ctx.moveTo(w - m, m);
      ctx.lineTo(m, h - m);
      ctx.stroke();
    });
    close.el.setAttribute("class", CLICK());
    close.el.setAttribute(
      "position",
      `${CARD_MAX_W / 2 - 0.05 - CLOSE_SIZE / 2} ${cardH / 2 - 0.05 - CLOSE_SIZE / 2} 0.01`
    );
    close.el.addEventListener("click", hideMemory);
    memoryEl.appendChild(close.el);

    rootEl.appendChild(memoryEl);
    onTop(memoryEl, ORDER().image);
    onTop(close.el, ORDER().control);
    requestAnimationFrame(window.FocusStage.refreshRaycasters);
  }

  function hideMemory() {
    if (memoryEl && memoryEl.parentNode) memoryEl.parentNode.removeChild(memoryEl);
    memoryEl = null;
    setImageStateVisible(true);
    window.FocusStage.refreshRaycasters();
  }

  // Close the whole view: stop the clip, drop the content, close the stage.
  // Also the stage's own close path (exit-vr, or another stage opening).
  function closeVRFocus() {
    ZoneA.audio.stop(); // never let the clip outlive the focus view
    ZoneA.audio.clearOnChange();
    // Last in, first out, so nested registrations unwind cleanly.
    restores.reverse().forEach(function (r) {
      r();
    });
    restores = [];
    const s = stage;
    stage = null;
    if (s) s.close(); // removes the anchor (and rootEl with it) + the dim
    disposables.forEach(function (d) {
      d.dispose();
    });
    disposables = [];
    rootEl = null;
    memoryEl = null;
    imageStateEls = [];
    currentEntry = null;
  }

  window.closeVRFocus = closeVRFocus; // exposed for completeness
})();
