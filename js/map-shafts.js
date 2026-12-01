// ================================================================
// map-shafts — wide, faint beams of light slanting down onto the map room's
// floor, as if through high cathedral windows, the light they shed, and the
// shadows the spheres cast in it.
//
// Each shaft is an open cone (narrow up at the "window", wide at the floor).
// What keeps them from looking like plastic cones is all in the shader:
//   - SOFT SIDES: a beam is strongest where you look straight through it and
//     fades to nothing at its silhouette (the facing ratio of the surface).
//   - NO ENDS: it fades out towards the window at the top and just above the
//     floor, so it neither starts nor stops anywhere visible.
//   - SLOW SHIMMER: faint bands drift down through it, like dust in light.
// They are SCREEN-blended (src + dst x (1 - src)): they glow against the
// dark but can never push anything past white.
//
// THE FLOOR IS LIT IN ITS OWN SHADER, so it can never blow out. The map's
// four tile materials are patched (onBeforeCompile) to work out, per pixel,
// how much of a beam falls there — inside its cone where it meets the floor,
// softly towards the edge — and to scale the map's colour by
//     mix(room dim, the light's colour, lit)        lit capped at 1
// in LINEAR colour. The light's colour is normalised to its brightest
// channel, so the brightest a spot can ever be is the map as it was before
// any dimming — however many beams overlap. `roomDim` is the brightness you
// SEE (display space: 0.2 looks like 20%); it is converted to linear here.
//
// SHADOWS. Each frame the spheres standing in a beam are projected along
// that beam's lean down to the floor; the strongest `shadows` of them (up to
// 24) go to the floor's shader as soft discs that take light away — only
// where a beam lights the floor, so a shadow lives inside the pool and
// slides as the beam wanders and sways. NOTHING POPS: every sphere-and-beam
// shadow EASES towards its strength (`shadowEase` s), so one fades in and
// out rather than appearing or vanishing, and the last few places under the
// cap fade too. `shadowStrength` how dark, `shadowSize` its radius against
// the sphere's, `shadowSoft` its edge.
//
// THE SPHERES AND THE AIR CATCH THE LIGHT. Nothing here is a real light
// (spotlights, lit materials and shadow maps would cost the Quest dearly).
// Every frame each sphere is tested against every beam the same way and its
// colour set to the room's dim plus the light it catches; the motes
// (js/map-motes.js) test themselves in their shader against the beams
// published here as window.MapLight.
//
// THEY MOVE. Each beam wanders slowly over the map on its own path (`wander`
// metres each way, ~`wanderPeriod` s a cycle) and sways: its lean (`tilt` ±
// `tiltSway`) and the direction it leans (`azimuth` + its own offset within
// `azimuthSpread`, ± `azimuthSway`) drift on their own slow rhythms (~
// `swayPeriod` s), all out of step. Kept `margin` metres inside the board.
// Their starting scatter is repeatable (`seed`). Sits on #zone-b-map-board,
// the map's own frame, and lays out again whenever the board rebuilds.
//
// THE GATE is the map room's visibility (as map-room-audio and map-motes):
// fade in on arrival, out on leaving, nothing drawn outside. Switched off,
// the map and the spheres are exactly as they were.
//
// TUNABLES (index.html, on #zone-b-map-board), all live:
//   enabled    false = no shafts, no dimming (the off switch)
//   count      how many (up to 8)       seed     another scatter
//   intensity  the beams in the air     color    the light's colour
//   roomDim    the map's brightness you see between the beams (1 = none)
//   pool       how strongly a beam lights the floor: 1 = back to the map's
//              full brightness at its centre (never brighter), 0 = not at all
//   sphereLight  how much a lit sphere brightens (0 = spheres ignore beams)
//   shadows    how many sphere shadows at once (0 = none, up to 16)
//   shadowStrength / shadowSize / shadowSoft   how dark / how big / how soft
//   tilt / tiltSway        degrees from vertical, and its swing
//   azimuth / azimuthSpread / azimuthSway   lean direction, per-beam spread, swing
//   swayPeriod  seconds, roughly, per swing
//   wander / wanderPeriod  metres each way / seconds per drift cycle
//   height     metres up to the window  topRadius / bottomRadius  metres
//   shimmer    0 still .. 1 strong      margin   metres inside the board
//   fade       seconds to fade in / out
// ================================================================
AFRAME.registerComponent("map-shafts", {
  schema: {
    enabled: { type: "boolean", default: true },
    count: { type: "int", default: 5 },
    seed: { type: "int", default: 7 },
    intensity: { type: "number", default: 0.12 },
    color: { type: "color", default: "#fff3d6" },
    roomDim: { type: "number", default: 0.2 },
    pool: { type: "number", default: 1.0 },
    sphereLight: { type: "number", default: 1.0 },
    shadows: { type: "int", default: 24 },
    shadowStrength: { type: "number", default: 0.8 },
    shadowSize: { type: "number", default: 1.1 },
    shadowSoft: { type: "number", default: 0.6 },
    shadowEase: { type: "number", default: 0.5 },
    tilt: { type: "number", default: 18 },
    tiltSway: { type: "number", default: 10 },
    azimuth: { type: "number", default: 35 },
    azimuthSpread: { type: "number", default: 20 },
    azimuthSway: { type: "number", default: 25 },
    swayPeriod: { type: "number", default: 60 },
    wander: { type: "number", default: 4 },
    wanderPeriod: { type: "number", default: 80 },
    height: { type: "number", default: 14 },
    topRadius: { type: "number", default: 0.8 },
    bottomRadius: { type: "number", default: 2.6 },
    shimmer: { type: "number", default: 0.3 },
    margin: { type: "number", default: 2 },
    fade: { type: "number", default: 2.0 },
  },

  MAX: 8, // beams the floor's and the motes' shaders test against
  MAX_SHADOWS: 24, // shadow discs the floor's shader takes

  init: function () {
    this.group = null;
    this.beams = [];
    this.fadeNow = 0;
    this.time = { value: 0 };
    this.fadeU = { value: 0 };
    this._up = new THREE.Vector3(0, 1, 0);
    this._q = new THREE.Quaternion();
    this._w = new THREE.Vector3();
    this.color = new THREE.Color(this.data.color);
    this.cand = []; // shadow candidates, reused
    this.shade = new Map(); // sphere*16+beam -> { m, b, v, target } eased
    this._dt = 16;
    // The floor's lighting uniforms, shared by all four tile materials.
    const vecs = (n, y) => Array.from({ length: n }, () => new THREE.Vector3(0, y, 0));
    this.floorU = {
      uMapAmb: { value: 1 },
      uMapPool: { value: 1 },
      uMapBeams: { value: 0 },
      uMapBase: { value: vecs(this.MAX, 0) },
      uMapAxis: { value: vecs(this.MAX, 1) },
      uMapR0: { value: 1 },
      uMapR1: { value: 1 },
      uMapH: { value: 1 },
      uMapLight: { value: new THREE.Color(1, 1, 1) },
      uMapShadows: { value: 0 },
      uMapShadow: { value: Array.from({ length: this.MAX_SHADOWS }, () => new THREE.Vector4()) },
      uMapShadowSoft: { value: 0.6 },
    };
    this.onBuilt = () => this.layout();
    this.el.addEventListener("zonebmapbuilt", this.onBuilt);
  },

  update: function () {
    this.layout();
  },

  // A small seeded random, so the same seed gives the same scatter.
  rng: function (seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return function () {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return ((s >>> 0) % 100000) / 100000;
    };
  },

  layout: function () {
    this.dispose();
    const board = this.el.components["map-board"];
    if (!board || !board.width || !board.depth) return; // zonebmapbuilt will call again
    const d = this.data;
    const W = board.width;
    const D = board.depth;
    const cz = -(board.data.gapBehindWall + D / 2);
    const y0 = board.data.yLift;

    this.color = new THREE.Color(d.color);
    // The floor's light: the colour, normalised so its brightest channel is 1.
    const c = this.color;
    this.floorU.uMapLight.value.copy(c).multiplyScalar(1 / Math.max(0.001, c.r, c.g, c.b));
    this.floorU.uMapShadowSoft.value = d.shadowSoft;

    // ONE geometry and ONE material for every beam.
    const geo = new THREE.CylinderGeometry(d.topRadius, d.bottomRadius, d.height, 32, 24, true);
    geo.translate(0, d.height / 2, 0); // base at the origin, up to the window
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.time,
        uFade: this.fadeU,
        uColor: { value: this.color },
        uIntensity: { value: d.intensity },
        uShimmer: { value: d.shimmer },
        uHeight: { value: d.height },
      },
      vertexShader: `
        uniform float uHeight;
        varying float vY;
        varying float vFacing;
        varying float vAngle;
        void main() {
          vY = position.y / uHeight; // 0 at the floor .. 1 at the window
          vAngle = atan(position.z, position.x);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal);
          vFacing = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime, uFade, uIntensity, uShimmer;
        uniform vec3 uColor;
        varying float vY;
        varying float vFacing;
        varying float vAngle;
        void main() {
          float sides = pow(vFacing, 2.0);
          float ends = smoothstep(0.0, 0.12, vY) * (1.0 - smoothstep(0.55, 1.0, vY));
          float bands = 0.5 + 0.5 * sin(vY * 9.0 + uTime * 0.35 + vAngle * 2.0)
                      * sin(vY * 4.0 - uTime * 0.2 + vAngle);
          float shimmer = 1.0 - uShimmer * bands;
          float a = uIntensity * uFade * sides * ends * shimmer;
          if (a < 0.002) discard;
          gl_FragColor = vec4(uColor * a, 1.0); // screen-blended: see header
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // SCREEN: src + dst x (1 - src) — never past white.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcColorFactor,
    });

    this.group = new THREE.Group();
    this.group.visible = false;
    const rand = this.rng(d.seed);
    const mx = Math.max(0, W / 2 - d.margin);
    const mz = Math.max(0, D / 2 - d.margin);
    this.bounds = { x0: -mx, x1: mx, z0: cz - mz, z1: cz + mz };
    this.beams = [];
    const n = Math.min(this.MAX, Math.max(0, d.count));
    for (let i = 0; i < n; i++) {
      // Its own start, and its own out-of-step rates and phases.
      const b = {
        x: (rand() * 2 - 1) * mx,
        z: cz + (rand() * 2 - 1) * mz,
        fx: 0.7 + rand() * 0.6, fz: 0.7 + rand() * 0.6,
        px: rand() * Math.PI * 2, pz: rand() * Math.PI * 2,
        ft: 0.7 + rand() * 0.6, pt: rand() * Math.PI * 2,
        fa: 0.7 + rand() * 0.6, pa: rand() * Math.PI * 2,
        azOff: (rand() * 2 - 1) * d.azimuthSpread,
        axis: new THREE.Vector3(0, 1, 0), // current, in the board's frame
      };
      b.beam = new THREE.Mesh(geo, mat);
      b.beam.position.set(b.x, y0, b.z);
      b.beam.renderOrder = 3;
      b.beam.frustumCulled = false;
      this.group.add(b.beam);
      this.beams.push(b);
    }
    this.geos = [geo];
    this.mats = [mat];
    this.el.setObject3D("shafts", this.group);
    this.move(0);
  },

  // Each beam's place and lean at `secs`.
  move: function (secs) {
    const d = this.data;
    const B = this.bounds;
    const ww = (2 * Math.PI) / Math.max(1, d.wanderPeriod);
    const ws = (2 * Math.PI) / Math.max(1, d.swayPeriod);
    this.beams.forEach((b) => {
      const x = Math.min(B.x1, Math.max(B.x0, b.x + d.wander * Math.sin(secs * ww * b.fx + b.px)));
      const z = Math.min(B.z1, Math.max(B.z0, b.z + d.wander * Math.sin(secs * ww * b.fz + b.pz)));
      const tilt = THREE.MathUtils.degToRad(d.tilt + d.tiltSway * Math.sin(secs * ws * b.ft + b.pt));
      const az = THREE.MathUtils.degToRad(d.azimuth + b.azOff + d.azimuthSway * Math.sin(secs * ws * b.fa + b.pa));
      b.axis.set(Math.sin(tilt) * Math.sin(az), Math.cos(tilt), -Math.sin(tilt) * Math.cos(az));
      b.beam.position.x = x;
      b.beam.position.z = z;
      b.beam.quaternion.setFromUnitVectors(this._up, b.axis);
    });
  },

  // How much of beam `b` falls at P (board frame): 1 inside, softly to 0 at
  // its edge.
  beamAt: function (b, P) {
    const d = this.data;
    const dx = P.x - b.beam.position.x;
    const dy = P.y - b.beam.position.y;
    const dz = P.z - b.beam.position.z;
    const s = dx * b.axis.x + dy * b.axis.y + dz * b.axis.z;
    if (s < 0 || s > d.height) return 0;
    const r = d.bottomRadius + (d.topRadius - d.bottomRadius) * (s / d.height);
    const px = dx - s * b.axis.x;
    const py = dy - s * b.axis.y;
    const pz = dz - s * b.axis.z;
    const perp = Math.sqrt(px * px + py * py + pz * pz);
    return 1 - THREE.MathUtils.smoothstep(perp, 0.35 * r, r);
  },

  // Visible only if the entity AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  tick: function (t, dt) {
    this.patchFloor();
    if (!this.group) return;
    const d = this.data;
    const want = d.enabled && this.inRoom() ? 1 : 0;
    this._dt = dt || 16;
    const step = this._dt / 1000 / Math.max(0.05, d.fade);
    this.fadeNow = want ? Math.min(1, this.fadeNow + step) : Math.max(0, this.fadeNow - step);
    this.group.visible = this.fadeNow > 0;
    // The dim you see (display space), and the same in linear for the shaders.
    const shown = 1 - (1 - d.roomDim) * this.fadeNow;
    const amb = Math.pow(Math.max(0, shown), 2.2);
    this.floorU.uMapAmb.value = amb;
    if (!this.group.visible) {
      this.lightSpheres(1, 0);
      this.publish(0);
      return;
    }
    this.fadeU.value = this.fadeNow;
    const secs = (t / 1000) % 3600;
    this.time.value = secs;
    this.move(secs);
    this.publish(this.fadeNow);
    this.lightSpheres(amb, this.fadeNow);
  },

  // THE FLOOR: patch each tile material once, so its shader lights itself
  // from the uniforms above. Harmless when the shafts are off (amb 1, no
  // beams: the map exactly as it was). Re-checked each frame because the
  // board rebuilds its tiles, and a tile's mesh appears a little after it.
  patchFloor: function () {
    const board = this.el.components["map-board"];
    if (!board || !board.planeEls) return;
    const U = this.floorU;
    board.planeEls.forEach((pl) => {
      const mesh = pl.getObject3D("mesh");
      const m = mesh && mesh.material;
      if (!m || m.userData.mapLit) return;
      m.userData.mapLit = true;
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, U);
        shader.vertexShader =
          "varying vec3 vMapW;\n" +
          shader.vertexShader.replace(
            "#include <project_vertex>",
            "#include <project_vertex>\n  vMapW = (modelMatrix * vec4(transformed, 1.0)).xyz;"
          );
        shader.fragmentShader =
          [
            "uniform float uMapAmb, uMapPool, uMapBeams, uMapR0, uMapR1, uMapH;",
            "uniform vec3 uMapBase[8];",
            "uniform vec3 uMapAxis[8];",
            "uniform vec3 uMapLight;",
            "uniform float uMapShadows, uMapShadowSoft;",
            "uniform vec4 uMapShadow[24];",
            "varying vec3 vMapW;",
          ].join("\n") +
          "\n" +
          shader.fragmentShader.replace(
            "#include <map_fragment>",
            [
              "#include <map_fragment>",
              "  float mapLit = 0.0;",
              "  for (int i = 0; i < 8; i++) {",
              "    if (float(i) >= uMapBeams) break;",
              "    vec3 dd = vMapW - uMapBase[i];",
              "    float s = dot(dd, uMapAxis[i]);",
              "    float rad = mix(uMapR0, uMapR1, clamp(s / uMapH, 0.0, 1.0));",
              "    float perp = length(dd - s * uMapAxis[i]);",
              "    mapLit += 1.0 - smoothstep(0.35 * rad, rad, perp);",
              "  }",
              "  mapLit = min(1.0, mapLit * uMapPool);",
              // Shadows: soft discs (x, z, radius, strength) taking light away.
              "  for (int j = 0; j < 24; j++) {",
              "    if (float(j) >= uMapShadows) break;",
              "    vec4 sh = uMapShadow[j];",
              "    float dist = length(vMapW.xz - sh.xy);",
              "    float inside = 1.0 - smoothstep(sh.z * (1.0 - uMapShadowSoft), sh.z, dist);",
              "    mapLit *= 1.0 - sh.w * inside;",
              "  }",
              "  diffuseColor.rgb *= mix(vec3(uMapAmb), uMapLight, mapLit);",
            ].join("\n")
          );
      };
      m.customProgramCacheKey = () => "map-shafts-floor";
      m.needsUpdate = true;
    });
  },

  // THE SPHERES: the room's dim plus the light each catches (linear
  // colour), and — for the floor — the shadows of the most brightly lit.
  lightSpheres: function (amb, fade) {
    const board = this.el.components["map-board"];
    const g = board && board.sphereGroup;
    const U = this.floorU;
    U.uMapShadows.value = 0;
    if (!g || !board.placements) return;
    const d = this.data;
    const n = board.placements.length;
    const k = d.sphereLight;
    const live = fade > 0;
    // Every shadow's TARGET this frame starts at 0; lit pairs raise theirs.
    this.shade.forEach((s) => (s.target = 0));
    for (let i = 0; i < n; i++) {
      const m = g.children[i];
      const base = m && m.userData.base;
      if (!base) continue;
      let L = 0;
      if (live) {
        for (let j = 0; j < this.beams.length; j++) {
          const l = this.beamAt(this.beams[j], m.position);
          if (l <= 0) continue;
          L += l;
          if (d.shadows > 0) {
            const key = i * 16 + j;
            let s = this.shade.get(key);
            if (!s) this.shade.set(key, (s = { m: m, b: this.beams[j], v: 0, target: 0 }));
            s.target = l * fade;
          }
        }
      }
      L = Math.min(1, L * fade * k);
      const breath = m.userData.breath || 1;
      m.material.color.copy(base).multiplyScalar((amb + (1 - amb) * L) * breath);
    }

    // EASE every shadow towards its target; drop the ones faded to nothing.
    const cand = this.cand;
    cand.length = 0;
    const kk = Math.min(1, this._dt / 1000 / Math.max(0.05, d.shadowEase));
    this.shade.forEach((s, key) => {
      s.v += (s.target - s.v) * kk;
      if (s.v < 0.005 && s.target === 0) this.shade.delete(key);
      else cand.push(s);
    });
    if (!cand.length) return;

    // The shadows: the strongest, cast along their beam's lean down to the
    // floor, in world space; the last few places under the cap fade out.
    cand.sort((a, b) => b.v - a.v);
    const count = Math.min(cand.length, d.shadows, this.MAX_SHADOWS);
    const tail = 4;
    const floorY = this.el.object3D.getWorldPosition(this._w).y + board.data.yLift;
    this.el.object3D.getWorldQuaternion(this._q);
    const radius = board.data.sphereRadius * d.shadowSize;
    const ax = this._axW || (this._axW = new THREE.Vector3());
    for (let i = 0; i < count; i++) {
      const c = cand[i];
      c.m.getWorldPosition(this._w);
      ax.copy(c.b.axis).applyQuaternion(this._q);
      const drop = (this._w.y - floorY) / Math.max(0.2, ax.y);
      U.uMapShadow.value[i].set(
        this._w.x - ax.x * drop,
        this._w.z - ax.z * drop,
        radius,
        d.shadowStrength * c.v * Math.min(1, (count - i) / tail)
      );
    }
    U.uMapShadows.value = count;
  },

  // THE BEAMS IN WORLD SPACE, for the floor's shader and for the motes
  // (window.MapLight).
  publish: function (fade) {
    const M = window.MapLight || (window.MapLight = {
      count: 0,
      base: Array.from({ length: this.MAX }, () => new THREE.Vector3()),
      axis: Array.from({ length: this.MAX }, () => new THREE.Vector3(0, 1, 0)),
      r0: 0, r1: 0, h: 1, fade: 0, color: new THREE.Color(),
    });
    const U = this.floorU;
    M.fade = fade;
    M.count = fade > 0 ? this.beams.length : 0;
    U.uMapBeams.value = M.count;
    if (!M.count) return;
    const d = this.data;
    M.r0 = d.bottomRadius;
    M.r1 = d.topRadius;
    M.h = d.height;
    M.color.copy(this.color);
    U.uMapR0.value = d.bottomRadius;
    U.uMapR1.value = d.topRadius;
    U.uMapH.value = d.height;
    U.uMapPool.value = d.pool * fade;
    this.el.object3D.getWorldQuaternion(this._q);
    this.beams.forEach((b, i) => {
      b.beam.getWorldPosition(M.base[i]);
      M.axis[i].copy(b.axis).applyQuaternion(this._q);
      U.uMapBase.value[i].copy(M.base[i]);
      U.uMapAxis.value[i].copy(M.axis[i]);
    });
  },

  dispose: function () {
    if (this.shade) this.shade.clear(); // they point at the old beams
    this.floorU.uMapAmb.value = 1;
    this.lightSpheres(1, 0);
    this.publish(0);
    if (!this.group) return;
    this.el.removeObject3D("shafts");
    (this.geos || []).forEach((g) => g.dispose());
    (this.mats || []).forEach((m) => m.dispose());
    this.group = null;
    this.beams = [];
  },

  remove: function () {
    this.el.removeEventListener("zonebmapbuilt", this.onBuilt);
    this.dispose();
  },
});
