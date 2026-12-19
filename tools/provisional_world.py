#!/usr/bin/env python3
"""Provisional UCF layout, used only until real OpenStreetMap footprints are baked by build_world.py.

Places the ring roads, sectors of academic buildings, housing, garages, lots, ponds and woods from public
descriptions of the campus (concentric rings, landmark axis from Millican Hall to the arena). Not footprint-accurate.
Writes the same schema as build_world.py: data/world.json, decimetres, origin at the Reflecting Pond.
"""
import json, math, random, sys

random.seed(1963)
C = (170.0, -140.0)  # ring centre in pond coordinates
R_GEMINI, R_APOLLO, R_MERCURY, R_PEGASUS = 620, 440, 300, 125

def enc(pts): return [v for p in pts for v in (round(p[0]*10), round(p[1]*10))]
def circ(cx, cz, r, n=96, a0=0.0, a1=2*math.pi):
    return [(cx + r*math.cos(a0 + (a1-a0)*i/n), cz + r*math.sin(a0 + (a1-a0)*i/n)) for i in range(n+1)]
def rect(cx, cz, w, d, ang):
    c, s = math.cos(ang), math.sin(ang)
    pts = [(-w/2, -d/2), (w/2, -d/2), (w/2, d/2), (-w/2, d/2)]
    return [(cx + x*c - z*s, cz + x*s + z*c) for x, z in pts]
def ell(cx, cz, rx, rz, n=40):
    return [(cx + rx*math.cos(2*math.pi*i/n), cz + rz*math.sin(2*math.pi*i/n)) for i in range(n)]
def polar(r, a): return (C[0] + r*math.cos(a), C[1] + r*math.sin(a))

# Keep-out zones (landmarks and open spaces), pond coords: (x, z, radius)
KEEP = [(0, 0, 95), (110, -30, 70), (-100, 10, 55), (170, -160, 80), (250, -80, 50), (434, -671, 110),
        (942, -925, 170), (248, 546, 90), (981, 81, 200), (620, -900, 140), (346, -1467, 130)]
MALL = ((210, -260), (400, -580), 60)  # Memory Mall axis and half-width

def seg_dist(p, a, b):
    ax, az = a; bx, bz = b; px, pz = p
    dx, dz = bx-ax, bz-az; t = max(0, min(1, ((px-ax)*dx + (pz-az)*dz)/(dx*dx+dz*dz)))
    return math.hypot(px-ax-t*dx, pz-az-t*dz)

def free(x, z, r):
    if any(math.hypot(x-kx, z-kz) < kr + r for kx, kz, kr in KEEP): return False
    if seg_dist((x, z), MALL[0], MALL[1]) < MALL[2] + r: return False
    return True

R, B, A, T = [], [], [], []
def road(pts, w, kind="road", name=None):
    rec = {"k": kind, "w": round(w*10), "p": enc(pts)}
    if name: rec["n"] = name
    R.append(rec)

road(circ(*C, R_GEMINI, 160), 14, "road", "Gemini Blvd")
road(circ(*C, R_APOLLO, 120), 5, "walk", "Apollo Circle")
road(circ(*C, R_MERCURY, 100), 5, "walk", "Mercury Circle")
road(circ(*C, R_PEGASUS, 72), 7, "walk", "Pegasus Circle")
for i in range(12):
    a = i*math.pi/6 + 0.12
    road([polar(R_PEGASUS, a), polar(R_GEMINI-8, a)], 4, "walk")
# Landmark spine: Millican -> pond -> library -> union -> mall -> arena
road([(-240, 30), (-100, 10), (-36, 2)], 8, "walk")
road([(34, -6), (110, -30), (170, -160), (210, -260), (400, -580), (434, -671)], 8, "walk")
road(circ(0, 0, 33, 40), 4, "walk")
X_ALAFAYA = -575
road([(X_ALAFAYA, -1690), (X_ALAFAYA, 1630)], 24, "road", "Alafaya Trail")
road([(X_ALAFAYA, -855), (1570, -855)], 11, "road", "McCulloch Rd")
road([(X_ALAFAYA, 1408), (1570, 1408)], 13, "road", "Research Pkwy")
road([(X_ALAFAYA, 40), (C[0]-R_GEMINI, 40)], 16, "road", "Central Florida Blvd")
road([polar(R_GEMINI, 1.2), (330, 1408)], 11, "road", "Libra Dr")
road([polar(R_GEMINI, -0.8), (1150, -855)], 11, "road", "N Orion Blvd")
road([polar(R_GEMINI, 0.1), (1570, 10)], 11, "road", "University Blvd")

# Grass inside the ring, plus named open spaces
A.append({"k": "grass", "p": enc(circ(*C, R_GEMINI-9, 160)[:-1])})
A.append({"k": "plaza", "p": enc(circ(*C, R_PEGASUS+12, 72)[:-1]), "n": "Pegasus Circle"})
A.append({"k": "water", "p": enc(ell(0, 0, 26, 21, 48)), "n": "Reflecting Pond"})
mx, mz = (210+400)/2, (-260-580)/2; ma = math.atan2(-580+260, 400-210)
A.append({"k": "grass", "p": enc(rect(mx, mz, 360, 70, ma)), "n": "Memory Mall"})
A.append({"k": "wood", "p": enc(ell(981, 81, 190, 210, 40)), "n": "UCF Arboretum"})
A.append({"k": "water", "p": enc(ell(-390, -1040, 110, 70, 40)), "n": "Lake Claire"})
A.append({"k": "water", "p": enc(ell(1090, 330, 55, 35, 30)), "n": "Arboretum Pond"})
A.append({"k": "pitch", "p": enc(rect(942, -925, 110, 50, 0)), "n": "Acrisure Bounce House field"})
for i, (x, z) in enumerate([(-460, -300), (820, 560), (-450, 700), (1200, -500), (700, 1100)]):
    A.append({"k": "wood", "p": enc(ell(x, z, 90+30*(i % 2), 120, 28))})
for x, z, w, d in [(1250, -230, 70, 110), (1320, -230, 70, 110), (520, 820, 120, 60)]:
    A.append({"k": "pitch", "p": enc(rect(x, z, w, d, 0))})

# Parking lots and garages around Gemini
garages = []
for a in [2.55, 3.4, 4.25, 0.55, 1.9, 5.6]:
    x, z = polar(R_GEMINI+75, a)
    if free(x, z, 40):
        garages.append((x, z, a))
        B.append({"i": -len(B)-1, "k": "park", "h": 160, "l": 5, "n": f"Parking Garage {'ABCDEFGHI'[len(garages)-1]}",
                  "p": enc(rect(x, z, 90, 55, a + math.pi/2))})
for a in [2.9, 3.9, 0.9, 1.5, 5.2]:
    x, z = polar(R_GEMINI+90, a)
    if free(x, z, 50):
        A.append({"k": "lot", "p": enc(rect(x, z, 120, 70, a + math.pi/2))})

# Academic buildings in pie sectors between Pegasus+20 and Gemini-40
NAMES = ["Classroom Building I", "Mathematical Sciences", "Physical Sciences", "Chemistry Building",
         "Biological Sciences", "Psychology Building", "Business Administration I", "Business Administration II",
         "Engineering I", "Engineering II", "Harris Engineering Center", "Computer Center", "Visual Arts Building",
         "Trevor Colbourn Hall", "Howard Phillips Hall", "Nicholson School of Communication", "Teaching Academy",
         "Health Sciences I", "Burnett Honors College", "Education Complex", "Performing Arts Center",
         "Counseling Center", "Barbara Ying Center", "Research I", "CREOL", "Partnership I", "Student Health Services",
         "Ferrell Commons", "Global UCF", "Rehearsal Hall", "Theatre", "Colbourn Hall", "Trevor Hall", "Ucf Bookstore"]
ni = 0
for ring_r in [R_PEGASUS + 70, 230, 370, 520]:
    n = int(2*math.pi*ring_r / 95)
    for k in range(n):
        a = 2*math.pi*k/n + random.uniform(-0.05, 0.05) + ring_r*0.001
        r = ring_r + random.uniform(-14, 14)
        x, z = polar(r, a)
        w, d = random.uniform(48, 82), random.uniform(22, 36)
        if not free(x, z, max(w, d)/2 + 6): continue
        lv = random.choice([2, 3, 3, 3, 4, 4, 5])
        rec = {"i": -len(B)-1, "k": "edu", "h": round((lv*3.9 + 1.5)*10), "l": lv, "p": enc(rect(x, z, w, d, a + math.pi/2))}
        if ni < len(NAMES): rec["n"] = NAMES[ni]; ni += 1
        B.append(rec)

# Housing: NW Greek row, north near Knights Plaza, south communities, NorthView
def housing_block(x0, z0, cols, rows, sx, sz, w, d, lv, name=None):
    for i in range(cols):
        for j in range(rows):
            x, z = x0 + i*sx, z0 + j*sz
            if not free(x, z, max(w, d)/2): continue
            rec = {"i": -len(B)-1, "k": "res", "h": round((lv*3.3 + 1.2)*10), "l": lv,
                   "p": enc(rect(x, z, w, d, 0.0))}
            if name and i == 0 and j == 0: rec["n"] = name
            B.append(rec)
housing_block(-470, -620, 4, 3, 55, 60, 30, 18, 2, "Greek Park")
housing_block(-150, -760, 3, 2, 80, 70, 55, 20, 4, "Lake Claire Community")
housing_block(-60, 780, 4, 2, 85, 75, 60, 22, 4, "Libra Community")
housing_block(430, 760, 3, 3, 75, 70, 50, 20, 3, "Hercules Community")
housing_block(-330, 520, 2, 3, 70, 65, 46, 18, 3, "Neptune Community")
# Research Park offices south of Research Pkwy and along it
housing_block(-380, 1480, 6, 1, 160, 1, 80, 45, 3)
for b in B[-6:]: b["k"] = "edu"; b["h"] = 140
housing_block(-380, 1190, 5, 1, 190, 1, 70, 40, 3)
for b in B[-5:]: b["k"] = "edu"; b["h"] = 120

# Trees: avenues along Gemini, clusters on lawns, woods
for i in range(220):
    a = 2*math.pi*i/220
    for off in (-14, 14):
        x, z = polar(R_GEMINI + off, a)
        if free(x, z, 4): T.append((x + random.uniform(-2, 2), z + random.uniform(-2, 2)))
for _ in range(240):  # groves on inner lawns
    a = random.uniform(0, 2*math.pi); r = random.uniform(R_PEGASUS+30, R_GEMINI-30)
    cx, cz = polar(r, a)
    for _ in range(random.randint(2, 6)):
        x, z = cx + random.gauss(0, 9), cz + random.gauss(0, 9)
        if free(x, z, 6): T.append((x, z))
for (ex, ez, rx, rz) in [(981, 81, 180, 200), (-460, -300, 100, 120), (820, 560, 110, 120), (-450, 700, 90, 120),
                         (1200, -500, 100, 120), (700, 1100, 110, 120)]:
    for _ in range(int(rx*rz/90)):
        t = random.uniform(0, 2*math.pi); u = math.sqrt(random.random())
        T.append((ex + rx*u*math.cos(t), ez + rz*u*math.sin(t)))
for k in range(30):  # oaks around the pond lawn
    a = 2*math.pi*k/30; T.append((math.cos(a)*random.uniform(55, 80), math.sin(a)*random.uniform(48, 75)))
T = [(x, z) for x, z in T if not (math.hypot(x, z) < 42)]

out = {"o": [28.6016, -81.2005], "bb": [-575, -1690, 1570, 1630], "prov": 1,
       "B": B, "R": R, "A": A, "T": [v for p in T for v in (round(p[0]*10), round(p[1]*10))], "P": []}
json.dump(out, open(sys.argv[1], "w"), separators=(",", ":"))
print(len(B), "buildings", len(R), "roads", len(A), "areas", len(T), "trees")
