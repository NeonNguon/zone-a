# VR Exhibition

## Map

The Zone B floor map is drawn from OpenStreetMap data, baked offline by
`tools/bake-osm-map.js` into `assets/zone-b-map-saigon.svg`, the 2x2 tiles in
`assets/zone-b-map/` and the overview `assets/zone-b-map-saigon.jpg`. The
extent and projection (Web Mercator) come from `assets/zone-b-map-saigon.json`;
the labels from `tools/map-labels.json`. The data source is the Geofabrik
Vietnam extract, which has to be downloaded once into `tools/.cache/`
(see the header of the script).

Map data from OpenStreetMap, available under the Open Database License.

Rebake: `cd tools && npm install && node --max-old-space-size=8192 bake-osm-map.js`
