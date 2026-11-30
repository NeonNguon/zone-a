// ================================================================
// THE GUIDED TOUR'S STOPS — plain data, in order. js/tour.js runs them.
//
// Change the tour by editing this list: add a stop, take one out, move one,
// change a label or how far from something the visitor stands. Nothing else
// needs to change. Each stop is one { ... } block, separated by commas:
//
//   {
//     id: "wall",                        a short unique name (for warnings)
//     section: "The Lottery of Forgotten Dreams",
//                                        the part of the exhibition it is in;
//                                        "Skip section" jumps to the first
//                                        stop with a different section
//     space: "main",                     where it is: "main" (the gallery,
//                                        the park, the cinema), "corridor"
//                                        (the apartment building) or "map"
//     label: "The wall",                 the short text the visitor reads
//     stand: { target: "#zone-b-wall", front: 9 },
//                                        where the visitor stands (below)
//     action: { type: "wall", target: "#zone-b-wall", count: 6 },
//                                        what happens there (below)
//   },
//
// WHERE THE VISITOR STANDS — always worked out from an object, at the moment
// of travel, so moving things in the exhibition does not break the tour:
//   { target: "#sel", front: 1.6 }
//       1.6 m out in front of the object (along the way it faces), looking at
//       it. For pictures, info terminals, screens.
//   { target: "#sel", distance: 2.2, bearing: 160 }
//       2.2 m from the object, in a compass direction from it: 0 north (-z,
//       towards Zone A), 90 east (+x, towards the park), 180 south, 270 west
//       (towards the cinema); looking at it. For the guides (they turn to face
//       you, so they have no "front").
//   { pos: "0 0 0", face: 0 }
//       a raw spot (x y z) and a facing (0 looks north, -90 east, 90 west,
//       180 south). Only when nothing else fits.
//   Either target form may add  look: "#other"  to face another object
//   instead. If a stand is not on walkable floor, the browser console says
//   so with the stop's id.
//
// WHAT HAPPENS — action types:
//   { type: "none" }                         nothing; look around
//   { type: "guide", target: "#guide-avatar", line: "first" }
//       the guide says that line: "first" | "again" | "done" | "back"
//   { type: "info", target: "#info-terminal-a" }
//       opens the info terminal's text (in VR, Next turns its pages)
//   { type: "picture", target: "#atpihl-3", reveal: false }
//       opens that picture with its spoken memory; reveal: true makes the
//       first Next show the memory text
//   { type: "wall", target: "#zone-b-wall", count: 6 }
//       the wall's (or "#zone-b-triptych"'s) pictures one by one, one per
//       Next; leave count out for all of them
//   { type: "map", target: "#zone-b-map-board", count: 5 }
//       that many places on the map, spread across it, one per Next
//   { type: "film", target: "#zone-c" }
//       the first Next starts the film, the next one ends the tour
//
// ids starting with # are the ids in index.html.
// ================================================================
window.TourScript = [
  {
    id: "welcome",
    section: "Welcome",
    space: "main",
    label: "Welcome",
    stand: { target: "#exhibition-title", front: 3.5 },
    action: { type: "none" },
  },
];
