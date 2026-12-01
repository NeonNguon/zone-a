// ================================================================
// bake-osm-map.js — the Zone B floor map, drawn from OpenStreetMap data in
// the exhibition's own pale style (replaces the CARTO raster bake).
//
//   cd tools
//   npm install                      # sharp, osmtogeojson, opentype.js (dev only)
//   curl -L -o .cache/vietnam-latest.osm.pbf https://download.geofabrik.de/asia/vietnam-latest.osm.pbf
//   node bake-osm-map.js [--tile 3072] [--refresh]
//        [--source geofabrik|overpass] [--pbf FILE] [--endpoint URL]
//
// WHAT IT READS
//   assets/zone-b-map-saigon.json   the sidecar: the map's EXACT extent in
//                                   normalised Web Mercator + the 100 points.
//                                   The single source of the bbox: the runtime
//                                   (js/zone-b-map.js) places the spheres from
//                                   it, so the extent is never redefined here
//                                   and nothing moves.
//   tools/map-labels.json           the hand-placed labels (see below)
//   tools/fonts/BeVietnamPro-*.ttf  the label face (SIL OFL, licence beside it;
//                                   full Vietnamese coverage). Labels are drawn
//                                   as OUTLINES, so the rasteriser needs no
//                                   installed fonts and every diacritic shows.
//
// DATA: by default from an OpenStreetMap .pbf extract (Geofabrik's Vietnam
// file), filtered to the extent by tools/osm-pbf.js; the public Overpass
// servers were too overloaded to serve this area. With --source overpass:
// from the Overpass API (`out geom`), in parts: the streets as a 3x3
// grid of smaller requests, water / parks / place names as one, because a
// single request for the whole extent times out on the public servers. Each
// part is cached raw in tools/.cache/ (gitignored) and reused unless
// --refresh; the parts are merged and de-duplicated by OSM id. osmtogeojson
// assembles the multipolygon relations (the Saigon River and its kin).
//
// WHAT IT WRITES
//   assets/zone-b-map-saigon.svg    the vector source of truth, one <g> per
//                                   layer (ids below), editable in Illustrator
//   assets/zone-b-map/tile-{row}-{col}.png
//                                   a 2x2 grid; each tile `--tile` px on its
//                                   LONGER side (2048 / 3072 / 4096; default
//                                   3072), the other side following the map's
//                                   aspect. Tiles abut exactly: the full map is
//                                   2 x 2 tiles, cut on whole pixels.
//   assets/zone-b-map-saigon.jpg    an overview, ~2048 px wide, the same extent
//                                   (Terminal A's screen crops it by fraction)
//   assets/zone-b-map-saigon.json   the sidecar again: extent and points
//                                   UNCHANGED, source / size / tile fields new.
//
// LAYERS, bottom to top (svg ids): background, water, waterways, parks,
// roads-minor, roads-tertiary, roads-secondary, roads-major, labels,
// attribution. No buildings, no POIs, no icons.
//
// LABELS (tools/map-labels.json): [{ text, lat, lon, size, rotation, kind }]
//   text      as it should read (Vietnamese diacritics welcome)
//   lat, lon  the label's CENTRE
//   size      letter height ON THE FLOOR, metres (cap height)
//   rotation  degrees, clockwise (0 = reads west to east)
//   kind      "river" | "district" | "street": colour + spacing from STYLE
//
// Data: © OpenStreetMap contributors, ODbL. The baked attribution says so.
// ================================================================
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");
const sharp = require("sharp");
const osmtogeojson = require("osmtogeojson");
const opentype = require("opentype.js");

// ================================================================
// STYLE — every colour and width, tune by eye. Widths are in PIXELS at the
// default --tile 3072 (the full map is then ~4862 px wide for the 22.46 m
// board, ~216 px per metre, 1 px ~ 4.6 mm on the floor); they scale with
// --tile so the map looks the same at 2048 or 4096.
// ================================================================
const STYLE = {
  background: "#f6f6f6", // off-white paper, neutral grey

  water: {
    fill: "#c0c7cb", // pale grey with a faint cool tint, a step darker than the minor roads
    river: { color: "#c0c7cb", width: 7 }, // waterway=river lines (where no polygon)
    canal: { color: "#c0c7cb", width: 3.5 },
  },

  park: { fill: "#eeeeee" }, // very subtle: barely off the paper (kept grey: tinting it would invite every other kind of greenery)

  // aeroway=runway: Tan Son Nhat's strips, ~45 m wide in reality (~8 px at
  // this scale); a quiet grey under the roads, square-ended.
  runway: { color: "#dadada", width: 9 },

  // Roads: neutral grey, DARKER than the paper; three clearly distinct weights.
  roads: {
    minor: { color: "#cacaca", width: 2.2 }, // hairlines (>= 2 px, survive mipmaps)
    tertiary: { color: "#b3b3b3", width: 4.2 },
    secondary: { color: "#a5a5a5", width: 4.8 },
    major: { color: "#898989", width: 8.5 }, // primary, trunk, motorway
    majorLink: { color: "#898989", width: 4.5 }, // their _link ramps
  },

  labels: {
    font: "fonts/BeVietnamPro-Medium.ttf",
    capRatio: 0.7, // cap height / font size of the face
    river: { color: "#565656", tracking: 0.28 }, // dark grey; tracking: extra spacing, x font size
    district: { color: "#2b2b2b", tracking: 0.22 }, // near-black, the strongest level
    street: { color: "#444444", tracking: 0.12 }, // dark grey, one step quieter
    place: { color: "#2b2b2b", tracking: 0.12 }, // landmarks (the airport), beneath their icon
    icon: { color: "#2b2b2b" }, // label icons (ICONS below)
  },

  attribution: {
    text: "Map data from OpenStreetMap (ODbL)",
    font: "fonts/BeVietnamPro-Regular.ttf",
    size: 0.06, // letter height on the floor, metres
    color: "#7d7d7d",
    margin: 0.12, // metres in from the near (south) edge
  },

  boardWidthM: 22.46, // the floor map's width in the scene (map-board mapWidth = the wall's)
  simplifyPx: 0.6, // drop vertices closer than this to the last kept one
};

// Label icons: plain silhouettes drawn here, in a 24 x 24 box centred on
// the origin, pointing north (up).
const ICONS = {
  // An airliner seen from above: fuselage, swept wings, tailplane.
  airplane:
    "M0 -12C1.2 -12 1.7 -10.6 1.7 -9L1.7 -3.2L11.5 2.4L11.5 4.6L1.7 1.9L1.7 7.1L4.6 9.4L4.6 11.2L0 10L-4.6 11.2L-4.6 9.4L-1.7 7.1L-1.7 1.9L-11.5 4.6L-11.5 2.4L-1.7 -3.2L-1.7 -9C-1.7 -10.6 -1.2 -12 0 -12Z",
};

// ================================================================
const ROOT = path.join(__dirname, "..");
const SIDECAR = path.join(ROOT, "assets", "zone-b-map-saigon.json");
const LABELS = path.join(__dirname, "map-labels.json");
const OUT_SVG = path.join(ROOT, "assets", "zone-b-map-saigon.svg");
const OUT_TILES = path.join(ROOT, "assets", "zone-b-map");
const OUT_JPG = path.join(ROOT, "assets", "zone-b-map-saigon.jpg");
const CACHE = path.join(__dirname, ".cache");
// --endpoint picks another public Overpass instance if this one is busy.
const OVERPASS_DEFAULT = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "vr-exhibition-osm-map-bake/1.0 (one-time offline bake of a static map texture)";

const args = process.argv.slice(2);
const flag = (name) => args.indexOf(name) >= 0;
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const TILE = Number(opt("--tile", 3072));
const OVERPASS = opt("--endpoint", OVERPASS_DEFAULT);
// Where the data comes from: "geofabrik" (default) reads an OpenStreetMap
// .pbf extract — by default tools/.cache/vietnam-latest.osm.pbf, downloaded
// once from https://download.geofabrik.de/asia/vietnam-latest.osm.pbf —
// and "overpass" asks the Overpass API (in parts; see overpass()).
const SOURCE = opt("--source", "geofabrik");
const PBF = opt("--pbf", path.join(__dirname, ".cache", "vietnam-latest.osm.pbf"));
if ([2048, 3072, 4096].indexOf(TILE) < 0) {
  console.error("--tile must be 2048, 3072 or 4096");
  process.exit(1);
}

const mercX = (lng) => (lng + 180) / 360;
const mercY = (lat) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const invLng = (x) => x * 360 - 180;
const invLat = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - 2 * y)));

// A plain HTTPS POST with a 20-minute timeout. (Not fetch(): its client gives
// up after 5 minutes without response headers, and Overpass sends none until
// it has assembled the whole result.)
function post(url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        method: "POST",
        hostname: u.hostname,
        path: u.pathname + u.search,
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 20 * 60 * 1000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      }
    );
    req.on("timeout", () => req.destroy(new Error("overpass: timed out after 20 minutes")));
    req.on("error", reject);
    req.end(body);
  });
}

// The extract, filtered to the map's extent (tools/osm-pbf.js), cached as
// JSON in tools/.cache/ so later bakes skip the big file (--refresh redoes it).
function fromPbf(bbox) {
  const key = crypto
    .createHash("sha1")
    .update(JSON.stringify(bbox) + fs.statSync(PBF).mtimeMs + fs.readFileSync(path.join(__dirname, "osm-pbf.js")))
    .digest("hex")
    .slice(0, 12);
  const file = path.join(CACHE, `extract-${key}.json`);
  if (!flag("--refresh") && fs.existsSync(file)) {
    console.log(`extract: cached`);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  const data = require("./osm-pbf").extract(PBF, bbox, { log: (m) => console.log("  " + m) });
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

// One Overpass request, cached on its own (tools/.cache/overpass-<hash>.json).
// A busy or overloaded server (429 / 502 / 503 / 504) is retried with
// exponential backoff, as the Overpass servers ask: 30 s, 60 s, 120 s...
async function overpassPart(name, query) {
  const key = crypto.createHash("sha1").update(query).digest("hex").slice(0, 12);
  const file = path.join(CACHE, `overpass-${key}.json`);
  if (!flag("--refresh") && fs.existsSync(file)) {
    console.log(`overpass ${name}: cached`);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  let text = null;
  for (let attempt = 0, wait = 30; attempt < 7; attempt++, wait *= 2) {
    console.log(`overpass ${name}: fetching from ${OVERPASS}...`);
    const res = await post(OVERPASS, "data=" + encodeURIComponent(query));
    if (res.status === 200) {
      text = res.body;
      break;
    }
    const busy = [429, 502, 503, 504].indexOf(res.status) >= 0;
    if (!busy) throw new Error(`overpass ${name}: HTTP ${res.status} ${res.body.slice(0, 500)}`);
    console.log(`overpass ${name}: busy (HTTP ${res.status}); retrying in ${wait} s`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  if (text === null) throw new Error(`overpass ${name}: still busy after retries; try later or pass --endpoint`);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, text);
  console.log(`overpass ${name}: ${(text.length / 1e6).toFixed(1)} MB`);
  await new Promise((r) => setTimeout(r, 2000)); // a breath between requests
  return JSON.parse(text);
}

// THE DATA, in parts: one request for the whole extent at once is too heavy
// for the public servers (their gateways time out, 504). So the streets come
// in a GRID x GRID of smaller areas, and the light layers (water, parks,
// place names) in one request for the whole extent. The parts are merged
// and de-duplicated by OSM type + id (a street crossing a cell edge comes
// back in both cells), giving the same data one request would have.
const GRID = 3;
async function overpass(bbox) {
  const head = `[out:json][timeout:900][maxsize:2147483648];\n`;
  const area = (bb) => `${bb.south},${bb.west},${bb.north},${bb.east}`;
  const parts = [];
  parts.push({
    name: "water + parks + places",
    query:
      head +
      `(\n` +
      `  way["natural"="water"](${area(bbox)});\n  relation["natural"="water"](${area(bbox)});\n` +
      `  way["waterway"~"^(river|canal|riverbank)$"](${area(bbox)});\n  relation["waterway"="riverbank"](${area(bbox)});\n` +
      `  way["leisure"="park"](${area(bbox)});\n  relation["leisure"="park"](${area(bbox)});\n` +
      `  way["aeroway"="runway"](${area(bbox)});\n` +
      `  node["place"~"^(city|suburb|quarter|city_district|town)$"](${area(bbox)});\n` +
      `);\nout geom;\n`,
  });
  const dLng = (bbox.east - bbox.west) / GRID;
  const dLat = (bbox.north - bbox.south) / GRID;
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const cell = {
        west: bbox.west + c * dLng,
        east: bbox.west + (c + 1) * dLng,
        south: bbox.south + r * dLat,
        north: bbox.south + (r + 1) * dLat,
      };
      const b = area(cell);
      parts.push({
        name: `streets ${r * GRID + c + 1}/${GRID * GRID}`,
        query:
          head +
          `(\n` +
          `  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|living_street|unclassified|pedestrian)$"](${b});\n` +
          `  way["highway"="service"]["service"="alley"](${b});\n` +
          `);\nout geom;\n`,
      });
    }
  }
  const seen = new Set();
  const elements = [];
  for (const part of parts) {
    const data = await overpassPart(part.name, part.query);
    (data.elements || []).forEach((e) => {
      const id = e.type + "/" + e.id;
      if (seen.has(id)) return;
      seen.add(id);
      elements.push(e);
    });
  }
  console.log(`overpass: ${elements.length} elements from ${parts.length} requests`);
  return { elements: elements };
}

async function main() {
  const sc = JSON.parse(fs.readFileSync(SIDECAR, "utf8"));
  const m = sc.mercator;
  const aspect = (m.x1 - m.x0) / (m.y1 - m.y0); // width / height
  // Each tile TILE px on its longer side; the map is 2 x 2 tiles.
  const tileH = aspect <= 1 ? TILE : Math.round(TILE / aspect);
  const tileW = aspect <= 1 ? Math.round(TILE * aspect) : TILE;
  const W = 2 * tileW;
  const H = 2 * tileH;
  const k = TILE / 3072; // STYLE widths are for 3072
  const pxPerM = W / STYLE.boardWidthM;
  const bbox = { west: invLng(m.x0), east: invLng(m.x1), north: invLat(m.y0), south: invLat(m.y1) };
  console.log(
    `extent ${bbox.west.toFixed(5)}..${bbox.east.toFixed(5)} lng, ${bbox.south.toFixed(5)}..${bbox.north.toFixed(5)} lat; ` +
      `map ${W}x${H} px as 2x2 tiles of ${tileW}x${tileH}`
  );

  const px = (lng, lat) => [
    ((mercX(lng) - m.x0) / (m.x1 - m.x0)) * W,
    ((mercY(lat) - m.y0) / (m.y1 - m.y0)) * H,
  ];

  // ---- data ----
  const raw = SOURCE === "overpass" ? await overpass(bbox) : fromPbf(bbox);
  const geo = osmtogeojson(raw, { flatProperties: true });
  const layers = { water: [], waterRiver: [], waterCanal: [], park: [], runway: [], minor: [], tertiary: [], secondary: [], major: [], majorLink: [] };
  const MINOR = /^(residential|living_street|unclassified|pedestrian)$/;
  geo.features.forEach((f) => {
    const p = f.properties || {};
    const g = f.geometry;
    if (!g) return;
    const poly = g.type === "Polygon" || g.type === "MultiPolygon";
    const line = g.type === "LineString" || g.type === "MultiLineString";
    if (poly && (p.natural === "water" || p.waterway === "riverbank")) layers.water.push(g);
    else if (line && p.waterway === "river") layers.waterRiver.push(g);
    else if (line && p.waterway === "canal") layers.waterCanal.push(g);
    else if (poly && p.leisure === "park") layers.park.push(g);
    else if (line && p.aeroway === "runway") layers.runway.push(g);
    else if (line && p.highway) {
      const h = p.highway;
      if (/^(motorway|trunk|primary)$/.test(h)) layers.major.push(g);
      else if (/^(motorway|trunk|primary)_link$/.test(h)) layers.majorLink.push(g);
      else if (/^secondary(_link)?$/.test(h)) layers.secondary.push(g);
      else if (/^tertiary(_link)?$/.test(h)) layers.tertiary.push(g);
      else if (MINOR.test(h) || (h === "service" && p.service === "alley")) layers.minor.push(g);
    }
  });
  Object.keys(layers).forEach((n) => console.log(`  ${n}: ${layers[n].length}`));

  // ---- geometry -> path data (projected, lightly simplified) ----
  const simp = STYLE.simplifyPx;
  const ring = (coords, close) => {
    let d = "";
    let lx = null;
    let ly = null;
    coords.forEach((c, i) => {
      const [x, y] = px(c[0], c[1]);
      const last = i === coords.length - 1;
      if (i && !last && Math.abs(x - lx) < simp && Math.abs(y - ly) < simp) return;
      d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
      lx = x;
      ly = y;
    });
    return close ? d + "Z" : d;
  };
  const toD = (g) => {
    switch (g.type) {
      case "LineString":
        return [ring(g.coordinates, false)];
      case "MultiLineString":
        return g.coordinates.map((c) => ring(c, false));
      case "Polygon":
        return [g.coordinates.map((r) => ring(r, true)).join("")];
      case "MultiPolygon":
        return g.coordinates.map((poly) => poly.map((r) => ring(r, true)).join(""));
      default:
        return [];
    }
  };
  // Many subpaths per <path>, in chunks (keeps each element modest).
  const paths = (geoms, attrs) => {
    const ds = [];
    geoms.forEach((g) => toD(g).forEach((d) => d && ds.push(d)));
    let out = "";
    for (let i = 0; i < ds.length; i += 1500) {
      out += `<path ${attrs} d="${ds.slice(i, i + 1500).join("")}"/>\n`;
    }
    return out;
  };
  // Areas (water, parks): ONE <path> per polygon, so even-odd fill cuts
  // only that polygon's own holes. Batched together, two overlapping
  // features (a riverbank and the river polygon over the same reach) would
  // cancel each other out into a hole.
  const areas = (geoms, attrs) => {
    let out = "";
    geoms.forEach((g) => toD(g).forEach((d) => d && (out += `<path ${attrs} d="${d}"/>\n`)));
    return out;
  };
  const stroke = (s) =>
    `fill="none" stroke="${s.color}" stroke-width="${(s.width * k).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"`;

  // ---- labels as outlines ----
  const fonts = {};
  const font = (file) => fonts[file] || (fonts[file] = opentype.loadSync(path.join(__dirname, file)));
  const textPath = (text, f, sizePx, tracking) => {
    const glyphs = f.stringToGlyphs(text.normalize("NFC"));
    const scale = sizePx / f.unitsPerEm;
    const gap = tracking * sizePx;
    let width = 0;
    glyphs.forEach((g, i) => (width += g.advanceWidth * scale + (i < glyphs.length - 1 ? gap : 0)));
    let x = -width / 2;
    let d = "";
    glyphs.forEach((g) => {
      d += g.getPath(x, 0, sizePx).toPathData(2);
      x += g.advanceWidth * scale + gap;
    });
    return { d: d, width: width };
  };
  const L = STYLE.labels;
  const labelData = fs.existsSync(LABELS) ? JSON.parse(fs.readFileSync(LABELS, "utf8")) : [];
  let labelSvg = "";
  // A label with a `path` ([[lat, lon], ...], e.g. a river's centreline)
  // is set ALONG it: each letter centred on the line and turned to its
  // direction there (the tangent taken over a letter's width, so a kinked
  // line still gives a smooth turn). Centred on the path's length; read
  // west to east whichever way the points run.
  const alongPath = (lb, kind, sizePx, lift) => {
    let pts = lb.path.map((p) => px(p[1], p[0]));
    if (pts[pts.length - 1][0] < pts[0][0]) pts = pts.reverse();
    const cum = [0];
    for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
    const total = cum[cum.length - 1];
    const at = (s) => {
      s = Math.max(0, Math.min(total, s));
      let j = 1;
      while (j < pts.length - 1 && cum[j] < s) j++;
      const t = (s - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
      return [pts[j - 1][0] + t * (pts[j][0] - pts[j - 1][0]), pts[j - 1][1] + t * (pts[j][1] - pts[j - 1][1])];
    };
    const f = font(L.font);
    const glyphs = f.stringToGlyphs(lb.text.normalize("NFC"));
    const scale = sizePx / f.unitsPerEm;
    const gap = kind.tracking * sizePx;
    const adv = glyphs.map((g) => g.advanceWidth * scale);
    const width = adv.reduce((a, b) => a + b, 0) + gap * (glyphs.length - 1);
    if (width > total) console.warn(`  label "${lb.text}": ${(width / pxPerM).toFixed(2)} m long, path only ${(total / pxPerM).toFixed(2)} m`);
    let s = (total - width) / 2;
    let d = "";
    glyphs.forEach((g, j) => {
      const mid = s + adv[j] / 2;
      const [x, y] = at(mid);
      const a = at(mid - sizePx / 2);
      const b = at(mid + sizePx / 2);
      const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      d +=
        `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)}) translate(0 ${lift.toFixed(1)})" ` +
        `d="${g.getPath(-adv[j] / 2, 0, sizePx).toPathData(2)}"/>`;
      s += adv[j] + gap;
    });
    return d;
  };
  labelData.forEach((lb, i) => {
    const kind = L[lb.kind] || L.street;
    const sizePx = (lb.size * pxPerM) / L.capRatio;
    if (lb.path) {
      const lift = (lb.size * pxPerM) / 2;
      labelSvg +=
        `<g id="label-${i + 1}" data-text="${lb.text.replace(/"/g, "&quot;")}" fill="${kind.color}">` +
        alongPath(lb, kind, sizePx, lift) +
        `</g>\n`;
      return;
    }
    const t = textPath(lb.text, font(L.font), sizePx, kind.tracking);
    let [x, y] = px(lb.lon, lb.lat);
    // An `icon` (ICONS: "airplane") goes ON the point, `iconSize` metres
    // across, turned by `iconRotation` (degrees clockwise from north); the
    // text then sits centred beneath it, "beneath" taken in the label's own
    // `rotation` (a rotated name runs alongside the icon, e.g. the runways).
    if (lb.icon) {
      const iconPx = (lb.iconSize || 0.4) * pxPerM;
      labelSvg +=
        `<path id="label-${i + 1}-icon" fill="${L.icon.color}" ` +
        `transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${lb.iconRotation || 0}) scale(${(iconPx / 24).toFixed(3)})" d="${ICONS[lb.icon]}"/>\n`;
      const off = iconPx / 2 + 1.1 * lb.size * pxPerM;
      const rr = ((lb.rotation || 0) * Math.PI) / 180;
      x -= Math.sin(rr) * off;
      y += Math.cos(rr) * off;
    }
    // Centred on the point: the path's baseline is y 0, so lift by half the
    // cap height.
    const lift = (lb.size * pxPerM) / 2;
    labelSvg +=
      `<path id="label-${i + 1}" data-text="${lb.text.replace(/"/g, "&quot;")}" fill="${kind.color}" ` +
      `transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${lb.rotation || 0}) translate(0 ${lift.toFixed(1)})" d="${t.d}"/>\n`;
  });

  // ---- attribution: centred along the near (south) edge — the arrival
  // edge, where Terminal B stands — reading from there ----
  const A = STYLE.attribution;
  const aSize = (A.size * pxPerM) / L.capRatio;
  const at = textPath(A.text, font(A.font), aSize, 0.04);
  const aY = H - A.margin * pxPerM;
  const attributionSvg = `<path id="attribution-text" fill="${A.color}" transform="translate(${(W / 2).toFixed(1)} ${aY.toFixed(1)})" d="${at.d}"/>\n`;

  // ---- the SVG ----
  const R = STYLE.roads;
  const svg =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n` +
    `<!-- Zone B floor map: OpenStreetMap data (ODbL), drawn by tools/bake-osm-map.js -->\n` +
    `<g id="background"><rect width="${W}" height="${H}" fill="${STYLE.background}"/></g>\n` +
    `<g id="water">\n${areas(layers.water, `fill="${STYLE.water.fill}" fill-rule="evenodd" stroke="none"`)}</g>\n` +
    `<g id="waterways">\n${paths(layers.waterRiver, stroke(STYLE.water.river))}${paths(layers.waterCanal, stroke(STYLE.water.canal))}</g>\n` +
    `<g id="parks">\n${areas(layers.park, `fill="${STYLE.park.fill}" fill-rule="evenodd" stroke="none"`)}</g>\n` +
    `<g id="runways">\n${paths(layers.runway, `fill="none" stroke="${STYLE.runway.color}" stroke-width="${(STYLE.runway.width * k).toFixed(2)}" stroke-linecap="butt"`)}</g>\n` +
    `<g id="roads-minor">\n${paths(layers.minor, stroke(R.minor))}</g>\n` +
    `<g id="roads-tertiary">\n${paths(layers.tertiary, stroke(R.tertiary))}</g>\n` +
    `<g id="roads-secondary">\n${paths(layers.secondary, stroke(R.secondary))}</g>\n` +
    `<g id="roads-major">\n${paths(layers.majorLink, stroke(R.majorLink))}${paths(layers.major, stroke(R.major))}</g>\n` +
    `<g id="labels">\n${labelSvg}</g>\n` +
    `<g id="attribution">\n${attributionSvg}</g>\n` +
    `</svg>\n`;
  fs.writeFileSync(OUT_SVG, svg);
  console.log(`wrote ${path.relative(ROOT, OUT_SVG)} (${(svg.length / 1e6).toFixed(1)} MB)`);

  // ---- raster: the whole map once, then cut into 2x2 tiles ----
  console.log("rasterising...");
  const full = await sharp(Buffer.from(svg), { limitInputPixels: false, unlimited: true })
    .flatten({ background: STYLE.background })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (full.info.width !== W || full.info.height !== H) {
    throw new Error(`raster is ${full.info.width}x${full.info.height}, expected ${W}x${H}`);
  }
  const rawOpts = { raw: { width: W, height: H, channels: 3 }, limitInputPixels: false };
  fs.mkdirSync(OUT_TILES, { recursive: true });
  const tileFiles = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const out = path.join(OUT_TILES, `tile-${r}-${c}.png`);
      await sharp(full.data, rawOpts)
        .extract({ left: c * tileW, top: r * tileH, width: tileW, height: tileH })
        .png({ compressionLevel: 9, palette: true, quality: 100, colours: 256, dither: 0 })
        .toFile(out);
      tileFiles.push(out);
    }
  }
  await sharp(full.data, rawOpts)
    .resize({ width: 2048, kernel: "lanczos3" })
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(OUT_JPG);

  // ---- sidecar: extent and points untouched ----
  const overviewMeta = await sharp(OUT_JPG).metadata();
  const sidecar = Object.assign({}, sc, {
    source: SOURCE === "overpass" ? "OpenStreetMap data (Overpass API), drawn by tools/bake-osm-map.js" : "OpenStreetMap data (Geofabrik extract), drawn by tools/bake-osm-map.js",
    attribution: "Map data from OpenStreetMap, available under the Open Database License",
    zoom: null,
    widthPx: W,
    heightPx: H,
    overview: { file: "assets/zone-b-map-saigon.jpg", widthPx: overviewMeta.width, heightPx: overviewMeta.height },
    tiles: { rows: 2, cols: 2, widthPx: tileW, heightPx: tileH, pattern: "assets/zone-b-map/tile-{row}-{col}.png" },
  });
  // Keys in a stable, readable order, the points last.
  const ordered = {};
  ["source", "attribution", "zoom", "widthPx", "heightPx", "mercator", "lngLat", "aspect", "overview", "tiles", "points"].forEach(
    (key) => (ordered[key] = sidecar[key])
  );
  fs.writeFileSync(SIDECAR, JSON.stringify(ordered, null, 2) + "\n");

  const kb = (f) => Math.round(fs.statSync(f).size / 1024) + " KB";
  tileFiles.forEach((f) => console.log(`wrote ${path.relative(ROOT, f)} (${tileW}x${tileH}, ${kb(f)})`));
  console.log(`wrote ${path.relative(ROOT, OUT_JPG)} (${overviewMeta.width}x${overviewMeta.height}, ${kb(OUT_JPG)}) + sidecar`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
