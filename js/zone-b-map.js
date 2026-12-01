// ================================================================
// Zone B — floor map: the "100 locations" dataset as a large walkable street
// map on the floor BEHIND the 100-image wall. A pale Saigon street map (drawn
// from OpenStreetMap data, baked OFFLINE by tools/bake-osm-map.js into a 2x2
// grid of tiles — no runtime tile fetching) lies flat on the floor; one colored sphere floats above each of
// the 100 real coordinates; a contact cue on the map grounds each sphere;
// clicking a sphere reveals its artwork image (same focus grammar as the wall).
//
// Loaded in <head> AFTER zone-b.js (it reads the wall's placement + width as
// its own defaults) and BEFORE <a-scene> parses.
//
// Sphere -> artwork mapping: each locations.json entry has an `id` (e.g.
// "991427") and every id matches a web4map image exactly ("991427x.jpg"), the
// SAME set of files the wall shows — so the mapping is by ID, not by index.
// ================================================================

// ----------------------------------------------------------------
// zone-b-map-root: the SINGLE placement handle for the whole floor-map
// assembly, mirroring zone-a-root / zone-b-root / zone-c-root. Its base
// position is DERIVED, not hardcoded: the wall's lateral spot from #zone-b's
// zone-b-root offset, at floor level, on the wall line — the board inside then
// extends BEHIND the wall (away from spawn). `offset` is the tunable handle,
// a DELTA from that derived spot (default 0 0 0), so the default placement
// keeps tracking the wall if the wall moves. Adjust live, e.g.:
//   document.getElementById('zone-b-map').setAttribute('zone-b-map-root','offset','0 0 2')
// ----------------------------------------------------------------
AFRAME.registerComponent("zone-b-map-root", {
  schema: {
    offset: { type: "vec3", default: { x: 0, y: 0, z: 0 } },
    // Visibility toggle for the teleport flow: hidden in the main exhibition,
    // shown on arrival. A PURE visibility flip (object3D.visible) — nothing is
    // torn down or rebuilt, materials/textures stay resident (the texture is
    // GPU-preloaded by map-board), so the first teleport has no load hitch.
    shown: { type: "boolean", default: true },
  },
  init: function () {
    this.wallRootEl = document.getElementById("zone-b");
    // The base spot is DERIVED from #zone-b's zone-b-root offset, but that
    // component is not guaranteed to have initialised by the time THIS
    // component's first update() runs — when it hasn't, getAttribute returns
    // nothing and place() would be stuck on the fallback. zone-b-root emits
    // `zonebrootchanged` on every placement, so re-derive from that: the first
    // one settles the init-order race, and any later one keeps the map tracking
    // the wall if the wall moves (this component's documented intent).
    this.onWallRootChange = () => this.place();
    if (this.wallRootEl) {
      this.wallRootEl.addEventListener("zonebrootchanged", this.onWallRootChange);
    }
  },

  remove: function () {
    if (this.wallRootEl) {
      this.wallRootEl.removeEventListener("zonebrootchanged", this.onWallRootChange);
    }
  },

  update: function () {
    this.place();
  },

  place: function () {
    this.el.object3D.visible = this.data.shown;
    // Read the wall's placement from its own source of truth (the zone-b-root
    // attribute in index.html) — never a copied number.
    let base = { x: 13, y: 3, z: 0 }; // last-resort fallback only
    const attr = this.wallRootEl && this.wallRootEl.getAttribute("zone-b-root");
    if (attr && attr.offset) {
      base = attr.offset;
    } else if (!this.wallRootEl) {
      console.warn("zone-b-map-root: #zone-b not found; using fallback base");
    }
    // else: zone-b-root simply hasn't initialised yet — `zonebrootchanged`
    // re-places us the moment it does, so this is not worth warning about.
    const o = this.data.offset;
    // Wall x/z (its lateral centre), but FLOOR level — the wall's y raises the
    // wall only; the map lies on the ground.
    this.el.setAttribute("position", {
      x: base.x + o.x,
      y: 0 + o.y,
      z: base.z + o.z,
    });
    this.el.emit("zonebmaprootchanged");
  },
});

// ----------------------------------------------------------------
// map-board: builds the whole map assembly — base plane + 100 spheres + their
// invisible hit targets — from the baked texture's sidecar JSON and the
// locations data. Everything is laid out in THIS entity's local frame; the
// entity carries the same `0 -90 0` yaw as the wall container, so local +x
// spans the wall's width (world +z) and local -z runs BEHIND the wall
// (world +x, away from spawn): the map reads like a table map approached from
// its south edge, north pointing away from spawn.
//
// COORDINATES — one source of truth: the sidecar JSON written by the bake
// (assets/zone-b-map-saigon.json) holds the EXACT normalized-Mercator bbox the
// JPEG covers AND the point list itself (embedded there because 100locations/
// is a nested git repo this repo cannot track). Each location is projected
// with the same Mercator formulas and normalized into that bbox, so a sphere
// sits over its true spot on the street map with no drift; plane depth
// follows the texture's Mercator aspect.
//
// TUNABLES (adjust by eye via setAttribute — no code edits):
//   mapWidth         — plane width in metres. 0 = AUTO: the wall's own width
//                      (read live from #zone-b-wall's image-wall).
//   basePlaneOpacity — map plane opacity (default fully opaque).
//   sphereRadius     — visual sphere radius (m).
//   hoverHeight      — sphere centre height above the map (m), ~waist height.
//   gapBehindWall    — metres between the wall plane and the map's near edge.
//   breathe          — how much each sphere slowly swells (fraction, 0 = still)
//   breatheGlow      — how much brighter it glows at the top of a breath
//   breathePeriod    — seconds, roughly, per breath (each its own pace/phase)
// ----------------------------------------------------------------
AFRAME.registerComponent("map-board", {
  schema: {
    mapWidth: { type: "number", default: 0 }, // 0 = auto (wall width)
    basePlaneOpacity: { type: "number", default: 1 },
    sphereRadius: { type: "number", default: 0.12 },
    hoverHeight: { type: "number", default: 1.0 },
    gapBehindWall: { type: "number", default: 1.0 },
    breathe: { type: "number", default: 0.06 },
    breatheGlow: { type: "number", default: 0.15 },
    breathePeriod: { type: "number", default: 6 },
    sidecar: { type: "string", default: "assets/zone-b-map-saigon.json" },
    manifest: { type: "string", default: "web4map-512/manifest.json" }, // titles
    yLift: { type: "number", default: 0.02 }, // plane above floor (anti z-fight)
  },

  // Deterministic per-index palette (locations.json carries no colors):
  // saturated hues that read clearly on the pale street map. Assigned by
  // index modulo — stable across loads, never random.
  PALETTE: [
    "#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4",
    "#00b7c4", "#f032e6", "#7a6400", "#1a9c76", "#c94c00",
  ],

  init: function () {
    this.planeEls = []; // the map's tile planes (2x2)
    this.targets = []; // invisible hit-target entities (one per location)
    this.sphereGroup = null; // THREE.Group of the visual sphere meshes
    this.sphereGeo = null;
    this.hitGeo = null;
    this.hitMat = null;
    this.materials = {}; // sphere index -> its own MeshBasicMaterial
    this.placements = null; // [{x, z, id, file, title, color}] local frame
    this.built = false;

    // POINTED-AT HIGHLIGHT. The ray on a sphere (a laser, or the mouse)
    // makes it grow and puts a bright ring round it — the far ones are
    // small, and easy to miss without it. Delegated: the cursor's
    // mouseenter / mouseleave bubble up from the hit targets.
    this.hoverCount = {}; // target index -> rays on it (two lasers)
    this.halos = {}; // target index -> ring mesh
    this.stems = {}; // target index -> line + dot down to the map
    this._cam = new THREE.Vector3();
    this.nextHitSize = 0;
    this.onHoverIn = (e) => this.hover(e.target, 1);
    this.onHoverOut = (e) => this.hover(e.target, -1);
    this.el.addEventListener("mouseenter", this.onHoverIn);
    this.el.addEventListener("mouseleave", this.onHoverOut);

    // Fetch the sidecar (bbox + points) and title manifest once, then build.
    // The manifest is best-effort (falls back to ""): the map must not break
    // without it.
    Promise.all([
      fetch(this.data.sidecar).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }),
      fetch(this.data.manifest)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ])
      .then(([sidecar, manifest]) => {
        this.sidecar = sidecar;
        this.locations = sidecar.points || [];
        this.titles = {};
        (Array.isArray(manifest) ? manifest : []).forEach((e) => {
          if (e && e.file) this.titles[e.file] = e.title || "";
        });
        this.build();
      })
      .catch((err) => {
        console.error("map-board: failed to load map data", err);
      });
  },

  // Re-layout on any live tunable change; no-op until the data has arrived.
  update: function () {
    if (this.sidecar && this.locations) this.build();
  },

  // mapWidth=0 means AUTO: the wall's own width, read from the image-wall
  // attribute (its source of truth in index.html), falling back to the
  // component's resolver (handles the wall's own width:0 auto mode).
  resolveWidth: function () {
    if (this.data.mapWidth > 0) return this.data.mapWidth;
    const wallEl = document.getElementById("zone-b-wall");
    const attr = wallEl && wallEl.getAttribute("image-wall");
    if (attr && attr.width > 0) return attr.width;
    const wall = wallEl && wallEl.components && wallEl.components["image-wall"];
    if (wall) return wall.resolveWidth();
    console.warn("map-board: could not read wall width; FALLBACK 15 m");
    return 15;
  },

  // Normalized Web Mercator (same formulas as the bake script; y grows
  // DOWNWARD i.e. north = smaller y, matching the sidecar's bbox convention).
  mercX: function (lng) {
    return (lng + 180) / 360;
  },
  mercY: function (lat) {
    const s = Math.sin((lat * Math.PI) / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  },

  build: function () {
    this.teardown();

    const d = this.data;
    const sc = this.sidecar;
    const width = this.resolveWidth();
    const depth = width / sc.aspect; // follow the texture's Mercator aspect
    // Expose the computed board dimensions for other Zone B furniture (the
    // teleport manager reads these + gapBehindWall to place one return terminal
    // at each map edge live — no copied map size). Kept in sync every build.
    this.width = width;
    this.depth = depth;
    // Plane centre in local frame: near (south) edge `gapBehindWall` behind
    // the wall line (local -z = behind), extending north away from spawn.
    const centerZ = -(d.gapBehindWall + depth / 2);

    // --- the map itself: a 2x2 grid of tiles (tools/bake-osm-map.js), one
    // plane each, edge to edge over exactly the footprint the single plane
    // had: row 0 is the NORTH half (local -z, away from the arrival edge),
    // column 0 the WEST half. Unlit like the rest of the exhibition, lifted
    // slightly off the floor against z-fighting (the contact cues' trick).
    // The sidecar's `tiles` entry (written by the bake) is the only source;
    // without it there is no map to draw.
    const tiles = sc.tiles;
    if (!tiles) {
      console.warn("map-board: sidecar has no `tiles` entry; rebake with tools/bake-osm-map.js");
      return;
    }
    const tileUrl = (r, c) => tiles.pattern.replace("{row}", r).replace("{col}", c);
    const tw = width / tiles.cols;
    const th = depth / tiles.rows;
    this.planeEls = [];
    for (let r = 0; r < tiles.rows; r++) {
      for (let c = 0; c < tiles.cols; c++) {
        const plane = document.createElement("a-plane");
        plane.setAttribute("width", tw);
        plane.setAttribute("height", th);
        plane.setAttribute(
          "position",
          `${-width / 2 + (c + 0.5) * tw} ${d.yLift} ${centerZ - depth / 2 + (r + 0.5) * th}`
        );
        plane.setAttribute("rotation", "-90 0 0"); // flat; texture top -> local -z
        plane.setAttribute(
          "material",
          `src: url(${tileUrl(r, c)}); shader: flat; ` +
            `opacity: ${d.basePlaneOpacity}; ` +
            `transparent: ${d.basePlaneOpacity < 1}`
        );
        this.el.appendChild(plane);
        this.planeEls.push(plane);

        // Each texture onto the GPU as soon as it decodes, even while the
        // whole assembly is hidden (visible:false skips rendering, and an
        // unrendered texture would otherwise upload — and hitch — on the
        // first frame after teleporting in). Seen at a grazing angle across
        // a floor 28 m deep: maximum anisotropy, mipmaps, sRGB; clamped at
        // the edges so neighbouring tiles meet without a seam.
        plane.addEventListener(
          "materialtextureloaded",
          () => {
            const mesh = plane.getObject3D("mesh");
            const renderer = this.el.sceneEl.renderer;
            if (mesh && mesh.material && mesh.material.map && renderer) {
              const map = mesh.material.map;
              map.wrapS = THREE.ClampToEdgeWrapping;
              map.wrapT = THREE.ClampToEdgeWrapping;
              map.anisotropy = renderer.capabilities.getMaxAnisotropy();
              map.generateMipmaps = true;
              map.colorSpace = THREE.SRGBColorSpace;
              map.needsUpdate = true;
              renderer.initTexture(map);
            }
          },
          { once: true }
        );
      }
    }

    // --- project the 100 points into the plane's local frame via the
    // sidecar's EXACT bbox (texture corners and spheres share one truth).
    const mx0 = sc.mercator.x0, mx1 = sc.mercator.x1;
    const my0 = sc.mercator.y0, my1 = sc.mercator.y1;
    this.placements = this.locations.map((p, i) => {
      const u = (this.mercX(p.lng) - mx0) / (mx1 - mx0); // 0 west .. 1 east
      const v = (this.mercY(p.lat) - my0) / (my1 - my0); // 0 north .. 1 south
      const file = p.id + "x.jpg"; // by-ID mapping to the wall's image set
      return {
        x: (u - 0.5) * width, // texture left edge = local -x (west)
        z: centerZ + (v - 0.5) * depth, // texture top = local -z (north)
        id: p.id,
        file: file,
        title: this.titles[file] || "",
        color: this.PALETTE[i % this.PALETTE.length],
      };
    });

    // --- visual spheres: ONE low-poly unit geometry, and ONE small material
    // PER SPHERE (its own colour, kept in userData.base) so each can be lit on
    // its own: js/map-shafts.js dims them with the room and brightens the ones
    // a beam passes over. Still 100 cheap meshes, the same draw calls.
    this.sphereGeo = new THREE.SphereGeometry(1, 12, 8);
    this.sphereGroup = new THREE.Group();
    const r = d.sphereRadius;
    const y = d.yLift + d.hoverHeight;
    this.placements.forEach((p) => {
      const mat = new THREE.MeshBasicMaterial({ color: p.color });
      this.materials[this.placements.indexOf(p)] = mat;
      const m = new THREE.Mesh(this.sphereGeo, mat);
      m.userData.base = new THREE.Color(p.color); // the unlit colour
      // Its own breath: a pace (x0.8..1.2) and a phase, so none are in step.
      m.userData.pace = 0.8 + Math.random() * 0.4;
      m.userData.phase = Math.random() * Math.PI * 2;
      m.userData.breath = 1; // brightness factor (js/map-shafts.js reads it)
      m.scale.setScalar(r);
      m.position.set(p.x, y, p.z);
      this.sphereGroup.add(m);
    });
    this.el.setObject3D("spheres", this.sphereGroup);

    // --- hit targets: one INVISIBLE enlarged sphere per point (~2.5x the
    // visual radius) so Quest laser selection is comfortable. The raycaster
    // needs `.clickable` ENTITIES, so these are per-point a-entities carrying
    // an invisible mesh (opacity 0, colorWrite off — still ray-hittable);
    // the visual meshes above are never raycast targets.
    this.hitGeo = new THREE.SphereGeometry(1, 8, 6);
    this.hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.hitMat.colorWrite = false;
    this.placements.forEach((p) => {
      const t = document.createElement("a-entity");
      t.setAttribute("position", `${p.x} ${y} ${p.z}`);
      t.setAttribute("class", "clickable");
      t.dataset.file = p.file; // reveal image, chosen by ID
      t.dataset.index = String(this.targets.length);
      t.dataset.color = p.color;
      t.setAttribute("data-title", p.title);
      const mesh = new THREE.Mesh(this.hitGeo, this.hitMat);
      mesh.scale.setScalar(r * 2.5);
      t.addEventListener("loaded", () => t.setObject3D("hit", mesh), {
        once: true,
      });
      this.el.appendChild(t);
      this.targets.push(t);
    });

    this.built = true;
    console.log(
      `map-board: ${this.placements.length} points on a ` +
        `${width.toFixed(2)} x ${depth.toFixed(2)} m map ` +
        `(texture ${sc.widthPx}x${sc.heightPx}, zoom ${sc.zoom})`
    );
    // Tell the contact cues the board (re)built so they re-derive positions.
    this.el.emit("zonebmapbuilt");
  },

  teardown: function () {
    (this.planeEls || []).forEach(function (pl) {
      if (pl.parentNode) pl.parentNode.removeChild(pl);
    });
    this.planeEls = [];
    this.targets.forEach((t) => t.parentNode && t.parentNode.removeChild(t));
    this.targets = [];
    if (this.halos) this.clearHighlights();
    if (this.sphereGroup) this.el.removeObject3D("spheres");
    this.sphereGroup = null;
    if (this.sphereGeo) this.sphereGeo.dispose();
    if (this.hitGeo) this.hitGeo.dispose();
    if (this.hitMat) this.hitMat.dispose();
    this.sphereGeo = this.hitGeo = this.hitMat = null;
    Object.values(this.materials).forEach((m) => m.dispose());
    this.materials = {};
    this.built = false;
  },

  remove: function () {
    this.el.removeEventListener("mouseenter", this.onHoverIn);
    this.el.removeEventListener("mouseleave", this.onHoverOut);
    this.teardown();
  },

  // ---- pointed-at highlight --------------------------------------------------
  hover: function (target, delta) {
    if (!target || !target.dataset || target.dataset.index == null) return;
    const i = Number(target.dataset.index);
    const n = Math.max(0, (this.hoverCount[i] || 0) + delta);
    this.hoverCount[i] = n;
    this.setHighlight(i, n > 0);
  },

  setHighlight: function (i, on) {
    const sphere = this.sphereGroup && this.sphereGroup.children[i];
    if (!sphere) return;
    const r = this.data.sphereRadius;
    sphere.userData.hl = on; // the breath keeps the hover pop (tick)
    sphere.scale.setScalar(on ? r * 1.5 : r);
    if (on && !this.halos[i]) {
      // A thin ring in the exhibition's yellow, with a faint dark edge so it
      // still reads on the pale map.
      if (!this.haloGeo) {
        this.haloGeo = new THREE.RingGeometry(2.75, 3.1, 48);
        this.haloEdgeGeo = new THREE.RingGeometry(2.6, 3.25, 48);
        const mat = (c, a) =>
          new THREE.MeshBasicMaterial({
            color: c,
            side: THREE.DoubleSide,
            toneMapped: false,
            transparent: true,
            opacity: a,
            depthWrite: false,
          });
        this.haloMat = mat(0xffc400, 0.85);
        this.haloEdgeMat = mat(0x111111, 0.35);
      }
      const halo = new THREE.Group();
      const edge = new THREE.Mesh(this.haloEdgeGeo, this.haloEdgeMat);
      edge.position.z = -0.01; // just behind the yellow
      halo.add(edge, new THREE.Mesh(this.haloGeo, this.haloMat));
      halo.scale.setScalar(r);
      halo.position.copy(sphere.position);
      this.sphereGroup.add(halo);
      this.halos[i] = halo;
    } else if (!on && this.halos[i]) {
      this.sphereGroup.remove(this.halos[i]);
      delete this.halos[i];
    }

    // THE STEM: a thin yellow line from the pointed-at sphere straight down
    // to its spot on the map, ending in a small dot — which street it
    // belongs to, without guessing from the floating sphere alone. Vertical
    // (not camera-facing); its thickness follows distance in tick().
    if (on && !this.stems[i]) {
      if (!this.stemGeo) {
        this.stemGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
        this.stemGeo.translate(0, 0.5, 0); // base at the origin, grows up
        this.stemDotGeo = new THREE.CircleGeometry(1, 24);
        this.stemDotGeo.rotateX(-Math.PI / 2); // flat on the map
        this.stemMat = new THREE.MeshBasicMaterial({ color: 0xffc400, toneMapped: false });
      }
      const stem = new THREE.Group();
      stem.position.set(sphere.position.x, this.data.yLift + 0.006, sphere.position.z);
      const line = new THREE.Mesh(this.stemGeo, this.stemMat);
      line.scale.y = sphere.position.y - stem.position.y; // up to the centre
      const dot = new THREE.Mesh(this.stemDotGeo, this.stemMat);
      stem.add(line, dot);
      this.sphereGroup.add(stem);
      this.stems[i] = stem;
    } else if (!on && this.stems[i]) {
      this.sphereGroup.remove(this.stems[i]);
      delete this.stems[i];
    }
  },

  // THE BREATH: each sphere slowly swells and glows and settles again, on
  // its own pace and phase. Scale here; the glow is a brightness factor in
  // userData.breath, applied by js/map-shafts.js with the light it catches
  // (or here, directly, when there is no map-shafts to do it).
  breatheSpheres: function (t) {
    const d = this.data;
    const g = this.sphereGroup;
    if (!g || !this.placements) return;
    const w = (2 * Math.PI) / Math.max(0.5, d.breathePeriod);
    const secs = (t / 1000) % 3600;
    const own = !this.el.components["map-shafts"];
    for (let i = 0; i < this.placements.length; i++) {
      const m = g.children[i];
      if (!m || !m.userData.base) continue;
      const b = Math.sin(secs * w * m.userData.pace + m.userData.phase);
      m.scale.setScalar(d.sphereRadius * (m.userData.hl ? 1.5 : 1) * (1 + d.breathe * b));
      m.userData.breath = 1 + d.breatheGlow * b;
      if (own) m.material.color.copy(m.userData.base).multiplyScalar(m.userData.breath);
    }
  },

  clearHighlights: function () {
    Object.keys(this.halos).forEach((i) => this.setHighlight(Number(i), false));
    this.hoverCount = {};
  },

  shown: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  tick: function (t) {
    if (!this.built) return;
    if (!this.shown()) {
      if (Object.keys(this.halos).length) this.clearHighlights();
      return;
    }
    this.breatheSpheres(t);
    const cam = this.el.sceneEl.camera;
    if (!cam) return;
    cam.getWorldPosition(this._cam);
    // The rings face the eyes (lookAt takes a WORLD point) and, like the hit
    // targets, keep about the same size in view however far away they are.
    const world = this._cam.clone();
    this.el.object3D.worldToLocal(this._cam);
    const ringK = Math.tan(THREE.MathUtils.degToRad(this.ringAngle)) / 3.25;
    Object.keys(this.halos).forEach((i) => {
      const h = this.halos[i];
      h.lookAt(world);
      const d = this._cam.distanceTo(h.position);
      h.scale.setScalar(Math.max(this.data.sphereRadius, d * ringK));
    });
    // Stems: ~4 mm thick close up, thicker with distance so a far one is
    // still a visible line, not a flickering hairline; the dot 4x as wide.
    Object.keys(this.stems).forEach((i) => {
      const s = this.stems[i];
      const w = Math.max(0.004, this._cam.distanceTo(s.position) * 0.0012);
      s.children[0].scale.x = s.children[0].scale.z = w;
      s.children[1].scale.setScalar(w * 4);
    });
    // FAR ONES ARE AS EASY TO HIT AS NEAR ONES: each hit target grows with
    // its distance, to about the same angle in view (hitAngle), never below
    // its own size. A few times a second is plenty.
    if (t < this.nextHitSize) return;
    this.nextHitSize = t + 200;
    const r = this.data.sphereRadius;
    const k = Math.tan(THREE.MathUtils.degToRad(this.hitAngle));
    this.targets.forEach((el) => {
      const hit = el.getObject3D("hit");
      if (!hit) return;
      const d = this._cam.distanceTo(el.object3D.position);
      hit.scale.setScalar(Math.max(r * 2.5, d * k));
    });
  },

  // Half-angles (deg) a sphere's hit target, and its ring when pointed at,
  // cover in view, however far away it is.
  hitAngle: 1.6,
  ringAngle: 1.5,
});

// ----------------------------------------------------------------
// map-contact-cue — one small contact cue ON THE MAP PLANE under each sphere,
// grounding it (same intent as Zone B's wall cues / the spot cues).
// REUSES the shared ContactCue kit (js/components.js): the SAME radial
// gradient texture, the SAME shadow/glow material, and the SAME
// per-environment retuning — on an environment switch only the shared
// material retunes (no teardown), exactly like the other zones. Unlike the
// wall cues these do NOT pin to the world floor: they sit on the map plane
// and follow the assembly wherever its root moves.
//
// Tunables (same knobs as the other zones, scaled small for the spheres):
//   radius / opacity / softness / yoffset (above the PLANE) + color / mode
//   fallbacks for presets with no ground profile.
// ----------------------------------------------------------------
AFRAME.registerComponent("map-contact-cue", {
  schema: {
    board: { type: "selector" }, // the map-board entity (placement source)
    radius: { type: "number", default: 0.2 }, // small: ~1.7x sphere radius
    opacity: { type: "number", default: 0.3 },
    softness: { type: "number", default: 0.55 },
    yoffset: { type: "number", default: 0.02 }, // metres above the map plane
    color: { type: "color", default: "#000000" },
    mode: { type: "string", default: "shadow" }, // "shadow" | "glow"
  },

  init: function () {
    this.meshes = [];
    this.geometry = null;
    this.curProfile = null;

    this.group = new THREE.Group();
    this.el.setObject3D("cue", this.group);

    this.texture = ContactCue.makeTexture(this.data.softness);
    this.material = ContactCue.makeMaterial(this.data, this.texture);
    this.buildGeometry();

    this.boardEl =
      this.data.board ||
      (this.el.parentNode && this.el.parentNode.querySelector("[map-board]"));

    // Re-derive positions whenever the board (re)builds. Root moves need no
    // relayout: board and cues share the root parent, so their relative
    // transform is invariant.
    this.onBoardBuilt = () => this.layout();
    if (this.boardEl) {
      this.boardEl.addEventListener("zonebmapbuilt", this.onBoardBuilt);
    }

    // Retune with the environment (same contract as the other zones' cues).
    this.onEnvChange = (e) => {
      this.curProfile = (e.detail && e.detail.profile) || null;
      ContactCue.tuneMaterial(this.material, this.data, this.curProfile);
    };
    this.el.sceneEl.addEventListener("environmentchanged", this.onEnvChange);
    this.curProfile = ContactCue.currentProfile();
    ContactCue.tuneMaterial(this.material, this.data, this.curProfile);

    this.layout(); // in case the board is already built (component re-init)
  },

  update: function (oldData) {
    if (Object.keys(oldData).length === 0) return; // first update: init did it
    const d = this.data;
    if (oldData.softness !== d.softness) {
      const old = this.texture;
      this.texture = ContactCue.makeTexture(d.softness);
      this.material.map = this.texture;
      this.material.needsUpdate = true;
      if (old) old.dispose();
    }
    if (oldData.radius !== d.radius) this.buildGeometry();
    if (oldData.yoffset !== d.yoffset) this.layout();
    ContactCue.tuneMaterial(this.material, this.data, this.curProfile);
  },

  buildGeometry: function () {
    if (this.geometry) this.geometry.dispose();
    const s = this.data.radius * 2; // plane spans the cue diameter
    this.geometry = new THREE.PlaneGeometry(s, s);
    this.meshes.forEach((m) => {
      m.geometry = this.geometry;
    });
  },

  ensureMeshCount: function (n) {
    while (this.meshes.length < n) {
      const m = new THREE.Mesh(this.geometry, this.material);
      m.rotation.x = -Math.PI / 2; // lie flat on the map, facing up
      this.group.add(m);
      this.meshes.push(m);
    }
    while (this.meshes.length > n) {
      this.group.remove(this.meshes.pop());
    }
  },

  // One cue on the map plane under each sphere: take each point's board-local
  // position at plane height, map it through world into THIS entity's frame
  // (the board carries the -90 yaw; this entity does not).
  layout: function () {
    const board =
      this.boardEl &&
      this.boardEl.components &&
      this.boardEl.components["map-board"];
    if (!board || !board.placements) return;

    const places = board.placements;
    const yLift = board.data.yLift;
    this.boardEl.object3D.updateWorldMatrix(true, false);
    this.el.object3D.updateWorldMatrix(true, false);

    this.ensureMeshCount(places.length);

    const v = new THREE.Vector3();
    for (let i = 0; i < places.length; i++) {
      // On the plane (+yoffset above it, against z-fighting the map texture).
      v.set(places[i].x, yLift + this.data.yoffset, places[i].z);
      this.boardEl.object3D.localToWorld(v);
      this.el.object3D.worldToLocal(v);
      this.meshes[i].position.copy(v);
    }
  },

  remove: function () {
    this.el.sceneEl.removeEventListener("environmentchanged", this.onEnvChange);
    if (this.boardEl) {
      this.boardEl.removeEventListener("zonebmapbuilt", this.onBoardBuilt);
    }
    this.el.removeObject3D("cue");
    if (this.geometry) this.geometry.dispose();
    if (this.material) this.material.dispose();
    if (this.texture) this.texture.dispose();
  },
});

// ----------------------------------------------------------------
// map-focus — click/select a sphere to reveal its artwork image full-view,
// with the SAME interaction grammar as the wall's wall-focus (js/zone-b.js):
//
//  - VR (in-world): the Zone A focus view, on the shared focus stage
//    (js/focus-stage.js): the scene dims and a panel opens at the visitor's
//    eye height, drawn over everything and following the rig — the picture
//    with its title + year beneath. Dismiss = the dimmed space. The sphere
//    itself never moves.
//  - WEB (desktop/mobile): REUSES the wall's #zoneb-focus blurred overlay —
//    the full-res picture FLIES in from the sphere's on-screen position
//    (FLIP), dismissed by clicking the backdrop or pressing Esc.
//
// Only one reveal at a time: while one is open the other spheres don't
// respond (focused guard + the dim/overlay occluding them), and the
// anim/busy guards ignore clicks mid-transition (double-click safe).
//
// Tunables: height (VR picture height at the stage's 1.8 m reference,
// default 1.1) / dur (web fly-in, ms) / aspect (the revealed picture's w:h,
// matching the wall tiles' 1.5). distance / dimRadius / dimOpacity are no longer read: the focus
// stage owns distance and dim (FocusStage.config).
// ----------------------------------------------------------------
AFRAME.registerComponent("map-focus", {
  schema: {
    distance: { type: "number", default: 1.8 },
    height: { type: "number", default: 1.1 }, // VR picture height at 1.8 m
    dimRadius: { type: "number", default: 4 },
    dimOpacity: { type: "number", default: 0.6 },
    dur: { type: "number", default: 450 }, // ms
    aspect: { type: "number", default: 1.5 }, // revealed picture w:h
  },

  init: function () {
    this.cameraEl = document.getElementById("camera");
    this.focused = null; // the hit-target entity currently revealed
    this.mode = null; // 'vr' | 'web'
    this.busy = false; // a web fly transition is running
    this.stage = null; // the open FocusStage (VR)
    this.vrUI = null; // the VR panel's parts (caption + on-top undos)

    // Web reveal reuses the wall's blurred overlay DOM (index.html).
    this.overlay = document.getElementById("zoneb-focus");
    this.imgEl = document.getElementById("zoneb-focus-img");
    this.titleEl = document.getElementById("zoneb-focus-title");
    this.yearEl = document.getElementById("zoneb-focus-year");

    // Hit targets are DOM children of this entity; one delegated listener
    // catches their bubbled clicks from every platform's raycaster.
    this.onClick = this.onClick.bind(this);
    this.el.addEventListener("click", this.onClick);
    this.onDimClick = () => {
      if (!this.vrBusy() && this.focused && this.mode === "vr") this.dismissVR();
    };

    // Web dismiss: click the blurred backdrop (empty space) or press Esc.
    if (this.overlay) {
      this.onOverlayClick = (e) => {
        if (e.target === this.overlay && this.focused && this.mode === "web" && !this.busy) {
          this.dismissWeb();
        }
      };
      this.overlay.addEventListener("click", this.onOverlayClick);
    }
    this.onKey = (e) => {
      if (e.key === "Escape" && this.focused && this.mode === "web" && !this.busy) {
        this.dismissWeb();
      }
    };
    window.addEventListener("keydown", this.onKey);
  },

  onClick: function (e) {
    if (this.vrBusy() || this.busy) return; // ignore clicks mid-transition
    const target = e.target;
    if (!target || target === this.el || !target.classList) return;
    if (!target.classList.contains("clickable")) return;
    if (this.focused) {
      // While revealed: web dismiss is handled by the overlay/Esc; the VR
      // path dismisses on any in-world click (the reveal or another sphere
      // behind the dim) — same one-at-a-time behaviour as the wall.
      if (this.mode === "vr") this.dismissVR();
      return;
    }
    if (!target.dataset.file) return; // not a map hit target
    this.open(target);
  },

  // dismiss() closes the reveal; open(target) reveals one sphere's picture
  // exactly as a click on it does. Public for the guided tour (js/tour.js).
  dismiss: function () {
    if (!this.focused) return;
    if (this.mode === "vr") this.dismissVR();
    else if (!this.busy) this.dismissWeb();
  },

  open: function (target) {
    if (this.focused || this.vrBusy() || this.busy) return;
    // A soft bell in the hall, one note per sphere (js/map-room-audio.js).
    if (window.MapRoomSound) window.MapRoomSound.chime(Number(target.dataset.index) || 0);
    if (this.el.sceneEl.is("vr-mode")) {
      this.mode = "vr";
      this.focusVR(target);
    } else {
      this.mode = "web";
      this.focusWeb(target);
    }
  },

  // The sphere's world position (centre of the reveal's fly path).
  targetWorldPos: function (target) {
    return target.object3D.getWorldPosition(new THREE.Vector3());
  },

  // ================= VR (in-world) path =================
  // The Zone A focus view, on the shared focus stage (js/focus-stage.js):
  // the scene dims and a panel opens at the visitor's real eye height, drawn
  // over everything and following the rig — the picture (the same full-size
  // file the web reveal shows, `height` m tall at the 1.8 m reference) with
  // its title + year beneath. Dismiss = point at the dimmed space and pull
  // the trigger. The sphere itself never moves.
  focusVR: function (target) {
    const FS = window.FocusStage;
    const stage = FS.open({
      onDimClick: () => this.dismissVR(),
      onClose: () => this.dismissVR(), // exit-vr / another view opening
    });
    if (!stage) {
      this.mode = null;
      return;
    }
    this.stage = stage;
    const s = stage.scale;
    const ui = FS.ui;
    const h = this.data.height; // at the reference distance
    const w = h * this.data.aspect;
    const panelW = Math.max(w, 1.1) + 0.16;

    const root = document.createElement("a-entity");
    root.setAttribute("scale", `${s} ${s} ${s}`);

    const file = target.dataset.file || "";
    const img = document.createElement("a-image");
    img.setAttribute("src", "web4map/" + encodeURIComponent(file));
    img.setAttribute("width", w);
    img.setAttribute("height", h);
    img.setAttribute("class", FS.CLICK_CLASS); // a laser no-op
    root.appendChild(img);

    const cap = ui.caption(panelW, {
      title: target.getAttribute("data-title") || "",
      year: "2026", // literal constant, matching the wall and the web reveal
    });
    const capTop = -h / 2 - 0.02;
    cap.el.setAttribute("position", `0 ${capTop - cap.height / 2} 0`);
    root.appendChild(cap.el);

    const top = h / 2 + 0.08;
    const bottom = capTop - cap.height - 0.08;
    const back = ui.backing(panelW, top, bottom);
    root.appendChild(back);
    root.appendChild(ui.catcher(panelW, top, bottom)); // panel = laser no-op

    stage.anchor.appendChild(root);
    this.vrUI = {
      cap: cap,
      restores: [
        FS.onTop(back, FS.ORDER.backing),
        FS.onTop(img, FS.ORDER.image),
        FS.onTop(cap.el, FS.ORDER.text),
      ],
    };
    this.focused = target;
    FS.refreshSoon();
  },

  // Nothing animates in the VR view any more; kept for the shared guards.
  vrBusy: function () {
    return false;
  },

  // The board's current sphereRadius (the web fly-in start size follows it).
  dataSphereRadius: function () {
    const board = this.el.components["map-board"];
    return board ? board.data.sphereRadius : 0.12;
  },

  dismissVR: function () {
    if (!this.focused) return;
    this.teardownStageVR();
    this.focused = null;
    this.mode = null;
    window.FocusStage.refreshSoon();
  },

  // Remove the panel and close the stage (dim, anchor, lasers).
  teardownStageVR: function () {
    if (this.vrUI) {
      this.vrUI.restores.reverse().forEach((r) => r());
      this.vrUI.cap.dispose();
      this.vrUI = null;
    }
    if (this.stage) {
      const st = this.stage;
      this.stage = null;
      st.close();
    }
  },

  refreshRaycasters: function () {
    window.FocusStage.refreshRaycasters();
  },

  // ================= Web (HTML overlay) path =================
  // The wall's blurred overlay, verbatim grammar: full-res picture flies in
  // (FLIP) from the sphere's on-screen position; backdrop / Esc dismisses.
  focusWeb: function (target) {
    if (!this.overlay || !this.imgEl) {
      this.mode = "vr"; // no overlay wired — in-world reveal still works
      this.focusVR(target);
      return;
    }
    this.focused = target;
    this.busy = true;
    // Freeze mouse-look so the sphere's screen rect stays valid for the
    // return fly (same as wall-focus).
    if (this.cameraEl) this.cameraEl.setAttribute("look-controls", "enabled", false);

    const rect = this.sphereScreenRect(target);
    const file = target.dataset.file || "";
    this.imgEl.src = file ? "web4map/" + encodeURIComponent(file) : "";
    showWhenLoaded(this.imgEl); // js/zone-b.js: never the last picture first
    this.titleEl.textContent = target.getAttribute("data-title") || "";
    this.yearEl.textContent = "2026"; // literal constant, matching the wall

    // Centred target size at the wall tiles' aspect, leaving room for text.
    const aspect = this.data.aspect;
    const vw = window.innerWidth, vh = window.innerHeight;
    const tH = Math.min(0.62 * vh, (0.72 * vw) / aspect);
    this.imgEl.style.width = tH * aspect + "px";
    this.imgEl.style.height = tH + "px";

    this.overlay.classList.add("visible");

    requestAnimationFrame(() => {
      const fin = this.imgEl.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (fin.left + fin.width / 2);
      const dy = rect.top + rect.height / 2 - (fin.top + fin.height / 2);
      const sc = fin.width ? rect.width / fin.width : 1;
      this.imgEl.style.transition = "none";
      this.imgEl.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`;
      void this.imgEl.offsetWidth; // force reflow so the start state applies
      this.imgEl.style.transition = "transform 0.4s ease";
      this.imgEl.style.transform = "none";
      const done = () => {
        this.imgEl.removeEventListener("transitionend", done);
        this.busy = false;
      };
      this.imgEl.addEventListener("transitionend", done);
      setTimeout(() => {
        if (this.busy) {
          this.imgEl.removeEventListener("transitionend", done);
          this.busy = false;
        }
      }, 600);
    });
  },

  dismissWeb: function () {
    const target = this.focused;
    if (!target) return;
    this.busy = true;
    const rect = this.sphereScreenRect(target);
    const fin = this.imgEl.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - (fin.left + fin.width / 2);
    const dy = rect.top + rect.height / 2 - (fin.top + fin.height / 2);
    const sc = fin.width ? rect.width / fin.width : 1;
    this.imgEl.style.transition = "transform 0.4s ease";
    this.imgEl.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`;
    this.overlay.classList.remove("visible");
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      this.imgEl.removeEventListener("transitionend", done);
      this.imgEl.style.transition = "none";
      this.imgEl.style.transform = "none";
      if (this.cameraEl) this.cameraEl.setAttribute("look-controls", "enabled", true);
      this.focused = null;
      this.mode = null;
      this.busy = false;
    };
    this.imgEl.addEventListener("transitionend", done);
    setTimeout(done, 600); // safety if transitionend doesn't fire
  },

  // The sphere's on-screen rectangle: project a camera-facing square of the
  // sphere's diameter at its world position — the start/end of the web fly.
  sphereScreenRect: function (target) {
    const sceneEl = this.el.sceneEl;
    const cam = sceneEl.camera;
    const canvas = sceneEl.canvas || (sceneEl.renderer && sceneEl.renderer.domElement);
    const w = (canvas && canvas.clientWidth) || window.innerWidth;
    const h = (canvas && canvas.clientHeight) || window.innerHeight;
    const r = this.dataSphereRadius();
    const p = this.targetWorldPos(target);
    const camQuat = cam.getWorldQuaternion(new THREE.Quaternion());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQuat);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const v = new THREE.Vector3();
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach((c) => {
      v.copy(p).addScaledVector(right, c[0] * r).addScaledVector(up, c[1] * r);
      v.project(cam);
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    });
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  },

  remove: function () {
    this.el.removeEventListener("click", this.onClick);
    window.removeEventListener("keydown", this.onKey);
    if (this.overlay && this.onOverlayClick) {
      this.overlay.removeEventListener("click", this.onOverlayClick);
    }
    if (this.overlay && this.mode === "web") {
      this.overlay.classList.remove("visible");
    }
    if (this.imgEl) {
      this.imgEl.style.transition = "none";
      this.imgEl.style.transform = "none";
    }
    this.teardownStageVR();
    if (this.cameraEl) this.cameraEl.setAttribute("look-controls", "enabled", true);
    this.focused = null;
    this.mode = null;
    this.busy = false;
  },
});
