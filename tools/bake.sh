#!/usr/bin/env sh
# Fetch real UCF footprints from OpenStreetMap (Overpass, falling back to the main OSM API) and bake data/world.json.
set -e
cd "$(dirname "$0")/.."
python3 -I tools/fetch_osm.py tools/ucf.overpassql data/osm.json
python3 -I tools/build_world.py data/osm.json data/world.json
echo "Baked data/world.json from OpenStreetMap. Reload the game."
