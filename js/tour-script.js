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
//     skipPoint: true,                   optional: "Skip section" also
//                                        stops here, mid-section
//     clearArrows: true,                 optional: take every guide's
//                                        arrows off the floor on arrival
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
//   instead, any form  turn: 8  to look that many degrees further left
//   (negative: right), and any form  height: 2.5  to lift the visitor that
//   many metres onto a small platform at that stop (an overview). If a stand is not on walkable floor, the browser console says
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
//   { type: "spheres", target: "#zone-b-map-board" }
//       the visitor clicks the map's spheres themselves; Next closes the
//       open picture, or goes on
//   { type: "teleport", target: "#terminal-a" }
//       the visitor clicks that teleport terminal themselves (Next does it
//       too); the next stop should be where its jump lands
//   { type: "film", target: "#zone-c" }
//       the first Next starts the film, the next one stops it and moves on
//
// ids starting with # are the ids in index.html. Stops of one section must
// carry exactly the same section name, and follow one another.
// ================================================================
window.TourScript = [
  // ---- Welcome ----------------------------------------------------------
  {
    id: "welcome",
    section: "Welcome",
    space: "main",
    label: "Welcome",
    // The spawn point, facing the floating title card.
    stand: { target: "#exhibition-title", front: 3.5 },
    action: { type: "none" },
  },
  {
    id: "guide",
    section: "Welcome",
    space: "main",
    label: "The guide",
    // South-south-east of him: he and the start of his arrows (through the
    // doorway behind him, to Zone A) are in front of you.
    stand: { target: "#guide-avatar", distance: 2.2, bearing: 160 },
    action: { type: "guide", target: "#guide-avatar", line: "first" },
  },

  // ---- All the Places I Have Lived (the apartment building) ---------------
  {
    id: "building",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "The apartment building",
    // On the landing side of him, looking down the corridor past him: his
    // arrows run away from you towards the first apartment.
    stand: { target: "#guide-avatar-b", distance: 2.2, bearing: 210 },
    action: { type: "guide", target: "#guide-avatar-b", line: "first" },
  },
  {
    id: "about-a",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "About this work",
    stand: { target: "#info-terminal-a", front: 1.5 },
    action: { type: "none" },
  },
  {
    id: "about-a-read",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "Reading: About this work",
    // The same spot: no fade, the text simply opens.
    stand: { target: "#info-terminal-a", front: 1.5 },
    action: { type: "info", target: "#info-terminal-a" },
  },
  {
    id: "apartment-1",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "Apartment 1",
    // Just inside the door, looking around before the first picture opens:
    // 4.8 m out from the picture on the back wall.
    stand: { target: "#atpihl-2", front: 4.8 },
    action: { type: "none" },
  },
  {
    id: "picture-1",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL1", // apartment 1
    stand: { target: "#atpihl-1", front: 1.6 },
    action: { type: "picture", target: "#atpihl-1", reveal: false },
  },
  {
    id: "picture-2",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL2", // apartment 1
    stand: { target: "#atpihl-2", front: 1.6 },
    action: { type: "picture", target: "#atpihl-2", reveal: false },
  },
  {
    id: "picture-3",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL3", // apartment 1
    stand: { target: "#atpihl-3", front: 1.6 },
    action: { type: "picture", target: "#atpihl-3", reveal: false },
  },
  {
    id: "apartment-2",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "Apartment 2",
    // Just inside the door, looking around before the first picture opens:
    // 2.8 m out from the picture on the back wall.
    stand: { target: "#atpihl-5", front: 2.8 },
    action: { type: "none" },
  },
  {
    id: "picture-4",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL4.v2", // apartment 2
    stand: { target: "#atpihl-4", front: 1.6 },
    action: { type: "picture", target: "#atpihl-4", reveal: false },
  },
  {
    id: "picture-5",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL5", // apartment 2
    stand: { target: "#atpihl-5", front: 1.6 },
    action: { type: "picture", target: "#atpihl-5", reveal: false },
  },
  {
    id: "picture-6",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL6", // apartment 2
    stand: { target: "#atpihl-6", front: 1.6 },
    action: { type: "picture", target: "#atpihl-6", reveal: false },
  },
  {
    id: "apartment-3",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "Apartment 3",
    // Just inside the door, looking around before the first picture opens:
    // 2.8 m out from the picture on the back wall.
    stand: { target: "#atpihl-8", front: 2.8 },
    action: { type: "none" },
  },
  {
    id: "picture-7",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL7", // apartment 3
    stand: { target: "#atpihl-7", front: 1.6 },
    action: { type: "picture", target: "#atpihl-7", reveal: false },
  },
  {
    id: "picture-8",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL8", // apartment 3
    stand: { target: "#atpihl-8", front: 1.6 },
    action: { type: "picture", target: "#atpihl-8", reveal: false },
  },
  {
    id: "picture-9",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "ATPIHL9", // apartment 3
    stand: { target: "#atpihl-9", front: 1.6 },
    action: { type: "picture", target: "#atpihl-9", reveal: false },
  },
  {
    id: "back-to-hall",
    section: "All the Places I Have Lived",
    space: "corridor",
    label: "Back to the hall",
    // Deeper in the corridor than him, looking back towards the landing:
    // his arrows home run away from you, past him.
    stand: { target: "#guide-avatar-b", distance: 2.2, bearing: 330 },
    action: { type: "guide", target: "#guide-avatar-b", line: "done" },
  },

  // ---- The Lottery of Forgotten Dreams (the park, then the map) -------------
  {
    id: "welcome-back",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Welcome back",
    // West of him: his arrows run east, away from you, to the park.
    stand: { target: "#guide-avatar", distance: 2.2, bearing: 250 },
    action: { type: "guide", target: "#guide-avatar", line: "back" },
  },
  {
    id: "park",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "The park",
    // At the end of the foyer guide's arrows, facing the park guide; his own
    // arrows run on east, to the wall.
    stand: { target: "#guide-avatar-a", distance: 1.8, bearing: 270 },
    action: { type: "guide", target: "#guide-avatar-a", line: "first" },
  },
  {
    id: "about-b",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "About this work",
    // Where his arrows end.
    stand: { target: "#info-terminal-b", front: 1.6 },
    action: { type: "none" },
  },
  {
    id: "about-b-read",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Reading: About this work",
    // The same spot: no fade, the text simply opens.
    stand: { target: "#info-terminal-b", front: 1.6 },
    action: { type: "info", target: "#info-terminal-b" },
  },
  {
    id: "wall",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "The wall",
    // Far enough back to take in the whole wall; look around first.
    stand: { target: "#zone-b-wall", front: 9 },
    action: { type: "none" },
  },
  {
    id: "wall-pictures",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Pictures from the wall",
    // The same spot: no fade, the first picture simply opens.
    stand: { target: "#zone-b-wall", front: 9 },
    action: { type: "wall", target: "#zone-b-wall", count: 6 },
  },
  {
    id: "ticket",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Ticket 485496",
    stand: { target: "#info-terminal-d", front: 1.6 },
    action: { type: "none" },
  },
  {
    id: "ticket-read",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Reading: Ticket 485496",
    // The same spot: no fade, the text simply opens.
    stand: { target: "#info-terminal-d", front: 1.6 },
    action: { type: "info", target: "#info-terminal-d" },
  },
  {
    id: "triptych",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "The triptych",
    stand: { target: "#zone-b-triptych-stack", front: 3.5 },
    action: { type: "none" },
  },
  {
    id: "triptych-pictures",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "The triptych, up close",
    stand: { target: "#zone-b-triptych-stack", front: 3.5 },
    action: { type: "wall", target: "#zone-b-triptych" },
  },
  {
    id: "lottery",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "The lottery animation",
    // In front of the screen, well inside the area where it plays.
    stand: { target: "#lottery-screen", front: 7 },
    action: { type: "none" },
  },
  {
    id: "to-map",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "To the map",
    // "Skip section" in the park stops here, before going on to the cinema.
    skipPoint: true,
    // In front of the terminal beside the statement. The visitor clicks it
    // (trigger in VR) and its own jump takes them onto the map.
    stand: { target: "#terminal-a", front: 1.6 },
    action: { type: "teleport", target: "#terminal-a" },
  },
  {
    id: "map",
    section: "The Lottery of Forgotten Dreams",
    space: "map",
    label: "The map",
    // Where the terminal's jump lands: the map's near edge, looking across.
    // Lifted 2.5 m onto a platform for an overview (eyes ~4 m up).
    stand: { target: "#terminal-b", front: 1.2, look: "#terminal-b-far", height: 2.5 },
    action: { type: "none" },
  },
  {
    id: "map-places",
    section: "The Lottery of Forgotten Dreams",
    space: "map",
    label: "Places on the map",
    // The visitor clicks the spheres themselves, still up on the platform.
    stand: { target: "#terminal-b", front: 1.2, look: "#terminal-b-far", height: 2.5 },
    action: { type: "spheres", target: "#zone-b-map-board" },
  },
  {
    id: "onwards",
    section: "The Lottery of Forgotten Dreams",
    space: "main",
    label: "Onwards",
    // "Skip section" from the map stops here too: his second line is the
    // way on to the cinema, and should not be skipped past.
    skipPoint: true,
    // East of him: his arrows to the cinema run west, away from you.
    stand: { target: "#guide-avatar-a", distance: 2.2, bearing: 90 },
    action: { type: "guide", target: "#guide-avatar-a", line: "done" },
  },

  // ---- Go East, Young Man (the cinema) -------------------------------------
  {
    id: "cinema",
    section: "Go East, Young Man",
    space: "main",
    label: "The cinema",
    // Out in the room from him, so he stands against the wall, not the screen.
    stand: { target: "#guide-avatar-c", distance: 2.2, bearing: 60 },
    action: { type: "guide", target: "#guide-avatar-c", line: "first" },
  },
  {
    id: "about-c",
    section: "Go East, Young Man",
    space: "main",
    label: "About this film",
    stand: { target: "#info-terminal-c", front: 1.5 },
    action: { type: "none" },
  },
  {
    id: "about-c-read",
    section: "Go East, Young Man",
    space: "main",
    label: "Reading: About this film",
    // The same spot: no fade, the text simply opens.
    stand: { target: "#info-terminal-c", front: 1.5 },
    action: { type: "info", target: "#info-terminal-c" },
  },
  {
    id: "film",
    section: "Go East, Young Man",
    space: "main",
    label: "The film",
    // On the screen's centre line, 8.5 m back (where the park guide's arrows
    // end).
    stand: { target: "#zone-c", distance: 8.5, bearing: 90 },
    action: { type: "film", target: "#zone-c" },
  },

  {
    id: "cinema-last",
    section: "Go East, Young Man",
    space: "main",
    label: "Before you go",
    // West of the cinema guide, so he and the start of his arrows (out of
    // the room, to the End terminal) are ahead and lead away from you.
    stand: { target: "#guide-avatar-c", distance: 2.2, bearing: 255 },
    action: { type: "guide", target: "#guide-avatar-c", line: "done" },
  },

  // ---- The end (back in the foyer) ------------------------------------------
  {
    id: "end",
    section: "The end",
    space: "main",
    label: "The end",
    // In the foyer, a step back from the start, the End terminal just right
    // of centre and the guide beside it (framed from the artist's own
    // headset view): 4.1 m from the terminal, looking 8 degrees left of it.
    stand: { target: "#end-terminal", distance: 4.1, bearing: 155, turn: 8 },
    // No more pink arrows on the foyer floor from here on.
    clearArrows: true,
    action: { type: "none" },
  },
];
