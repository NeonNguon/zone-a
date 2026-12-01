// ================================================================
// osm-pbf.js — pull the Zone B map's features out of an OpenStreetMap .pbf
// extract (e.g. Geofabrik's Vietnam file), for tools/bake-osm-map.js.
//
//   extract(pbfFile, bbox, opts) -> { elements: [...] }
//
// The result has the SAME shape as an Overpass API `out geom` response
// (ways and relation members carry their own `geometry`), so the bake feeds
// it straight to osmtogeojson either way.
//
// The .pbf format (OSM's protocol-buffer file) is decoded with the `pbf`
// package and zlib; the file is read up to three times:
//   1. nodes inside the bbox (+ margin) are kept (sorted typed arrays); the
//      wanted ways that touch the bbox, and every wanted multipolygon
//      relation (water, parks), are kept; place nodes for labels too.
//   2. member ways of the relations that reach into the bbox but lie (partly)
//      outside it — a river's outline runs far beyond the map, and its
//      polygon must still close.
//   3. the coordinates those ways (and the touching polygon ways) still lack.
// Streets that leave the bbox + margin are cut where their nodes run out.
// ================================================================
"use strict";

const fs = require("fs");
const zlib = require("zlib");
const Pbf = require("pbf");

// ---- the wanted features (the same classes the bake draws) ----
const ROAD = /^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|living_street|unclassified|pedestrian)$/;
const wantLine = (t) =>
  (t.highway && (ROAD.test(t.highway) || (t.highway === "service" && t.service === "alley"))) ||
  /^(river|canal)$/.test(t.waterway || "") ||
  t.aeroway === "runway";
const wantArea = (t) => t.natural === "water" || t.waterway === "riverbank" || t.leisure === "park";
const wantRel = (t) => (t.type === "multipolygon" || !t.type) && wantArea(t);
const PLACE = /^(city|suburb|quarter|city_district|town)$/;

// ---- the file: blob by blob ----
function eachBlock(buf, onData) {
  let off = 0;
  while (off < buf.length) {
    const hlen = buf.readUInt32BE(off);
    off += 4;
    const header = new Pbf(buf.subarray(off, off + hlen)).readFields(
      (tag, h, p) => {
        if (tag === 1) h.type = p.readString();
        else if (tag === 3) h.size = p.readVarint();
      },
      { type: "", size: 0 }
    );
    off += hlen;
    const blobBuf = buf.subarray(off, off + header.size);
    off += header.size;
    if (header.type !== "OSMData") continue;
    const blob = new Pbf(blobBuf).readFields(
      (tag, b, p) => {
        if (tag === 1) b.raw = p.readBytes();
        else if (tag === 3) b.zlib = p.readBytes();
      },
      {}
    );
    onData(blob.zlib ? zlib.inflateSync(blob.zlib) : blob.raw);
  }
}

// One PrimitiveBlock: its strings and coordinate frame, then each group.
function eachGroup(data, want, h) {
  const b = { strings: [], groups: [], gran: 100, latOff: 0, lonOff: 0 };
  new Pbf(data).readFields((tag, o, p) => {
    if (tag === 1) p.readMessage((t, arr, pp) => t === 1 && arr.push(pp.readString()), o.strings);
    else if (tag === 2) {
      const len = p.readVarint();
      o.groups.push([p.pos, p.pos + len]);
      p.pos += len;
    } else if (tag === 17) o.gran = p.readVarint();
    else if (tag === 19) o.latOff = p.readVarint(true);
    else if (tag === 20) o.lonOff = p.readVarint(true);
  }, b);
  const s = b.strings;
  const lat = (v) => (b.latOff + b.gran * v) * 1e-9;
  const lon = (v) => (b.lonOff + b.gran * v) * 1e-9;
  const tags = (keys, vals) => {
    const t = {};
    for (let i = 0; i < keys.length; i++) t[s[keys[i]]] = s[vals[i]];
    return t;
  };
  b.groups.forEach(([from, to]) => {
    new Pbf(data.subarray(from, to)).readFields((tag, _o, p) => {
      if (tag === 2 && want.nodes) {
        const d = p.readMessage(
          (t, dd, pp) => {
            if (t === 1) pp.readPackedSVarint(dd.ids);
            else if (t === 8) pp.readPackedSVarint(dd.lats);
            else if (t === 9) pp.readPackedSVarint(dd.lons);
            else if (t === 10) pp.readPackedVarint(dd.kv);
          },
          { ids: [], lats: [], lons: [], kv: [] }
        );
        let id = 0, la = 0, lo = 0, k = 0;
        for (let i = 0; i < d.ids.length; i++) {
          id += d.ids[i];
          la += d.lats[i];
          lo += d.lons[i];
          let t = null;
          if (d.kv.length) {
            while (d.kv[k] !== 0) {
              if (h.nodeTags) (t || (t = {}))[s[d.kv[k]]] = s[d.kv[k + 1]];
              k += 2;
            }
            k++;
          }
          h.node(id, lat(la), lon(lo), t);
        }
      } else if (tag === 3 && want.ways) {
        const w = p.readMessage(
          (t, ww, pp) => {
            if (t === 1) ww.id = pp.readVarint(true);
            else if (t === 2) pp.readPackedVarint(ww.keys);
            else if (t === 3) pp.readPackedVarint(ww.vals);
            else if (t === 8) pp.readPackedSVarint(ww.refs);
          },
          { id: 0, keys: [], vals: [], refs: [] }
        );
        for (let i = 1; i < w.refs.length; i++) w.refs[i] += w.refs[i - 1];
        h.way(w.id, tags(w.keys, w.vals), w.refs);
      } else if (tag === 4 && want.relations) {
        const r = p.readMessage(
          (t, rr, pp) => {
            if (t === 1) rr.id = pp.readVarint(true);
            else if (t === 2) pp.readPackedVarint(rr.keys);
            else if (t === 3) pp.readPackedVarint(rr.vals);
            else if (t === 8) pp.readPackedVarint(rr.roles);
            else if (t === 9) pp.readPackedSVarint(rr.mem);
            else if (t === 10) pp.readPackedVarint(rr.types);
          },
          { id: 0, keys: [], vals: [], roles: [], mem: [], types: [] }
        );
        let ref = 0;
        const members = r.mem.map((m, i) => {
          ref += m;
          return { type: ["node", "way", "relation"][r.types[i]], ref: ref, role: s[r.roles[i]] };
        });
        h.relation(r.id, tags(r.keys, r.vals), members);
      }
    });
  });
}

// ---- nodes inside the area: sorted typed arrays, binary-searched ----
function NodeStore() {
  let cap = 1 << 20;
  let n = 0;
  let ids = new Float64Array(cap);
  let lats = new Float64Array(cap);
  let lons = new Float64Array(cap);
  let sorted = true;
  return {
    add(id, la, lo) {
      if (n === cap) {
        cap *= 2;
        const grow = (a) => {
          const b = new Float64Array(cap);
          b.set(a);
          return b;
        };
        ids = grow(ids);
        lats = grow(lats);
        lons = grow(lons);
      }
      if (n && id < ids[n - 1]) sorted = false;
      ids[n] = id;
      lats[n] = la;
      lons[n] = lo;
      n++;
    },
    finish() {
      if (sorted) return;
      const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => ids[a] - ids[b]);
      const pick = (a) => Float64Array.from(order, (i) => a[i]);
      ids = pick(ids);
      lats = pick(lats);
      lons = pick(lons);
      sorted = true;
    },
    get(id) {
      let lo = 0;
      let hi = n - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const v = ids[mid];
        if (v === id) return [lats[mid], lons[mid]];
        if (v < id) lo = mid + 1;
        else hi = mid - 1;
      }
      return null;
    },
    get size() {
      return n;
    },
  };
}

function extract(file, bbox, opts) {
  opts = opts || {};
  const margin = opts.marginDeg != null ? opts.marginDeg : 0.02;
  const log = opts.log || (() => {});
  const inside = (la, lo, mg) =>
    la >= bbox.south - mg && la <= bbox.north + mg && lo >= bbox.west - mg && lo <= bbox.east + mg;

  log(`reading ${file}...`);
  const buf = fs.readFileSync(file);

  // ---- pass 1 ----
  const store = NodeStore();
  const places = [];
  const ways = new Map(); // id -> { tags, refs }
  const rels = []; // every wanted relation (anywhere)
  const touched = new Set(); // ids of all ways with a node in the area
  let storeReady = false;
  eachBlock(buf, (data) =>
    eachGroup(data, { nodes: true, ways: true, relations: true }, {
      nodeTags: true,
      node(id, la, lo, t) {
        if (!inside(la, lo, margin)) return;
        store.add(id, la, lo);
        if (t && t.name && PLACE.test(t.place || "") && inside(la, lo, 0)) {
          places.push({ type: "node", id: id, lat: la, lon: lo, tags: t });
        }
      },
      way(id, t, refs) {
        // Nodes come before ways in a .pbf, so the store is complete by the
        // first way: make it searchable then.
        if (!storeReady) {
          store.finish();
          storeReady = true;
        }
        if (!refs.some((r) => store.get(r))) return;
        // EVERY way touching the area is noted, tagged or not: the outlines
        // of a multipolygon (the big rivers) usually carry no tags of their
        // own — the relation does — so they would fail the filters below,
        // and the relation would look as if it never reached the area.
        touched.add(id);
        if (wantLine(t) || wantArea(t)) ways.set(id, { tags: t, refs: refs });
      },
      relation(id, t, members) {
        if (wantRel(t)) rels.push({ id: id, tags: t, members: members });
      },
    })
  );
  store.finish();
  log(`pass 1: ${store.size} nodes in the area, ${ways.size} ways touching it, ${rels.length} candidate relations`);

  // ---- pass 2: member ways of relations that reach into the area ----
  const active = rels.filter((r) => r.members.some((m) => m.type === "way" && touched.has(m.ref)));
  const needWays = new Set();
  active.forEach((r) =>
    r.members.forEach((m) => m.type === "way" && !ways.has(m.ref) && needWays.add(m.ref))
  );
  const memberWays = new Map();
  if (needWays.size) {
    eachBlock(buf, (data) =>
      eachGroup(data, { ways: true }, {
        way(id, t, refs) {
          if (needWays.has(id)) memberWays.set(id, { tags: t, refs: refs });
        },
      })
    );
  }
  log(`pass 2: ${active.length} relations reach the area; ${memberWays.size}/${needWays.size} member ways fetched`);

  // ---- pass 3: coordinates polygon outlines still lack ----
  const extra = new Map();
  const needNodes = new Set();
  const wantWhole = (w) => wantArea(w.tags) || w.isMember;
  active.forEach((r) => r.members.forEach((m) => m.type === "way" && ways.has(m.ref) && (ways.get(m.ref).isMember = true)));
  for (const w of ways.values()) if (wantWhole(w)) w.refs.forEach((r) => !store.get(r) && needNodes.add(r));
  for (const w of memberWays.values()) w.refs.forEach((r) => !store.get(r) && needNodes.add(r));
  if (needNodes.size) {
    eachBlock(buf, (data) =>
      eachGroup(data, { nodes: true }, {
        node(id, la, lo) {
          if (needNodes.has(id)) extra.set(id, [la, lo]);
        },
      })
    );
  }
  log(`pass 3: ${extra.size}/${needNodes.size} outside coordinates fetched`);

  const coord = (r) => store.get(r) || extra.get(r) || null;
  const geometry = (refs) => refs.map(coord).map((c) => (c ? { lat: c[0], lon: c[1] } : null));

  // ---- as an Overpass `out geom` response ----
  const elements = places.slice();
  let fakeId = -1;
  for (const [id, w] of ways) {
    const g = geometry(w.refs);
    if (wantWhole(w)) {
      if (g.every(Boolean)) elements.push({ type: "way", id: id, tags: w.tags, nodes: w.refs, geometry: g });
      continue;
    }
    // A street: cut where its nodes run out (it leaves the area + margin).
    let run = [];
    let runNodes = [];
    let runId = 0;
    const flush = () => {
      if (run.length > 1) elements.push({ type: "way", id: runId, tags: w.tags, nodes: runNodes, geometry: run });
      run = [];
      runNodes = [];
    };
    g.forEach((c, i) => {
      if (!c) return flush();
      if (!run.length) runId = i === 0 && g.every(Boolean) ? id : fakeId--;
      run.push(c);
      runNodes.push(w.refs[i]);
    });
    flush();
  }
  const memberGeom = (ref) => {
    const w = ways.get(ref) || memberWays.get(ref);
    if (!w) return null;
    const g = geometry(w.refs);
    return g.every(Boolean) ? g : null;
  };
  // A relation goes in only WHOLE: with a member missing, its rings cannot
  // close properly and the renderer would bridge the gap with a straight
  // chord (a wedge of water across the land).
  let broken = 0;
  active.forEach((r) => {
    const members = r.members
      .filter((m) => m.type === "way")
      .map((m) => ({ type: "way", ref: m.ref, role: m.role, geometry: memberGeom(m.ref) }));
    if (!members.length || members.some((m) => !m.geometry)) return broken++;
    elements.push({ type: "relation", id: r.id, tags: r.tags, members: members });
  });
  if (broken) log(`${broken} relations left out: incomplete in the extract`);
  log(`extracted ${elements.length} elements`);
  return { elements: elements };
}

module.exports = { extract };
