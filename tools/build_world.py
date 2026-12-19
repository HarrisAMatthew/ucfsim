#!/usr/bin/env python3
"""Bake data/osm.json (raw Overpass JSON) into data/world.json (local decimetres).

Usage: python3 -I tools/build_world.py data/osm.json data/world.json
Coordinates: +x east, +z south, metres, origin at the Reflecting Pond. Stored as int decimetres.
"""
import json, math, re, sys

BBOX = (28.586, -81.209, 28.616, -81.186)  # S, W, N, E
LAT0, LON0 = 28.6016, -81.2005             # replaced by the pond centroid when found
KZ = 110574.0

def num(v):
    if v is None: return None
    m = re.search(r"[-+]?\d*\.?\d+", str(v))
    return float(m.group()) if m else None

def dp(pts, eps):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    dx, dz = b[0]-a[0], b[1]-a[1]; L = math.hypot(dx, dz) or 1e-9
    imax, dmax = 0, 0.0
    for i in range(1, len(pts)-1):
        p = pts[i]
        d = abs(dz*(p[0]-a[0]) - dx*(p[1]-a[1])) / L if L > 1e-6 else math.hypot(p[0]-a[0], p[1]-a[1])
        if d > dmax: imax, dmax = i, d
    if dmax > eps:
        return dp(pts[:imax+1], eps)[:-1] + dp(pts[imax:], eps)
    return [a, b]

def area(r):
    s = 0.0
    for i in range(len(r)):
        x1, z1 = r[i]; x2, z2 = r[(i+1) % len(r)]
        s += x1*z2 - x2*z1
    return s/2

def stitch(ways):
    """Join member ways (lists of node ids) into closed rings."""
    ways = [list(w) for w in ways if len(w) > 1]
    rings = []
    while ways:
        cur = ways.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == cur[-1]: cur += w[1:]
                elif w[-1] == cur[-1]: cur += w[::-1][1:]
                elif w[-1] == cur[0]: cur = w[:-1] + cur
                elif w[0] == cur[0]: cur = w[::-1][:-1] + cur
                else: continue
                ways.pop(i); changed = True; break
        if cur[0] == cur[-1] and len(cur) >= 4: rings.append(cur)
    return rings

# ---------- Appearance: materials, floors and roofs from research ----------
# See tools/ucf_buildings.json for the sources. Colours are sun-bleached versions of the real materials.
BRICK = {"old": ["#87503C", "#8D5640", "#834C3A"],      # 1968-75: reddish-brown "UCF blend", austere
         "mid": ["#8B5641", "#925D46", "#87523F"],      # 1976-95
         "new": ["#94614A", "#9B6750", "#8F5C46"]}      # 1996+: same blend, lighter mix with cream accents
CREAM, CAST, METAL, TEAL = "#E4D8C2", "#D6CEBF", "#B9BDC1", "#3E9C8C"
ROOF_FLAT, ROOF_TILE = "#DAD8D2", "#A65943"   # campus flat roofs are white membrane (aerial photos)
SHINGLE = ["#6F6A64", "#5E5953", "#7A6F63", "#66605A"]
STUCCO = ["#E6DED0", "#DCCFB9", "#EDE6D8", "#D7CDBD", "#E3D6C0"]
GREEK = re.compile(r"^[\u0391-\u03A9\u03B1-\u03C9]+$|^(TKE|BPW Scholarship House)$")

def dec_ring(p): return [(p[i]/10, p[i+1]/10) for i in range(0, len(p), 2)]

def in_ring(x, z, r):
    c = False
    for i in range(len(r)):
        (x1, z1), (x2, z2) = r[i], r[i-1]
        if (z1 > z) != (z2 > z) and x < (x2-x1)*(z-z1)/(z2-z1) + x1: c = not c
    return c

def style_buildings(B, campus):
    import os
    facts = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ucf_buildings.json")))["buildings"]
    for rec in B:
        t = rec.pop("_t"); name = rec.get("n", ""); b = t["b"]; a = t["a"]
        ring = dec_ring(rec["p"]); cx = sum(x for x, _ in ring)/len(ring); cz = sum(z for _, z in ring)/len(ring)
        on = any(in_ring(cx, cz, r) for r in campus)
        f = facts.get(name); year, gsf, ext = (f + [{}])[:3] if f else (None, None, {})
        look = ext.get("look")
        R = (abs(rec["i"]) * 2654435761) % 1000 / 1000.0
        pick = lambda arr: arr[int(R * len(arr)) % len(arr)]
        k = rec["k"]
        if not look:
            if k == "park": look = "garage"
            elif GREEK.search(name): look = "greek"
            elif b in ("house", "detached", "semidetached_house", "bungalow"): look = "house"
            elif k == "stad": look = "stadium"
            elif not on: look = "offcampus"
            elif k == "res": look = "campus_res"
            else: look = "campus"
        # floors: OSM levels > inventory floor area / footprint > rule of thumb
        lv = t["lv"] or ext.get("levels")
        if not lv and gsf and a > 50: lv = max(1, min(8, round(gsf * 0.0929 / a)))
        if look == "village" and not ext.get("levels"): lv = 4 if (gsf or 0) > 10000 else 1   # "4 storeys, 40 ft"
        if lv and k == "park": lv = max(lv, 4)              # inventory GSF repeats one template value for B/C/D/I
        if lv and look == "campus" and a > 2000: lv = max(lv, 2)   # big footprints wrapping courtyards
        if not lv:
            if look in ("house",): lv = 1
            elif look == "greek": lv = 2
            elif look == "offcampus":
                lv = 1 if (t["shop"] or b in ("retail", "commercial", "yes", "church", "service")) and a < 4000 else (2 if a < 600 else 3)
            elif look == "garage": lv = 5
            else: lv = 1 if a < 250 else 2 if a < 1200 else 3 if a < 3500 else 4
        fh = {"metalshed": 5.6, "garage": 3.2, "village": 3.05, "lakeclaire": 3.0, "house": 3.0, "greek": 3.2,
              "campus_res": 3.2, "offcampus": 3.4 if lv > 1 else 5.5, "modern": 3.4}.get(look, 4.3)
        if t["hgt"]: h = rec["h"] / 10
        elif k == "stad": h = rec["h"] / 10
        elif b in ("shed", "kiosk", "carport", "hut", "roof"): h = 3.5
        else: h = lv * fh + (1.2 if look in ("campus", "campus_res", "garage", "modern", "plaza") else 0.4)
        rec["h"] = round(h * 10); rec["l"] = int(lv); rec["f"] = round(fh * 10)
        if year: rec["y"] = year
        st = {}
        if look in ("campus", "campus_res"):
            era = "old" if (year or 1990) <= 1975 else "mid" if year and year <= 1995 else "new" if year else "mid"
            st = {"c": pick(BRICK[era]), "rc": ROOF_FLAT, "br": 1,
                  "s": 1 if era == "old" or look == "campus_res" else 2, "ac": CAST, "ab": "cap"}
            if year and year >= 1996: st.update(ac=CREAM, ab="floors")
            if year and year >= 2005: st.update(ab="metal", ac=METAL)
        elif look == "village":   # Academic Village: stucco over brick, Spanish villa, tile roofs
            st = {"c": pick(["#E8D6B6", "#E3CFAD", "#EADCC0"]), "rc": ROOF_TILE, "s": 1, "rf": "hip", "ac": "#C9A783", "ab": "cap"}
        elif look == "lakeclaire":
            st = {"c": pick(["#DDD0BB", "#E2D6C2"]), "rc": pick(SHINGLE), "s": 1, "rf": "hip"}
        elif look == "greek":
            st = {"c": pick(STUCCO + BRICK["new"]), "rc": pick(SHINGLE), "s": 1, "rf": "hip"}
            st["br"] = 1 if st["c"] in BRICK["new"] else 0
        elif look == "house":
            st = {"c": pick(STUCCO), "rc": pick(SHINGLE), "s": 1, "rf": "hip"}
        elif look == "garage":    # precast concrete decks
            st = {"c": pick(["#CFCAC0", "#D4D0C7"]), "rc": "#B5B1A8", "s": 4, "ac": "#BDB7AC", "ab": "cap"}
        elif look == "stadium":
            st = {"c": BRICK["new"][0], "rc": "#8E9296", "s": 0, "br": 1}
        elif look == "plaza":     # Knights Plaza retail (aerial): cream stucco, teal awnings, teal cupolas, peach pilasters
            st = {"c": "#EADCC6", "rc": ROOF_FLAT, "s": 1, "awn": TEAL, "pil": "#E2B49A", "pe": 12, "st": TEAL, "stc": "#EADCC6", "ac": "#E2B49A", "ab": "cap"}
        elif look == "garage_towers":   # E/F/G match the Towers: cream with coral stripes, teal-roofed stair towers
            st = {"c": "#EFE3D2", "rc": "#B5B1A8", "s": 4, "pil": "#D98466", "pe": 16, "pw": 3.2, "st": TEAL, "stc": "#E6B39A", "ac": "#E6B39A", "ab": "cap"}
        elif look == "garage_brick":    # H (aerial): brick piers, cream spandrels, dark pyramid-roofed stair towers
            st = {"c": "#DDD1BC", "rc": "#B5B1A8", "s": 4, "pil": "#A65A45", "pe": 9, "pw": 2.8, "st": "#5B4B45", "stc": "#A65A45", "ac": "#A65A45", "ab": "cap"}
        elif look == "garage_tan":      # D (aerial): tan precast, dark-roofed stair towers
            st = {"c": "#D7C5A6", "rc": "#B5B1A8", "s": 4, "st": "#5B4B45", "stc": "#C9AE88", "ac": "#C9AE88", "ab": "cap"}
        elif look == "creambase":       # brick above a cream cast-stone ground storey, cream cornice (photos/aerials)
            st = {"c": pick(BRICK["new"]), "rc": ROOF_FLAT, "br": 1, "s": 1, "bs": "#E4D9C4", "ac": "#E4D9C4", "ab": "cap"}
        elif look == "metalshed":       # Nicholson Fieldhouse / Wayne Densch (street view): light grey metal, darker pilasters, low hip roof
            st = {"c": "#C9CCCB", "rc": "#B9BDBE", "s": 0, "pil": "#7F8689", "pe": 9, "pw": 1.4, "rf": "hip", "ac": "#8E9497", "ab": "cap"}
        elif look == "metalpanel":      # Research I (aerial): grey metal panels, glass bands, green accent panels
            st = {"c": "#B9BEC1", "rc": ROOF_FLAT, "s": 2, "pil": "#7E9A6A", "pe": 40, "pw": 8, "ac": METAL, "ab": "metal"}
        elif look == "modern":
            st = {"c": pick(["#E9E7E2", "#DEDCD6"]), "rc": ROOF_FLAT, "s": 2, "ac": METAL, "ab": "metal"}
        else:                     # off-campus apartments, shops, offices
            res = b in ("apartments", "residential", "dormitory")
            st = {"c": pick(STUCCO), "rc": ROOF_FLAT, "s": 1 if res else 2}
            if res and a < 2500: st.update(rf="hip", rc=pick(SHINGLE))
        rec.update(st)

def main(src, dst):
    global LAT0, LON0
    raw = json.load(open(src))
    els = raw["elements"]
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way"}
    rels = [e for e in els if e["type"] == "relation"]

    # Origin: Reflecting Pond centroid if named in the data.
    for w in ways.values():
        t = w.get("tags", {})
        if "reflecting" in t.get("name", "").lower() and (t.get("natural") == "water" or t.get("water")):
            ll = [nodes[n] for n in w["nodes"] if n in nodes]
            LAT0 = sum(p[0] for p in ll)/len(ll); LON0 = sum(p[1] for p in ll)/len(ll)
            break
    KX = 111320.0 * math.cos(math.radians(LAT0))
    proj = lambda ll: ((ll[1]-LON0)*KX, -(ll[0]-LAT0)*KZ)

    def ring_of(nids, eps):
        pts = [proj(nodes[n]) for n in nids if n in nodes]
        if len(pts) < 4: return None
        if pts[0] == pts[-1]: pts = pts[:-1]
        closed = pts + [pts[0]]
        s = dp(closed, eps)[:-1]
        if len(s) < 3: return None
        if area(s) > 0: s.reverse()  # consistent winding (clockwise in x/z = CCW seen from above)
        return s

    def line_of(nids, eps):
        pts = [proj(nodes[n]) for n in nids if n in nodes]
        return dp(pts, eps) if len(pts) >= 2 else None

    enc = lambda pts: [v for p in pts for v in (round(p[0]*10), round(p[1]*10))]

    B, R, A, T = [], [], [], []
    X = {"p": [], "sub": [], "bw": []}
    def building(tags, outer, holes, oid):
        b = tags.get("building") or tags.get("building:part")
        if b in ("roof", "construction", "no", "ruins") or tags.get("location") == "underground": return
        a = abs(area(outer))
        if a < 12: return
        h = num(tags.get("height"))
        lv = num(tags.get("building:levels"))
        minh = num(tags.get("min_height")) or 0
        if h is None:
            if lv: h = lv*3.7 + 1.5
            elif b in ("house", "detached"): h = 7
            elif b in ("shed", "kiosk", "carport", "hut", "service"): h = 3.5
            elif b in ("garage", "garages", "warehouse"): h = 9
            elif b in ("parking",): h = 16
            else: h = min(9 + math.sqrt(a)/6, 19)
        kind = "res" if b in ("dormitory", "apartments", "residential", "house") else \
               "park" if (b == "parking" or tags.get("amenity") == "parking") else \
               "stad" if b in ("stadium", "grandstand") else \
               "hall" if b in ("sports_hall", "arena", "sports_centre") else "edu"
        rec = {"i": oid, "k": kind, "h": round(h*10), "p": enc(outer)}
        if minh: rec["m"] = round(minh*10)
        if tags.get("name"): rec["n"] = tags["name"]
        if lv: rec["l"] = int(lv)
        hh = [enc(hr) for hr in holes if abs(area(hr)) > 20]
        if hh: rec["hs"] = hh
        rec["_t"] = {"b": b, "a": a, "hgt": num(tags.get("height")) is not None, "lv": lv,
                     "shop": bool(tags.get("shop")), "amenity": tags.get("amenity", "")}
        B.append(rec)

    def area_kind(t):
        if t.get("natural") == "water" or t.get("water") or t.get("landuse") in ("basin", "reservoir"): return "water"
        if t.get("natural") in ("wood",) or t.get("landuse") == "forest": return "wood"
        if t.get("natural") in ("scrub", "heath"): return "scrub"
        if t.get("natural") == "wetland": return "wet"
        if t.get("leisure") in ("pitch",): return "pitch"
        if t.get("leisure") in ("track",): return "track"
        if t.get("amenity") == "parking" and t.get("parking") not in ("multi-storey", "underground"): return "lot"
        if t.get("leisure") in ("park", "garden", "playground") or t.get("landuse") in ("grass", "meadow", "recreation_ground", "village_green") or t.get("natural") in ("grassland",): return "grass"
        if t.get("natural") == "sand": return "sand"
        if t.get("highway") == "pedestrian" or t.get("place") == "square" or t.get("area:highway"): return "plaza"
        return None

    WID = {"motorway": 16, "trunk": 16, "primary": 14, "secondary": 12, "tertiary": 10, "unclassified": 7,
           "residential": 7, "service": 5.5, "living_street": 6, "pedestrian": 6, "footway": 3, "path": 2.5,
           "cycleway": 2.5, "steps": 3, "track": 3, "busway": 7, "primary_link": 7, "secondary_link": 7, "tertiary_link": 7}

    for w in ways.values():
        t = w.get("tags", {})
        if not t: continue
        closed = w["nodes"][0] == w["nodes"][-1]
        if "building" in t or "building:part" in t:
            if closed:
                r = ring_of(w["nodes"], 0.5)
                if r: building(t, r, [], w["id"])
            continue
        hw = t.get("highway")
        if hw in WID and t.get("area") != "yes":
            if t.get("access") == "private" and hw == "service": pass
            l = line_of(w["nodes"], 0.6)
            if l:
                wd = num(t.get("width")) or (num(t.get("lanes")) and num(t.get("lanes"))*3.4) or WID[hw]
                kind = "road" if hw not in ("footway", "path", "cycleway", "steps", "pedestrian", "track") else "walk"
                if hw == "service" and t.get("service") == "parking_aisle": kind = "aisle"
                rec = {"k": kind, "w": round(min(wd, 24)*10), "p": enc(l)}
                if t.get("name"): rec["n"] = t["name"]
                if t.get("bridge"): rec["br"] = 1
                R.append(rec)
            continue
        if t.get("natural") == "tree_row":
            l = line_of(w["nodes"], 0.5)
            if l:
                for i in range(len(l)-1):
                    (x1, z1), (x2, z2) = l[i], l[i+1]
                    n = max(1, int(math.hypot(x2-x1, z2-z1)/8))
                    for j in range(n):
                        T.append((x1+(x2-x1)*j/n, z1+(z2-z1)*j/n))
            continue
        k = area_kind(t)
        if k and closed:
            r = ring_of(w["nodes"], 1.0)
            if r and abs(area(r)) > 20:
                rec = {"k": k, "p": enc(r)}
                if t.get("name"): rec["n"] = t["name"]
                A.append(rec)
        elif t.get("amenity") in ("university", "college") and closed:
            r = ring_of(w["nodes"], 2.0)
            if r: A.append({"k": "campus", "p": enc(r), "n": t.get("name", "")})

    for rel in rels:
        t = rel.get("tags", {})
        outers = [ways[m["ref"]]["nodes"] for m in rel.get("members", []) if m["type"] == "way" and m.get("role") == "outer" and m["ref"] in ways]
        inners = [ways[m["ref"]]["nodes"] for m in rel.get("members", []) if m["type"] == "way" and m.get("role") == "inner" and m["ref"] in ways]
        orings = [ring_of(r, 0.5) for r in stitch(outers)]
        irings = [ring_of(r, 0.5) for r in stitch(inners)]
        orings = [r for r in orings if r]; irings = [r for r in irings if r]
        if "building" in t:
            for o in orings: building(t, o, irings, rel["id"])
        else:
            k = area_kind(t) or ("campus" if t.get("amenity") in ("university", "college") else None)
            if k:
                for o in orings:
                    rec = {"k": k, "p": enc(o)}
                    if t.get("name"): rec["n"] = t["name"]
                    if irings and k != "campus": rec["hs"] = [enc(i) for i in irings]
                    A.append(rec)

    # Stadium names often sit on a leisure=stadium outline while the stands are separate, unnamed
    # building=stadium/grandstand footprints. Give those footprints the name of the outline around them.
    def inside(x, z, ring):
        c = False
        for i in range(len(ring)):
            (x1, z1), (x2, z2) = ring[i], ring[i-1]
            if (z1 > z) != (z2 > z) and x < (x2-x1)*(z-z1)/(z2-z1) + x1: c = not c
        return c
    venues = []
    for w in ways.values():
        t = w.get("tags", {})
        if t.get("leisure") == "stadium" and t.get("name") and w["nodes"][0] == w["nodes"][-1]:
            r = ring_of(w["nodes"], 1.0)
            if r: venues.append((t["name"], r))
    for rel in rels:
        t = rel.get("tags", {})
        if t.get("leisure") == "stadium" and t.get("name"):
            outers = [ways[m["ref"]]["nodes"] for m in rel.get("members", []) if m["type"] == "way" and m.get("role") == "outer" and m["ref"] in ways]
            for o in stitch(outers):
                r = ring_of(o, 1.0)
                if r: venues.append((t["name"], r))
    for rec in B:
        if rec.get("n") or rec["k"] != "stad": continue
        p = rec["p"]; n = len(p)//2
        cx = sum(p[0::2])/n/10; cz = sum(p[1::2])/n/10
        for name, r in venues:
            if inside(cx, cz, r): rec["n"] = name; break

    for e in els:
        if e["type"] == "node" and e.get("tags", {}).get("natural") == "tree":
            T.append(proj((e["lat"], e["lon"])))
        tg = e.get("tags", {})   # infrastructure points: substation gear and masts
        if e["type"] == "node" and (tg.get("power") in ("portal", "transformer", "switch") or tg.get("man_made") == "mast"):
            x, z = proj((e["lat"], e["lon"])); X["p"].append([tg.get("power") or "mast", round(x, 1), round(z, 1)])
    for w in ways.values():
        tg = w.get("tags", {})
        if tg.get("power") == "substation" and w["nodes"][0] == w["nodes"][-1]:
            r = ring_of(w["nodes"], 0.5)
            if r: X["sub"].append([v for p in r for v in (round(p[0], 1), round(p[1], 1))])
        # wooden boardwalks (bridge=boardwalk, or a wood-surfaced footway bridge): built as raised decks in the game
        if tg.get("highway") in ("footway", "path", "cycleway", "pedestrian") and (tg.get("bridge") == "boardwalk" or (tg.get("bridge") and tg.get("surface") == "wood")):
            l = line_of(w["nodes"], 0.3)
            if l: X["bw"].append([v for p in l for v in (round(p[0], 1), round(p[1], 1))])

    named = {}
    for e in els:  # named points (pois) for labels
        t = e.get("tags", {})
        if e["type"] == "node" and t.get("name") and (t.get("amenity") or t.get("tourism") or t.get("leisure")):
            x, z = proj((e["lat"], e["lon"]))
            named.setdefault(t["name"], [round(x*10), round(z*10)])

    style_buildings(B, [dec_ring(a["p"]) for a in A if a["k"] == "campus"])

    s, w_, n, e_ = BBOX
    x0, z1 = proj((s, w_)); x1, z0 = proj((n, e_))
    out = {"X": X, "o": [round(LAT0, 7), round(LON0, 7)], "bb": [round(x0), round(z0), round(x1), round(z1)],
           "B": B, "R": R, "A": A, "T": [v for p in T for v in (round(p[0]*10), round(p[1]*10))],
           "P": [[k, v[0], v[1]] for k, v in named.items()]}
    json.dump(out, open(dst, "w"), separators=(",", ":"), ensure_ascii=False)
    print(f"origin {LAT0:.6f},{LON0:.6f}  buildings {len(B)}  roads {len(R)}  areas {len(A)}  trees {len(T)}  pois {len(named)}")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
