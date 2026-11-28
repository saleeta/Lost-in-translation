/* Pre-planned art for Level 1. Everything listed here is prepared in advance and stored in assets/.
   Only an off-menu request from the learner is drawn live, and it still follows these rules:
   the shared art style, a real-world size from SIZES, and placement by the stage manager
   (no overlap with faces/dialogue, never off-screen, tray if there is no room).
   tools/check_assets.js verifies that every file below exists and is valid SVG. */
window.ASSETS_DE_A2_BAKERY = {
  style: 'on its own, seen from the front',   // the guide: name one thing, with its colour, pose or view if you care

  backdrop: {file:'assets/de-a2-l1/bakery.svg', foreground:/counter|door panel|door frame|base panel/i, surface:/counter top/i},

  // every character: six fixed expressions + optional boss form
  cast: {
    krueger: {dir:'assets/cast/baker/', expressions:['neutral','happy','confused','surprised','sorry','thinking'], boss:'assets/cast/baker/monster.svg'},
    jonas:   {dir:'assets/cast/jonas/', expressions:['neutral','happy','confused','surprised','sorry','thinking']},
  },

  // props sold in this level (prepared art, real width in cm)
  props: {
    broetchen:'assets/de-a2-l1/broetchen.svg', roggenbrot:'assets/de-a2-l1/roggenbrot.svg', brezel:'assets/de-a2-l1/brezel.svg',
    laugenstange:'assets/de-a2-l1/laugenstange.svg', kuchen:'assets/de-a2-l1/kuchen.svg', tasche:'assets/de-a2-l1/tasche.svg',
  },

  // real-world widths (cm) for things a learner might ask for. Unknown words fall back to `default`.
  SIZES: {
    default:18,
    ei:6, eier:6, apfel:8, äpfel:8, orange:8, zitrone:7, banane:18, tomate:7, kartoffel:8, karotte:16,
    latte:9, 'latte macchiato':9, cappuccino:9, espresso:6, kakao:9, berliner:10, donut:10, zimtschnecke:10, käsekuchen:12, apfelstrudel:14, baguette:60, orangensaft:8,
    kaffee:9, tee:9, tasse:9, becher:10, glas:8, flasche:8, milch:9, saft:9, wasser:8, bier:8, wein:8,
    käse:14, wurst:20, schinken:18, butter:10, marmelade:8, honig:8, schokolade:16, keks:6, kekse:6, croissant:14,
    muffin:8, torte:26, pizza:30, sandwich:15, salat:20, suppe:16, nudeln:14, reis:12, fisch:28, fleisch:20, ei_gekocht:6,
    blume:30, blumen:30, buch:20, zeitung:30, handy:8, schlüssel:7, kerze:6, geld:14, katze:45, hund:60, maus:9,
    auto:90, fahrrad:90, tisch:90, stuhl:45, computer:40,
  },
  sizeFor(name){
    const k = String(name||'').toLowerCase().trim();
    return this.SIZES[k] ?? this.SIZES[k.replace(/(n|en|e|s|er)$/,'')] ?? this.SIZES.default;
  },
  // anything bigger than this is shown as a small "picture card" instead of to scale (a car on a counter looks absurd)
  maxOnCounterCm: 40,
};
