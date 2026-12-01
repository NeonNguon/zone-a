// ================================================================
// end-terminal — the foyer's "End" terminal appears only once the visitor
// has been to all three works, guided tour or not.
//
// Sits on #end-terminal (a teleport-terminal with the label "End"). Until
// then the whole terminal is hidden, and its hit box loses the `clickable`
// class (a raycaster does not skip invisible meshes). Four times a second it
// notes where the visitor is:
//   Zone A  inside the apartment building: the corridor is shown
//   Zone B  out on the park's square (east of the hallway's open end,
//           parkX), or on the floor map: the map is shown
//   Zone C  inside the cinema: the floorplan's zoneC room
// Once all three are ticked it shows, and stops checking — and every
// guide's arrows are dismissed, so none are left on the floor from then on
// (except arrows leading TO this terminal: the cinema guide's last line).
//
// A click emits `exhibitionend` on the scene: the hook for the end
// sequence to come.
//
//   el.components["end-terminal"].visited   { a, b, c }
//   el.components["end-terminal"].unlocked  shown yet
//   el.components["end-terminal"].unlock()  show it now (testing)
// The scene also gets `endterminalshown` when it appears.
// ================================================================
AFRAME.registerComponent("end-terminal", {
  schema: {
    parkX: { type: "number", default: 10.2 }, // the square starts east of this x
  },

  init: function () {
    this.visited = { a: false, b: false, c: false };
    this.unlocked = false;
    this.hidden = [];
    this.next = 0;
    this._cam = new THREE.Vector3();
    this.el.object3D.visible = false;

    // The terminal's hit box is built in its own init: take its clickable
    // class away once everything has loaded.
    this.onLoaded = () => this.hideClicks();
    if (this.el.sceneEl.hasLoaded) setTimeout(this.onLoaded, 0);
    else this.el.sceneEl.addEventListener("loaded", this.onLoaded, { once: true });

    this.onClick = () => {
      if (this.unlocked) this.el.sceneEl.emit("exhibitionend", null, false);
    };
    this.el.addEventListener("click", this.onClick);
  },

  hideClicks: function () {
    if (this.unlocked) return;
    const list = this.el.querySelectorAll(".clickable");
    for (let i = 0; i < list.length; i++) {
      list[i].classList.remove("clickable");
      this.hidden.push(list[i]);
    }
  },

  unlock: function () {
    if (this.unlocked) return;
    this.unlocked = true;
    this.el.object3D.visible = true;
    this.hidden.forEach((el) => el.classList.add("clickable"));
    this.hidden = [];
    // The raycasters cache their object lists.
    this.el.sceneEl.querySelectorAll("[raycaster]").forEach((r) => {
      const rc = r.components && r.components.raycaster;
      if (rc) rc.refreshObjects();
    });
    // The guides' arrows have done their job: none stay on any floor once
    // the way out is open (their own dismiss, so they stay gone).
    document.querySelectorAll("[guide-arrows]").forEach((a) => {
      const c = a.components && a.components["guide-arrows"];
      if (c && c.data.to !== this.el) c.dismiss(); // not the ones TO here
    });
    this.el.sceneEl.emit("endterminalshown", null, false);
  },

  shown: function (id, name) {
    const el = document.getElementById(id);
    const c = el && el.components && el.components[name];
    return !!(c && c.data.shown);
  },

  zoneC: function () {
    if (this._zc) return this._zc;
    const fp = document.getElementById("floorplan");
    const attr = fp && fp.getAttribute("floorplan");
    const r = attr && attr.rooms && attr.rooms.zoneC;
    if (r) this._zc = { x0: r.cx - r.w / 2, x1: r.cx + r.w / 2, z0: r.cz - r.d / 2, z1: r.cz + r.d / 2 };
    return this._zc;
  },

  tick: function (t) {
    if (this.unlocked || t < this.next) return;
    this.next = t + 250;
    const cam = this.el.sceneEl.camera;
    if (!cam) return;
    cam.getWorldPosition(this._cam);
    const p = this._cam;
    const v = this.visited;
    const inCorridor = this.shown("zone-a-corridor", "corridor-root");
    const onMap = this.shown("zone-b-map", "zone-b-map-root");
    if (inCorridor) v.a = true;
    if (onMap) v.b = true;
    if (!inCorridor && !onMap) {
      // In the main space (the sub-spaces sit 400 m out on z).
      if (p.x > this.data.parkX && Math.abs(p.z) < 100) v.b = true;
      const c = this.zoneC();
      if (c && p.x >= c.x0 && p.x <= c.x1 && p.z >= c.z0 && p.z <= c.z1) v.c = true;
    }
    if (v.a && v.b && v.c) this.unlock();
  },

  remove: function () {
    this.el.removeEventListener("click", this.onClick);
    this.el.sceneEl.removeEventListener("loaded", this.onLoaded);
  },
});
