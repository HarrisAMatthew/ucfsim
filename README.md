# Charge On — walk UCF

An unofficial, walkable 3D model of the University of Central Florida Main Campus in the browser (three.js, no
framework). Not affiliated with or endorsed by UCF.

## Run it locally
    npm install
    npm run dev          # serves http://localhost:8080 (plain ES modules, no build step)

## Real map data
`data/world.json` is baked from real OpenStreetMap data (fetched 2026-12-10): 869 building footprints, 2,253
roads and walkways, 1,206 lawns, lakes, lots and pitches, and mapped trees, from NorthView to Research Parkway and
the full Gemini ring. The origin is the Reflecting Pond centroid (28.599676, -81.201911). To re-bake with fresh data:

    npm run bake         # tools/fetch_osm.py -> data/osm.json -> tools/build_world.py -> data/world.json

The fetch tries Overpass first and falls back to the main OSM API in four tiles if Overpass refuses.
Landmarks snap to the matching OSM building (by name, near their real spot) and replace it; the Towers at Knights
Plaza dress the real Tower I-IV footprints. Building materials, floor counts and roofs come from UCF's design
guidelines and building inventory: see `tools/ucf_buildings.json` and the Materials section of DESIGN.md. `tools/provisional_world.py` still builds the old offline layout.

## Deploy to Vercel
    npm run build        # bundles + minifies + hashes into dist/
    npx vercel deploy --prod

`vercel.json` already sets the build command, output folder and cache headers. Before deploying, run the headless
boot check: `python3 tools/check.py http://localhost:8080/index.html /tmp/check '[]'` (needs Playwright).

## Controls
Desktop: click to look · WASD move · Shift sprint · Space jump · E board/leave the shuttle · F fast travel · M map ·
N building names · 1–4 moods · Esc menu. Phone: left thumb moves (past the rim sprints), right thumb looks.

## Debug handles (browser console)
`game.tp(x, z)`, `game.goto('library')`, `game.mood('storm')`, `game.step(60)`, `game.bench(120)`.

## Credits and licences
- Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright). A baked `world.json` from
  OSM is a derivative database under the ODbL.
- three.js (MIT). Archivo font (SIL OFL) via Google Fonts.
- All models, the round Pegasus window art (a generic winged horse) and the mural panel are original.
