# KnightSim — UCF Campus Simulator

![KnightSim: the UCF Main Campus from above](docs/screenshots/campus-overview.jpg)

**A walkable, 1:1 3D model of the University of Central Florida Main Campus that runs in your browser.**
It is built on real OpenStreetMap data and plain three.js (no framework). Every landmark is modelled by hand from photos
and street-level views.

> Unofficial fan project, not affiliated with or endorsed by UCF.

---

## What you can do

- **Walk the whole campus at real scale.** Go from the Reflecting Pond and the John C. Hitt Library out to the
  Bounce House, the Arena and the Gemini ring.
- **Jump onto things.** Raised planters, decks and boardwalks all have real heights and collisions.
- **Ride the shuttle** around Gemini Boulevard (press **E** at a stop).
- **Fast travel** between landmarks, or open the full **campus map**.
- **Spirit Splash:** collect all 25 rubber ducks bobbing in the Reflecting Pond. One of them is gold.
- **Four moods:** a clear afternoon, golden hour, a pop-up Florida storm, and campus at night.
- **Play on a phone** with twin-thumb touch controls.

## Areas worked on in detail

| | |
|---|---|
| ![Reflecting Pond](docs/screenshots/reflecting-pond.jpg) **Reflecting Pond & the core**: Hitt Library, Millican Hall, the Mathematical Sciences Building, and the pond with its fountain. | ![Student Union](docs/screenshots/student-union-boardwalk.jpg) **Student Union back side**: a sunken swamp under a thick forest, a raised wooden boardwalk with matching fences, brick and wood dining terraces, and the bike path to the shuttle stop. |
| ![Memory Mall](docs/screenshots/memory-mall.jpg) **Memory Mall**: the long lawn lined with palms and oaks, raised brick planters you can jump onto, the red paver field, and the Veterans' Commemorative Site with its flagpole. | ![Health Sciences](docs/screenshots/health-sciences-courtyard.jpg) **Health Sciences I & II**: HS1's entrance drum and its coffee shop, HS2's arcade and round glass tower, and the courtyard between them with its sculpture gardens, central oak plaza and covered walkways. |
| ![SPRK](docs/screenshots/sprk.jpg) **SPRK** (formerly Global UCF): brick and cast stone, a glass stair tower, a recessed two-storey portal and rooftop solar panels. | ![Fairwinds, Career Center, Psychology](docs/screenshots/fairwinds-career-psychology.jpg) **North end of Memory Mall**: the Career Development Center, Psychology, Classroom Building I & II, the pond footbridge, and the Fairwinds Alumni Center gateway. |
| ![Arena and Towers](docs/screenshots/arena-towers.jpg) **Arena & Knights Plaza**: Addition Financial Arena and The Venue, the plaza pylons and shade sails, and the Towers at Knights Plaza. | ![Bounce House](docs/screenshots/bounce-house-track.jpg) **Athletics**: the Bounce House with the 2026 Roth Tower, the soccer & track complex, the practice field, John Euliano Park, and the substation. |

## How it's made

- **Real map data.** `data/world.json` is baked from OpenStreetMap (fetched 2026-12-10), from NorthView to Research
  Parkway and the full Gemini ring. It holds:
  - 869 building footprints
  - 2,253 roads and walkways
  - 1,206 lawns, lakes, lots and pitches
  - mapped trees

  The origin is the Reflecting Pond centroid (28.599676, -81.201911), with x pointing east.
- **Hand-built landmarks.** Each landmark in `src/landmarks.js` finds its real OSM footprint by name and replaces the
  generic building with a detailed model. Arcades, bays, entrances and plazas follow the footprint itself.
- **Materials from UCF's own guidelines.** Brick colours, floor counts and roofs come from UCF's design guidelines and
  building inventory (`tools/ucf_buildings.json`).
- **Terrain features.** These include sunken swamps, walkable decks and boardwalks, raised pads, and pond levels.
- **Design log.** Every pass, and the reasoning behind each model, is recorded in [DESIGN.md](DESIGN.md).

## Run it locally

```bash
npm install
npm run dev          # http://localhost:8080 — plain ES modules, no build step
```

Re-bake the map with fresh OSM data:

```bash
npm run bake         # tools/fetch_osm.py → data/osm.json → tools/build_world.py → data/world.json
```

The fetch tries Overpass first. If Overpass refuses, it falls back to the main OSM API in four tiles.

## Deploy

```bash
npm run build        # bundles, minifies and hashes into dist/
npx vercel deploy --prod
```

`vercel.json` already sets the build command, output folder and cache headers. Before deploying, run the headless
boot check (needs Playwright):

```bash
python3 tools/check.py http://localhost:8080/index.html /tmp/check '[]'
```

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Look | Click, then move the mouse | Right thumb |
| Move / sprint | WASD / Shift | Left thumb (push past the rim, or Sprint) |
| Jump | Space | Jump button |
| Board or leave the shuttle | E | Ride |
| Fast travel · map · names | F · M · N | Travel · Map |
| Change mood | 1–4 | Mood |
| Menu | Esc | Menu |

## Debug handles (browser console)

`game.tp(x, z)` · `game.goto('library')` · `game.mood('storm')` · `game.step(60)` · `game.bench(120)`

## Project layout

```
index.html            title screen, HUD and styles
src/                  game loop, world builder, player, landmarks
data/world.json       baked campus (OSM-derived)
tools/                OSM fetch/bake scripts, headless checks
docs/screenshots/     README images (rendered in-game)
DESIGN.md             design notes for every pass
```

## Credits and licences

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The baked `world.json` is a
  derivative database under the ODbL.
- three.js (MIT). Archivo font (SIL OFL) via Google Fonts.
- All models are original, including the generic winged-horse window art and the mural panel. The game uses no
  sponsor logos or wordmarks.
- All screenshots in this README are rendered from the game itself.
