# KnightSim — UCF Campus Simulator (unofficial)

## Campus and bounds
University of Central Florida, Main Campus, Orlando FL. Full Gemini Blvd ring and central core, north to NorthView
(just past McCulloch Rd), south to Research Parkway, 1:1 scale.
- Bounds (S, W, N, E): 28.586, -81.209, 28.616, -81.186
- Origin: Reflecting Pond centroid, baked from OSM: 28.599676, -81.201911
- +x east, +z south, metres. Ground flat at y = 0 (Central Florida is flat; DEM optional later).

## Landmarks, most important first
Student Union, Reflecting Pond, John C. Hitt Library, Millican Hall, Memory Mall, Acrisure Bounce House,
Addition Financial Arena, Recreation and Wellness Center, John T. Washington Center, Towers at Knights Plaza,
Arboretum.

## Look and feel (user's words, verbatim)
> Detailed, accurate low-poly 3D that feels like a bright, sun-drenched Central Florida afternoon. Use warm beige
> stucco (`#D8CEBE`), terracotta accents (`#A65943`), reflective blue-green glass (`#3A5663`), bright sun-bleached
> concrete (`#DAD7CF`), and deep olive live oaks (`#384F32`), with a high warm-white sun (`#FFF5E4`), bright
> sky/ground hemisphere bounce so shadows stay cool blue-gray (never pitch black), ACES Filmic tone mapping (`1.1`
> exposure), subtle humid horizon fog (`#D2E4F0`), and toggleable moods for Afternoon, Golden Hour, Pop-Up Storm, and
> Campus Night.

### Reading
| Use | Hex |
|---|---|
| Stucco walls | #D8CEBE (base course darker #BDB09A) |
| Terracotta accents, trims, some roofs | #A65943 |
| Glass | #3A5663 |
| Concrete paving, walks, plazas | #DAD7CF |
| Live oaks | #384F32 (jitter ±hue/value) |
| Lawn | #7E9A4E (St. Augustine green, sun-bleached) |
| Asphalt | #6E6E6A |
| Water | #3F7F8C → sky reflection |
| Sun | #FFF5E4, high (≈60° at Afternoon) |
| Fog / horizon | #D2E4F0 |
| UI | warm black #15120D panels, text #FFF8E8, accent UCF gold #FFC904 |

Light: one directional sun with shadow map + hemisphere (sky #CFE3F5 / ground #B7A98C) so shade reads cool blue-grey.
ACES Filmic, exposure 1.1. Moods: Afternoon, Golden Hour, Pop-Up Storm (rain, dark clouds, lightning, wet ground),
Campus Night (deep blue, warm windows and lamps).

## Materials (researched, Dec 2026)
The original brief above asked for beige stucco everywhere; UCF's own design guidelines say otherwise, so ordinary
campus buildings now follow the sources (details and links in `tools/ucf_buildings.json`):
- Academic core: reddish-brown "UCF blend" brick (#87503C to #9B6750, browner on 1968-75 buildings), natural mortar,
  punched windows on the oldest buildings, cream brick (#E4D8C2) bands on 1996+ and silver metal (#B9BDC1) on 2005+.
  Brick coursing is drawn in the facade shader near the camera.
- Floors: UCF building inventory gross area / real OSM footprint (e.g. Millican 3, Trevor Colbourn Hall 5).
- Academic Village (Nike, Hercules, Neptune): cream stucco over brick, "Spanish villa", 4 storeys, tile hip roofs.
- Towers and Knights Plaza: resort-style stucco (precast); arena: glass, stucco, metal; stadium: brick-clad steel.
- Garages: precast concrete with open decks. Off-campus: stucco, shingle hip roofs on houses and small apartments.
- Landmarks matched to photos (Dec 2026), each on its real OSM footprint:
  - Student Union: stepped flat-roofed blocks (3, 4 and 3.5 storeys) of tan/buff brick (#C8A780) with thin red
    string courses over a red-brick ground storey, white roofs; a raised octagonal block in the middle crowned by
    a ribbed glass dome (aerial). Front: red-brick tower with round-arched doorway, round Pegasus window, square
    window. Solid, no interior.
  - Hitt Library: plain red-brown brick with narrow slot windows, metal coping, dark roof with a brick penthouse;
    the 1968 pond-side front has a band of vertical fins on the top floor and round brick stair towers at its
    ends (aerial). The 2020 north entry (green-glass curtain wall, gabled glass prow, deep metal roof) faces the
    open plaza toward the Union; the ~7 m walkway between the library and JTW is kept clear.
  - Mathematical Sciences: near-windowless brick with vertical piers, a light metal crown, and a row of small
    round-arched openings at the base on the Reflecting Pond side (read as the master plan's "UCF Arch").
  - John T. Washington Center: red brick split lengthwise by the translucent barrel-vault skylight arcade with
    cream columns (walkable); the arcade opens under a brick-gabled portico on big cream columns with a gold
    Pegasus emblem; across the front a cream colonnade, white canopy with a colourful mural fascia (an original
    abstract in the real mural's palette) and a dark standing-seam slope. Front faces away from the Union.
  - Millican Hall (aerial): square block under a deep white roof slab with a fin band below the fascia, carried
    by white branching "tree" columns; recessed dark lower floors; raised square on the roof; steps to the pond.
  - Classroom Building I (photo + aerial): curved four-storey front, brick over a cream cast-stone ground storey
    that opens as an arcade of square cream piers toward the pond; cream belt and cornice; round oculi.
  - Towers I-IV (aerials): cream stucco, coral and peach vertical stripes, teal pyramid cupolas; Knights Plaza
    retail with teal awnings; garages E/F/G match (coral stripes, teal-roofed stair towers); garage H brick piers
    with cream spandrels; garage D tan; both with dark pyramid-roofed stair towers. Garages A/B/C/I assumed like H.
  - Addition Financial Arena (aerials + photos): shallow curved grey roof, dark charcoal-blue crown band over a
    glass front in thin white bands, tan corner blocks (tall medallion tower on one side). The front faces its
    plaza: two white perforated pylons, tensile sails and a round seating ring (from their mapped outlines), palm
    rows, sphere bollards. No ground emblem (removed), no sponsor lettering.
  - The Venue: split from the arena's OSM outline at the neck, leaving the real narrow gap (bridge + red drum);
    grey metal panels with ribs, X-braced end bays, brick base, spiral ramps at its corners.
  - Acrisure Bounce House as of the 2026 season: new four-level Roth Tower on the west sideline (clubs, loge
    balconies, open-air Sky Suites) under a deep white canopy with pointed ends that shades the lower bowl; light
    grey bowl, brick base; east upper deck with a thin canopy; video board over the north end; black end zones
    with white KNIGHTS lettering. Source: UCF/news on the Roth Tower reopening (Aug 2026) + user photos.
  - Bounce House bowl (pre-renovation aerial + 360 photos, unchanged by the tower work): continuous rounded
    two-deck bowl with concourse and vomitories; silver benches, grey chairbacks west lower centre, black & gold
    seats east centre under the cabana canopy; thin white roofs on posts along both sidelines; dark canopy at the
    south end; video board on legs above the north rim; end-zone cabanas; dark base with brick piers outside.
  - Arena street details: Pegasus tower, ticket office and set-back pylon on the right; sphere bollards along the
    Gemini Blvd curb; arched metal canopies along East Plaza Dr on the arena and The Venue (tan frontage).
  - Soccer and Track Complex: pitch markings, eight lanes, aluminium stands from the mapped outlines (press box on
    the west stand), brick concession building, black fence, light poles.
  - Nicholson Fieldhouse / Wayne Densch: light grey metal sheds with darker pilasters (recently rebuilt; few
    current images).
  - John Euliano Park: grandstand arc behind home (grey seats, suite level, white sloping roof), dirt infield,
    red-brown warning track, black outfield wall, centre-field video board, six light poles; the practice halls
    (light grey walls, dark roofs) as the baseline wings of the mapped outline. Field from the mapped pitch.
  - Engineering district (aerials): Engineering II octagonal cream corner tower; Health Sciences I cream rotunda
    with colonnade at the centre of its pond-side front; brick-over-cream-base on Classroom Building II, Engineering II, Health Sciences I/II,
    Business Administration I; Research I grey metal panels with green accents.
Still approximate: the library's south/pond side, window patterns on ordinary buildings, The Venue, the Union's 2020 rear addition (red brick + cast stone + tall glass portal), its second small dome and the
curved block at its back, not yet modelled.

## What the player does
Walk and sprint at 1:1; fast-travel to landmarks; switch moods; ride the campus shuttle around Gemini Blvd;
building names on approach (banner) and on the map.

## Signature
- Spirit Splash: jump into the Reflecting Pond and collect floating rubber ducks (counter, one golden duck).

## Devices
Desktop and phones: floating stick, drag-look, sprint/jump/action buttons, safe areas.

## Host
Vercel (static). `vercel.json` sets cache headers.

### Athletics edge, Towers, Fairwinds, East Plaza Drive (pass 6)
- **Towers at Knights Plaza**: every tower is dressed from its real footprint. It has a taupe ground storey, cream upper walls, peach full-height bays at the wing ends and white cornices. Teal awnings run along the ground floor. The courtyard mouth is found from the footprint's convex hull, and the back wall facing it gets the dark-taupe entry tower with its white window column, arch and teal cupola. Edges that face East Plaza Drive become the two-storey terracotta retail podium, with cream columns, teal awnings and teal-capped corner turrets.
- **East Plaza Drive**: double yellow line, raised brick-paver crosswalks about every 55 m, palms both sides, black bell lamps with team-colour banners, string lights across the street, parallel-parked cars and concrete bench blocks.
- **Fairwinds Alumni Center**: the OSM outline includes the porte-cochère over the entry drive, so it is split into parts. The main wing (brick, arches, Bahama shutters, khaki hip roof) faces the lawn toward Pictor Lane, with a flat grey-over-brick block behind it. A glass atrium and brick stair tower connect it to a one-storey hip-roofed gatehouse by the West Plaza Dr / Gemini corner. The gateway (brick piers, white posts and X-trusses, khaki hip roof) stands over the drive itself, and a generic knight-on-horseback statue sits on a boulder in a planted bed by the corner sidewalk.
- **Soccer Practice Field**: black windscreen fence with KNIGHTS / SOCCER / CHARGE ON banners, goals, and ball-stop net poles on the road side.
- **Substation and masts**: built from OSM `power=substation` and portal / transformer / switch nodes, exported by `build_world.py` as `X`. It has a brick wall with piers, black chain-link fence and a silver rail, with gantries, transformers and switches inside. Cell masts are monopoles in fenced gravel compounds.
- **Soccer/track main stand**: open steel frame and diagonal bracing behind the rows, a stair up to the press box, brick-pier black iron fence along the back, and a concession block with a low tan hip-roof annex.
- **Surface lots**: stall stripes and instanced parked cars on every mapped lot (double rows where wide, edge rows where narrow).

### Memory Mall buildings and the Venue side door (pass 7)
- **Venue side entrance**: in the neck between the arena and The Venue, on the East Plaza Drive side. It has a recessed brick link, a black barrel-vault awning tunnel on thin posts with "THE VENUE" on its face, and a brick-paver forecourt. On the Venue side beside it is a 3-storey tan block, then dark banner panels (one yellow with X-bracing) on the grey wall. No logos.
- **Psychology Building**: three storeys of cream brick with red-brown bands and ribbon windows, plus grey metal fins. At the corner toward Memory Mall is a large rounded drum: glass behind white floor-slab rings, with a cream crown and red band and entry steps around its base. There is a glass stair bay where the drum meets the north wing, and a smaller rounded glass bay at the north-west corner.
- **Career Development Center**: red-brown brick with ribbon windows and tan pilasters. At the corner toward Memory Mall is a four-storey glass curtain-wall prism whose roof edge steps up to the front. Stacked sunshades run along the long face. A raised stone entry terrace with tan planter walls and a dark entry canopy wraps the glass corner inside the footprint, clear of the sidewalks. No logos.
- The soccer/track fence is now built only along its longest stretch that is clear of roads and the E Plaza Dr sidewalk; piers included.
- **Career Center lot**: parking inside the Pictor Lane loop behind the building, with asphalt, a long grass island with palms, stalls on both sides and parked cars.
- **Footbridges**: any mapped footway that crosses a pond becomes a bridge. It has a concrete deck with a slight hump, dark bronze steel trusses with X-braced bays and cable infill, a top rail and abutments, as on the Apollo Circle bridge over pond 1-F. Walk lamps are kept off water and bridges.

### Classroom Building II, the Union boardwalk, walkable decks (pass 8)
- **Walkable decks**: `world.addDeck()` registers raised walking surfaces (segment, half-width, end heights) in a 16 m grid, and `heightAt()` returns the deck height there. Pond footbridges and boardwalks use it, so the player walks on the deck rather than through it.
- **Boardwalk**: built from OSM `bridge=boardwalk` (and wood-surfaced footbridges), exported by `build_world.py` as `X.bw`, plus the footways inside the wood/scrub areas around the Student Union. It is a 3.5 m composite-plank deck about 0.55 m up, ramping down at free ends. It has slatted wooden rails (four boards and a cap; left open where another boardwalk joins), black gooseneck lamps with dome shades and black metal benches. A brick patio with tables and umbrellas sits where it meets the back of the Union. The swamp gets damp dark ground, tall pines and cypress, and a shrub understory.
- **Classroom Building II**: red-brown brick with cream cornice and string course. The cream ROTC front faces Memory Mall, with a rounded entrance drum, two tall columns at the glass recess, "ROTC" frieze, cream wings and a concave silver parapet behind. It also has a silver-and-glass stair bay, broad steps, and a ramp with white rails. A brick-pier colonnade runs along the side facing Classroom Building I, and there is a walled service yard with a silver/glass bay at the west end.

### Sunken swamp, Union dining terrace, shuttle stop, CB2 entrances (pass 9)
- **Sunken swamp**: the wood/scrub around the Student Union boardwalk is a height grid (`world.setSwamp`) that drops about 1.7 m below the surrounding ground. It eases down over ~6 m at the edges and stays level under buildings (13 m around the Union), roads and ordinary paths. The flat ground texture is cut away there and a vertex-coloured terrain mesh fills it. `heightAt()` follows it, so the player can step down into the swamp, and ponds inside it sit at the low level. Boardwalk posts and skirts reach the swamp floor. The forest is much denser: tall pines and cypress, a mid-storey and shrubs, planted only on the sunken ground, so the boardwalk reads as a corridor through the trees.
- **Union dining terrace**: brick pavers along every back wall facing the boardwalk. It has round tables with chairs and white umbrellas all the way along, a low concrete wall toward the boardwalk, and a clear stretch in front of the doors with steps, handrails and a canopy.
- **Shuttle stop**: the mapped shelter by the plaza at the end of the west boardwalk is a yellow hip-roofed shelter with a bench and stop sign. The paver plaza has bike racks with bikes and two parked utility carts.
- **Classroom Building II**: the slab by the stair-bay window is now a raised accessible walkway that rises along the brick wing to the door, with a curb wall and metal handrails, and it is walkable. Two entrances face Psychology (white-framed tall glass bays over doors, canopies, stoops, planters). The west end has a brick-walled utility yard (equipment, bins and doors) and a white-framed glass back entrance with steps.
- **Terrace limits (pass 9b)**: the Union dining terrace now runs only between the two main boardwalk arrivals at the back wall (the pair of junctions with the most boardwalk around them, at least 30 m apart), stopping about 3.5 m short of each. Between the terrace wall and the sunken swamp is a wooden deck, edged by the same slatted fence as the boardwalk. The fence is left open where boardwalks join.

### Union back deck and terraces (pass 10)
- **Continuous deck**: every back wall of the Student Union facing the boardwalks gets one wooden deck (composite plank colour, 0.12 m up). It runs from the wall out to where the swamp starts dropping, smoothed along each wall, with the corners between walls filled. Short stretches where the swamp is out of reach are bridged by interpolation. One slatted fence follows the outer edge with no breaks except where a boardwalk leaves into the swamp. Boardwalks stop at the deck's edge (no planks, posts or rails inside it), and their free ends ramp to the deck height there. Map footpaths under the deck are not drawn (`world.noPath`), so no white strips show through.
- **Raised brick dining terrace**: 0.75 m up behind a concrete retaining wall, between the two main boardwalk arrivals. Wide steps with steel rails lead up from the deck at its west end, in front of the main back entrance (tall white frame, two storeys of glass, double doors). Three cream-stone entrances with glass doors and canopies sit along the terrace. At the east end is the brick tower with the round teal medallion window and an arched doorway. Tables, chairs and white umbrellas stay clear of doors and stairs. All of it is walkable.
- **West dining area**: past the main entrance, half brick (by the wall) and half deck. It has picnic tables under black solar umbrellas with yellow charging boxes, round black tables with chairs, red-framed kitchen windows, and a black screened bin enclosure with a small kiosk box beyond.
- **Union back corrections (pass 10b)**: the stairs and tall white main entrance are now at the east end of the brick terrace, and the brick medallion tower with its arched door at the west end. West of the tower there is no deck: the boardwalk runs alone toward the bike/shuttle plaza, with a stacked concrete-block wall on the building side and a windowless brick wall behind it. The east dining area (past the main entrance) has picnic tables under black solar umbrellas on brick by the wall, round black tables with chairs on the wood, red-framed windows and exhaust fans. At the far end is a dark-green construction screen fence on blue feet; it is no longer there in real life, and it stays until there is a photo of what replaced it.
- **Union back corrections (pass 10c)**: the construction screen now stands at the far east end of the deck where the boardwalk fence ends, and the picnic and round tables continue up to it. The terrace is clear in front of the main entrance, and the cream door nearest it is gone (three remain). The deck now reaches past the medallion door, and a fence closes the deck's west edge from the wall to the swamp, open only for the bridge.
- **Union terrace geometry (pass 10d)**: the main entrance and its stairs now sit together on one terrace facet near the east end, with the stairs square to the door and a clear walk between them (no tables, and no cream door within 20 m). The retaining wall is one continuous line: each facet's outer edge is mitred to its neighbours, so inside and outside corners no longer cross the terrace. It breaks only for the stairs, with end walls only at the two outer ends.
- **Union deck fence (pass 10e)**: the swamp-side fence is now one smoothed line, built from every wall's fence points ordered along the building with backtracking points dropped, and the deck is widened to meet it. There are no more jogs where two stretches of deck meet.

### Pond 4-B2, Health Sciences I, Memory Mall (pass 11)
- **Pond 4-B2**: ponds touching the Union swamp are part of the sunken height grid. The water sits at the swamp's low level, about 1.4 m down, with ~6 m grass banks sloping to it, so it is no longer hidden under the flat ground. The boardwalk crosses it on posts.
- **Health Sciences I**: three storeys of dark red-brown brick with cream string courses and parapet, plus cream end blocks (the east one with a tall glass bay). The curved bay in the OSM outline is cut out of the brick and rebuilt as the entrance drum: recessed glass behind a half-ring of tall cream columns, banded windows above, and a cantilevered white louvered sunshade ring at the top. "Health Sciences I" is in bronze letters, with a paver plaza in front holding a palm planter and brick seat walls.
- **Memory Mall**: the generic tents, monument wall and flagpoles are gone. The three lawn panels now have low red-brick seat walls with concrete caps and bollard lights, open where walks cross. Palms line the walks, mixed with bald cypress and live oaks. At the south end, from OSM positions, is the Veterans' Commemorative Site: a round plaza with a red-brick ring, a central dark granite monument, six service pedestals and a curved seat wall, next to a 21 m US flagpole with the flag.
- **Memory Mall fixes (pass 11b)**: the brick seat walls are no longer around the big lawn panels. Instead, the small unnamed grass patches between the walks around the Veterans' site are raised ~0.6 m behind brick walls with concrete caps, with stainless bollard lights at the corners. The Veterans' Commemorative Site is rebuilt from street views, centred on the flagpole: a radially scored concrete floor in a red-brick ring, five white granite ribs fanning down from the pole base with round service seals, a black rail in front, and a half-round brick wall behind with a pyramid-studded cap. Two rough stone plaques on brick plinths flank the entry walk, with curved seat walls and bollards.
- **Pond banks**: lake-bank cells outside the woods keep grass colours instead of the dark swamp floor.
- **Coffee shop (formerly Starbucks)**: a one-storey pavilion on the south-west end of HS1. It has a brick base, dark storefront glass with two white-framed door pairs, a deep cream siding fascia, a grey slatted steel pergola over a brick patio with black tables and chairs, bins, and grey "MM" lamp posts. No sign or logo.
- **Memory Mall fixes (pass 11c)**: raised beds only between the two main walks (outer columns removed). The beds are `world.addPad` surfaces 0.7 m up, so you jump onto them and walking into them is blocked by the 0.5 m step rule. The memorial plaques shift sideways until clear of every walk. The walks around the south end of the mall are red concrete pavers. The coffee shop is now inside Health Sciences I's footprint: HS1 is cut back 8.5 m at its south-west end, and the pavilion and pergola sit in that space.
- **Memory Mall squares (pass 11d)**: all four columns of raised beds around the Veterans' site are back, and each square between the walks is red paver around its raised bed.
- **Paver extent (pass 11e)**: the red paver field is the convex hull of the bed squares, and walk overlays are red only inside it. Every other walk around the mall keeps the normal path colour.
- **Paver field (pass 11f)**: the field is rasterised. The bed-square hull is filled with pavers, covering the short walk stubs inside it. Long main walks are cut out as clean corridors with rounded ends, so they meet the brick smoothly with no overlap. Pieces cut off beyond them are dropped by a flood fill from the beds, and the memorial plaza is left clear.
- **Paver field (pass 11g)**: main walks that run along the field edge (within 6 m of it and parallel to it) stay on top as grey paths on the left, right and bottom. The brick fills only the area inside them.
- **Paver field (pass 11h)**: only the side walks parallel to the mall stay grey on top. The walks along the memorial side are brick again.
- **Pass 12 – HS1 coffee shop, Memory Mall trees, Health Sciences II + courtyard**:
  - The coffee shop pavilion and its pergola patio sit entirely inside the HS1 footprint (HS1 is cut back 12.5 m at its west end), so the walk beside it stays clear.
  - Memory Mall trees are planted only along the long sides of the lawn panels. Edges across the mall (the middle cross walks) get none.
  - Health Sciences II (`healthSciences2`): three-storey brick building matching HS1, with cream base, string courses and parapet; cream quoin blocks on the sharp corners; two rounded cream stair bays from the outline arcs; and a cream end block toward the mall with a tall glass bay, an entry canopy and two round red louvered vents (`_louver`).
  - Courtyard (`hsCourtyard`): built in a frame along HS1's courtyard wall.
    - HS2 side: an arcade of cream piers with a lintel, black benches and glazed doors.
    - HS1 side: doors with cream surrounds and a red louver.
    - Sculpture garden: an oval lawn ringed by lilies, dark cannas and flowers, with crape myrtles, shrubs at the far end, and a stainless swirl sculpture on a plinth with a sign.
    - A hedged live-oak planter with black benches.
    - Grey lamp poles.
- **Pass 13 – HS courtyard reworked, HS2 arcade + glass tower, SPRK**:
  - The courtyard is a bent court with a round central plaza, worked out from the outline: both buildings' outline arcs there are concave.
    - The plaza has concave cream bays on HS1 and HS2: gridded windows and four glass door pairs. It also has a hedged live-oak planter, black benches, disc-topped lamps and a directory sign.
    - NW arm (toward Memory Mall): HS1 ground-floor arcade with benches; HS2 brick over a cream band with red tiles and stacked round red louvers. Its bed is a hedged shrub garden with a tangled steel-ribbon sculpture.
    - SE arm (toward Engineering): the same HS1 arcade and HS2 band. Its bed is the swirl sculpture with an oval lawn, lilies, cannas and crape myrtles.
    - Each arm ends in a one-storey cream covered walkway (`link`): a solid red-tiled wall toward the court with openings where walks cross (found from the OSM walks), and piers on the outer side. It carries the walk that continues under HS2.
  - HS2 (`healthSciences2`):
    - Its outer edges are pulled in 3.4 m at ground level (`insetEdges`), so the upper floors stand on cream piers over a recessed arcade. The OSM walks at both court ends now pass under it instead of into a wall.
    - Round glass stair tower at the east corner over a columned porch, with the bronze name on the brick beside it.
    - The end toward the mall has a cream centre block with an oculus.
    - Upper-floor solids start at the arcade ceiling.
  - SPRK (`sprk`, the former Global UCF building, 2016):
    - Brick with cast-stone bands and dark metal sunshade fins.
    - Glass stair tower on the SE face by the curved SW end, and a two-storey brick-framed glass portal with a canopy in the curve.
    - A cream stone entry bay with a full-height curtain wall in the NW face's recess, and stone corner piers.
    - A pale roof with a band of solar panels. No lettering.
- **Pass 14 – courtyard colonnades, rename, README**:
  - Both courtyard covered walkways are now open colonnades on the court side too, with the same square cream columns as the outer side.
    - The columns are kept off the walks that pass through.
    - The tiles sit on the lintel.
  - The project is renamed KnightSim — UCF Campus Simulator (title screen, page title, package name).
  - The README is rewritten with in-game aerial renders in `docs/screenshots/`.
