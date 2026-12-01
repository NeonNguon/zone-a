// ================================================================
// map-hall — the dark hall around the map room: a vast closed dome that
// hides the rest of the exhibition (and the city's skyline) from the map,
// so the room is a world of its own.
//
// One inside-out sphere centred on the map, `radius` metres round — well
// clear of the board's corners and its terminals — drawn opaque, so nothing
// beyond it shows. Its colour runs from near-black at the floor (`floor`),
// through a faint glow at the horizon (`horizon`, a thin band at eye level,
// as if the far walls caught a little light), up to a slightly lighter dark
// overhead (`vault`). Unlit and cheap: one draw call.
//
// It is a child of the map's board (#zone-b-map-board), so it exists only
// with the map room: hidden when the room is, nothing to gate. Built when the
// board is (it needs the board's size for its centre).
//
// TUNABLES (index.html, on #zone-b-map-board), all live:
//   enabled  false = no hall (the exhibition shows in the distance again)
//   radius   metres from the map's centre
//   floor / horizon / vault   its colours, low to high
//   horizonWidth   how wide the glow band is (0..1 of the sky's height)
// ================================================================
AFRAME.registerComponent("map-hall", {
  schema: {
    enabled: { type: "boolean", default: true },
    radius: { type: "number", default: 45 },
    floor: { type: "color", default: "#060605" },
    horizon: { type: "color", default: "#26221d" },
    vault: { type: "color", default: "#13110f" },
    horizonWidth: { type: "number", default: 0.12 },
  },

  init: function () {
    this.mesh = null;
    this.onBuilt = () => this.build();
    this.el.addEventListener("zonebmapbuilt", this.onBuilt);
  },

  update: function () {
    this.build();
  },

  build: function () {
    this.dispose();
    const d = this.data;
    if (!d.enabled) return;
    const board = this.el.components["map-board"];
    if (!board || !board.depth) return; // zonebmapbuilt will call again
    const cz = -(board.data.gapBehindWall + board.depth / 2);

    const geo = new THREE.SphereGeometry(d.radius, 48, 24);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uFloor: { value: new THREE.Color(d.floor) },
        uHorizon: { value: new THREE.Color(d.horizon) },
        uVault: { value: new THREE.Color(d.vault) },
        uBand: { value: Math.max(0.01, d.horizonWidth) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position); // centred on the map, eye-height-ish
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uFloor, uHorizon, uVault;
        uniform float uBand;
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 c = mix(uFloor, uVault, smoothstep(-0.25, 0.6, y));
          c = mix(c, uHorizon, exp(-abs(y - 0.03) / uBand));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: true,
    });
    // ShaderMaterial colours are not converted: the hex values above are
    // what reaches the screen, so the uniforms take the display values.
    mat.uniforms.uFloor.value.convertLinearToSRGB();
    mat.uniforms.uHorizon.value.convertLinearToSRGB();
    mat.uniforms.uVault.value.convertLinearToSRGB();

    this.mesh = new THREE.Mesh(geo, mat);
    // Centred on the map, raised to about eye height so the horizon band
    // sits where the eye expects the far walls to meet the floor.
    this.mesh.position.set(0, 1.6, cz);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
    this.el.setObject3D("hall", this.mesh);
  },

  dispose: function () {
    if (!this.mesh) return;
    this.el.removeObject3D("hall");
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh = null;
  },

  remove: function () {
    this.el.removeEventListener("zonebmapbuilt", this.onBuilt);
    this.dispose();
  },
});
