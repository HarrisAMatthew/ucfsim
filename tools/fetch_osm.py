#!/usr/bin/env python3
"""Fetch raw OSM data for the campus bounds into data/osm.json (Overpass-style JSON).

Tries the Overpass API first (one request, pre-filtered). If Overpass refuses or errors, falls back to the
main OpenStreetMap API (/api/0.6/map), fetched in 2x2 tiles to stay under its 50,000-node limit and merged.
build_world.py filters what it needs either way.

Usage: python3 -I tools/fetch_osm.py tools/ucf.overpassql data/osm.json
"""
import json, sys, time, urllib.parse, urllib.request

S, W, N, E = 28.586, -81.209, 28.616, -81.186
UA = {"User-Agent": "charge-on-campus-bake/1.1"}

def get(url, data=None, timeout=200):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8")

def overpass(query):
    txt = get("https://overpass-api.de/api/interpreter", urllib.parse.urlencode({"data": query}).encode())
    d = json.loads(txt)
    if "error" in d or not d.get("elements"):
        raise RuntimeError(d.get("error") or d.get("remark") or "empty result")
    return d

def osm_api():
    ms, me = (S + N) / 2, (W + E) / 2
    seen, out = set(), []
    for t in [(W, S, me, ms), (me, S, E, ms), (W, ms, me, N), (me, ms, E, N)]:
        d = json.loads(get("https://api.openstreetmap.org/api/0.6/map.json?bbox=" + ",".join(f"{v:.6f}" for v in t)))
        for e in d["elements"]:
            k = (e["type"], e["id"])
            if k in seen: continue
            seen.add(k)
            o = {"type": e["type"], "id": e["id"]}
            for f in ("lat", "lon", "nodes", "members", "tags"):
                if f in e: o[f] = e[f]
            out.append(o)
        time.sleep(1)
    return {"version": 0.6, "generator": "openstreetmap.org api 0.6 map, 4 tiles merged",
            "osm3s": {"copyright": "The data included in this document is from www.openstreetmap.org. The data is made available under ODbL."},
            "elements": out}

def main(qfile, dst):
    try:
        d = overpass(open(qfile).read()); src = "Overpass"
    except Exception as ex:
        print(f"Overpass unavailable ({str(ex)[:120]}); using the OpenStreetMap API instead.")
        d = osm_api(); src = "OSM API"
    json.dump(d, open(dst, "w"), separators=(",", ":"), ensure_ascii=False)
    print(f"{src}: {len(d['elements'])} elements -> {dst}")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
