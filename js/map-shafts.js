// ================================================================
// map-shafts — a few very faint, wide beams of light slanting down onto the
// map room's floor, as if through high cathedral windows.
//
// Each shaft is an open cone (narrow up at the "window", wide at the floor),
// all leaning the same way, as from one sun. What keeps them from looking
// like plastic cones is all in the shader:
//   - SOFT SIDES: a beam is strongest where you look straight through it and
//     fades to nothing at its silhouette (the facing ratio of the surface),
//     so there is no edge to catch the eye.
//   - NO ENDS: it fades out towards the window at the top and just above the
//     floor, so it neither starts nor stops anywhere visible.
//   - SLOW SHIMMER: faint bands drift down through it, like dust moving in
//     the light; never a flicker.
// A soft pool of the same light on the floor where each lands (optional).
//
// FIXED IN THE ROOM, unlike the motes: you can walk into and through a beam.
// They are scattered over the board in a repeatable pattern (`seed`), kept
// `margin` metres in from its edges. Sits on #zone-b-map-board, the map's own
// frame, and lays out again whenever the board rebuilds.
//
// THE GATE is the map room's visibility (as map-room-audio and map-motes):
// they fade in on arrival, out on leaving, and are not drawn outside.
//
// TUNABLES (index.html, on #zone-b-map-board), all live:
//   enabled    false = no shafts at all (the off switch)
//   count      how many                 seed     another scatter
//   intensity  how strong at most       color    the light's colour
//   tilt       degrees from vertical    azimuth  compass direction they lean
//   height     metres up to the window  topRadius / bottomRadius  metres
//   shimmer    0 still .. 1 strong      pool     floor pool, 0 = none
//   margin     metres kept in from the board's edges
//   fade       seconds to fade in / out
// ================================================================
AFRAME.registerComponent("map-shafts", {
  schema: {
    enabled: { type: "boolean", default: true },
    count: { type: "int", default: 5 },
    seed: { type: "int", default: 7 },
    intensity: { type: "number", default: 0.12 },
    color: { type: "color", default: "#fff3d6" },
    tilt: { type: "number", default: 18 },
    azimuth: { type: "number", default: 35 },
    height: { type: "number", default: 14 },
    topRadius: { type: "number", default: 0.5 },
    bottomRadius: { type: "number", default: 1.6 },
    shimmer: { type: "number", default: 0.3 },
    pool: { type: "number", default: 0.5 },
    margin: { type: "number", default: 2 },
    fade: { type: "number", default: 2.0 },
  },

  init: function () {
    this.group = null;
    this.fadeNow = 0;
    this.time = { value: 0 };
    this.fadeU = { value: 0 };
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

    const color = new THREE.Color(d.color);
    const common = {
      uTime: this.time,
      uFade: this.fadeU,
      uColor: { value: color },
      uIntensity: { value: d.intensity },
      uShimmer: { value: d.shimmer },
    };

    // ONE geometry and ONE material for every beam; another pair for the pools.
    const geo = new THREE.CylinderGeometry(d.topRadius, d.bottomRadius, d.height, 32, 24, true);
    geo.translate(0, d.height / 2, 0); // base at the origin, up to the window
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, common, { uHeight: { value: d.height } }),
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
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });

    const poolGeo = new THREE.CircleGeometry(1, 48);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, common, { uPool: { value: d.pool } }),
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = position.xz; // the unit circle
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uFade, uIntensity, uPool;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          float a = 1.0 - smoothstep(0.0, 1.0, r);
          a = a * a * uIntensity * uPool * uFade;
          if (a < 0.002) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    // The lean: the axis tilted `tilt` from vertical, towards `azimuth`.
    const t = THREE.MathUtils.degToRad(d.tilt);
    const az = THREE.MathUtils.degToRad(d.azimuth);
    const axis = new THREE.Vector3(Math.sin(t) * Math.sin(az), Math.cos(t), -Math.sin(t) * Math.cos(az));
    const lean = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);

    this.group = new THREE.Group();
    this.group.visible = false;
    const rand = this.rng(d.seed);
    const mx = Math.max(0, W / 2 - d.margin);
    const mz = Math.max(0, D / 2 - d.margin);
    for (let i = 0; i < d.count; i++) {
      const x = (rand() * 2 - 1) * mx;
      const z = cz + (rand() * 2 - 1) * mz;
      const beam = new THREE.Mesh(geo, mat);
      beam.position.set(x, y0, z);
      beam.quaternion.copy(lean);
      beam.renderOrder = 3;
      beam.frustumCulled = false;
      this.group.add(beam);
      if (d.pool > 0) {
        const pool = new THREE.Mesh(poolGeo, poolMat);
        pool.position.set(x, y0 + 0.015, z); // above the map, under the cues
        // The floor patch of a tilted beam is an ellipse, long along the lean.
        pool.scale.set(d.bottomRadius * 1.3, 1, (d.bottomRadius * 1.3) / Math.cos(t));
        pool.rotation.y = -az;
        pool.renderOrder = 1;
        this.group.add(pool);
      }
    }
    this.geos = [geo, poolGeo];
    this.mats = [mat, poolMat];
    this.el.setObject3D("shafts", this.group);
  },

  // Visible only if the entity AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  tick: function (t, dt) {
    if (!this.group) return;
    const want = this.data.enabled && this.inRoom() ? 1 : 0;
    const step = (dt || 16) / 1000 / Math.max(0.05, this.data.fade);
    this.fadeNow = want ? Math.min(1, this.fadeNow + step) : Math.max(0, this.fadeNow - step);
    this.group.visible = this.fadeNow > 0;
    if (!this.group.visible) return;
    this.fadeU.value = this.fadeNow;
    this.time.value = (t / 1000) % 3600;
  },

  dispose: function () {
    if (!this.group) return;
    this.el.removeObject3D("shafts");
    (this.geos || []).forEach((g) => g.dispose());
    (this.mats || []).forEach((m) => m.dispose());
    this.group = null;
  },

  remove: function () {
    this.el.removeEventListener("zonebmapbuilt", this.onBuilt);
    this.dispose();
  },
});
