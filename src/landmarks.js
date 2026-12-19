// Hand-built landmarks. Each one claims the map building it replaces (by OSM name near a fallback spot),
// builds merged low-poly geometry (1-3 draw calls), and registers colliders, names and a fast-travel spot.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { patchWorld, U } from './look.js';
import { PAL, circleRing, centroid, makePalm, pointInRing } from './world.js';

const col = (h) => new THREE.Color(h);
const K = {
  stucco: col('#D8CEBE'), stuccoWarm: col('#E2D5BE'), terra: col('#A65943'), glass: col('#3A5663'),
  concrete: col('#DAD7CF'), concreteDk: col('#BDB8AE'), white: col('#ECE8DF'), steel: col('#9EA3A6'),
  brick: col('#8D5640'), brickNew: col('#94614A'), tan: col('#C8A780'), redBrick: col('#9A4E3C'), castStone: col('#DCD3C2'), cream: col('#E4D8C2'), metal: col('#B9BDC1'), seat: col('#2B2B2E'), gold: col('#E8B422'), grass: col('#5F9A3E'), wood: col('#8A6A4A'),
  roof: col('#CBC6BC'), dark: col('#3B3B3B'),
};

// A part list that merges into one geometry with colour + facade attributes.
class Kit {
  constructor() { this.parts = []; }
  _add(g, color, facade = null, mtx = null) {
    g = g.index ? g.toNonIndexed() : g; if (g.attributes.uv) g.deleteAttribute('uv');
    if (mtx) g.applyMatrix4(mtx);
    g.computeVertexNormals();
    const n = g.attributes.position.count, c = new Float32Array(n * 3), f = new Float32Array(n * 4), t = new Float32Array(n);
    const p = g.attributes.position, nr = g.attributes.normal;
    let maxY = -1e9; for (let i = 0; i < n; i++) maxY = Math.max(maxY, p.getY(i));
    for (let i = 0; i < n; i++) {
      c.set([color.r, color.g, color.b], i * 3);
      if (facade && Math.abs(nr.getY(i)) < 0.4) {
        const u = Math.abs(nr.getX(i)) > Math.abs(nr.getZ(i)) ? p.getZ(i) : p.getX(i);
        f.set([u + 500, facade.fh, facade.style, facade.base ?? 0], i * 4);
      } else f.set([0, 1, 0, 0], i * 4);
      t[i] = facade?.top ?? maxY;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.setAttribute('aFac', new THREE.BufferAttribute(f, 4));
    g.setAttribute('aTop', new THREE.BufferAttribute(t, 1));
    this.parts.push(g); return g;
  }
  box(w, h, d, x, y, z, color, facade = null, ry = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y + h / 2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1));
    return this._add(g, color, facade ? { ...facade, base: facade.base ?? y, top: y + h } : null, m);
  }
  cyl(rt, rb, h, x, y, z, color, seg = 12, facade = null, open = false) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
    return this._add(g, color, facade ? { ...facade, base: facade.base ?? y, top: y + h } : null, new THREE.Matrix4().makeTranslation(x, y + h / 2, z));
  }
  geo(g, color, mtx = null, facade = null) { return this._add(g, color, facade, mtx); }
  // A prism from a 2D outline (x,z) between y0 and y1
  prism(pts, y0, y1, color, facade = null) {
    const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
    return this._add(g, color, facade ? { ...facade, base: y0, top: y1 } : null);
  }
  mesh(mat) { const g = mergeGeometries(this.parts); const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m; }
}

// Offset a closed ring outward by d metres (miter at corners, capped).
function offsetRing(r, d) {
  let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
  const sg = A > 0 ? 1 : -1;
  return r.map((p, i) => {
    const a = r[(i - 1 + r.length) % r.length], b = r[(i + 1) % r.length];
    const n1 = norm2([(p[1] - a[1]) * sg, -(p[0] - a[0]) * sg]), n2 = norm2([(b[1] - p[1]) * sg, -(b[0] - p[0]) * sg]);
    const m = norm2([n1[0] + n2[0], n1[1] + n2[1]]), k = Math.min(3, 1 / Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]));
    return [p[0] + m[0] * d * k, p[1] + m[1] * d * k];
  });
}
function norm2([x, z]) { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; }
function bbox(r) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return { x0, z0, x1, z1, w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 }; }
// Dress a real footprint: optional glass base storey, brick floors, floor bands and a parapet cap.
function dressFootprint(k, r, o) {
  const fh = o.fh || 4.3, top = o.levels * fh, base = o.glassBase ? fh : 0;
  if (base) { k.prism(offsetRing(r, -0.6), 0, base, col('#4E6C76'), { fh, style: 3 }); k.prism(r, base - 0.5, base, o.band || K.concreteDk); }
  k.prism(r, base, top, o.wall || K.brick, { fh, style: (o.style || 1) + 10 });
  if (o.bands) for (let f = (base ? 2 : 1); f < o.levels; f++) k.prism(offsetRing(r, 0.12), f * fh - 0.3, f * fh + 0.25, o.band || K.concreteDk);
  k.prism(offsetRing(r, 0.18), top - 0.2, top + 0.9, o.cap || col('#D6CEBF'));
  k.prism(offsetRing(r, -0.35), top + 0.9, top + 0.96, K.roof);
  return { top: top + 0.9, b: bbox(r) };
}

// Keep the part of ring r where nx*x + nz*z >= c (Sutherland-Hodgman, one plane).
function clipHalf(r, nx, nz, c) {
  const out = [], f = ([x, z]) => nx * x + nz * z - c;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out.length >= 3 ? out : null;
}
// Local frame along angle a: uv(u, v) -> [x, z]; u along the axis, v across it.
const frame = (a) => { const ca = Math.cos(a), sa = Math.sin(a); return { ca, sa, uv: (u, v) => [u * ca - v * sa, u * sa + v * ca], ry: -a }; };
function extent(r, F) { let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (const [x, z] of r) { const u = x * F.ca + z * F.sa, v = -x * F.sa + z * F.ca; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); } return { u0, u1, v0, v1 }; }
// Outward edge of r that best faces direction (dx, dz), weighted by length.
function edgeFacing(r, dx, dz, minLen = 8, clear = null) {
  let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
  const sg = A > 0 ? 1 : -1; let best = null, bs = -1e9;
  for (let i = 0; i < r.length; i++) {
    const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < minLen) continue;
    const nx = (z2 - z1) / L * sg, nz = -(x2 - x1) / L * sg, sc = (nx * dx + nz * dz) * Math.sqrt(L) - (clear && [4, 8, 12, 18].some(o => [0.25, 0.5, 0.75].some(t => !clear(x1 + (x2 - x1) * t + nx * o, z1 + (z2 - z1) * t + nz * o))) ? 1e6 : 0);
    if (sc > bs) { bs = sc; best = { a: [x1, z1], b: [x2, z2], L, nx, nz, mx: (x1 + x2) / 2, mz: (z1 + z2) / 2, tx: (x2 - x1) / L, tz: (z2 - z1) / L }; }
  }
  return best;
}
// Matrix placing a part at (x, y, z) turned to face outward normal (nx, nz) (local +z = outward).
// Pull selected edges of a ring inward: d[i] is the inset of the edge from r[i] to r[i+1] (0 = unchanged)
function insetEdges(r, d) {
  let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
  const sg = A > 0 ? 1 : -1, n = r.length, L = [];
  for (let i = 0; i < n; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % n], l = Math.hypot(x2 - x1, z2 - z1) || 1, tx = (x2 - x1) / l, tz = (z2 - z1) / l, nx = -tz * sg, nz = tx * sg; L.push({ px: x1 + nx * d[i], pz: z1 + nz * d[i], tx, tz }); }
  return r.map((p, i) => { const a = L[(i + n - 1) % n], b = L[i], den = a.tx * b.tz - a.tz * b.tx;
    if (Math.abs(den) < 1e-3) return [b.px, b.pz];
    const t = ((b.px - a.px) * b.tz - (b.pz - a.pz) * b.tx) / den; return [a.px + a.tx * t, a.pz + a.tz * t]; });
}
const faceM = (x, y, z, nx, nz) => new THREE.Matrix4().makeRotationY(Math.atan2(nx, nz)).setPosition(x, y, z);

// Translucent barrel-vault skylight along axis F from u0 to u1, width w, springing at y.
function barrelVault(F, u0, u1, w, y, ribEvery = 4) {
  const vk = new Kit(), ribs = new Kit(), R = w / 2, segs = 10, len = Math.abs(u1 - u0), mid = (u0 + u1) / 2;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs * Math.PI, t1 = (i + 1) / segs * Math.PI, th = (t0 + t1) / 2, sw = 2 * R * Math.sin(Math.PI / segs / 2) + 0.05;
    const [x, z] = F.uv(mid, Math.cos(th) * R), yy = y + Math.sin(th) * R;
    vk.geo(new THREE.BoxGeometry(len, 0.08, sw), K.white, new THREE.Matrix4().makeRotationY(F.ry).multiply(new THREE.Matrix4().makeRotationX(-th - Math.PI / 2)).setPosition(x, yy, z));
  }
  for (let u = Math.min(u0, u1) + 1; u < Math.max(u0, u1); u += ribEvery) {
    const [x, z] = F.uv(u, 0), g = new THREE.TorusGeometry(R + 0.05, 0.1, 4, 14, Math.PI);
    ribs.geo(g, K.white, new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(F.ry + Math.PI / 2)));
  }
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(vk.parts), new THREE.MeshLambertMaterial({ color: '#F3E7C6', emissive: '#4A4232', transparent: true, opacity: 0.86, side: THREE.DoubleSide })));
  g.add(new THREE.Mesh(mergeGeometries(ribs.parts), new THREE.MeshLambertMaterial({ color: '#E8E2D4' })));
  return g;
}

// Principal-axis angle of a ring.
function pcaAngle(r) { const [cx, cz] = centroid(r); let sxx = 0, szz = 0, sxz = 0; for (const [x, z] of r) { const dx = x - cx, dz = z - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; } return 0.5 * Math.atan2(2 * sxz, sxx - szz); }
function ringArea(r) { let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; } return Math.abs(A / 2); }
// Flat ground decal (no z-fighting with the terrain).
function decal(geo, color, y, layer = 0) {
  const m = new THREE.Mesh(geo, patchWorld(new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -2 - layer, polygonOffsetUnits: -2 - layer }), { ground: true }));
  m.position.y = y; m.receiveShadow = true; return m;
}
function shapeOf(r, holes = []) { const sh = new THREE.Shape(r.map(([x, z]) => new THREE.Vector2(x, -z))); for (const h of holes) sh.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z)))); return new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2); }

// Decoded road polylines by name pattern: [{ w, pts: [[x, z], ...] }]
function roadsNamed(W, re) { return W.data.R.filter(r => re.test(r.n || '')).map(r => { const pts = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i] / 10, r.p[i + 1] / 10]); return { w: (r.w || 70) / 10, pts }; }); }
// Arched metal entry canopies + optional tan frontage along an outward edge e (from edgeFacing).
function streetFront(k, L, e, opts = {}) {
  const n = Math.max(1, Math.floor(e.L / (opts.every || 11))), arc = new THREE.CylinderGeometry(2.6, 2.6, 4.2, 12, 1, true, -Math.PI / 2, Math.PI);
  for (let j = 0; j < n; j++) {
    if (opts.skip && opts.skip(j, n)) continue;
    const t = (j + 0.5) / n * e.L - e.L / 2, x = e.mx + e.tx * t + e.nx * 2.4, z = e.mz + e.tz * t + e.nz * 2.4;
    k.geo(arc, col('#7F918C'), faceM(x, 4.4, z, e.nx, e.nz).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(1, 1, 0.9)));
    for (const sd of [-1, 1]) k.cyl(0.12, 0.12, 4.4, x + e.tx * sd * 1.9 + e.nx * 2, 0, z + e.tz * sd * 1.9 + e.nz * 2, col('#6E7A76'), 6);
  }
}

// Hip roof geometry along local x (len) / z (wid), eaves at y=0, ridge at y=rise; overhang `over`.
function hipGeo(len, wid, rise, over = 0.6) {
  const a = len / 2 + over, b = wid / 2 + over, rl = Math.max(0, len / 2 - wid / 2);
  const C = [[-a, 0, -b], [a, 0, -b], [a, 0, b], [-a, 0, b]], R0 = [-rl, rise, 0], R1 = [rl, rise, 0];
  const pos = [], tri = (p, q, r, down = false) => {
    const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]], ny = e1[2] * e2[0] - e1[0] * e2[2];
    for (const v of ((ny >= 0) !== down ? [p, q, r] : [p, r, q])) pos.push(...v);
  };
  tri(C[0], C[1], R1); tri(C[0], R1, R0); tri(C[2], C[3], R0); tri(C[2], R0, R1); tri(C[1], C[2], R1); tri(C[3], C[0], R0);
  tri(C[0], C[2], C[1], true); tri(C[0], C[3], C[2], true);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
// Convex hull (monotone chain) returning ring indices.
function hullIdx(r) {
  const idx = r.map((_, i) => i).sort((a, b) => r[a][0] - r[b][0] || r[a][1] - r[b][1]);
  const cr = (o, a, b) => (r[a][0] - r[o][0]) * (r[b][1] - r[o][1]) - (r[a][1] - r[o][1]) * (r[b][0] - r[o][0]);
  const lo = [], up = [];
  for (const i of idx) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], i) <= 0) lo.pop(); lo.push(i); }
  for (const i of idx.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], i) <= 0) up.pop(); up.push(i); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function segDist(px, pz, ax, az, bx, bz) { const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l)); return Math.hypot(px - ax - t * dx, pz - az - t * dz); }
function textTexture(text, fg = '#FFFFFF', bg = '#141414', w = 512, h = 128, font = '900 84px Archivo, Arial, sans-serif') {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const CAR_COLS = ['#F2F2F0', '#1A1C1F', '#8E9399', '#B8BCC0', '#3B4A66', '#7A1E22', '#2E4A3A', '#C9C3B5', '#5B5F63', '#9E2A2B'];

const facadeMat = () => patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true }), { facade: true });

export class Landmarks {
  constructor(world, scene) {
    this.world = world; this.scene = scene; this.list = []; this.group = new THREE.Group(); scene.add(this.group);
    this.mat = facadeMat();
  }

  // place: [cx, cz, theta]; returns helpers mapping local to world
  _place(name, re, fallback, radius = 160) {
    const hit = re ? this.world.claim(re, fallback, radius) : null;
    const cx = hit ? hit.cx : fallback[0], cz = hit ? hit.cz : fallback[1];
    const th = hit && fallback[3] !== 'fixed' ? -hit.angle : (fallback[2] || 0);
    const cos = Math.cos(th), sin = Math.sin(th);
    const toW = (x, z) => [cx + x * cos + z * sin, cz - x * sin + z * cos];
    const L = { name, cx, cz, th, toW, hit, solids: [], g: new THREE.Group() };
    L.g.position.set(cx, 0, cz); L.g.rotation.y = th;
    L.solid = (pts, h, y0 = 0) => { const r = pts.map(([x, z]) => toW(x, z)); this.world.addSolid(r, h, name, y0); return r; };
    L.rect = (w, d, x = 0, z = 0) => [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]];
    L.circle = (r, x = 0, z = 0, n = 12) => circleRing(x, z, r, n);
    L.label = (ring) => this.world.addName(name, ring.map(([x, z]) => toW(x, z)), 2);
    L.travel = (x, z, lookX, lookZ) => { const [wx, wz] = toW(x, z), [lx, lz] = toW(lookX, lookZ); L.spot = { x: wx, z: wz, yaw: Math.atan2(lx - wx, lz - wz) }; };
    this.group.add(L.g); this.list.push(L);
    return L;
  }

  // true when world point (x, z) is not inside any other map building (used to keep entries out of walkways)
  _clearOf(L) {
    if (!this._rings) this._rings = this.world.data.B.map(b => { const r = []; for (let i = 0; i < b.p.length; i += 2) r.push([b.p[i] / 10, b.p[i + 1] / 10]); return { i: b.i, r, bb: bbox(r) }; });
    const own = L.hit ? L.hit.b.i : null;
    return (lx, lz) => { const x = lx + L.cx, z = lz + L.cz; for (const o of this._rings) { if (o.i === own || x < o.bb.x0 || x > o.bb.x1 || z < o.bb.z0 || z > o.bb.z1) continue; if (pointInRing(x, z, o.r)) return false; } return true; };
  }

  // Distance from (x, z) to the nearest road edge (negative = on the carriageway). Optional name regex.
  _roadEdge(x, z, re = null) {
    if (!this._roadSegs) { this._roadSegs = []; for (const r of this.world.data.R) { if (r.k !== 'road') continue; for (let i = 0; i + 3 < r.p.length; i += 2) this._roadSegs.push([r.p[i] / 10, r.p[i + 1] / 10, r.p[i + 2] / 10, r.p[i + 3] / 10, r.w / 20, r.n || '']); } }
    let d = 1e9; for (const [ax, az, bx, bz, hw, n] of this._roadSegs) { if (re && !re.test(n)) continue; if (Math.abs(x - ax) > 80 && Math.abs(x - bx) > 80) continue; d = Math.min(d, segDist(x, z, ax, az, bx, bz) - hw); }
    return d;
  }

  _inBuilding(x, z, pad = 0) {
    if (!this._brings) this._brings = this.world.data.B.filter(b => b.k !== 'stad').map(b => { const r = []; for (let i = 0; i < b.p.length; i += 2) r.push([b.p[i] / 10, b.p[i + 1] / 10]); return { i: b.i, r, bb: bbox(r) }; });
    for (const o of this._brings) { if (x < o.bb.x0 - pad || x > o.bb.x1 + pad || z < o.bb.z0 - pad || z > o.bb.z1 + pad) continue; if (pointInRing(x, z, o.r)) return true; if (pad && o.r.some((p, i) => segDist(x, z, p[0], p[1], o.r[(i + 1) % o.r.length][0], o.r[(i + 1) % o.r.length][1]) < pad)) return true; }
    return false;
  }

  // Instanced parked cars: list of [x, z, angle, colour]; world coords.
  _cars(list) {
    if (!list.length) return;
    const body = new THREE.BoxGeometry(4.4, 0.95, 1.8).translate(0, 0.72, 0), cab = new THREE.BoxGeometry(2.3, 0.62, 1.6).translate(-0.25, 1.5, 0);
    const mb = new THREE.InstancedMesh(body, patchWorld(new THREE.MeshLambertMaterial({ color: '#ffffff' })), list.length);
    const mc = new THREE.InstancedMesh(cab, patchWorld(new THREE.MeshLambertMaterial({ color: '#2B3238' })), list.length);
    const m = new THREE.Matrix4(), cc = new THREE.Color();
    list.forEach(([x, z, a, c], i) => { m.makeRotationY(a).setPosition(x, 0, z); mb.setMatrixAt(i, m); mc.setMatrixAt(i, m); mb.setColorAt(i, cc.set(c)); });
    mb.castShadow = mc.castShadow = true; this.group.add(mb, mc);
    for (const [x, z, a] of list) { const ca = Math.cos(a), sa = -Math.sin(a); this.world.addSolid([[-2.2, -0.9], [2.2, -0.9], [2.2, 0.9], [-2.2, 0.9]].map(([u, v]) => [x + u * ca - v * sa, z + u * sa + v * ca]), 1.6, null, 0); }
  }

  // Stall stripes + parked cars on every surface lot.
  _parking() {
    const W = this.world, k = new Kit(), cars = [], stripe = col('#E6E6E0');
    let seed = 11; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const a of W.areas) {
      if (a.k !== 'lot') continue;
      const A = ringArea(a.ring); if (A < 300 || A > 40000) continue;
      const [cx, cz] = centroid(a.ring), r = a.ring.map(([x, z]) => [x - cx, z - cz]), F = frame(pcaAngle(r)), ex = extent(r, F);
      const ins = (u, v) => { const [x, z] = F.uv(u, v); return pointInRing(x, z, r) && !this._inBuilding(x + cx, z + cz); };
      const rowsV = []; for (let v = ex.v0 + 6; v < ex.v1 - 4; v += 17) rowsV.push(v);
      if (!rowsV.length || ex.v1 - ex.v0 < 22) { rowsV.length = 0; }
      if (!rowsV.length && ex.v1 - ex.v0 >= 10) for (const sd of [-1, 1]) for (let u = ex.u0 + 1.5; u < ex.u1 - 1.5; u += 2.7) {
        let v = null; for (let d = 2.8; d < 9; d += 0.5) { const vv = sd < 0 ? ex.v0 + d : ex.v1 - d; if ([[0, -2.4], [0, 2.4], [-1.3, -2.4], [1.3, 2.4], [-1.3, 2.4], [1.3, -2.4]].every(([a, b]) => ins(u + a, vv + b))) { v = vv; break; } }
        if (v === null || Math.abs(v - (ex.v0 + ex.v1) / 2) < 3.5 && sd > 0) continue;
        const [x, z] = F.uv(u - 1.35, v); k.geo(new THREE.BoxGeometry(0.16, 0.05, 5.2), stripe, new THREE.Matrix4().makeRotationY(F.ry).setPosition(x + cx, 0.13, z + cz));
        if (R() < 0.6) { const [qx, qz] = F.uv(u, v); cars.push([qx + cx, qz + cz, F.ry + Math.PI / 2 + (R() < 0.5 ? 0 : Math.PI), CAR_COLS[Math.floor(R() * CAR_COLS.length)]]); }
      }
      for (const v of rowsV) for (let u = ex.u0 + 1.5; u < ex.u1 - 1.5; u += 2.7) {
        if (!ins(u, v - 5.2) || !ins(u, v + 5.2)) continue;
        const [x, z] = F.uv(u, v); k.geo(new THREE.BoxGeometry(0.16, 0.05, 10.4), stripe, new THREE.Matrix4().makeRotationY(F.ry).setPosition(x + cx, 0.13, z + cz));
        for (const sd of [-1, 1]) if (R() < 0.6 && ins(u + 2.7, v + sd * 2.6)) { const [qx, qz] = F.uv(u + 1.35, v + sd * 2.6); cars.push([qx + cx, qz + cz, F.ry + Math.PI / 2 + (R() < 0.5 ? 0 : Math.PI), CAR_COLS[Math.floor(R() * CAR_COLS.length)]]); }
      }
    }
    if (k.parts.length) this.group.add(k.mesh(this.mat));
    this._cars(cars);
  }

  build() {
    const W = this.world;
    const pc = W.pondC || [0, 0];
    this.pond(pc);
    this.library([pc[0] + 58, pc[1] - 91]);
    this.millican([pc[0] - 39, pc[1] + 65]);
    this.union([pc[0] + 136, pc[1] - 250]);
    this.jtw([pc[0] + 36, pc[1] - 172]);
    this.mathSciences([pc[0] + 130, pc[1] + 10]);
    this.classroom1([pc[0] + 136, pc[1] - 451]);
    this._decorate();
    this.healthSciences1([pc[0] + 316, pc[1] - 375]);
    this.hsCafe();
    this.healthSciences2([363, -393]);
    this.hsCourtyard();
    this.sprk([391, -549]);
    this.memoryMall([pc[0] + 310, pc[1] - 570]);
    this.arena([pc[0] + 456, pc[1] - 862]);
    this.stadium([pc[0] + 902, pc[1] - 943]);
    this.ballpark([pc[0] + 640, pc[1] - 1130]);
    this.soccerTrack([pc[0] + 656, pc[1] - 882]);
    this.fairwinds([pc[0] + 320, pc[1] - 703]);
    this.psychology([pc[0] + 214, pc[1] - 575]);
    this.classroom2([pc[0] + 170, pc[1] - 498]);
    this.careerCenter([pc[0] + 281, pc[1] - 620]);
    this.plazaStreet();
    this.athleticsEdge();
    this.boardwalks();
    this.unionShuttleStop();
    this.footbridges();
    this._parking();
    this.towers([pc[0] + 480, pc[1] - 870]);
    this.rwc([pc[0] + 242, pc[1] + 444]);
    this.arboretum([pc[0] + 962, pc[1] - 190]);
    for (const L of this.list) if (L.mesh) L.g.add(L.mesh);
  }

  // ---------- Reflecting Pond ----------
  pond(c) {
    const L = this._place('Reflecting Pond', null, [c[0], c[1], 0]);
    L.g.position.set(0, 0, 0); L.g.rotation.y = 0; // the pond is placed in world space from its outline
    const W = this.world, ring = W.pond ? W.pond.ring : circleRing(c[0], c[1], 24, 40);
    const k = new Kit();
    // basin floor and walls, coping
    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    const floor = new THREE.ShapeGeometry(shape); floor.rotateX(-Math.PI / 2); floor.translate(0, -0.95, 0);
    k.geo(floor, col('#5E7F88'));
    const wallPos = [], copePos = [];
    const A = ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) > 0 ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const L2 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / L2 * A, nz = -(b[0] - a[0]) / L2 * A;
      // inner wall faces inward (toward -n)
      wallPos.push(a[0], -0.95, a[1], a[0], 0.3, a[1], b[0], 0.3, b[1], a[0], -0.95, a[1], b[0], 0.3, b[1], b[0], -0.95, b[1]);
      const o = 1.3;
      copePos.push(a[0], 0.3, a[1], a[0] + nx * o, 0.3, a[1] + nz * o, b[0] + nx * o, 0.3, b[1] + nz * o, a[0], 0.3, a[1], b[0] + nx * o, 0.3, b[1] + nz * o, b[0], 0.3, b[1]);
      copePos.push(a[0] + nx * o, 0.3, a[1] + nz * o, a[0] + nx * o, 0, a[1] + nz * o, b[0] + nx * o, 0, b[1] + nz * o, a[0] + nx * o, 0.3, a[1] + nz * o, b[0] + nx * o, 0, b[1] + nz * o, b[0] + nx * o, 0.3, b[1] + nz * o);
    }
    const fix = (arr, wantUpOrIn) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); return g; };
    const wg = fix(wallPos), cg = fix(copePos);
    const dbl = patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { facade: true });
    const k2 = new Kit(); k2.geo(wg, col('#9AA6A6')); k2.geo(cg, K.concrete);
    // central fountain plinth
    const [px, pz] = W.pondC || c;
    k.cyl(1.6, 1.9, 0.9, px, -0.95, pz, K.concrete, 16);
    k.cyl(0.5, 0.6, 0.5, px, -0.05, pz, K.concreteDk, 10);
    // steps down from the Millican side (west), plus benches around
    for (let i = 0; i < 3; i++) k.box(2.6, 0.32, 5, px - (W.pondR || 24) + 1.3 + i * 0.9, -0.95 + i * 0.32 * 0 - 0.0, pz, K.concrete).translate(0, 0, 0);
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + 0.2, r = (W.pondR || 24) + 6;
      k.box(2.2, 0.45, 0.6, px + Math.cos(a) * r, 0, pz + Math.sin(a) * r, K.concreteDk, null, -a + Math.PI / 2);
    }
    L.mesh = k.mesh(this.mat); const m2 = k2.mesh(dbl); m2.castShadow = false; L.g.add(m2);
    // water surface
    const wg2 = new THREE.ShapeGeometry(shape); wg2.rotateX(-Math.PI / 2);
    this.pondWaterU = { uTime: U.uTime };
    const wm = new THREE.MeshPhongMaterial({ color: '#4C8C96', specular: '#CFE3EE', shininess: 120, transparent: true, opacity: 0.82, depthWrite: false });
    wm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <beginnormal_vertex>', `vec3 objectNormal = normalize(vec3(0.05*sin(position.x*0.9+uTime*1.7)+0.04*sin(position.z*1.3-uTime*1.3), 1.0, 0.05*cos(position.z*0.8+uTime*1.5)));
          #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
          #endif`);
    };
    const water = new THREE.Mesh(wg2, wm); water.position.y = -0.22; water.renderOrder = 2; L.g.add(water);
    this.pondWater = water;
    // fountain spray
    const N = 420, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) seed[i] = Math.random();
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const sm = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uC: { value: new THREE.Vector3(px, 0.4, pz) }, uScale: { value: 300 } }, transparent: true, depthWrite: false,
      vertexShader: `attribute float aSeed; uniform float uTime, uScale; uniform vec3 uC; varying float vA;
        void main(){ float t = fract(uTime*0.55 + aSeed); float a = aSeed*61.0; float r = 0.15 + aSeed*0.7;
          vec3 p = uC + vec3(cos(a)*r*t*2.2, 7.5*t - 8.0*t*t, sin(a)*r*t*2.2); vA = 0.55*(1.0-t);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_PointSize = uScale*0.09/(-mv.z); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; if(dot(d,d)>0.25) discard; gl_FragColor = vec4(0.93,0.97,1.0,vA); }`,
    });
    const spray = new THREE.Points(sg, sm); spray.frustumCulled = false; L.g.add(spray); this.spray = sm;
    W.addName('Reflecting Pond', ring.map(([x, z]) => [px + (x - px) * 2.4, pz + (z - pz) * 2.4]), 3);
    this.pondRing = ring;
    const [tx, tz] = [px - (W.pondR || 24) - 16, pz + 6];
    L.spot = { x: tx, z: tz, yaw: Math.atan2(px - tx, pz - tz) };
  }

  // ---------- John C. Hitt Library ----------
  // From photos + UCF/Steinberg Hart: plain red-brown brick masses with narrow slot windows and a thin metal
  // coping; the 2020 north entry (toward JTW and the Student Union) is a green-glass curtain-wall block with a
  // sharp gabled glass prow under a deep metal roof. Built on the real OSM footprint.
  library(c) {
    const L = this._place('John C. Hitt Library', /hitt library|library/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit();
    if (L.hit) {
      const r = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]), b = bbox(r), H = 18.4;
      k.prism(r, 0, H, K.brick, { fh: 4.6, style: 15 });
      k.prism(offsetRing(r, 0.15), H - 0.1, H + 0.5, K.metal);
      k.prism(offsetRing(r, -0.35), H + 0.5, H + 0.56, col('#5B6064'));                    // dark membrane roof (aerial)
      k.box(Math.min(34, b.w * 0.4), 4, Math.min(16, b.d * 0.25), b.cx, H, b.cz, K.brick, { fh: 4, style: 0 });
      k.box(Math.min(34, b.w * 0.4) + 0.4, 0.4, Math.min(16, b.d * 0.25) + 0.4, b.cx, H + 4, b.cz, K.metal);
      // original 1968 front toward the pond: a band of vertical fins along the top floor, round brick stair towers at its ends
      const pc = this.world.pondC || [0, 0], pdx = pc[0] - L.cx, pdz = pc[1] - L.cz, pdl = Math.hypot(pdx, pdz) || 1;
      const pf = edgeFacing(r, pdx / pdl, pdz / pdl, 20);
      if (pf) {
        const nf = Math.floor(pf.L / 1.6);
        for (let j = 1; j < nf; j++) { const t = j / nf; k.geo(new THREE.BoxGeometry(0.35, 3.6, 0.9), col('#E4E0D6'), faceM(pf.a[0] + pf.tx * pf.L * t + pf.nx * 0.45, H - 2.4, pf.a[1] + pf.tz * pf.L * t + pf.nz * 0.45, pf.nx, pf.nz)); }
        k.geo(new THREE.BoxGeometry(pf.L, 0.5, 1.2), col('#E4E0D6'), faceM(pf.mx + pf.nx * 0.6, H - 0.35, pf.mz + pf.nz * 0.6, pf.nx, pf.nz));
        for (const [x, z] of [pf.a, pf.b]) { k.cyl(3.4, 3.4, H + 2.5, x + pf.nx * 1.2, 0, z + pf.nz * 1.2, K.brick, 16, { fh: 4.6, style: 10 }); k.cyl(3.6, 3.6, 0.5, x + pf.nx * 1.2, H + 2.5, z + pf.nz * 1.2, K.metal, 16); }
      }
      // north entry: glass block on the north face, gabled prow at its middle
      const un = this.world.data.B.find(b => b.n === 'Student Union'), udx = un ? un.p[0] / 10 - L.cx : 0, udz = un ? un.p[1] / 10 - L.cz : -1, udl = Math.hypot(udx, udz) || 1;
      const e = edgeFacing(r, udx / udl, udz / udl, 15, this._clearOf(L)), W = Math.min(56, e.L * 0.75), D = 14, G = col('#5F8F8C');
      const ox = e.mx - e.nx * (D / 2 - 0.4), oz = e.mz - e.nz * (D / 2 - 0.4), ry = Math.atan2(e.nx, e.nz);  // set into the north face (OSM already includes the 2020 addition)
      k.geo(new THREE.BoxGeometry(W, 17.5, D), G, faceM(ox, 8.75, oz, e.nx, e.nz), { fh: 4.4, style: 3, base: 0, top: 17.5 });
      k.geo(new THREE.BoxGeometry(W + 0.6, 0.6, D + 0.6), K.metal, faceM(ox, 17.8, oz, e.nx, e.nz));
      const px = e.mx + e.nx * 3.6, pz = e.mz + e.nz * 3.6, pw = 13, ph = 19, peak = 27;
      k.geo(new THREE.BoxGeometry(pw, ph, 8), col('#6E9C98'), faceM(px, ph / 2, pz, e.nx, e.nz), { fh: 4.4, style: 3, base: 0, top: ph });
      const gable = new THREE.Shape([new THREE.Vector2(-pw / 2, 0), new THREE.Vector2(pw / 2, 0), new THREE.Vector2(0, peak - ph)]);
      const gg = new THREE.ExtrudeGeometry(gable, { depth: 8, bevelEnabled: false }); gg.translate(0, 0, -4);
      k.geo(gg, col('#7FA9A4'), faceM(px, ph, pz, e.nx, e.nz));
      for (const sd of [-1, 1]) {   // deep metal roof planes, overhanging the prow
        const len = Math.hypot(pw / 2 + 2.5, peak - ph + 1.2), ang = Math.atan2(peak - ph + 1.2, pw / 2 + 2.5);
        const m = faceM(px, 0, pz, e.nx, e.nz).multiply(new THREE.Matrix4().makeTranslation(sd * (pw / 4 + 0.6), ph + (peak - ph) / 2 + 0.2, 1.5)).multiply(new THREE.Matrix4().makeRotationZ(-sd * ang));
        k.geo(new THREE.BoxGeometry(len, 0.5, 12), K.metal, m);
      }
      k.geo(new THREE.BoxGeometry(pw + 8, 0.5, 5), K.metal, faceM(px, 5.2, pz + 0, e.nx, e.nz).multiply(new THREE.Matrix4().makeTranslation(0, 0, 5)));  // entry canopy
      L.mesh = k.mesh(this.mat);
      const fr = (cx, cz, w, d) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [cx + u * Math.cos(ry) + v * Math.sin(ry), cz - u * Math.sin(ry) + v * Math.cos(ry)]);
      L.solid(r, H); L.solid(fr(ox, oz, W, D), 17.5); L.solid(fr(px, pz, pw, 8), peak);
      if (pf) for (const [x, z] of [pf.a, pf.b]) L.solid(L.circle(3.5, x + pf.nx * 1.2, z + pf.nz * 1.2, 10), H + 2.5);
      L.label(r); L.travel(e.mx + e.nx * 22 + e.tx * 14, e.mz + e.nz * 22 + e.tz * 14, px, pz);
      return;
    }
    const w = 92, d = 64;
    k.box(w, 18.4, d, 0, 0, 0, K.brick, { fh: 4.6, style: 15 });
    k.box(w + 0.4, 0.5, d + 0.4, 0, 18.4, 0, K.metal);
    L.mesh = k.mesh(this.mat);
    L.solid(L.rect(w, d), 18.4); L.label(L.rect(w + 20, d));
    L.travel(0, -d / 2 - 40, 0, 0);
  }

  // ---------- Millican Hall ----------
  // From aerials: a big square block under a deep white roof slab with a band of white fins below its fascia,
  // carried around the edge by white branching ("tree") columns; lower floors recessed and dark; a raised square
  // on the roof; the stepped semicircle runs down to the Reflecting Pond. 1971, 3 storeys. Real OSM footprint.
  millican(c) {
    const L = this._place('Millican Hall', /millican/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit(), h = 14.5, slab = h - 1.6;
    const r = L.hit ? L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]) : L.rect(64, 64), b = bbox(r);
    k.prism(offsetRing(r, -3.2), 0, slab, col('#6E4636'), { fh: 4.2, style: 12 });       // recessed dark brick + glass
    k.prism(offsetRing(r, 0.9), slab, h + 0.4, K.white);                                  // deep roof slab / fascia
    k.prism(offsetRing(r, -14), h + 0.4, h + 1.5, col('#E8E6E0'));                       // raised square on the roof
    k.prism(offsetRing(r, 0.6), h + 0.4, h + 0.46, col('#E6E4DF'));
    let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
    const sg = A > 0 ? 1 : -1, white = K.white;
    for (let i = 0; i < r.length; i++) {
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 6) continue;
      const nx = (z2 - z1) / len * sg, nz = -(x2 - x1) / len * sg, at = (t, o) => [x1 + (x2 - x1) * t + nx * o, z1 + (z2 - z1) * t + nz * o];
      const nf = Math.floor(len / 1.3);                                                     // fin band under the fascia
      for (let j = 1; j < nf; j++) { const [x, z] = at(j / nf, 0.5); k.geo(new THREE.BoxGeometry(0.25, 2.6, 0.9), white, faceM(x, slab - 1.3, z, nx, nz)); }
      const nc = Math.max(1, Math.round(len / 8));                                          // branching columns
      for (let j = 0; j < nc; j++) {
        const [x, z] = at((j + 0.5) / nc, -0.6), trunk = 6, arm = slab - 2.6 - trunk, spread = 2.4;
        k.geo(new THREE.BoxGeometry(0.9, trunk, 0.9), white, faceM(x, trunk / 2, z, nx, nz));
        for (const sd of [-1, 1]) {
          const ang = Math.atan2(spread, arm), al = Math.hypot(spread, arm);
          k.geo(new THREE.BoxGeometry(0.6, al, 0.6), white, faceM(x, 0, z, nx, nz).multiply(new THREE.Matrix4().makeTranslation(sd * spread / 2, trunk + arm / 2, 0)).multiply(new THREE.Matrix4().makeRotationZ(-sd * ang)));
        }
        L.solid(L.circle(0.7, x, z, 6), trunk);
      }
    }
    const pc = this.world.pondC || [L.cx + 100, L.cz], pdx = pc[0] - L.cx, pdz = pc[1] - L.cz, pl = Math.hypot(pdx, pdz) || 1;
    const e = edgeFacing(r, pdx / pl, pdz / pl, 10);
    for (let i = 0; i < 4; i++) k.geo(new THREE.BoxGeometry(e.L * 0.6, 0.18 * (4 - i), 2.2), K.concrete, faceM(e.mx + e.nx * (2 + i * 2.2), 0.09 * (4 - i), e.mz + e.nz * (2 + i * 2.2), e.nx, e.nz));
    L.mesh = k.mesh(this.mat);
    L.solid(offsetRing(r, -3.2), h); L.label(offsetRing(r, 5));
    L.travel(e.mx + e.nx * 34, e.mz + e.nz * 34 + 6, e.mx, e.mz);
  }

  // ---------- Student Union + Pegasus seal ----------
  // From photos + aerials: stepped flat-roofed blocks of tan/buff brick with thin red-brick string courses over a
  // red-brick ground storey, white membrane roofs; the centrepiece is a raised octagonal block crowned by a ribbed
  // glass dome. Front: red-brick entrance tower with round-arched doorway, round Pegasus window, square window.
  // Real OSM footprint; solid (no interior).
  union(c) {
    const L = this._place('Student Union', /student union/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit(), H = 15.6, W = 10;
    if (!L.hit) return this._unionSimple(L);
    const r = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]), F = frame(L.hit.angle);
    const nx = -F.sa, nz = F.ca, ex = extent(r, F);
    const lib = this.list.find(l => l.name === 'John C. Hitt Library'); let sgn = 1;
    if (lib) sgn = ((lib.cx - L.cx) * F.ca + (lib.cz - L.cz) * F.sa) > 0 ? 1 : -1;
    const uEnd = sgn > 0 ? ex.u1 : ex.u0, uA = (ex.u0 + ex.u1) / 2;
    const sides = [r], pieces = [];
    const span = ex.u1 - ex.u0, cutF = sgn * uA + span * 0.18, cutB = sgn * uA - span * 0.2;
    for (const sp of sides) {   // front third 3 storeys, middle 4, back block 3.5
      const f = clipHalf(sp, sgn * F.ca, sgn * F.sa, cutF), m0 = clipHalf(sp, -sgn * F.ca, -sgn * F.sa, -cutF), m = m0 && clipHalf(m0, sgn * F.ca, sgn * F.sa, cutB), b = clipHalf(sp, -sgn * F.ca, -sgn * F.sa, -cutB);
      if (f) pieces.push([f, 12.2]); if (m) pieces.push([m, H]); if (b) pieces.push([b, 17.4]);
    }
    for (const [hp, hh] of pieces) {
      k.prism(hp, 0, 4.2, K.redBrick, { fh: 4.2, style: 12 });
      k.prism(hp, 4.2, hh, K.tan, { fh: 3.8, style: 11, base: 4.2 });
      for (const y of [4.0, 7.6, 11.4, hh - 1.3].filter(y => y < hh - 1)) k.prism(offsetRing(hp, 0.1), y, y + 0.32, K.redBrick);
      k.prism(offsetRing(hp, 0.12), hh - 0.2, hh + 0.5, K.tan);
      k.prism(offsetRing(hp, -0.35), hh + 0.5, hh + 0.56, col('#E6E4DF'));
      L.solid(hp, hh);
    }
    { // round medallion high on the back block's far wall (aerial)
      const backs = pieces.filter(p => p[1] > 17).map(p => p[0]); if (backs.length) {
        const be = edgeFacing(backs.sort((p, q) => bbox(q).w * bbox(q).d - bbox(p).w * bbox(p).d)[0], -sgn * F.ca, -sgn * F.sa, 8);
        if (be) { const md = new THREE.Mesh(new THREE.CircleGeometry(2.4, 28), new THREE.MeshLambertMaterial({ map: sealTexture() })); md.position.set(be.mx + be.nx * 0.12, 13.5, be.mz + be.nz * 0.12); md.rotation.y = Math.atan2(be.nx, be.nz); L.g.add(md); k.geo(new THREE.TorusGeometry(2.55, 0.3, 4, 24), K.tan, faceM(be.mx + be.nx * 0.1, 13.5, be.mz + be.nz * 0.1, be.nx, be.nz)); }
      }
    }
    // octagonal drum + ribbed glass dome on the middle block
    const [dx, dz] = F.uv(uA, 0), Rd = 13, oct = L.circle(Rd, dx, dz, 8).map(([x, z]) => [x, z]);
    k.prism(oct, H, H + 4.2, K.tan, { fh: 4.2, style: 0 });
    k.prism(offsetRing(oct, 0.1), H + 0.6, H + 1.0, K.redBrick);
    k.prism(offsetRing(oct, 0.2), H + 4.0, H + 4.8, K.tan);
    const ring = L.circle(Rd - 1.5, dx, dz, 8); k.prism(ring, H + 4.8, H + 4.9, col('#E6E4DF'));
    const dome = new THREE.Group(), dr = Rd - 3.2;
    const glass = new THREE.Mesh(new THREE.SphereGeometry(dr, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#C9D9D6', emissive: '#2A3534', transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
    const ribs = new THREE.Mesh(new THREE.SphereGeometry(dr + 0.05, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#E9E5DA', wireframe: true }));
    dome.add(glass, ribs); dome.position.set(dx, H + 4.9, dz); L.g.add(dome);
    // red-brick entrance tower at the front, arched doorway (doors only; the building is solid)
    const tu = uEnd - sgn * 4.5, TD = 9, TH = 21, R = W / 2;
    const tb = (w, h, d, u, y, v, colr, fac) => { const [x, z] = F.uv(u, v); k.box(w, h, d, x, y, z, colr, fac, F.ry); };
    tb(TD, TH, W + 9, tu, 0, 0, K.redBrick, { fh: 4.2, style: 0 });
    for (const y of [3.2, 8, 13.5, 18.5]) tb(TD + 0.3, 0.45, W + 9.3, tu, y, 0, K.tan);
    tb(TD + 0.5, 0.9, W + 9.5, tu, TH, 0, K.tan);
    const [ax, az] = F.uv(tu + sgn * (TD / 2 + 0.06), 0), onx = F.ca * sgn, onz = F.sa * sgn;
    k.geo(new THREE.CircleGeometry(R - 0.3, 20, 0, Math.PI), col('#2E3A40'), faceM(ax, 5.5, az, onx, onz));
    k.geo(new THREE.TorusGeometry(R - 0.1, 0.35, 4, 20, Math.PI), K.tan, faceM(ax, 5.5, az, onx, onz));
    const seal2 = new THREE.Mesh(new THREE.CircleGeometry(2.3, 32), new THREE.MeshLambertMaterial({ map: sealTexture() }));
    seal2.position.set(ax + onx * 0.05, 14.5, az + onz * 0.05); seal2.rotation.y = Math.atan2(onx, onz); L.g.add(seal2);
    k.geo(new THREE.TorusGeometry(2.45, 0.3, 4, 24), K.tan, faceM(ax, 14.5, az, onx, onz));
    k.geo(new THREE.BoxGeometry(3.6, 3.6, 0.2), col('#3C4A50'), faceM(ax, 18.6, az, onx, onz), { fh: 1.8, style: 3, base: 16.8, top: 20.4 });
    L.solid([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => F.uv(tu + a * TD / 2, c * (W + 9) / 2)), TH);
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(r, 6));
    const [tx, tz] = F.uv(uEnd + sgn * 38, 0); L.travel(tx, tz, ax, az);
    this.unionL = L;
  }

  _unionSimple(L) {
    const k = new Kit();
    k.box(60, 4.2, 40, 0, 0, 0, K.redBrick, { fh: 4.2, style: 12 }); k.box(60, 11.4, 40, 0, 4.2, 0, K.tan, { fh: 3.8, style: 12 });
    L.mesh = k.mesh(this.mat); L.solid(L.rect(60, 40), 15.6); L.label(L.rect(70, 50)); L.travel(0, 50, 0, 0);
    this.unionL = L;
  }

  // ---------- John T. Washington Center ----------
  // From photos + aerials: red-brick building split down its length by a translucent barrel-vault skylight arcade
  // (shops and the bookstore off it, cream columns); the arcade opens at the front under a brick-gabled portico on
  // big cream columns with a gold Pegasus emblem; across the front a cream colonnade carries a white canopy with a
  // colourful mural fascia and a dark standing-seam roof slope. The front faces away from the Student Union.
  jtw(c) {
    const L = this._place('John T. Washington Center', /washington/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit(), H = 8.6, W = 9, colC = col('#EDE6D6');
    if (!L.hit) { k.box(46, H, 30, 0, 0, 0, K.redBrick, { fh: 4.3, style: 11 }); L.mesh = k.mesh(this.mat); L.solid(L.rect(46, 30), H); L.label(L.rect(56, 40)); L.travel(0, 40, 0, 0); return; }
    const r = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]);
    const un = this.list.find(l => l.name === 'Student Union');
    const dx = un ? L.cx - un.cx : 0, dz = un ? L.cz - un.cz : 1, dl = Math.hypot(dx, dz) || 1;
    const e = edgeFacing(r, dx / dl, dz / dl, 12);
    // arcade axis: inward from the front edge's midpoint
    const F = frame(Math.atan2(-e.nz, -e.nx)), pnx = -F.sa, pnz = F.ca, v0 = e.mx * pnx + e.mz * pnz, u0 = e.mx * F.ca + e.mz * F.sa;
    const pieces = [clipHalf(r, pnx, pnz, v0 + W / 2), clipHalf(r, -pnx, -pnz, -(v0 - W / 2))].filter(Boolean);
    for (const hp of pieces) {
      k.prism(hp, 0, H, K.redBrick, { fh: 4.3, style: 11 });
      k.prism(offsetRing(hp, 0.12), H - 0.2, H + 0.6, K.cream);
      k.prism(offsetRing(hp, -0.35), H + 0.6, H + 0.66, col('#E6E4DF'));
      L.solid(hp, H);
    }
    const u1 = extent(r, F).u1;
    // arcade: floor, cream columns + upper cream band on both sides, vault on top
    const [fx, fz] = F.uv((u0 + u1) / 2, v0);
    k.geo(new THREE.BoxGeometry(u1 - u0, 0.06, W), col('#D6C9B0'), new THREE.Matrix4().makeRotationY(F.ry).setPosition(fx, 0.03, fz));
    for (let u = u0 + 3; u < u1 - 2; u += 6) for (const sd of [-1, 1]) {
      const [x, z] = F.uv(u, v0 + sd * (W / 2 - 0.7)); k.cyl(0.42, 0.42, 4.2, x, 0, z, colC, 10); L.solid(L.circle(0.5, x, z, 6), 4.2);
    }
    for (const sd of [-1, 1]) { const [x, z] = F.uv((u0 + u1) / 2, v0 + sd * (W / 2 - 0.4)); k.geo(new THREE.BoxGeometry(u1 - u0, 1.0, 1.4), colC, new THREE.Matrix4().makeRotationY(F.ry).setPosition(x, 4.7, z)); }
    const Fv = { ...F, uv: (u, v) => F.uv(u, v0 + v) };
    L.g.add(barrelVault(Fv, u0, u1, W, H));
    // front colonnade, canopy, mural fascia, dark roof slope (leaving the arcade mouth open)
    const depth = 4.6, ch = 4.4, at = (t, o) => [e.a[0] + e.tx * t + e.nx * o, e.a[1] + e.tz * t + e.nz * o];
    const n = Math.max(2, Math.round(e.L / 4.2));
    for (let i = 0; i <= n; i++) {
      const [x, z] = at(i / n * e.L, depth - 0.6); if (Math.abs((x * pnx + z * pnz) - v0) < 7) continue;
      k.cyl(0.36, 0.36, ch, x, 0, z, colC, 10); L.solid(L.circle(0.45, x, z, 6), ch);
    }
    const [cx2, cz2] = at(e.L / 2, depth / 2), ry = Math.atan2(e.nx, e.nz);
    k.geo(new THREE.BoxGeometry(e.L + 1, 0.5, depth + 0.6), K.white, faceM(cx2, ch + 0.25, cz2, e.nx, e.nz));
    const [fx2, fz2] = at(e.L / 2, depth + 0.15); k.geo(new THREE.BoxGeometry(e.L + 1, 1.5, 0.3), K.white, faceM(fx2, ch + 0.75, fz2, e.nx, e.nz));
    const rise = H - 0.6 - ch - 1.5, slope = Math.atan2(rise, depth), sl = Math.hypot(depth, rise);
    k.geo(new THREE.BoxGeometry(e.L + 1, 0.25, sl), col('#4A4E52'), faceM(cx2, ch + 1.5 + rise / 2, cz2, e.nx, e.nz).multiply(new THREE.Matrix4().makeRotationX(slope)));
    const [mx, mz] = at(e.L / 2, depth + 0.32);
    const mural = new THREE.Mesh(new THREE.PlaneGeometry(e.L + 1, 1.5), new THREE.MeshLambertMaterial({ map: muralTexture(e.L) }));
    mural.position.set(mx, ch + 0.75, mz); mural.rotation.y = ry; L.g.add(mural);
    // gabled portico at the arcade mouth
    const pw = 11, pd = 9, phh = 6.2, [px, pz] = F.uv(u0 - pd / 2 - 0.5, v0);
    for (const su of [-1, 1]) for (const so of [-1, 1]) {
      const [x, z] = F.uv(u0 - pd / 2 - 0.5 + so * (pd / 2 - 1), v0 + su * (pw / 2 - 1)); k.cyl(0.75, 0.75, phh, x, 0, z, colC, 14); L.solid(L.circle(0.85, x, z, 8), phh);
    }
    k.geo(new THREE.BoxGeometry(pw + 1, 1.2, pd + 1), K.white, faceM(px, phh + 0.6, pz, e.nx, e.nz));
    const tri = new THREE.Shape([new THREE.Vector2(-pw / 2 - 0.5, 0), new THREE.Vector2(pw / 2 + 0.5, 0), new THREE.Vector2(0, 4.2)]);
    const tg = new THREE.ExtrudeGeometry(tri, { depth: pd + 1, bevelEnabled: false }); tg.translate(0, 0, -(pd + 1) / 2);
    k.geo(tg, K.redBrick, faceM(px, phh + 1.2, pz, e.nx, e.nz));
    for (const sd of [-1, 1]) {
      const ang = Math.atan2(4.2, pw / 2 + 0.5), len = Math.hypot(pw / 2 + 0.9, 4.4);
      k.geo(new THREE.BoxGeometry(len, 0.45, pd + 1.4), col('#4A4E52'), faceM(px, 0, pz, e.nx, e.nz).multiply(new THREE.Matrix4().makeTranslation(sd * (pw / 4 + 0.2), phh + 1.2 + 2.15, 0)).multiply(new THREE.Matrix4().makeRotationZ(-sd * ang)));
    }
    const [gx, gz] = F.uv(u0 - pd - 0.55, v0);
    const emb = new THREE.Mesh(new THREE.CircleGeometry(1.1, 28), new THREE.MeshLambertMaterial({ color: '#D9A92A', emissive: '#3A2A08' }));
    emb.position.set(gx + e.nx * 0.08, phh + 2.6, gz + e.nz * 0.08); emb.rotation.y = ry; L.g.add(emb);
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(r, 5));
    const [tx, tz] = F.uv(u0 - 34, v0); L.travel(tx, tz, px, pz);
  }

  // ---------- Mathematical Sciences Building ----------
  // From photos: a near-windowless reddish-brown brick mass with vertical brick piers, a light metal band
  // crowning it, and a row of small round-arched openings at its base on the Reflecting Pond side (one of the
  // three original buildings sharing the "UCF Arch", per the UCF master plan). 1970, ~3 tall lab floors.
  mathSciences(c) {
    const L = this._place('Mathematical Sciences Building', /mathematical sciences/i, [c[0], c[1], 0, 'fixed'], 120);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), H = 19, r = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]);
    k.prism(r, 0, H - 3.4, K.brick, { fh: 5, style: 10 });
    k.prism(offsetRing(r, 0.3), H - 3.4, H, col('#D8DBDC'));
    k.prism(offsetRing(r, 0.4), H - 3.5, H - 3.2, K.metal);
    k.prism(offsetRing(r, -0.25), H + 0.02, H + 0.08, col('#E6E4DF'));
    let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
    const sg = A > 0 ? 1 : -1;
    for (let i = 0; i < r.length; i++) {   // piers
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 6) continue;
      const nx = (z2 - z1) / len * sg, nz = -(x2 - x1) / len * sg, m = Math.floor(len / 9);
      for (let j = 1; j < m; j++) { const t = j / m; k.geo(new THREE.BoxGeometry(1.8, H - 3.4, 0.9), K.brick, faceM(x1 + (x2 - x1) * t + nx * 0.45, (H - 3.4) / 2, z1 + (z2 - z1) * t + nz * 0.45, nx, nz)); }
    }
    const pc = this.world.pondC || [0, 0], dx = pc[0] - L.cx, dz = pc[1] - L.cz, dl = Math.hypot(dx, dz) || 1;
    const e = edgeFacing(r, dx / dl, dz / dl, 10), na = Math.floor(e.L / 3.4);
    for (let j = 1; j < na; j++) {          // the arched openings at the base
      const t = j / na, x = e.a[0] + e.tx * e.L * t + e.nx * 0.05, z = e.a[1] + e.tz * e.L * t + e.nz * 0.05;
      k.geo(new THREE.PlaneGeometry(1.5, 2.2), col('#2B231F'), faceM(x, 1.1, z, e.nx, e.nz));
      k.geo(new THREE.CircleGeometry(0.75, 10, 0, Math.PI), col('#2B231F'), faceM(x, 2.2, z, e.nx, e.nz));
    }
    L.mesh = k.mesh(this.mat);
    L.solid(r, H); L.label(offsetRing(r, 5));
    L.travel(e.mx + e.nx * 40, e.mz + e.nz * 40, e.mx, e.mz);
  }

  // ---------- Classroom Building I ----------
  // From photos: curved four-storey front of red brick over a cream cast-stone ground storey that opens as an
  // arcade of square cream piers along the side facing the pond; cream belt course and cornice; round cream
  // oculus windows near the ends; white roof. Real OSM footprint.
  classroom1(c) {
    const L = this._place('Classroom Building I', /^classroom building i$/i, [c[0], c[1], 0, 'fixed'], 140);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), cream = col('#E6DCC8'), r = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]), G = 4.8, H = G + 3 * 4.1;
    const water = this.world.areas.filter(a => a.k === 'water').map(a => centroid(a.ring)).sort((p, q) => Math.hypot(p[0] - L.cx, p[1] - L.cz) - Math.hypot(q[0] - L.cx, q[1] - L.cz))[0] || [L.cx, L.cz - 100];
    const fdx = water[0] - L.cx, fdz = water[1] - L.cz, fl = Math.hypot(fdx, fdz) || 1;
    k.prism(offsetRing(r, -2.6), 0, G, col('#4F6A72'), { fh: G, style: 3 });
    k.prism(r, G, H, K.brickNew, { fh: 4.1, style: 11, base: G });
    k.prism(offsetRing(r, 0.2), G - 0.2, G + 0.8, cream);
    k.prism(offsetRing(r, 0.25), H - 1.1, H + 0.5, cream);
    k.prism(offsetRing(r, -0.3), H + 0.5, H + 0.56, col('#E6E4DF'));
    k.prism(offsetRing(r, -2.6), G - 0.3, G, cream);                                     // arcade soffit
    let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; }
    const sg = A > 0 ? 1 : -1;
    for (let i = 0; i < r.length; i++) {
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 2) continue;
      const nx = (z2 - z1) / len * sg, nz = -(x2 - x1) / len * sg, front = (nx * fdx + nz * fdz) / fl > 0.35;
      const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      if (!front) { k.geo(new THREE.BoxGeometry(len + 0.3, G, 2.7), cream, faceM(mx - nx * 1.3, G / 2, mz - nz * 1.3, nx, nz), { fh: G, style: 1, base: 0, top: G }); continue; }
      const n = Math.max(1, Math.round(len / 5.2));
      for (let j = 0; j <= n; j++) { const t = j / n, x = x1 + (x2 - x1) * t - nx * 0.7, z = z1 + (z2 - z1) * t - nz * 0.7; k.geo(new THREE.BoxGeometry(1.4, G, 1.4), cream, faceM(x, G / 2, z, nx, nz)); L.solid(L.circle(0.8, x, z, 6), G); }
    }
    const e = edgeFacing(r, fdx / fl, fdz / fl, 8);
    if (e) for (const sd of [-1, 1]) {
      const x = e.mx + e.tx * sd * (e.L / 2 - 2) + e.nx * 0.08, z = e.mz + e.tz * sd * (e.L / 2 - 2) + e.nz * 0.08;
      k.geo(new THREE.TorusGeometry(0.9, 0.25, 6, 20), cream, faceM(x, H - 2.6, z, e.nx, e.nz)); k.geo(new THREE.CircleGeometry(0.9, 16), col('#3C4A50'), faceM(x, H - 2.6, z, e.nx, e.nz));
    }
    L.mesh = k.mesh(this.mat);
    L.solid(offsetRing(r, -2.6), H); L.label(offsetRing(r, 5));
    if (e) L.travel(e.mx + e.nx * 34, e.mz + e.nz * 34, e.mx, e.mz);
  }

  // Corner features added to ordinary buildings (they stay in place; nothing is claimed).
  _decorate() {
    const W = this.world, k = new Kit();
    const find = (n) => { const b = W.data.B.find(b => b.n === n); if (!b) return null; const r = []; for (let i = 0; i < b.p.length; i += 2) r.push([b.p[i] / 10, b.p[i + 1] / 10]); return { r, h: b.h / 10 }; };
    const water = (x, z) => W.areas.filter(a => a.k === 'water').map(a => centroid(a.ring)).sort((p, q) => Math.hypot(p[0] - x, p[1] - z) - Math.hypot(q[0] - x, q[1] - z))[0];
    const cornerToward = (r, dx, dz) => { const [gx, gz] = centroid(r); let best = r[0], bs = -1e9; for (const p of r) { const sc = (p[0] - gx) * dx + (p[1] - gz) * dz; if (sc > bs) { bs = sc; best = p; } } return best; };
    // Engineering II: octagonal cream corner tower with a dark pyramid cap
    const e2 = find('Engineering II');
    if (e2) {
      const [gx, gz] = centroid(e2.r), w = water(gx, gz) || [gx, gz + 100], d = Math.hypot(w[0] - gx, w[1] - gz) || 1;
      const [x, z] = cornerToward(e2.r, (w[0] - gx) / d, (w[1] - gz) / d), th = e2.h + 3.5;
      k.cyl(5, 5, th, x, 0, z, col('#E6DCC8'), 8, { fh: 4.2, style: 1 });
      k.cyl(5.4, 5.4, 0.6, x, th, z, col('#D6CCB8'), 8);
      const cone = new THREE.ConeGeometry(5.6, 4, 8, 1); k.geo(cone, col('#5E6266'), new THREE.Matrix4().makeTranslation(x, th + 0.6 + 2, z));
      W.addSolid(circleRing(x, z, 5.2, 8), th, 'Engineering II', 0);
    }
    if (k.parts.length) this.group.add(k.mesh(this.mat));
  }

  // ---------- Memory Mall ----------
  // From the aerials and street views: Memory Mall is a long open lawn in three panels between Classroom
  // Building I/II, Psychology and the Career Center on one side and HS1/HS2/UCF Global on the other. The lawn
  // panels are raised behind low red-brick seat walls with concrete caps along the paver walks, with bollard lights.
  // Washingtonia and queen palms line the walks, with bald cypress and live oaks between them. At the south end is the
  // Veterans' Commemorative Site: a round plaza with a red-brick ring, light pavers, a central granite monument
  // ringed by service pedestals, a curved seat wall, and the tall US flagpole beside it.
  memoryMall(c) {
    const W = this.world, pieces = W.areas.filter(a => /memory mall/i.test(a.n || ''));
    const pts = pieces.flatMap(a => a.ring);
    const [cx, cz] = pts.length ? centroid(pts) : c;
    const L = this._place('Memory Mall', null, [cx, cz, 0, 'fixed']);
    const k = new Kit(), brick = col('#9A5B47'), cap = col('#D3CEC4');
    const loc = (p) => [p[0] - cx, p[1] - cz];
    const walks = []; for (const rd of W.data.R) { if (rd.k !== 'walk' && rd.k !== 'road') continue; for (let i = 0; i < rd.p.length; i += 2) { const x = rd.p[i] / 10, z = rd.p[i + 1] / 10; if (Math.abs(x - cx) < 260 && Math.abs(z - cz) < 260) walks.push([x, z, rd.w / 20 + 1.2]); } }
    const onWalk = (x, z) => walks.some(([wx, wz, hw]) => Math.abs(wx - x) < hw + 2 && Math.abs(wz - z) < hw + 2 && Math.hypot(wx - x, wz - z) < hw);
    // raised beds: the small grass patches between the walks at the south end (around the Veterans' site) sit
    // ~0.6 m up behind red-brick walls with concrete caps, with stainless bollard lights at the corners
    const mF = frame(pcaAngle(pts.map(([x, z]) => [x - cx, z - cz]))), mE = extent(pts.map(([x, z]) => [x - cx, z - cz]), mF);
    const mUV = (x, z) => { const dx = x - cx, dz = z - cz; return [dx * mF.ca + dz * mF.sa, -dx * mF.sa + dz * mF.ca]; };
    const beds = W.areas.filter(a => { if (a.k !== 'grass' || a.n || ringArea(a.ring) < 25 || ringArea(a.ring) > 700) return false; const [gx, gz] = centroid(a.ring); if (Math.hypot(gx - 241.2, gz + 431.4) > 62) return false; const [u, v] = mUV(gx, gz); return Math.abs(v) < 38; });
    const BH = 0.6;
    for (const a of beds) {
      const r = offsetRing(a.ring.map(loc), -0.6) || a.ring.map(loc);

      k.prism(r, 0, BH, brick, { fh: BH, style: 10 }); k.prism(offsetRing(r, 0.08), BH - 0.02, BH + 0.08, cap);
      k.prism(offsetRing(r, -0.3), BH + 0.08, BH + 0.1, col('#6E9C45'));
      for (const [x, z] of r) { k.cyl(0.12, 0.12, 1.0, x, 0, z, col('#C8CCCE'), 8); k.cyl(0.13, 0.13, 0.08, x, 1.0, z, col('#E9E4CF'), 8); }
      W.addPad(r.map(([x, z]) => [x + cx, z + cz]), BH + 0.1);
    }
    // red paver field: convex hull of the bed squares (each grown to meet its walks)
    let paveHull = null;
    if (beds.length) { const P = []; for (const a of beds) { const g = offsetRing(a.ring.map(loc), 6.0); if (g) P.push(...g); }
      const hi = hullIdx(P); paveHull = hi.map(i => P[i]); }
    // trees: palms along the walks, bald cypress and live oaks between them, kept off walks and buildings
    let seed = 41; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const palms = [], cyp = [], oaks = [];
    for (const a of pieces) {
      const r = a.ring;
      for (let i = 0; i < r.length; i++) {
        const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 20) continue;
        const tx = (x2 - x1) / len, tz = (z2 - z1) / len, [gx, gz] = centroid(r);
        if (Math.abs(tx * mF.ca + tz * mF.sa) < 0.7) continue; let nx = -tz, nz = tx; if ((gx - x1) * nx + (gz - z1) * nz < 0) { nx = -nx; nz = -nz; }   // no trees along the cross walks in the middle of the mall, only down the long sides
        for (let t = 5, j = 0; t < len - 4; t += 7.5, j++) {
          const x = x1 + tx * t + nx * 3.2, z = z1 + tz * t + nz * 3.2; if (onWalk(x, z) || this._inBuilding(x, z, 3) || this._roadEdge(x, z) < 2) continue;
          (j % 3 === 2 ? (R() < 0.5 ? cyp : oaks) : palms).push(loc([x, z]));
        }
      }
    }
    if (palms.length) this._palms(L, palms, 1.15);
    // red paver field around the raised beds, rasterised: the bed-square hull is filled with pavers (covering
    // the short walk stubs inside it), the long main walks are cut out as clean corridors, anything cut off
    // beyond them is dropped (flood fill from the beds), and the memorial plaza is left clear
    if (paveHull) {
      const bb = bbox(paveHull), PX = 4, Wd = Math.ceil((bb.x1 - bb.x0) * PX) + 2, Hd = Math.ceil((bb.z1 - bb.z0) * PX) + 2;
      const cv = document.createElement('canvas'); cv.width = Wd; cv.height = Hd; const g = cv.getContext('2d');
      const X = (x) => (x - bb.x0) * PX + 1, Z = (z) => (z - bb.z0) * PX + 1;
      g.fillStyle = '#B07A6C'; g.beginPath(); paveHull.forEach(([x, z], i) => i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))); g.closePath(); g.fill();
      const inner = offsetRing(paveHull, -2.5) || paveHull;
      g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const rd of W.data.R) { if (rd.k !== 'walk' && rd.k !== 'road') continue;
        for (let i = 0; i + 3 < rd.p.length; i += 2) { const ax = rd.p[i] / 10 - cx, az = rd.p[i + 1] / 10 - cz, bx = rd.p[i + 2] / 10 - cx, bz = rd.p[i + 3] / 10 - cz;
          if (Math.max(ax, bx) < bb.x0 - 5 || Math.min(ax, bx) > bb.x1 + 5 || Math.max(az, bz) < bb.z0 - 5 || Math.min(az, bz) > bb.z1 + 5) continue;
          { const mx = (ax + bx) / 2, mz = (az + bz) / 2, sl = Math.hypot(bx - ax, bz - az) || 1; let best = 1e9, ec = 0;
            for (let e = 0; e < paveHull.length; e++) { const [px, pz] = paveHull[e], [qx, qz] = paveHull[(e + 1) % paveHull.length], d = segDist(mx, mz, px, pz, qx, qz); if (d < best) { best = d; const el = Math.hypot(qx - px, qz - pz) || 1; ec = Math.abs(((bx - ax) * (qx - px) + (bz - az) * (qz - pz)) / (sl * el)); } }
            const edgeWalk = best < 6 && ec > 0.9 && sl > 3 && Math.abs(((bx - ax) * mF.ca + (bz - az) * mF.sa) / sl) > 0.8;   // only the side walks parallel to the mall   // a main walk running along the field edge stays on top
            if (!edgeWalk && pointInRing(mx, mz, inner)) continue; }
          g.lineWidth = (rd.w / 10 + 0.2) * PX; g.beginPath(); g.moveTo(X(ax), Z(az)); g.lineTo(X(bx), Z(bz)); g.stroke(); } }
      { const [fx, fz] = loc([241.2, -431.4]); g.beginPath(); g.arc(X(fx), Z(fz), 13 * PX, 0, Math.PI * 2); g.fill(); }
      g.globalCompositeOperation = 'source-over';
      // keep only the paver connected to the beds
      const img = g.getImageData(0, 0, Wd, Hd), D = img.data, seen = new Uint8Array(Wd * Hd), st = [];
      for (const a of beds) { const [bx, bz] = centroid(a.ring.map(loc)); const px = Math.round(X(bx)), pz = Math.round(Z(bz)); if (px >= 0 && pz >= 0 && px < Wd && pz < Hd) st.push(pz * Wd + px); }
      while (st.length) { const q = st.pop(); if (seen[q] || D[q * 4 + 3] < 10) continue; seen[q] = 1; const qx = q % Wd, qz = (q / Wd) | 0; if (qx > 0) st.push(q - 1); if (qx < Wd - 1) st.push(q + 1); if (qz > 0) st.push(q - Wd); if (qz < Hd - 1) st.push(q + Wd); }
      for (let q = 0; q < Wd * Hd; q++) if (!seen[q]) D[q * 4 + 3] = 0;
      g.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const pg = new THREE.PlaneGeometry(Wd / PX, Hd / PX).rotateX(-Math.PI / 2);
      const pm = new THREE.Mesh(pg, patchWorld(new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { ground: true }));
      pm.position.set(bb.x0 - 1 / PX + Wd / PX / 2, 0.075, bb.z0 - 1 / PX + Hd / PX / 2); pm.receiveShadow = true; L.g.add(pm);
    }
    const tree = (list, trunkC, crownC, h, r, shape) => {
      if (!list.length) return;
      const tI = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 1, 6).translate(0, 0.5, 0), patchWorld(new THREE.MeshLambertMaterial({ color: trunkC })), list.length);
      const cG = shape === 'cone' ? new THREE.ConeGeometry(1, 1, 7) : new THREE.DodecahedronGeometry(1, 0), cI = new THREE.InstancedMesh(cG, patchWorld(new THREE.MeshLambertMaterial({ color: crownC })), list.length);
      const m = new THREE.Matrix4();
      list.forEach(([x, z], i) => { const hh = h * (0.85 + R() * 0.3); m.makeScale(1, hh * 0.6, 1).setPosition(x, 0, z); tI.setMatrixAt(i, m); m.makeScale(r, shape === 'cone' ? hh * 0.75 : r * 0.7, r).setPosition(x, shape === 'cone' ? hh * 0.62 : hh * 0.72, z); cI.setMatrixAt(i, m); });
      tI.castShadow = cI.castShadow = true; L.g.add(tI, cI); for (const [x, z] of list) L.solid(L.circle(0.35, x, z, 6), 6);
    };
    tree(cyp, '#6B5444', '#6F8F3C', 13, 2.2, 'cone'); tree(oaks, '#5A4636', '#4C6B31', 9, 4.2, 'round');
    // Veterans' Commemorative Site (street views): the flagpole stands in the middle of a round concrete floor scored
    // with radial lines, ringed by red brick. Five white granite ribs fan out and down from the pole base, each ending
    // in a round service seal, with a black rail curving in front. Behind the fan is a half-round brick wall whose
    // concrete cap is studded with small pyramids. Two rough stone plaques on brick plinths flank the entry walk,
    // with curved seat walls and stainless bollards to either side.
    { const [fx, fz] = loc([241.2, -431.4]), R0 = 9.5;
      let dx = -0.49, dz = 0.87; { const l2 = Math.hypot(dx, dz); dx /= l2; dz /= l2; }   // fan faces the entry walk (south-west)
      const ang0 = Math.atan2(dz, dx);
      const ring = decal(new THREE.RingGeometry(R0 - 1.8, R0, 56).rotateX(-Math.PI / 2), '#A2513F', 0.07, 4); ring.position.x = fx; ring.position.z = fz; L.g.add(ring);
      const pav = decal(new THREE.RingGeometry(R0, R0 + 3.5, 56).rotateX(-Math.PI / 2), '#C7B3A6', 0.065, 3); pav.position.x = fx; pav.position.z = fz; L.g.add(pav);
      k.cyl(R0 - 1.8, R0 - 1.8, 0.12, fx, 0, fz, col('#CFCBC2'), 48);
      for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI; k.geo(new THREE.BoxGeometry(2 * (R0 - 1.9), 0.02, 0.05), col('#AFAAA1'), new THREE.Matrix4().makeRotationY(a).setPosition(fx, 0.125, fz)); }
      // pole base block and pole
      k.box(2.2, 1.1, 2.2, fx, 0.12, fz, col('#D6D3CC'), null, -ang0);
      k.cyl(0.16, 0.22, 22, fx, 1.2, fz, col('#2B2F33'), 10); k.cyl(0.24, 0.24, 0.24, fx, 23.2, fz, col('#C9A24A'), 8);
      // five ribs fanning out and down, seals on their faces
      for (let j = 0; j < 5; j++) {
        const a = ang0 + (j - 2) * 0.24, cx2 = Math.cos(a), cz2 = Math.sin(a), Lr = 6.2, x0 = fx + cx2 * 0.9, z0 = fz + cz2 * 0.9;
        const tilt = Math.atan2(1.9 - 0.9, Lr), M = new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().makeRotationZ(-tilt));
        k.geo(new THREE.BoxGeometry(Lr, 0.9, 1.0), col('#E5E4E0'), M.clone().setPosition(x0 + cx2 * Lr / 2, 1.15 + 0.55, z0 + cz2 * Lr / 2));
        const ex = fx + cx2 * (Lr + 0.9), ez = fz + cz2 * (Lr + 0.9);
        k.box(1.05, 1.5, 1.1, ex - cx2 * 0.45, 0.12, ez - cz2 * 0.45, col('#DCDBD6'), null, -a);
        k.geo(new THREE.CylinderGeometry(0.48, 0.48, 0.06, 20).rotateZ(Math.PI / 2), col('#BDBCB6'), new THREE.Matrix4().makeRotationY(-a).setPosition(ex + cx2 * 0.12, 1.15, ez + cz2 * 0.12));
        k.geo(new THREE.TorusGeometry(0.48, 0.04, 4, 20).rotateY(Math.PI / 2), col('#6F6E6A'), new THREE.Matrix4().makeRotationY(-a).setPosition(ex + cx2 * 0.15, 1.15, ez + cz2 * 0.15));
        L.solid(L.circle(0.7, (fx + ex) / 2, (fz + ez) / 2, 6), 1.8);
      }
      // black rail curving in front of the seals
      const RR = 7.9; for (let j = 0; j < 12; j++) { const a0 = ang0 - 0.7 + j / 12 * 1.4, a1 = a0 + 1.4 / 12, am = (a0 + a1) / 2;
        k.geo(new THREE.BoxGeometry(RR * (a1 - a0) + 0.02, 0.07, 0.07), col('#1E2022'), new THREE.Matrix4().makeRotationY(-am + Math.PI / 2).setPosition(fx + Math.cos(am) * RR, 0.85, fz + Math.sin(am) * RR));
        if (j % 3 === 0) k.box(0.06, 0.85, 0.06, fx + Math.cos(a0) * RR, 0, fz + Math.sin(a0) * RR, col('#1E2022')); }
      // half-round brick wall behind, cap with little pyramids
      const RW = R0 - 1.0; for (let j = 0; j < 22; j++) { const a0 = ang0 + Math.PI * 0.55 + j / 22 * Math.PI * 0.9, a1 = a0 + Math.PI * 0.9 / 22, am = (a0 + a1) / 2, len = RW * (a1 - a0) + 0.05, M = new THREE.Matrix4().makeRotationY(-am + Math.PI / 2);
        k.geo(new THREE.BoxGeometry(len, 1.1, 0.5), brick, M.clone().setPosition(fx + Math.cos(am) * RW, 0.55, fz + Math.sin(am) * RW), { fh: 1.1, style: 10, base: 0, top: 1.1 });
        k.geo(new THREE.BoxGeometry(len, 0.1, 0.62), col('#B8B9B6'), M.clone().setPosition(fx + Math.cos(am) * RW, 1.15, fz + Math.sin(am) * RW));
        k.geo(new THREE.ConeGeometry(0.1, 0.12, 4), col('#9FA19F'), new THREE.Matrix4().makeTranslation(fx + Math.cos(am) * RW, 1.26, fz + Math.sin(am) * RW));
        L.solid(L.circle(0.4, fx + Math.cos(am) * RW, fz + Math.sin(am) * RW, 5), 1.2); }
      // plaques on brick plinths flanking the entry walk, curved seat walls, bollards
      const ex0 = fx + dx * (R0 + 5), ez0 = fz + dz * (R0 + 5), px = -dz, pz = dx;
      for (const sd of [-1, 1]) {
        let off = 3.6; while (off < 12 && walks.some(([wx, wz, hw]) => { const q = [ex0 + px * sd * off + cx, ez0 + pz * sd * off + cz]; return [[0, 0], [1.5, 0], [-1.5, 0], [0, 1], [0, -1]].some(([a2, b2]) => Math.hypot(wx - q[0] - px * a2 - dx * b2, wz - q[1] - pz * a2 - dz * b2) < hw + 0.3); })) off += 0.5;
        const x = ex0 + px * sd * off, z = ez0 + pz * sd * off, ry = -ang0;
        k.box(2.6, 0.6, 1.6, x, 0, z, brick, { fh: 0.6, style: 10 }, ry); k.box(2.8, 0.1, 1.8, x, 0.6, z, cap, null, ry);
        k.geo(new THREE.DodecahedronGeometry(0.9, 0).scale(0.9, 1.25, 0.5), col('#A59B8A'), new THREE.Matrix4().makeTranslation(x, 1.6, z));
        k.geo(new THREE.BoxGeometry(0.08, 1.0, 0.7), col('#2D2A26'), new THREE.Matrix4().makeRotationY(ry + Math.PI / 2).setPosition(x + dx * 0.42, 1.6, z + dz * 0.42));
        k.cyl(0.12, 0.12, 1.0, x + px * sd * 1.8 + dx * 0.8, 0, z + pz * sd * 1.8 + dz * 0.8, col('#C8CCCE'), 8);
        L.solid(L.circle(1.3, x, z, 6), 2);
        for (let j = 0; j < 7; j++) { const a0 = ang0 + sd * (0.75 + j * 0.12), am = a0 + sd * 0.06, rr = R0 + 4.2;
          k.geo(new THREE.BoxGeometry(rr * 0.12 + 0.05, 0.45, 0.5), brick, new THREE.Matrix4().makeRotationY(-am + Math.PI / 2).setPosition(fx + Math.cos(am) * rr, 0.22, fz + Math.sin(am) * rr));
          k.geo(new THREE.BoxGeometry(rr * 0.12 + 0.05, 0.08, 0.62), cap, new THREE.Matrix4().makeRotationY(-am + Math.PI / 2).setPosition(fx + Math.cos(am) * rr, 0.48, fz + Math.sin(am) * rr)); }
      }
      // flag
      const c2 = document.createElement('canvas'); c2.width = 190; c2.height = 100; const g = c2.getContext('2d');
      for (let i = 0; i < 13; i++) { g.fillStyle = i % 2 ? '#FFFFFF' : '#B22234'; g.fillRect(0, i * 100 / 13, 190, 100 / 13 + 0.5); }
      g.fillStyle = '#3C3B6E'; g.fillRect(0, 0, 76, 54); g.fillStyle = '#FFFFFF'; for (let r2 = 0; r2 < 5; r2++) for (let q = 0; q < 6; q++) g.fillRect(5 + q * 12, 5 + r2 * 10, 2.5, 2.5);
      const tex = new THREE.CanvasTexture(c2); tex.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.PlaneGeometry(3.8, 2, 8, 1); const pa = geo.attributes.position; for (let i = 0; i < pa.count; i++) { const x = pa.getX(i) + 1.9; pa.setZ(i, Math.sin(x * 1.6) * 0.18 * x / 3.8); } geo.computeVertexNormals();
      const flag = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide })); flag.position.set(fx + 1.95, 22.2, fz); L.g.add(flag);
      L.solid(L.circle(1.3, fx, fz, 8), 2); }
    L.mesh = k.mesh(this.mat);
    L.label(pieces.length ? pieces.flatMap(a => a.ring.map(loc)).filter((_, i, A) => i % Math.max(1, Math.floor(A.length / 24)) === 0) : L.rect(300, 70));
    { const [vx, vz] = loc([241.2, -431.4]); L.travel(vx - 10, vz + 24, vx, vz - 40); }
  }

  // ---------- Coffee shop at the south-west end of Health Sciences I (formerly Starbucks) ----------
  // Photos: a one-storey pavilion against the end of HS1. Its base is red-brown brick, with big dark storefront
  // glass and two pairs of glass doors. Above is a deep cream horizontal-siding fascia with a ribbon of clerestory
  // glass beneath it. A grey steel pergola with slats shades a brick-paved patio holding black mesh tables and chairs,
  // with bins, and grey "MM" lamp posts with lantern tops. Sign left generic.
  hsCafe() {
    const W = this.world, b = W.data.B.find(b => b.n === 'Health Sciences I'); if (!b) return;
    const A = [292.4, -439.2], B = [278.7, -412.4];
    if (Math.hypot(b.p[0] / 10 - A[0], b.p[1] / 10 - A[1]) > 1) return;
    const k = new Kit(), len = Math.hypot(B[0] - A[0], B[1] - A[1]), tx = (B[0] - A[0]) / len, tz = (B[1] - A[1]) / len, nx = -tz, nz = tx;   // outward (west)
    const at = (t, o) => [A[0] + tx * t + nx * (o - 12.5), A[1] + tz * t + nz * (o - 12.5)], ry = Math.atan2(-tz, tx);
    const brick = col('#8A4A3A'), siding = col('#E6D9B4'), steel = col('#8E959A'), dark = col('#1E2A30');
    const t0 = 7, t1 = len - 3, D = 7.5, Hb = 3.6, Hs = 5.6;
    const box = (w, h, d, t, o, y, c, f) => { const [x, z] = at(t, o); k.geo(new THREE.BoxGeometry(w, h, d), c, new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z), f); };
    box(t1 - t0, Hb, D, (t0 + t1) / 2, D / 2, Hb / 2, brick, { fh: Hb, style: 10, base: 0, top: Hb });
    box(t1 - t0 + 0.4, 0.5, D + 0.3, (t0 + t1) / 2, D / 2, Hb + 0.25, col('#2A3238'));
    box(t1 - t0 + 0.2, Hs - Hb - 0.5, D + 0.2, (t0 + t1) / 2, D / 2, Hb + 0.5 + (Hs - Hb - 0.5) / 2, siding);
    for (let y = Hb + 0.75; y < Hs; y += 0.3) box(t1 - t0 + 0.24, 0.03, D + 0.24, (t0 + t1) / 2, D / 2, y, col('#D2C49C'));
    box(t1 - t0 + 0.4, 0.15, D + 0.4, (t0 + t1) / 2, D / 2, Hs + 0.05, col('#C9BE9C'));
    // storefront on the outer face: big dark glass, two door pairs with white frames
    box(t1 - t0 - 4, 2.7, 0.06, (t0 + t1) / 2, D + 0.04, 1.55, dark, { fh: 2.7, style: 3, base: 0.2, top: 2.9 });
    for (const t of [t0 + 1.8, t1 - 1.8]) { box(2.2, 2.6, 0.08, t, D + 0.06, 1.3, col('#2C3A42')); box(2.4, 0.12, 0.1, t, D + 0.08, 2.65, white()); for (const o2 of [-1.1, 0, 1.1]) box(0.08, 2.6, 0.1, t + o2, D + 0.08, 1.3, white()); }
    function white() { return col('#EDEDEA'); }
    { const [x1, z1] = at(t0, 0), [x2, z2] = at(t1, 0), [x3, z3] = at(t1, D), [x4, z4] = at(t0, D); W.addSolid([[x1, z1], [x2, z2], [x3, z3], [x4, z4]], Hs, 'Weekday Coffee & Matcha', 0); }
    // patio + pergola
    const P0 = D, P1 = D + 5;   // the patio stays inside the HS1 footprint, beside the walk
    { const [cx, cz] = at((t0 + t1) / 2, (P0 + P1) / 2), pat = decal(new THREE.PlaneGeometry(t1 - t0 + 2, P1 - P0 + 0.5).rotateX(-Math.PI / 2), '#9C5A47', 0.06, 3); pat.position.x = cx; pat.position.z = cz; pat.rotation.y = ry; this.group.add(pat); }
    for (let t = t0 + 1; t <= t1 - 0.5; t += (t1 - t0 - 1.5) / 4) { const [x, z] = at(t, P1 - 0.6); k.cyl(0.13, 0.13, 3.4, x, 0, z, steel, 8); W.addSolid(circleRing(x, z, 0.2, 6), 3.4, null, 0); }
    box(t1 - t0, 0.35, 0.3, (t0 + t1) / 2, P1 - 0.6, 3.5, steel);
    box(t1 - t0, 0.25, 0.25, (t0 + t1) / 2, P0 + 0.2, 3.5, steel);
    for (let t = t0 + 0.4; t < t1; t += 0.55) box(0.12, 0.08, P1 - P0, t, (P0 + P1) / 2, 3.72, col('#6E7A80'));
    for (let o = P0 + 0.8; o < P1 - 0.6; o += 1.8) box(t1 - t0, 0.12, 0.12, (t0 + t1) / 2, o, 3.62, steel);
    const blk = col('#1E2022');
    for (let t = t0 + 2.5; t < t1 - 2; t += 3.4) {
      const [x, z] = at(t, (P0 + P1) / 2 + 0.2); k.cyl(0.5, 0.5, 0.05, x, 0.72, z, col('#2A2D31'), 14); k.cyl(0.05, 0.06, 0.72, x, 0, z, blk, 6);
      for (let q = 0; q < 4; q++) { const qa = q * Math.PI / 2 + t; k.box(0.42, 0.04, 0.42, x + Math.cos(qa) * 0.9, 0.45, z + Math.sin(qa) * 0.9, col('#2A2D31'), null, -qa); k.box(0.42, 0.5, 0.04, x + Math.cos(qa) * 1.1, 0.47, z + Math.sin(qa) * 1.1, col('#2A2D31'), null, -qa + Math.PI / 2); k.box(0.04, 0.45, 0.04, x + Math.cos(qa) * 0.9, 0, z + Math.sin(qa) * 0.9, blk); }
      W.addSolid(circleRing(x, z, 1.1, 8), 1, null, 0);
    }
    for (const t of [t0 + 0.6, t1 - 0.6]) { const [x, z] = at(t, P0 + 0.8); k.cyl(0.3, 0.28, 0.95, x, 0, z, col('#3A3D40'), 10); }
    // MM lamp posts with lantern tops and yellow markers
    for (const t of [t0 + 0.4, t1 - 0.4]) { const [x, z] = at(t, P1 - 0.5); k.cyl(0.35, 0.4, 0.4, x, 0, z, col('#CFC8B8'), 8); k.cyl(0.08, 0.1, 4.6, x, 0.4, z, col('#9AA0A4'), 8); k.cyl(0.18, 0.18, 0.5, x, 5.0, z, col('#2A2D30'), 8); k.cyl(0.5, 0.05, 0.25, x, 5.5, z, col('#9AA0A4'), 12); k.box(0.35, 0.4, 0.06, x, 4.4, z, col('#E3B22B'), null, ry); W.addSolid(circleRing(x, z, 0.3, 6), 5, null, 0); }
    this.group.add(k.mesh(this.mat));
  }

  // ---------- Health Sciences II ----------
  // Street views + aerials: three storeys like HS1, dark red-brown brick with cream base, string courses and
  // parapet, cream quoin blocks on the corners. On every outside face the upper floors stand on cream piers over a
  // ground-floor arcade of recessed brick bays with dark doors. The walks pass under it at both ends of the courtyard.
  // At the east corner a tall round glass stair tower rises over an open, columned entrance porch, with the name in
  // bronze letters on the brick beside it. The end toward Memory Mall has a cream centre block with a round window.
  healthSciences2(c) {
    const L = this._place('Health Sciences II', /^health sciences ii$/i, [c[0], c[1], 0, 'fixed'], 60);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), r = loc(L.hit.ring);
    const brick = col('#6E3A2E'), cream = col('#E3DCCB'), glass = col('#2E3E48'), white = col('#EDEDEA');
    const H = 14.2, fh = 4.4;
    const known = Math.abs(L.hit.cx - 363) < 15 && Math.abs(L.hit.cz + 393) < 15;
    // ground-floor arcade: outer edges are pulled in, the floors above stand on cream piers
    const near = (p, q) => Math.hypot(p[0] + L.cx - q[0], p[1] + L.cz - q[1]) < 0.6;
    const outerStarts = [[351.5, -430.5], [365.8, -347.8], [388.5, -354.5], [377.8, -390.7], [379.9, -391.7], [381.4, -393.5], [382.0, -395.7], [381.4, -398.1], [378.0, -400.6], [374.1, -400.1]];
    const dIn = r.map((p) => known && outerStarts.some(q => near(p, q)) ? 3.4 : 0);
    const gr = known ? insetEdges(r, dIn) : r;
    k.prism(gr, 0, fh, col('#5E3127'), { fh, style: 11 });
    k.prism(r, fh, H, brick, { fh, style: 11 });
    k.prism(offsetRing(r, 0.08), fh - 0.25, fh + 0.5, cream);     // soffit + band
    k.prism(offsetRing(r, 0.08), 2 * fh - 0.1, 2 * fh + 0.3, cream);
    k.prism(offsetRing(r, 0.2), H - 1.6, H + 0.4, cream); k.prism(offsetRing(r, -0.3), H + 0.4, H + 0.46, col('#E4E3DE'));
    k.prism(offsetRing(gr, 0.06), 0, 0.9, cream);
    L.solid(gr, H + 0.4); L.solid(r, H + 0.4, fh - 0.3);
    let sg = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; sg += x1 * z2 - x2 * z1; } sg = sg > 0 ? 1 : -1;
    // arcade piers along the original line of the pulled-in edges
    for (let i = 0; i < r.length; i++) { if (!dIn[i]) continue;
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 6) continue;
      const tx = (x2 - x1) / len, tz = (z2 - z1) / len, nx = -tz * sg, nz = tx * sg;   // inward
      const n = Math.max(1, Math.round(len / 4.3)), ry = Math.atan2(-tz, tx);
      for (let j = 0; j <= n; j++) { const t = 0.5 + (len - 1) * j / n, x = x1 + tx * t + nx * 0.55, z = z1 + tz * t + nz * 0.55;
        k.box(1.0, fh, 1.0, x, 0, z, cream, null, ry); L.solid(L.rect(1.0, 1.0).map(([a, b]) => [x + a * tx - b * tz, z + a * tz + b * tx]), fh); }
      for (let j = 0; j < n; j++) { if (j % 3 !== 1 || len < 30) continue;   // doors only on the long outer faces, the end underpasses stay clear
        const t = 0.5 + (len - 1) * (j + 0.5) / n, x = x1 + tx * t + nx * (dIn[i] - 0.04), z = z1 + tz * t + nz * (dIn[i] - 0.04);
        k.geo(new THREE.BoxGeometry(1.1, 2.3, 0.08), col('#2C2A28'), faceM(x, 1.15, z, -nx, -nz)); }
    }
    // cream quoin blocks on the sharp corners
    for (let i = 0; i < r.length; i++) {
      const p0 = r[(i + r.length - 1) % r.length], p1 = r[i], p2 = r[(i + 1) % r.length];
      const l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]); if (l1 < 8 || l2 < 8) continue;
      const c1 = ((p1[0] - p0[0]) * (p2[0] - p1[0]) + (p1[1] - p0[1]) * (p2[1] - p1[1])) / (l1 * l2); if (c1 > 0.5) continue;
      const ry = Math.atan2(-(p2[1] - p1[1]), p2[0] - p1[0]);
      k.box(2.6, H + 1.0 - fh, 2.6, p1[0], fh, p1[1], cream, { fh, style: 1 }, ry); k.box(2.9, 0.3, 2.9, p1[0], H + 1.0, p1[1], col('#D4CCBA'), null, ry);
    }
    if (known) {
      // round glass stair tower over a columned porch (the convex arc at the east corner)
      const [tcx, tcz] = loc([[377.0, -395.6]])[0], TR = 5.1, TH = H + 3.0;
      k.cyl(TR, TR, TH - fh, tcx, fh, tcz, glass, 24, { fh: 2.2, style: 3 });
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; k.box(0.7, TH - fh, 0.7, tcx + Math.cos(a) * TR, fh, tcz + Math.sin(a) * TR, cream, null, -a); }
      k.cyl(TR + 0.4, TR + 0.4, 1.4, tcx, fh - 0.4, tcz, cream, 24); k.cyl(TR + 0.5, TR + 0.5, 1.2, tcx, TH, tcz, cream, 24); k.cyl(TR + 0.7, TR + 0.7, 0.3, tcx, TH + 1.2, tcz, col('#D4CCBA'), 24);
      for (const y of [fh + 3.2, fh + 6.4, fh + 9.6]) k.cyl(TR + 0.08, TR + 0.08, 0.2, tcx, y, tcz, white, 24);
      k.cyl(TR - 3.0, TR - 3.0, fh - 0.4, tcx, 0, tcz, glass, 16, { fh: 3, style: 3 });
      for (let i = 0; i < 5; i++) { const a = -1.0 + i * 0.5, x = tcx + Math.cos(a) * (TR - 0.3), z = tcz + Math.sin(a) * (TR - 0.3); k.cyl(0.45, 0.45, fh, x, 0, z, cream, 10); L.solid(L.circle(0.5, x, z, 8), fh); }
      // the courtyard faces get no arcade (see hsCourtyard); the concave cream bay is drawn there too
      // cream centre block with a round window on the end toward Memory Mall
      { const a = [351.5, -430.5], b = [331.7, -416.1], ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez), tx = ex / el, tz = ez / el, nx = -tz, nz = tx;
        const [mx, mz] = loc([[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]])[0];
        k.geo(new THREE.BoxGeometry(7.5, H + 1.4 - fh, 1.0), cream, faceM(mx + nx * 0.2, fh + (H + 1.4 - fh) / 2, mz + nz * 0.2, nx, nz), { fh, style: 1, base: fh, top: H + 1.4 });
        k.geo(new THREE.BoxGeometry(8.0, 0.35, 1.3), col('#D4CCBA'), faceM(mx + nx * 0.2, H + 1.55, mz + nz * 0.2, nx, nz));
        k.geo(new THREE.CylinderGeometry(1.1, 1.1, 0.1, 24).rotateX(Math.PI / 2), glass, faceM(mx + nx * 0.72, H - 2.2, mz + nz * 0.72, nx, nz));
        k.geo(new THREE.TorusGeometry(1.15, 0.1, 4, 24), white, faceM(mx + nx * 0.74, H - 2.2, mz + nz * 0.74, nx, nz));
        k.geo(new THREE.BoxGeometry(2.3, 0.08, 0.06), white, faceM(mx + nx * 0.76, H - 2.2, mz + nz * 0.76, nx, nz)); k.geo(new THREE.BoxGeometry(0.08, 2.3, 0.06), white, faceM(mx + nx * 0.76, H - 2.2, mz + nz * 0.76, nx, nz)); }
      // bronze name on the brick beside the tower (the long face to its south)
      { const a = loc([[388.5, -354.5]])[0], b = loc([[377.8, -390.7]])[0], ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez), tx = ex / el, tz = ez / el, nx = tz * sg, nz = -tx * sg;
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.0), new THREE.MeshLambertMaterial({ map: textTexture('Health Sciences II', '#B7793E', '#6E3A2E', 1024, 100, '600 70px Georgia, serif') }));
        const t = el - 11, x = a[0] + tx * t + nx * 0.06, z = a[1] + tz * t + nz * 0.06; sign.position.set(x, H - 2.4, z); sign.rotation.y = Math.atan2(nx, nz); L.g.add(sign); }
    }
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    L.travel(...(known ? loc([[405, -385]])[0] : [0, 40]), ...(known ? loc([[377, -395.6]])[0] : [0, 0]));
  }

  // round red louvered vent: a disc with horizontal slats, facing (nx, nz)
  _louver(k, x, y, z, nx, nz, R, c) {
    k.geo(new THREE.CylinderGeometry(R + 0.12, R + 0.12, 0.08, 28).rotateX(Math.PI / 2), col('#8E3A30'), faceM(x, y, z, nx, nz));
    for (let yy = -R + 0.15; yy < R - 0.05; yy += 0.22) { const w = 2 * Math.sqrt(Math.max(0, R * R - yy * yy)); k.geo(new THREE.BoxGeometry(w, 0.12, 0.12), c, faceM(x + nx * 0.06, y + yy, z + nz * 0.06, nx, nz)); }
  }

  // ---------- Courtyard between Health Sciences I and II ----------
  // Street views: the court bends round a central round plaza. The NW arm opens toward Memory Mall and the SE arm toward
  // Engineering. Each arm is closed at its end by a one-storey cream covered walkway (solid cream wall with red tile
  // accents toward the court, openings where the long walks pass), continuing the arcade under HS2. HS1's
  // court faces have a ground-floor arcade of cream piers with black benches. HS2's are brick over a cream band with
  // red tiles, with big round red louvered vents. At the plaza both buildings curve in: concave cream bays with tall
  // gridded windows and glass door pairs. The plaza has a live oak in a hedged planter with black mesh benches and big
  // disc-topped lamps. NW arm bed: hedged shrub garden with a tangled steel-ribbon sculpture. SE arm bed: oval lawn
  // ringed by lilies and cannas, crape myrtles and a stainless swirl sculpture on a plinth.
  hsCourtyard() {
    const W = this.world, b1 = W.data.B.find(b => b.n === 'Health Sciences I'), b2 = W.data.B.find(b => b.n === 'Health Sciences II'); if (!b1 || !b2) return;
    if (Math.hypot(b1.p[0] / 10 - 292.4, b1.p[1] / 10 + 439.2) > 1) return;
    const k = new Kit(), cream = col('#E3DCCB'), blk = col('#1E2022'), steel = col('#C3C6C6'), grey = col('#A7ABAE'), red = col('#B5473A'), tile = col('#A9473A');
    let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // a frame along HS1's court wall: a runs along the arm, b across toward HS2
    const mk = (o, d) => { const l = Math.hypot(d[0], d[1]), ux = d[0] / l, uz = d[1] / l, vx = uz, vz = -ux, ry = Math.atan2(-uz, ux);
      const P = (a, b) => [o[0] + ux * a + vx * b, o[1] + uz * a + vz * b];
      const box = (w, h, dd, a, b, y, c, f, rr = 0) => { const [x, z] = P(a, b); k.geo(new THREE.BoxGeometry(w, h, dd), c, new THREE.Matrix4().makeRotationY(ry + rr).setPosition(x, y, z), f); };
      const solid = (a0, a1, b0, b1, h) => W.addSolid([P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)], h, null, 0);
      return { P, box, solid, ry, ux, uz, vx, vz }; };
    const F1 = mk([292.4, -439.2], [40.0, 55.3]), F2 = mk([340.3, -367.8], [13.9, 46.3]);
    const benchA = (F, a, b, face) => { F.box(1.8, 0.06, 0.6, a, b, 0.45, blk); F.box(1.8, 0.5, 0.05, a, b - face * 0.28, 0.72, blk); for (const da of [-0.8, 0.8]) F.box(0.06, 0.45, 0.55, a + da, b, 0.22, blk); F.solid(a - 0.9, a + 0.9, b - 0.3, b + 0.3, 0.75); };
    const benchB = (F, a, b, face) => { F.box(0.6, 0.06, 1.8, a, b, 0.45, blk); F.box(0.05, 0.5, 1.8, a - face * 0.28, b, 0.72, blk); for (const db of [-0.8, 0.8]) F.box(0.55, 0.45, 0.06, a, b + db, 0.22, blk); F.solid(a - 0.3, a + 0.3, b - 0.9, b + 0.9, 0.75); };
    const lamp = (x, z) => { k.cyl(0.32, 0.36, 0.4, x, 0, z, col('#CFCBC2'), 8); k.cyl(0.09, 0.11, 4.6, x, 0.4, z, grey, 8); k.cyl(0.22, 0.16, 0.6, x, 5.0, z, grey, 8); k.cyl(0.9, 0.25, 0.25, x, 5.6, z, grey, 16); W.addSolid(circleRing(x, z, 0.3, 6), 5.5, null, 0); };
    // HS1: ground-floor arcade along both arms
    const arcade = (F, a0, a1) => { const n = Math.round((a1 - a0) / 4.2);
      for (let j = 0; j <= n; j++) { const a = a0 + (a1 - a0) * j / n; F.box(1.0, 4.6, 0.5, a, 0.22, 2.3, cream, { fh: 4.6, style: 1 }); F.solid(a - 0.5, a + 0.5, 0, 0.47, 4.6); }
      F.box(a1 - a0 + 1.0, 0.9, 0.55, (a0 + a1) / 2, 0.24, 4.15, cream);
      for (let j = 0; j < n; j++) { const a = a0 + (a1 - a0) * (j + 0.5) / n; F.box(0.42, 0.42, 0.05, a, 0.53, 4.15, tile); }
      F.box(a1 - a0, 3.6, 0.06, (a0 + a1) / 2, 0.03, 1.8, col('#3A3C3E'));
      for (let j = 0; j < n; j++) { const a = a0 + (a1 - a0) * (j + 0.5) / n;
        if (j % 2 === 0) { F.box(1.7, 2.5, 0.05, a, 0.07, 1.25, col('#2B3944')); F.box(1.8, 0.08, 0.07, a, 0.08, 2.52, col('#EDEDEA')); } else benchA(F, a, 0.85, 1); } };
    arcade(F1, 46.5, 68.5); arcade(F2, 1.5, 21.5);
    // HS2's court faces: cream band with red tiles over brick, round red louvers
    const band = (F, b, a0, a1) => { F.box(a1 - a0, 1.6, 0.2, (a0 + a1) / 2, b - 0.08, 3.6, cream); for (let a = a0 + 2; a < a1 - 1; a += 4.2) F.box(0.42, 0.42, 0.05, a, b - 0.2, 3.6, tile); F.box(a1 - a0, 0.9, 0.18, (a0 + a1) / 2, b - 0.07, 0, cream); };
    band(F1, 18.3, 42.5, 73.5); band(F2, 18.8, -4.5, 26.0);
    for (const [F, a, b, ys] of [[F1, 70.6, 18.3, [1.6, 6.9, 11.2]], [F1, 60.0, 18.3, [8.8]], [F2, -2.6, 18.8, [1.6]], [F2, 8.0, 18.8, [8.8]]]) { for (const y of ys) { const [x, z] = F.P(a, b - 0.12); this._louver(k, x, y, z, -F.vx, -F.vz, y < 3 ? 1.2 : 1.35, red); } }
    // covered walkways closing each arm, with openings where the long walks cross
    const link = (F, aIn, aOut, Wd) => {
      const sgn = Math.sign(aOut - aIn), am = (aIn + aOut) / 2, dep = Math.abs(aOut - aIn), HL = 4.7;
      const opens = []; for (const rd of W.data.R) { if (rd.k !== 'walk') continue; for (let i = 0; i + 3 < rd.p.length; i += 2) {
        const p = [rd.p[i] / 10, rd.p[i + 1] / 10], q = [rd.p[i + 2] / 10, rd.p[i + 3] / 10]; const toAB = ([x, z]) => { const [ox, oz] = F.P(0, 0), dx = x - ox, dz = z - oz; return [dx * F.ux + dz * F.uz, dx * F.vx + dz * F.vz]; };
        const [a1, b1] = toAB(p), [a2, b2] = toAB(q); if ((a1 - aIn) * (a2 - aIn) > 0 || Math.abs(a2 - a1) < 1) continue; const b = b1 + (b2 - b1) * (aIn - a1) / (a2 - a1); if (b > 0.5 && b < Wd - 0.5) opens.push(b); } }
      // the court side is a colonnade too (square cream columns under a tiled lintel), matching the outer side
      // column spots: evenly spaced, kept off the walks that pass through
      const cols = []; for (let b = 0.5; b <= Wd - 0.4; b += (Wd - 0.9) / 5) if (!opens.some(o => Math.abs(o - b) < 2.0)) cols.push(b);
      for (const o of opens) for (const b of [o - 2.1, o + 2.1]) if (b > 0.4 && b < Wd - 0.4 && !cols.some(c => Math.abs(c - b) < 1.2)) cols.push(b);
      for (const b of cols) { F.box(0.8, HL - 0.8, 0.8, aIn - sgn * 0.4, b, (HL - 0.8) / 2, cream); F.solid(Math.min(aIn, aIn - sgn * 0.8), Math.max(aIn, aIn - sgn * 0.8), b - 0.4, b + 0.4, HL); }
      for (let b = 2.0; b < Wd - 1.0; b += 3.4) F.box(0.05, 0.42, 0.42, aIn - sgn * 0.82, b, HL - 0.6, tile);
      F.box(dep + 0.4, 0.8, Wd, am, Wd / 2, HL - 0.4, cream); F.box(dep + 0.7, 0.12, Wd + 0.3, am, Wd / 2, HL + 0.4, col('#D4CCBA'));
      for (const b of cols) { F.box(0.8, HL - 0.8, 0.8, aOut - sgn * 0.4, b, (HL - 0.8) / 2, cream); F.solid(aOut - 0.8 * (sgn > 0 ? 1 : 0), aOut + 0.8 * (sgn > 0 ? 0 : 1), b - 0.4, b + 0.4, HL); }
    };
    link(F1, 45.3, 41.6, 18.3); link(F2, 23.3, 27.0, 18.8);
    // concave cream bays facing the plaza: HS1 and HS2 curve in toward each other
    const bay = (pts, cx, cz, doors, louvers) => {
      for (let i = 0; i + 1 < pts.length; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[i + 1], len = Math.hypot(x2 - x1, z2 - z1), tx = (x2 - x1) / len, tz = (z2 - z1) / len;
        let nx = -tz, nz = tx; const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2; if ((cx - mx) * nx + (cz - mz) * nz < 0) { nx = -nx; nz = -nz; }
        k.geo(new THREE.BoxGeometry(len + 0.12, 15.0, 0.4), cream, faceM(mx + nx * 0.2, 7.5, mz + nz * 0.2, nx, nz), { fh: 4.4, style: 1, base: 0, top: 15.0 });
        k.geo(new THREE.BoxGeometry(len + 0.5, 0.35, 0.9), col('#D4CCBA'), faceM(mx + nx * 0.3, 15.1, mz + nz * 0.3, nx, nz));
        for (const y of [6.6, 11.0]) { const w = Math.min(2.2, len - 1.0); k.geo(new THREE.BoxGeometry(w, 2.8, 0.06), col('#2A3C66'), faceM(mx + nx * 0.42, y, mz + nz * 0.42, nx, nz));
          k.geo(new THREE.BoxGeometry(w + 0.1, 0.07, 0.08), col('#EDEDEA'), faceM(mx + nx * 0.45, y, mz + nz * 0.45, nx, nz)); k.geo(new THREE.BoxGeometry(0.07, 2.8, 0.08), col('#EDEDEA'), faceM(mx + nx * 0.45, y, mz + nz * 0.45, nx, nz)); }
        if (doors) { k.geo(new THREE.BoxGeometry(2.0, 2.7, 0.06), col('#2B3944'), faceM(mx + nx * 0.42, 1.35, mz + nz * 0.42, nx, nz)); k.geo(new THREE.BoxGeometry(2.1, 0.1, 0.08), col('#EDEDEA'), faceM(mx + nx * 0.45, 2.7, mz + nz * 0.45, nx, nz));
          for (const d of [-1, 0, 1]) { const ox = tx * d, oz = tz * d; k.geo(new THREE.BoxGeometry(0.08, 2.7, 0.08), col('#EDEDEA'), faceM(mx + ox + nx * 0.45, 1.35, mz + oz + nz * 0.45, nx, nz)); }
          k.geo(new THREE.BoxGeometry(2.0, 1.3, 0.06), col('#2B3944'), faceM(mx + nx * 0.42, 3.6, mz + nz * 0.42, nx, nz)); }
        else { k.geo(new THREE.BoxGeometry(Math.min(2.2, len - 1.0), 3.0, 0.06), col('#2A3C66'), faceM(mx + nx * 0.42, 2.2, mz + nz * 0.42, nx, nz)); } } };
    const PC = [345.0, -377.5];
    bay([[340.3, -367.8], [334.6, -371.2], [332.9, -373.1], [331.7, -378.4], [332.4, -383.9]], PC[0], PC[1], true);
    bay([[350.9, -390.2], [354.3, -388.4], [356.9, -384.9], [357.5, -381.9], [356.8, -378.1]], PC[0], PC[1], true);
    // plaza: live oak in a hedged planter (u 74.4..83.9), black benches, disc lamps, a directory sign
    { const F = F1, pu = 79.2, pv = 7.5, [x, z] = F.P(pu, pv);
      for (const [w, d, u, v] of [[8.6, 0.9, pu, 2.6], [8.6, 0.9, pu, 12.4], [0.9, 9.8, 75.3, pv], [0.9, 9.8, 83.1, pv]]) F.box(w, 0.75, d, u, v, 0.37, col('#34532B'));
      for (let j = 0; j < 14; j++) { const [hx, hz] = F.P(pu + (R() - 0.5) * 6.5, pv + (R() - 0.5) * 7.5); k.geo(new THREE.DodecahedronGeometry(1, 0), col('#3C5F2F'), new THREE.Matrix4().makeTranslation(hx, 0.45, hz).multiply(new THREE.Matrix4().makeScale(1.2, 0.55, 1.2))); }
      k.cyl(0.32, 0.45, 3.6, x, 0, z, col('#4E3E31'), 8);
      for (let j = 0; j < 4; j++) { const a = j * Math.PI / 2 + 0.4; k.geo(new THREE.CylinderGeometry(0.14, 0.24, 3.4, 6), col('#4E3E31'), new THREE.Matrix4().makeTranslation(x + Math.cos(a) * 1.0, 4.4, z + Math.sin(a) * 1.0).multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), 0.6))); }
      for (let j = 0; j < 9; j++) { const a = j / 9 * Math.PI * 2, rr = j % 3 === 0 ? 0.5 : 3.0; k.geo(new THREE.DodecahedronGeometry(2.6, 0), col(j % 2 ? '#3F5F2E' : '#4A6B34'), new THREE.Matrix4().makeTranslation(x + Math.cos(a) * rr, 6.0 + (j % 3) * 0.5, z + Math.sin(a) * rr).multiply(new THREE.Matrix4().makeScale(1.2, 0.7, 1.2))); }
      W.addSolid(circleRing(x, z, 0.5, 8), 6, null, 0); F.solid(74.8, 83.6, 2.1, 12.9, 0.75);
      for (const v of [4.8, 10.2]) benchB(F, 74.0, v, 1);
      for (const u of [77.2, 81.2]) benchA(F, u, 13.6, -1);
      for (const [u, v] of [[72.5, 3.6], [86.0, 14.5]]) lamp(...F.P(u, v));
      const [sx, sz] = F.P(73.0, 14.2); k.cyl(0.05, 0.05, 1.6, sx, 0, sz, blk, 5); k.geo(new THREE.BoxGeometry(1.0, 0.8, 0.08), col('#3A3530'), new THREE.Matrix4().makeRotationY(F.ry).setPosition(sx, 1.4, sz)); }
    // NW arm bed (u 45.3..70.9, v 3.8..14.6): hedge border, shrub mounds, bushy small trees, tangled ribbon sculpture
    { const F = F1, u0 = 45.6, u1 = 70.6, v0 = 4.1, v1 = 14.3;
      for (const [w, d, u, v] of [[u1 - u0, 0.7, (u0 + u1) / 2, v0 + 0.35], [u1 - u0, 0.7, (u0 + u1) / 2, v1 - 0.35], [0.7, v1 - v0, u0 + 0.35, (v0 + v1) / 2], [0.7, v1 - v0, u1 - 0.35, (v0 + v1) / 2]]) F.box(w, 0.6, d, u, v, 0.3, col('#3F6A30'));
      for (let u = u0 + 1.5; u < u1 - 1; u += 1.6) for (let v = v0 + 1.4; v < v1 - 1; v += 1.6) { if (Math.hypot(u - 51.5, v - 7.0) < 2.4) continue; const [x, z] = F.P(u + (R() - 0.5) * 0.8, v + (R() - 0.5) * 0.8), s = 0.8 + R() * 0.5;
        k.geo(new THREE.DodecahedronGeometry(1, 0), col(R() < 0.5 ? '#6E8F3E' : '#5C7F36'), new THREE.Matrix4().makeTranslation(x, 0.5 * s, z).multiply(new THREE.Matrix4().makeScale(s, 0.7 * s, s))); }
      for (const [u, v] of [[57, 11], [63.5, 6.5], [68, 11.5]]) { const [x, z] = F.P(u, v); k.cyl(0.12, 0.16, 2.2, x, 0, z, col('#6A5644'), 6);
        for (let j = 0; j < 5; j++) k.geo(new THREE.DodecahedronGeometry(1.4, 0), col(j % 2 ? '#3E6B2E' : '#4C7A35'), new THREE.Matrix4().makeTranslation(x + Math.cos(j * 1.3) * 1.2, 2.6 + (j % 2) * 0.6, z + Math.sin(j * 1.3) * 1.2));
        W.addSolid(circleRing(x, z, 0.3, 6), 3, null, 0); }
      const [sx, sz] = F.P(51.5, 7.0);
      for (const [rad, y, da, rot, tw] of [[0.9, 1.3, 0, 0.3, 0], [0.7, 1.8, 0.8, 1.7, 0.9], [1.0, 1.1, -0.7, 2.6, 1.8], [0.6, 2.1, 0.3, 4.0, 2.5], [0.8, 1.5, -0.2, 5.2, 0.4], [0.5, 1.0, 1.1, 0.9, 1.2]]) {
        const [ax, az] = F.P(51.5 + da, 7.0 + da * 0.4); k.geo(new THREE.TorusGeometry(rad, 0.06, 4, 16, Math.PI * 1.4), steel, new THREE.Matrix4().makeTranslation(ax, y, az).multiply(new THREE.Matrix4().makeRotationY(F.ry + tw)).multiply(new THREE.Matrix4().makeRotationZ(rot))); }
      W.addSolid(circleRing(sx, sz, 1.6, 8), 2.6, null, 0);
      F.solid(u0, u1, v0, v1, 0.6); }
    // SE arm bed (s -1.6..23.3, t 4.6..14.6): oval lawn ringed with lilies and cannas, crape myrtles, swirl sculpture
    { const F = F2, a0 = -1.3, a1 = 23.2, b0 = 4.5, b1 = 14.7, cu = (a0 + a1) / 2, cv = (b0 + b1) / 2, ea = 8.6, eb = 3.3;
      { const [x, z] = F.P(cu, cv), oval = decal(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), '#79A648', 0.07, 2); oval.scale.set(ea, 1, eb); oval.position.x = x; oval.position.z = z; oval.rotation.y = F.ry; this.group.add(oval);
        const bed = decal(new THREE.PlaneGeometry(a1 - a0, b1 - b0).rotateX(-Math.PI / 2), '#4A3A2C', 0.065, 1); bed.position.x = x; bed.position.z = z; bed.rotation.y = F.ry; this.group.add(bed); }
      const clumps = [];
      for (let u = a0 + 0.8; u <= a1 - 0.6; u += 0.9) for (let v = b0 + 0.6; v <= b1 - 0.6; v += 0.9) {
        const e = ((u - cu) / ea) ** 2 + ((v - cv) / eb) ** 2; if (e < 1.08) continue;
        const kind = R(), h = 0.5 + R() * 0.6, [x, z] = F.P(u + (R() - 0.5) * 0.5, v + (R() - 0.5) * 0.5);
        if (u < a0 + 3.5) { clumps.push([x, z, 1.1 + R() * 0.5, 1.4 + R() * 0.6, '#2F5A2A']); continue; }   // shrubs at the plaza end
        clumps.push([x, z, 0.45 + R() * 0.15, h, kind < 0.3 ? '#4A2430' : kind < 0.8 ? '#4F8A38' : '#5C7F34']);
        if (R() < 0.18) k.geo(new THREE.ConeGeometry(0.12, 0.25, 5), col(R() < 0.6 ? '#E6C53A' : '#C8382B'), new THREE.Matrix4().makeTranslation(x, h + 0.1, z));
      }
      for (const [x, z, rr, h, c] of clumps) k.geo(new THREE.DodecahedronGeometry(1, 0), col(c), new THREE.Matrix4().makeTranslation(x, h * 0.45, z).multiply(new THREE.Matrix4().makeScale(rr, h * 0.55, rr)));
      for (const [u, v] of [[5.0, 5.2], [6.0, 14.0], [18.5, 14.0], [19.0, 5.2]]) { const [x, z] = F.P(u, v);
        for (let j = 0; j < 3; j++) { const a = j * 2.1 + u; k.geo(new THREE.CylinderGeometry(0.05, 0.08, 3.4, 5), col('#8E7A66'), new THREE.Matrix4().makeTranslation(x + Math.cos(a) * 0.18, 1.7, z + Math.sin(a) * 0.18).multiply(new THREE.Matrix4().makeRotationZ(Math.cos(a) * 0.12))); }
        for (let j = 0; j < 4; j++) k.geo(new THREE.DodecahedronGeometry(0.9, 0), col(j % 2 ? '#6F9447' : '#5F873E'), new THREE.Matrix4().makeTranslation(x + Math.cos(j * 1.6) * 0.9, 3.6 + (j % 2) * 0.5, z + Math.sin(j * 1.6) * 0.9));
        W.addSolid(circleRing(x, z, 0.3, 6), 3, null, 0); }
      { const [x, z] = F.P(cu, cv); k.box(1.4, 0.35, 0.9, x, 0, z, col('#C9C5BC'), null, F.ry); k.cyl(0.07, 0.07, 1.1, x, 0.35, z, steel, 6);
        for (const [rad, y, du, rot] of [[1.0, 1.9, 0.0, 0], [0.8, 2.2, 1.2, 0.6], [1.1, 2.0, -1.1, 1.4], [0.7, 2.6, 0.5, 2.6], [0.9, 2.4, -0.4, 3.6], [0.6, 1.7, 1.6, 4.4]]) { const [ax, az] = F.P(cu + du, cv); k.geo(new THREE.TorusGeometry(rad, 0.07, 4, 18, Math.PI * 1.3), steel, new THREE.Matrix4().makeTranslation(ax, y, az).multiply(new THREE.Matrix4().makeRotationY(F.ry)).multiply(new THREE.Matrix4().makeRotationZ(rot))); }
        W.addSolid(circleRing(x, z, 1.4, 8), 3, null, 0);
        const [sx, sz] = F.P(cu - 2.4, cv); k.cyl(0.03, 0.03, 0.9, sx, 0, sz, blk, 5); k.geo(new THREE.BoxGeometry(0.5, 0.35, 0.03), col('#F2F2EE'), new THREE.Matrix4().makeRotationY(F.ry + Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(-0.5)).setPosition(sx, 0.95, sz)); }
      F.box(a1 - a0, 0.1, 0.15, cu, b0, 0.05, col('#BDB7AA')); F.box(a1 - a0, 0.1, 0.15, cu, b1, 0.05, col('#BDB7AA'));
      for (const [u, v] of [[0, 3.6], [12, 15.6], [22, 3.6]]) lamp(...F.P(u, v)); }
    for (const [u, v] of [[47.5, 3.6], [58, 15.2], [69, 3.6]]) lamp(...F1.P(u, v));
    this.group.add(k.mesh(this.mat));
  }

  // ---------- SPRK (formerly the Global UCF building) ----------
  // UCF's innovation building, built 2016 as Global UCF (LEED Gold, steel roof made for solar panels), three storeys
  // with a tall parapet. Night photo + aerials: dark brown-red brick, cream cast-stone bands and panels, thin dark
  // metal sunshade fins over the window rows. A tall glass stair tower with grey mullions stands at the corner where the
  // long south-east face meets the curved south-west end. The curve has a deep two-storey recessed glass portal
  // framed in brick, with a cantilevered canopy over the doors. On the long north-west face a cream stone entry bay
  // holds a full-height glass curtain wall. The roof is pale metal with a long band of solar panels. No lettering (kept generic).
  sprk(c) {
    const L = this._place('SPRK', /sprk|global ucf|ucf global/i, [c[0], c[1], 0, 'fixed'], 60);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), r = loc(L.hit.ring);
    const brick = col('#5E3328'), stone = col('#DCCFB4'), glass = col('#2D3F4C'), mull = col('#9AA3A8'), fin = col('#2E3236');
    const H = 13.6, fh = 4.4;
    k.prism(r, 0, H, brick, { fh, style: 11 });
    k.prism(offsetRing(r, 0.08), 0, 0.8, stone);
    for (const y of [fh - 0.25, 2 * fh - 0.25]) k.prism(offsetRing(r, 0.08), y, y + 0.55, stone);
    for (const y of [fh - 1.05, 2 * fh - 1.05, 3 * fh - 1.05]) k.prism(offsetRing(r, 0.55), y, y + 0.08, fin);   // sunshade fins over the window heads
    k.prism(offsetRing(r, 0.15), H - 0.5, H + 0.6, stone); k.prism(offsetRing(r, -0.4), H + 0.6, H + 0.66, col('#D8DADB'));
    L.solid(r, H + 0.6);
    const known = Math.abs(L.hit.cx - 391) < 15 && Math.abs(L.hit.cz + 549) < 15;
    if (known) {
      let sg = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; sg += x1 * z2 - x2 * z1; } sg = sg > 0 ? 1 : -1;
      const seg = (a, b) => { const [p, q] = loc([a, b]), l = Math.hypot(q[0] - p[0], q[1] - p[1]), tx = (q[0] - p[0]) / l, tz = (q[1] - p[1]) / l; return { p, q, l, tx, tz, nx: tz * sg, nz: -tx * sg, mx: (p[0] + q[0]) / 2, mz: (p[1] + q[1]) / 2 }; };
      // glass stair tower on the SE face by the curved end
      { const s = seg([382.5, -578.7], [375.9, -584.7]), D = 6.5, TH = H + 3.4, cx = s.mx - s.nx * (D / 2 - 0.1), cz = s.mz - s.nz * (D / 2 - 0.1), ry = Math.atan2(-s.tz, s.tx);
        k.box(s.l + 0.2, TH, D, cx, 0, cz, glass, { fh: 2.2, style: 3 }, ry);
        for (let j = 0; j <= 4; j++) { const t = -s.l / 2 + j * s.l / 4; k.box(0.14, TH, D + 0.12, cx + s.tx * t, 0, cz + s.tz * t, mull, null, ry); }
        for (let y = 2.2; y < TH; y += 2.2) k.box(s.l + 0.3, 0.12, D + 0.14, cx, y, cz, mull, null, ry);
        k.box(s.l + 0.5, 0.4, D + 0.4, cx, TH, cz, col('#C9CCCD'), null, ry); }
      // two-storey recessed glass portal in the curve, framed in brick, with a canopy
      { const s = seg([371.6, -579.5], [367.5, -572.5]), w = Math.min(6.4, s.l - 1.2), ph = 2 * fh + 1.6;
        k.geo(new THREE.BoxGeometry(w, ph, 0.12), glass, faceM(s.mx + s.nx * 0.08, ph / 2, s.mz + s.nz * 0.08, s.nx, s.nz), { fh: 2.4, style: 3, base: 0, top: ph });
        for (const d of [-1, 1]) k.geo(new THREE.BoxGeometry(0.9, ph + 1.2, 1.4), brick, new THREE.Matrix4().makeRotationY(Math.atan2(s.nx, s.nz)).setPosition(s.mx + s.tx * d * (w / 2 + 0.45) + s.nx * 0.7, (ph + 1.2) / 2, s.mz + s.tz * d * (w / 2 + 0.45) + s.nz * 0.7), { fh: 20, style: 10, base: 0, top: ph + 1.2 });
        k.geo(new THREE.BoxGeometry(w + 1.8, 1.2, 1.4), brick, new THREE.Matrix4().makeRotationY(Math.atan2(s.nx, s.nz)).setPosition(s.mx + s.nx * 0.7, ph + 0.6, s.mz + s.nz * 0.7));
        for (const y of [3.6, 2 * fh]) k.geo(new THREE.BoxGeometry(w, 0.3, 0.2), mull, faceM(s.mx + s.nx * 0.2, y, s.mz + s.nz * 0.2, s.nx, s.nz));
        k.geo(new THREE.BoxGeometry(w + 2.4, 0.35, 3.2), col('#E6E6E3'), faceM(s.mx + s.nx * 1.6, 3.9, s.mz + s.nz * 1.6, s.nx, s.nz));
        k.geo(new THREE.BoxGeometry(2.4, 2.6, 0.08), col('#E8E8E4'), faceM(s.mx + s.nx * 0.16, 1.3, s.mz + s.nz * 0.16, s.nx, s.nz)); k.geo(new THREE.BoxGeometry(2.2, 2.4, 0.06), col('#3A4A52'), faceM(s.mx + s.nx * 0.2, 1.25, s.mz + s.nz * 0.2, s.nx, s.nz));
        for (const d of [-1, 1]) L.solid(L.rect(0.9, 1.4).map(([a, b]) => { const x0 = s.mx + s.tx * d * (w / 2 + 0.45) + s.nx * 0.7, z0 = s.mz + s.tz * d * (w / 2 + 0.45) + s.nz * 0.7; return [x0 + a * s.tx + b * s.nx, z0 + a * s.tz + b * s.nz]; }), ph + 1.2); }
      // cream stone entry bay with a full-height curtain wall in the NW face's recess
      { const s = seg([381.6, -545.6], [386.8, -541.0]), wh = H - 0.6;
        k.geo(new THREE.BoxGeometry(s.l - 0.4, wh, 0.12), glass, faceM(s.mx + s.nx * 0.08, wh / 2, s.mz + s.nz * 0.08, s.nx, s.nz), { fh: 2.2, style: 3, base: 0, top: wh });
        for (let j = 1; j < 4; j++) { const t = -s.l / 2 + j * s.l / 4; k.geo(new THREE.BoxGeometry(0.1, wh, 0.1), mull, faceM(s.mx + s.tx * t + s.nx * 0.16, wh / 2, s.mz + s.tz * t + s.nz * 0.16, s.nx, s.nz)); }
        for (const y of [3.4, fh + 3.4, 2 * fh + 3.4]) k.geo(new THREE.BoxGeometry(s.l - 0.4, 0.5, 0.16), col('#C2C6C8'), faceM(s.mx + s.nx * 0.16, y, s.mz + s.nz * 0.16, s.nx, s.nz));
        k.geo(new THREE.BoxGeometry(2.4, 2.6, 0.1), col('#E8E8E4'), faceM(s.mx + s.nx * 0.2, 1.3, s.mz + s.nz * 0.2, s.nx, s.nz)); k.geo(new THREE.BoxGeometry(2.2, 2.4, 0.08), col('#3A4A52'), faceM(s.mx + s.nx * 0.25, 1.25, s.mz + s.nz * 0.25, s.nx, s.nz));
        for (const [a, b] of [[[380.0, -543.8], [381.6, -545.6]], [[386.8, -541.0], [385.1, -539.1]]]) { const e = seg(a, b); k.geo(new THREE.BoxGeometry(e.l + 1.6, H + 1.2, 1.6), stone, new THREE.Matrix4().makeRotationY(Math.atan2(-e.tz, e.tx)).setPosition(e.mx, (H + 1.2) / 2, e.mz), { fh, style: 1, base: 0, top: H + 1.2 }); } }
      // stone end piers on the NE end's corners
      for (const p of [[400.6, -525.3], [416.9, -535.7], [420.5, -546.7], [364.3, -557.8]]) { const [x, z] = loc([p])[0]; k.box(2.4, H + 1.0, 2.4, x, 0, z, stone, { fh, style: 1 }, 0.84); }
      // pale metal roof with a long band of solar panels
      const F = frame(pcaAngle(r)), E = extent(r, F), um = (E.u0 + E.u1) / 2 + 3, vm = (E.v0 + E.v1) / 2;
      for (let j = 0; j < 2; j++) { const [x, z] = F.uv(um, vm + (j - 0.5) * 4.2); k.geo(new THREE.BoxGeometry((E.u1 - E.u0) * 0.5, 0.12, 3.6), col('#2A3D5E'), new THREE.Matrix4().makeRotationY(F.ry).multiply(new THREE.Matrix4().makeRotationX((j - 0.5) * 0.4)).setPosition(x, H + 1.3, z));
        k.geo(new THREE.BoxGeometry((E.u1 - E.u0) * 0.5, 0.7, 0.15), mull, new THREE.Matrix4().makeRotationY(F.ry).setPosition(x, H + 0.95, z)); }
    }
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    L.travel(...(known ? loc([[352, -590]])[0] : [0, 40]), 0, 0);
  }

  // ---------- Health Sciences I ----------
  // Street view + aerial: three storeys, dark red-brown brick wings with cream string courses and cream parapets,
  // punched windows with white mullions, cream stucco end blocks (one with a tall glass curtain-wall bay). The
  // entrance is a big cream drum where the wings meet, facing the plaza. Its ground floor is open behind a ring of
  // tall square columns, with banded windows above and a cantilevered white louvered sunshade ring round the top.
  // "Health Sciences I" in bronze letters on the brick beside the drum. A plaza with palm planters and benches
  // sits in front.
  healthSciences1(c) {
    const L = this._place('Health Sciences I', /^health sciences i$/i, [c[0], c[1], 0, 'fixed'], 80);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), rFull = loc(L.hit.ring);
    const known0 = Math.abs(L.hit.cx - 316) < 20 && Math.abs(L.hit.cz + 375) < 25;
    let r = rFull;
    if (known0) { const keep = L.hit.ring.filter(([x, z]) => !(Math.hypot(x - 307.6, z + 361.0) < 13.5 && x < 314 && !(Math.abs(x - 302.9) < 0.2) && !(Math.abs(x - 313.3) < 0.2))); if (keep.length >= 8) r = loc(keep); }
    if (known0) { const A = [292.4 - L.cx, -439.2 - L.cz], B = [278.7 - L.cx, -412.4 - L.cz], ln = Math.hypot(B[0] - A[0], B[1] - A[1]), nx = -(B[1] - A[1]) / ln, nz = (B[0] - A[0]) / ln, c2 = -(nx * A[0] + nz * A[1]) + 12.5; const cut = clipHalf(r, -nx, -nz, c2); if (cut) r = cut; }
    const brick = col('#6E3A2E'), cream = col('#E3DCCB'), white = col('#F1F1EE'), glass = col('#2E3E48');
    const H = 14.2, fh = 4.4;
    k.prism(r, 0, H, brick, { fh, style: 11 });
    k.prism(offsetRing(r, 0.08), 0, 1.0, cream); k.prism(offsetRing(r, 0.08), fh - 0.2, fh + 0.5, cream); k.prism(offsetRing(r, 0.08), 2 * fh - 0.1, 2 * fh + 0.3, cream);
    k.prism(offsetRing(r, 0.2), H - 1.6, H + 0.4, cream); k.prism(offsetRing(r, -0.3), H + 0.4, H + 0.46, col('#E4E3DE'));
    L.solid(r, H + 0.4);
    const known = Math.abs(L.hit.cx - 316) < 20 && Math.abs(L.hit.cz + 375) < 25;
    if (known) {
      // cream end blocks
      for (const [poly, glassBay] of [[[[332.6, -310.6], [349.1, -315.5], [347.9, -319.6], [354.2, -321.5], [351.0, -332], [329.0, -324.5]], true]]) {
        const q = loc(poly); k.prism(offsetRing(q, 0.25), 0, H + 1.2, cream, { fh, style: 1 }); k.prism(offsetRing(q, 0.45), H + 1.0, H + 1.5, col('#D4CCBA'));
        if (glassBay) { const e = edgeFacing(q, -0.95, -0.3, 4); if (e) { k.geo(new THREE.BoxGeometry(Math.min(7, e.L - 1), H - 3, 0.12), glass, faceM(e.mx + e.nx * 0.32, (H - 3) / 2 + 1.6, e.mz + e.nz * 0.32, e.nx, e.nz), { fh: 2.2, style: 3, base: 1.6, top: H - 1.4 }); } }
      }
      // entrance drum on the curved bay
      const [dx, dz] = loc([[307.6, -361.0]])[0], R0 = 11.6, HD = H + 2.6;
      k.cyl(R0 - 3.2, R0 - 3.2, 7.6, dx, 0, dz, glass, 28, { fh: 3.8, style: 3 });
      k.cyl(R0, R0, HD - 7.6, dx, 7.6, dz, cream, 28, { fh: 3.4, style: 1 });
      k.cyl(R0 + 0.05, R0 + 0.05, 0.5, dx, 7.4, dz, white, 28); k.cyl(R0 + 0.05, R0 + 0.05, 0.4, dx, 11.6, dz, col('#D7D0BE'), 28);
      k.cyl(R0, R0, 0.6, dx, 7.0, dz, cream, 28);
      // column ring: the front (plaza-facing) half only
      for (let i = 0; i <= 8; i++) { const a = Math.PI * (0.62 + i / 8 * 0.95), x = dx + Math.cos(a) * (R0 - 0.7), z = dz + Math.sin(a) * (R0 - 0.7); k.box(1.25, 7.4, 1.25, x, 0, z, cream, null, -a); L.solid(L.circle(0.8, x, z, 6), 7.4); }
      // louvered sunshade ring
      const RI = R0 + 0.2, RO = R0 + 3.4, YT = HD - 0.4;
      for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2, x = dx + Math.cos(a) * (RI + RO) / 2, z = dz + Math.sin(a) * (RI + RO) / 2;
        k.geo(new THREE.BoxGeometry(RO - RI, 0.5, 0.05), white, new THREE.Matrix4().makeTranslation(x, YT - 0.25, z).multiply(new THREE.Matrix4().makeRotationY(-a)).multiply(new THREE.Matrix4().makeRotationZ(-0.12)));
        if (i % 4 === 0) k.geo(new THREE.BoxGeometry(Math.hypot(RO - RI, 1.6), 0.14, 0.14), white, new THREE.Matrix4().makeTranslation(dx + Math.cos(a) * (RI + RO) / 2, YT - 1.3, dz + Math.sin(a) * (RI + RO) / 2).multiply(new THREE.Matrix4().makeRotationY(-a)).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(1.6, RO - RI)))); }
      for (const [rr, y] of [[RO, YT], [RO - 0.8, YT - 0.1], [RO - 1.6, YT - 0.2], [RO - 2.4, YT - 0.3]]) k.geo(new THREE.TorusGeometry(rr, 0.07, 4, 48).rotateX(Math.PI / 2), white, new THREE.Matrix4().makeTranslation(dx, y, dz));
      k.geo(new THREE.TorusGeometry(RO, 0.14, 4, 48).rotateX(Math.PI / 2), white, new THREE.Matrix4().makeTranslation(dx, YT - 0.6, dz));
      k.cyl(R0 - 0.3, R0 - 0.3, 0.1, dx, HD, dz, col('#E4E3DE'), 28);
      L.solid(L.circle(R0 - 3, dx, dz, 16), HD);
      // bronze lettering on the brick right of the drum
      { const e = edgeFacing(r, -0.95, -0.3, 20); if (e) { const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 0.9), new THREE.MeshLambertMaterial({ map: textTexture('Health Sciences I', '#B7793E', '#6E3A2E', 1024, 100, '600 70px Georgia, serif') }));
          const t = Math.min(e.L - 6, 12), x = e.a[0] + e.tx * t + e.nx * 0.06, z = e.a[1] + e.tz * t + e.nz * 0.06; sign.position.set(x, H - 2.4, z); sign.rotation.y = Math.atan2(e.nx, e.nz); L.g.add(sign); } }
      // plaza: pavers, a palm in a raised planter, planter walls with benches
      const plaza = decal(new THREE.CircleGeometry(26, 40, Math.PI * 0.55, Math.PI * 1.0).rotateX(-Math.PI / 2), '#CFC8BB', 0.06, 3); plaza.position.x = dx; plaza.position.z = dz; plaza.rotation.y = 0; L.g.add(plaza);
      const [px, pz] = [dx - 18, dz - 4];
      k.box(5, 0.45, 3.4, px, 0, pz, col('#C9C4BA')); this._palms(L, [[px, pz]], 1.25);
      for (const [ox, oz, w, d] of [[-14, -14, 9, 1.2], [-20, 8, 1.2, 9]]) { k.box(w, 0.5, d, dx + ox, 0, dz + oz, col('#8D4F3D'), { fh: 0.5, style: 10 }); k.box(w + 0.1, 0.06, d + 0.1, dx + ox, 0.5, dz + oz, col('#D3CEC4')); L.solid([[dx + ox - w / 2, dz + oz - d / 2], [dx + ox + w / 2, dz + oz - d / 2], [dx + ox + w / 2, dz + oz + d / 2], [dx + ox - w / 2, dz + oz + d / 2]], 0.5); }
      L.solid(L.circle(2.6, px, pz, 8), 0.45);
    }
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    const [tx2, tz2] = known ? loc([[272, -372]])[0] : [0, 40]; L.travel(tx2, tz2, 0, 0);
  }

  _palms(L, list, sc = 1.1) {
    const palm = makePalm(), im = new THREE.InstancedMesh(palm, patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true })), list.length), m = new THREE.Matrix4();
    list.forEach(([x, z], i) => { m.makeRotationY(i * 1.7).setPosition(x, 0, z); m.multiply(new THREE.Matrix4().makeScale(sc, sc * 1.1, sc)); im.setMatrixAt(i, m); });
    im.castShadow = true; L.g.add(im); for (const [x, z] of list) L.solid(L.circle(0.3, x, z, 6), 8);
  }

  // ---------- Addition Financial Arena + The Venue + plaza ----------
  // From aerials and photos: shallow curved light-grey roof; a deep dark charcoal-blue crown band over the
  // glass front (dark glass in thin white horizontal bands); tan stucco blocks at the front corners, the right one
  // a tall tower with a round medallion; tan base elsewhere. OSM maps The Venue in the same outline, joined by a
  // short neck: it is split off here, leaving the real narrow gap (a bridge and a red drum cross it).
  // Plaza toward Knights Plaza: two tall white perforated pylons, tensile shade sails, a round sunken seating
  // ring, rows of palms, sphere bollards along the road. No ground emblem (not there today). No sponsor lettering.
  arena(c) {
    const L = this._place('Addition Financial Arena', /addition financial|arena/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit(), W = this.world, tan = col('#D9C3A0'), grey = col('#C9CBC8'), crown = col('#1F2B3C');
    if (!L.hit) { k.box(120, 22, 100, 0, 0, 0, tan, { fh: 4, style: 2 }); L.mesh = k.mesh(this.mat); L.solid(L.rect(120, 100), 22); L.label(L.rect(130, 110)); L.travel(0, 90, 0, 0); return; }
    const rAll = L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]);
    // split at the neck between the arena and The Venue (OSM vertices around 516,-887 and 450,-919)
    const m1 = [516.5 - L.cx, -887 - L.cz], m2 = [450 - L.cx, -919 - L.cz], dx = m2[0] - m1[0], dz = m2[1] - m1[1], dl = Math.hypot(dx, dz);
    let nx = -dz / dl, nz = dx / dl;
    if (nx * (455 - L.cx - m1[0]) + nz * (-850 - L.cz - m1[1]) < 0) { nx = -nx; nz = -nz; }
    const c0 = nx * m1[0] + nz * m1[1];
    let r = clipHalf(rAll, nx, nz, c0 + 2.5), venue = clipHalf(rAll, -nx, -nz, -c0 + 2.5);
    if (!r || !venue || ringArea(venue) < 1500) { r = rAll; venue = null; }
    const F = frame(pcaAngle(r)), HB = 9, HW = 19, HF = 23;
    const inner = offsetRing(r, -2.5);
    k.prism(r, 0, HB, tan, { fh: 4.5, style: 1 });
    k.prism(offsetRing(r, 0.15), HB - 0.3, HB + 0.4, K.white);
    k.prism(inner, HB, HW, grey, { fh: 4, style: 0 });
    k.prism(offsetRing(inner, 0.25), HW, HF, crown);
    k.prism(offsetRing(inner, 0.35), HF - 0.4, HF + 0.2, K.white);
    const ib = extent(inner, F), Wv = ib.v1 - ib.v0 - 1, rise = 7, Rr = (Wv * Wv / 4 + rise * rise) / (2 * rise), len = ib.u1 - ib.u0 - 1, um = (ib.u0 + ib.u1) / 2, vm = (ib.v0 + ib.v1) / 2;
    const half = Math.asin((Wv / 2) / Rr), segs = 14;
    for (let i = 0; i < segs; i++) {
      const t = -half + (i + 0.5) / segs * 2 * half, sw = 2 * Rr * Math.sin(half / segs) + 0.08;
      const [x, z] = F.uv(um, vm + Math.sin(t) * Rr), y = HF - 0.2 + Math.cos(t) * Rr - (Rr - rise);
      k.geo(new THREE.BoxGeometry(len, 0.25, sw), col('#DADBD7'), new THREE.Matrix4().makeRotationY(F.ry).multiply(new THREE.Matrix4().makeRotationX(t)).setPosition(x, y, z));
    }
    for (const ue of [ib.u0 + 0.5, ib.u1 - 0.5]) {
      const pts = []; for (let i = 0; i <= segs; i++) { const t = -half + i / segs * 2 * half; pts.push(new THREE.Vector2(Math.sin(t) * Rr, Math.cos(t) * Rr - (Rr - rise))); }
      const g = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-Wv / 2, 0), ...pts, new THREE.Vector2(Wv / 2, 0)]), { depth: 0.4, bevelEnabled: false }); g.translate(0, 0, -0.2);
      const [x, z] = F.uv(ue, vm); k.geo(g, grey, new THREE.Matrix4().makeRotationY(F.ry + Math.PI / 2).setPosition(x, HF - 0.2, z));
    }
    // the front faces the plaza: aim at the small mapped plaza features (sails, seating ring), else Knights Plaza
    const smalls = []; for (const b of W.data.B) { if (b.n || b.i === L.hit.b.i) continue; const rr = []; for (let i = 0; i < b.p.length; i += 2) rr.push([b.p[i] / 10 - L.cx, b.p[i + 1] / 10 - L.cz]); const [bx, bz] = centroid(rr); if (ringArea(rr) < 400 && Math.hypot(bx, bz) < 150) smalls.push([bx, bz]); }
    const kp = W.data.B.find(b => b.n === 'Knights Plaza I'), aim = smalls.length ? centroid(smalls) : [kp ? kp.p[0] / 10 - L.cx : -1, kp ? kp.p[1] / 10 - L.cz : 0];
    const ex0 = extent(r, F), sides = [[1, 0, ex0.u1, ex0.v1 - ex0.v0], [-1, 0, ex0.u0, ex0.v1 - ex0.v0], [0, 1, ex0.v1, ex0.u1 - ex0.u0], [0, -1, ex0.v0, ex0.u1 - ex0.u0]].map(([su, sv, pos, len2]) => {
      const nx2 = su * F.ca - sv * F.sa, nz2 = su * F.sa + sv * F.ca, [mx, mz] = su ? F.uv(pos, (ex0.v0 + ex0.v1) / 2) : F.uv((ex0.u0 + ex0.u1) / 2, pos);
      return { mx: mx - nx2 * 1.0, mz: mz - nz2 * 1.0, nx: nx2, nz: nz2, tx: -nz2, tz: nx2, L: len2 };
    });
    const al = Math.hypot(aim[0], aim[1]) || 1, e = sides.sort((p, q) => (q.nx * aim[0] + q.nz * aim[1]) - (p.nx * aim[0] + p.nz * aim[1]))[0];
    void al;
    if (e) {
      const at = (t, o) => [e.mx + e.tx * t + e.nx * o, e.mz + e.tz * t + e.nz * o];
      const gw = e.L * 0.74, [gx, gz] = at(0, 0.2);
      k.geo(new THREE.BoxGeometry(gw, 15.5, 0.5), col('#2E3E48'), faceM(gx, 7.75, gz, e.nx, e.nz), { fh: 3.1, style: 3, base: 0, top: 15.5 });
      for (let y = 3.1; y < 15.6; y += 3.1) k.geo(new THREE.BoxGeometry(gw + 0.3, 0.35, 0.8), K.white, faceM(gx + e.nx * 0.3, y, gz + e.nz * 0.3, e.nx, e.nz));
      const [cx2, cz2] = at(0, 1.2); k.geo(new THREE.BoxGeometry(gw + 6, 8, 1.4), crown, faceM(cx2, 19.5, cz2, e.nx, e.nz));
      for (const sd of [-1, 1]) {
        const hh = sd < 0 ? 25 : 13, [tx, tz] = at(sd * (gw / 2 + 5), 1.5);
        k.geo(new THREE.BoxGeometry(10, hh, 10), tan, faceM(tx, hh / 2, tz, e.nx, e.nz), { fh: 4.4, style: 0, base: 0, top: hh });
        k.geo(new THREE.BoxGeometry(10.6, 0.8, 10.6), K.white, faceM(tx, hh + 0.4, tz, e.nx, e.nz));
        L.solid(L.circle(6, tx, tz, 8), hh);
        if (sd < 0) { const md = new THREE.Mesh(new THREE.CircleGeometry(2.2, 28), new THREE.MeshLambertMaterial({ map: sealTexture() })); md.position.set(tx + e.nx * 5.06, 20, tz + e.nz * 5.06); md.rotation.y = Math.atan2(e.nx, e.nz); L.g.add(md); }
      }
      // ---- plaza
      // pylons: the left one at the road corner, the right one set back beside the ticket office (photos)
      for (const [px, pz] of [at(44, 62), at(-(gw / 2 - 3), 20)]) {
        k.cyl(1.7, 1.7, 17, px, 0, pz, col('#E9ECEC'), 16); k.cyl(1.9, 1.9, 0.6, px, 17, pz, K.white, 16);
        k.cyl(4.6, 4.6, 0.35, px, 4.6, pz, K.white, 24); k.cyl(1.4, 2.2, 0.6, px, 0, pz, col('#C9CCCC'), 16);
        L.solid(L.circle(2, px, pz, 8), 17);
      }
      const palms = [];
      for (let o = 10; o <= 52; o += 7) for (const t of [-15, 15]) palms.push(at(t, o));
      for (let o = 14; o <= 46; o += 8) for (const t of [-27, 27]) palms.push(at(t, o));
      this._palms(L, palms, 1.0);
      // ticket office: single-storey tan block at the front right, green-framed windows, white canopy; a tan
      // stair wall climbs from it to the glass concourse
      { const tw = 18, [bx, bz] = at(-(gw / 2 - 6), 5.5);
        k.geo(new THREE.BoxGeometry(tw, 4.6, 8), tan, faceM(bx, 2.3, bz, e.nx, e.nz), { fh: 4.6, style: 0, base: 0, top: 4.6 });
        for (let j = 0; j < 6; j++) { const t = -(gw / 2 - 6) - tw / 2 + 1.6 + j * 2.95, [wx, wz] = at(t, 9.56); k.geo(new THREE.BoxGeometry(1.5, 1.9, 0.1), col('#2F6B4C'), faceM(wx, 1.9, wz, e.nx, e.nz)); k.geo(new THREE.BoxGeometry(1.1, 1.5, 0.12), col('#9FB6BE'), faceM(wx, 1.9, wz, e.nx, e.nz)); }
        k.geo(new THREE.BoxGeometry(tw + 1, 0.35, 3), K.white, faceM(...at(-(gw / 2 - 6), 10.6).slice(0, 1), 4.0, at(-(gw / 2 - 6), 10.6)[1], e.nx, e.nz));
        L.solid([at(-(gw / 2 - 6) - tw / 2, 1.5), at(-(gw / 2 - 6) + tw / 2, 1.5), at(-(gw / 2 - 6) + tw / 2, 9.5), at(-(gw / 2 - 6) - tw / 2, 9.5)], 4.6);
        const sl = 16, [sx2, sz2] = at(-(gw / 2 - 15 - sl / 2), 2.2), ang = Math.atan2(8, sl);
        k.geo(new THREE.BoxGeometry(Math.hypot(sl, 8), 1.6, 0.8), tan, faceM(sx2, 0, sz2, e.nx, e.nz).multiply(new THREE.Matrix4().makeTranslation(0, 4.4, 0)).multiply(new THREE.Matrix4().makeRotationZ(ang))); }
      // sphere bollards along the curb of Gemini Blvd in front of the plaza (street view)
      const balls = [];
      for (const rd of roadsNamed(W, /^gemini boulevard north$/i)) {
        for (let i = 0; i + 1 < rd.pts.length; i++) {
          const [x1, z1] = [rd.pts[i][0] - L.cx, rd.pts[i][1] - L.cz], [x2, z2] = [rd.pts[i + 1][0] - L.cx, rd.pts[i + 1][1] - L.cz], ln = Math.hypot(x2 - x1, z2 - z1); if (ln < 0.5) continue;
          let px = -(z2 - z1) / ln, pz = (x2 - x1) / ln; if (px * (e.mx - x1) + pz * (e.mz - z1) < 0) { px = -px; pz = -pz; }
          for (let d = 0; d < ln; d += 3.4) {
            const x = x1 + (x2 - x1) * d / ln + px * (rd.w / 2 + 1.4), z = z1 + (z2 - z1) * d / ln + pz * (rd.w / 2 + 1.4);
            const o = (x - e.mx) * e.nx + (z - e.mz) * e.nz, tt = (x - e.mx) * e.tx + (z - e.mz) * e.tz;
            if (o < 20 || o > 110 || Math.abs(tt) > 70) continue;
            balls.push([x, z, o, tt]);
          }
        }
      }
      // keep only the curb nearest the plaza (Gemini is a dual carriageway here)
      const minO = {}; for (const [, , o, tt] of balls) { const b2 = Math.round(tt / 6); minO[b2] = Math.min(minO[b2] ?? 1e9, o); }
      for (const [x, z, o, tt] of balls) if (o < minO[Math.round(tt / 6)] + 2) { k.geo(new THREE.SphereGeometry(0.5, 10, 8), col('#E6E3DB'), new THREE.Matrix4().makeTranslation(x, 0.5, z)); L.solid(L.circle(0.5, x, z, 6), 1); }
      // mapped plaza features (sails and the round seating ring) replace their small building outlines
      for (const b of W.data.B) {
        if (b.n || b.i === L.hit.b.i) continue;
        const rr = []; for (let i = 0; i < b.p.length; i += 2) rr.push([b.p[i] / 10 - L.cx, b.p[i + 1] / 10 - L.cz]);
        const [bx, bz] = centroid(rr), o = (bx - e.mx) * e.nx + (bz - e.mz) * e.nz, tt = (bx - e.mx) * e.tx + (bz - e.mz) * e.tz;
        if (ringArea(rr) > 400 || Math.hypot(bx, bz) > 150) continue; void o; void tt;
        W.skipIds.add(b.i);
        if (rr.length >= 12) {
          const rad = Math.sqrt(ringArea(rr) / Math.PI);
          k.geo(new THREE.TorusGeometry(rad, 0.5, 6, 32).rotateX(Math.PI / 2), K.concrete, new THREE.Matrix4().makeTranslation(bx, 0.5, bz));
          L.g.add(decal(new THREE.CircleGeometry(rad, 32).rotateX(-Math.PI / 2).translate(bx, 0, bz), '#BDB6A8', 0.06, 1));
          continue;
        }
        let a1 = rr[0], a2 = rr[0], bd = 0;
        for (const p of rr) for (const q of rr) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d > bd) { bd = d; a1 = p; a2 = q; } }
        let a3 = rr[0], bh = -1; for (const p of rr) { const h = Math.abs((a2[0] - a1[0]) * (p[1] - a1[1]) - (a2[1] - a1[1]) * (p[0] - a1[0])); if (h > bh) { bh = h; a3 = p; } }
        const tri = [[a1, 5.6], [a2, 4.2], [a3, 6.4]];
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(tri.flatMap(([p, y]) => [p[0], y, p[1]]), 3)); g.computeVertexNormals();
        L.g.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#ECEDE8', side: THREE.DoubleSide })));
        for (const [p, y] of tri) k.cyl(0.14, 0.18, y + 0.4, p[0], 0, p[1], K.white, 6);
      }
      const [sx, sz] = at(0, 58); L.travel(sx, sz, e.mx, e.mz);
      const epd = roadsNamed(W, /^east plaza drive$/i)[0];
      if (epd) {
        const near = epd.pts.map(([x, z]) => [x - L.cx, z - L.cz]).sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0], nl = Math.hypot(...near) || 1;
        const se = edgeFacing(r, near[0] / nl, near[1] / nl, 25);
        if (se) {
          streetFront(k, L, se, { every: 12 });
          const mural = new THREE.Mesh(new THREE.PlaneGeometry(9, 8), new THREE.MeshLambertMaterial({ color: '#4C5E6E' }));
          mural.position.set(se.mx + se.tx * (-se.L * 0.3) + se.nx * 0.12, 5, se.mz + se.tz * (-se.L * 0.3) + se.nz * 0.12); mural.rotation.y = Math.atan2(se.nx, se.nz); L.g.add(mural);
        }
      }
    } else { const ex = extent(r, F), [sx, sz] = F.uv(ex.u1 + 50, 0); L.travel(sx, sz, 0, 0); }
    // ---- The Venue
    if (venue) {
      const VH = 21, vg = col('#BFC3C5'), Fv = frame(pcaAngle(venue)), ev = extent(venue, Fv);
      k.prism(venue, 0, 3.2, col('#8A5442'), { fh: 3.2, style: 0 });
      k.prism(venue, 3.2, VH, vg, { fh: 4, style: 0 });
      k.prism(offsetRing(venue, 0.15), VH - 0.4, VH + 0.5, col('#D9DCDD'));
      k.prism(offsetRing(venue, -0.3), VH + 0.5, VH + 0.56, col('#D6D8D6'));
      { const [x, z] = Fv.uv((ev.u0 + ev.u1) / 2, (ev.v0 + ev.v1) / 2); k.geo(new THREE.BoxGeometry(ev.u1 - ev.u0 - 4, 1.2, 1.2), col('#C8CACA'), new THREE.Matrix4().makeRotationY(Fv.ry).setPosition(x, VH + 1.1, z)); }
      let A = 0; for (let i = 0; i < venue.length; i++) { const [x1, z1] = venue[i], [x2, z2] = venue[(i + 1) % venue.length]; A += x1 * z2 - x2 * z1; }
      const sg = A > 0 ? 1 : -1;
      for (let i = 0; i < venue.length; i++) {
        const [x1, z1] = venue[i], [x2, z2] = venue[(i + 1) % venue.length], ln = Math.hypot(x2 - x1, z2 - z1); if (ln < 12) continue;
        const ex = (z2 - z1) / ln * sg, ez = -(x2 - x1) / ln * sg, n = Math.round(ln / 8);
        for (let j = 0; j <= n; j++) { const t = j / n; k.geo(new THREE.BoxGeometry(0.8, VH - 3.2, 0.5), col('#D3D6D7'), faceM(x1 + (x2 - x1) * t + ex * 0.25, 3.2 + (VH - 3.2) / 2, z1 + (z2 - z1) * t + ez * 0.25, ex, ez)); }
        if (ln < 60) for (const t of [0.5 / n, 1 - 0.5 / n]) {
          const bx = x1 + (x2 - x1) * t + ex * 0.3, bz = z1 + (z2 - z1) * t + ez * 0.3, bw = ln / n, bh = VH - 5, ang = Math.atan2(bh, bw), bl = Math.hypot(bw, bh);
          for (const s2 of [-1, 1]) k.geo(new THREE.BoxGeometry(bl, 0.5, 0.3), col('#8F969A'), faceM(bx, 0, bz, ex, ez).multiply(new THREE.Matrix4().makeTranslation(0, 4.2 + bh / 2, 0)).multiply(new THREE.Matrix4().makeRotationZ(s2 * ang)));
        }
      }
      { const epd = roadsNamed(W, /^east plaza drive$/i)[0];
        if (epd) {
          const near = epd.pts.map(([x, z]) => [x - L.cx, z - L.cz]).sort((p, q) => Math.min(...venue.map(v => Math.hypot(p[0] - v[0], p[1] - v[1]))) - Math.min(...venue.map(v => Math.hypot(q[0] - v[0], q[1] - v[1]))))[0];
          const [vx, vz] = centroid(venue), dl2 = Math.hypot(near[0] - vx, near[1] - vz) || 1, se = edgeFacing(venue, (near[0] - vx) / dl2, (near[1] - vz) / dl2, 20);
          if (se) {
            k.geo(new THREE.BoxGeometry(se.L, 9, 3), col('#D9C3A0'), faceM(se.mx + se.nx * 1.5, 4.5, se.mz + se.nz * 1.5, se.nx, se.nz), { fh: 4.5, style: 1, base: 0, top: 9 });
            k.geo(new THREE.BoxGeometry(se.L + 0.4, 0.5, 3.4), K.white, faceM(se.mx + se.nx * 1.5, 9.1, se.mz + se.nz * 1.5, se.nx, se.nz));
            const fe = { ...se, mx: se.mx + se.nx * 3, mz: se.mz + se.nz * 3 };
            streetFront(k, L, fe, { every: 10, skip: (j, n) => j === n - 1 });
          }
        } }
      const t1 = W.data.B.find(b => b.n === 'Tower I'), fdx = t1 ? t1.p[0] / 10 - L.cx : -1, fdz = t1 ? t1.p[1] / 10 - L.cz : 0, fl2 = Math.hypot(fdx, fdz) || 1;
      const vf = edgeFacing(venue, fdx / fl2, fdz / fl2, 20), vb = edgeFacing(venue, -fdx / fl2, -fdz / fl2, 20);
      const spiral = (x, z) => {
        k.cyl(1.6, 1.6, 15, x, 0, z, K.concrete, 10);
        for (let y = 2.6; y < 15; y += 2.6) k.geo(new THREE.TorusGeometry(4.2, 0.55, 4, 24), col('#B9B7B0'), new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 + 0.12)));
        L.solid(L.circle(5, x, z, 10), 15);
      };
      if (vf) for (const s2 of [-1, 1]) spiral(vf.mx + vf.tx * s2 * (vf.L / 2 + 3) + vf.nx * 4, vf.mz + vf.tz * s2 * (vf.L / 2 + 3) + vf.nz * 4);
      if (vb) spiral(vb.mx + vb.tx * (vb.L / 2 + 3) + vb.nx * 4, vb.mz + vb.tz * (vb.L / 2 + 3) + vb.nz * 4);
      const gm = [(m1[0] + m2[0]) / 2, (m1[1] + m2[1]) / 2], ga = Math.atan2(nx, nz);
      k.geo(new THREE.BoxGeometry(4, 3, 9), col('#A9ADAF'), new THREE.Matrix4().makeRotationY(ga).setPosition(gm[0], 10.5, gm[1]));
      const dr = [m1[0] + (m2[0] - m1[0]) * 0.85, m1[1] + (m2[1] - m1[1]) * 0.85];
      k.geo(new THREE.CylinderGeometry(3.6, 3.6, 7, 16, 1, false, 0, Math.PI), col('#B5452F'), new THREE.Matrix4().makeRotationY(ga).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).setPosition(dr[0], 12, dr[1]));
      // side entrance in the neck between the arena and The Venue, on the East Plaza Drive side (street view): a
      // recessed brick link, a black barrel-vault awning tunnel on thin posts, brick-paver forecourt and a hedge;
      // the arena corner beside it is a 3-storey tan block, then dark banner panels on the grey wall.
      { const ends = [m1, m2].map(p => [p, this._roadEdge(p[0] + L.cx, p[1] + L.cz, /^east plaza drive$/i)]).sort((p, q) => p[1] - q[1]);
        const P0 = ends[0][0], P1 = ends[1][0], ox = (P0[0] - P1[0]) / dl, oz = (P0[1] - P1[1]) / dl;   // outward, along the neck toward the street
        const at = (a2, s2) => [P0[0] + ox * a2 + nx * s2, P0[1] + oz * a2 + nz * s2];
        { const [x, z] = at(-5, 0); k.geo(new THREE.BoxGeometry(5.2, 13, 10), col('#8C5440'), faceM(x, 6.5, z, ox, oz), { fh: 3.2, style: 10, base: 0, top: 13 }); L.solid(L.circle(3, x, z, 8), 13); }
        { const [x, z] = at(-0.05, 0); k.geo(new THREE.PlaneGeometry(2.6, 2.6), col('#2C3A42'), faceM(x, 1.3, z, ox, oz)); }
        const blk = col('#16181A'), tl = 7, tw = 4.2;
        { const [x, z] = at(tl / 2 - 0.2, 0); k.geo(new THREE.CylinderGeometry(tw / 2, tw / 2, tl, 16, 1, true, -Math.PI / 2, Math.PI), blk, faceM(x, 3.2, z, ox, oz).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))); }
        { const [x, z] = at(tl - 0.15, 0); k.geo(new THREE.CircleGeometry(tw / 2, 16, 0, Math.PI), blk, faceM(x, 3.2, z, ox, oz));
          const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshLambertMaterial({ map: textTexture('THE VENUE', '#F2F2F2', '#16181A', 512, 128, '800 74px Archivo, Arial, sans-serif') }));
          sign.position.set(x + ox * 0.03, 4.15, z + oz * 0.03); sign.rotation.y = Math.atan2(ox, oz); L.g.add(sign); }
        for (let a2 = 0.6; a2 <= tl; a2 += 2.1) for (const s2 of [-1, 1]) { const [x, z] = at(a2, s2 * (tw / 2 - 0.1)); k.cyl(0.05, 0.05, 3.2, x, 0, z, col('#D9DCDC'), 6); }
        { const pv = decal(new THREE.PlaneGeometry(14, 12).rotateX(-Math.PI / 2), '#8E5B4A', 0.06, 3), [x, z] = at(tl + 3, 0); pv.position.x = x; pv.position.z = z; pv.rotation.y = Math.atan2(ox, oz); L.g.add(pv); }
        { const [x, z] = at(tl / 2 + 1, -(tw / 2 + 2.4)); k.geo(new THREE.BoxGeometry(1.4, 1.1, tl + 4), col('#3E6B34'), faceM(x, 0.55, z, ox, oz)); L.solid(L.circle(1, x, z, 6), 1.1); }
        const ve = edgeFacing(venue, ox, oz, 10);
        if (ve) {
          const b0 = ve.a, b1 = [ve.a[0] + ve.tx * ve.L, ve.a[1] + ve.tz * ve.L], near0 = Math.hypot(b0[0] - P0[0], b0[1] - P0[1]) < Math.hypot(b1[0] - P0[0], b1[1] - P0[1]);
          const E = near0 ? b0 : b1, tdx = near0 ? ve.tx : -ve.tx, tdz = near0 ? ve.tz : -ve.tz, on = (t, o) => [E[0] + tdx * t + ve.nx * o, E[1] + tdz * t + ve.nz * o];
          { const [x, z] = on(5.5, 2.6); k.geo(new THREE.BoxGeometry(11, 14, 5.2), tan, faceM(x, 7, z, ve.nx, ve.nz), { fh: 4.2, style: 1, base: 0, top: 14 }); k.geo(new THREE.BoxGeometry(11.4, 0.4, 5.6), K.white, faceM(x, 14.1, z, ve.nx, ve.nz)); L.solid(L.circle(5.5, x, z, 8), 14); }
          for (let j = 0; j < 4; j++) { if (13 + j * 6.4 > ve.L - 3) break; const [x, z] = on(14 + j * 6.4, 0.45); k.geo(new THREE.BoxGeometry(6, 10, 0.3), j === 0 ? col('#E3C23A') : col('#353A3F'), faceM(x, 10, z, ve.nx, ve.nz));
            if (j === 0) for (const sd of [-1, 1]) k.geo(new THREE.BoxGeometry(11.4, 0.18, 0.1), col('#8D9296'), faceM(x + ve.nx * 0.2, 10, z + ve.nz * 0.2, ve.nx, ve.nz).multiply(new THREE.Matrix4().makeRotationZ(sd * Math.atan2(10, 6)))); }
        }
      }
      L.solid(venue, VH);
      W.addName('The Venue', venue.map(([x, z]) => [x + L.cx, z + L.cz]), 1);
    }
    L.mesh = k.mesh(this.mat);
    L.solid(r, HF); L.label(offsetRing(r, 6));
  }

  // ---------- Acrisure Bounce House (as of the 2026 season) ----------
  // Bowl from the pre-renovation aerial + 360 photos (unchanged by the tower work): one continuous rounded
  // two-deck bowl - lower deck, a concourse walkway with vomitories, upper deck - in silver aluminium benches,
  // grey chairbacks in the west lower centre, black & gold seats in the east centre (Carl Black & Gold Cabana)
  // under a canopy; a thin white roof on posts along the top of both sidelines; a dark canopy at the south end;
  // the video board on legs above the north rim; field-level white cabanas in both end zones; four tall light
  // poles; outside, a dark base with brick piers under a light concourse band. Field: green, white KNIGHTS in the
  // end zones, black border. The west side is the new four-level Roth Tower (2026) behind the upper deck.
  stadium(c) {
    const L = this._place('Acrisure Bounce House', /bounce house|stadium/i, [c[0], c[1], 0, 'fixed'], 260);
    const k = new Kit(), W = this.world;
    const pitch = W.areas.filter(a => a.k === 'pitch').map(a => ({ a, c: centroid(a.ring), A: ringArea(a.ring) })).filter(p => p.A > 5000 && p.A < 14000)
      .sort((p, q) => Math.hypot(p.c[0] - L.cx, p.c[1] - L.cz) - Math.hypot(q.c[0] - L.cx, q.c[1] - L.cz))[0];
    const pr = pitch ? pitch.a.ring.map(([x, z]) => [x - L.cx, z - L.cz]) : L.rect(120, 60);
    const F = frame(pcaAngle(pr)), pe = extent(pr, F), fu = (pe.u0 + pe.u1) / 2, fv = (pe.v0 + pe.v1) / 2;
    const P = (u, v) => F.uv(fu + u, fv + v);
    const sW = (-F.sa) < 0 ? 1 : -1, sN = F.sa < 0 ? 1 : -1;
    const field = new THREE.Mesh(new THREE.PlaneGeometry(122, 62).rotateX(-Math.PI / 2), patchWorld(new THREE.MeshLambertMaterial({ map: stadiumFieldTexture() }), { ground: true }));
    { const [x, z] = P(0, 0); field.position.set(x, 0.08, z); field.rotation.y = F.ry; field.receiveShadow = true; L.g.add(field); }
    const segs = 64, ia = 62, ib = 32, EX = 54;
    const rr = (t, ex) => { const a = t * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), p = 3; return [Math.sign(ca) * Math.pow(Math.abs(ca), 2 / p) * (ia + ex), Math.sign(sa) * Math.pow(Math.abs(sa), 2 / p) * (ib + ex)]; };
    const rw = (t, ex) => P(...rr(t, ex));
    const silver = col('#C6CBCF'), silver2 = col('#B8BEC3'), chair = col('#8A9197'), gold = col('#8C6B2E'), steel = col('#4A4D50');
    const quad = (t0, t1, e0, e1) => [rw(t0, e0), rw(t1, e0), rw(t1, e1), rw(t0, e1)];
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs, ang = (t0 + t1) / 2 * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const side = sa * sW, endc = Math.abs(ca) > 0.92, sideline = Math.abs(ca) < 0.45;
      const west = side > 0.5, east = side < -0.5, northEnd = ca * sN > 0.92, southEnd = ca * sN < -0.92;
      const tunnel = endc && (i === 0 || i === segs / 2 || i === segs - 1 || i === segs / 2 - 1);
      const base = (i % 8 < 4) ? silver : silver2;
      // lower deck (12 rows), concourse, upper deck (12 rows)
      if (!tunnel) for (let s2 = 0; s2 < 12; s2++) {
        const e0 = 1 + s2 * 1.9, y = 1.6 + s2 * 0.75;
        const c2 = west && Math.abs(ca) < 0.3 ? chair : east && Math.abs(ca) < 0.3 ? gold : base;
        k.prism(quad(t0, t1, e0, e0 + 1.9), 0, y, c2);
      }
      k.prism(quad(t0, t1, 0, 1), 0, 1.4, col('#202326'));                                   // field wall
      k.prism(quad(t0, t1, 23.8, 27), 0, 10.4, col('#D7D9D8'));                               // concourse walkway
      if (i % 4 === 2) k.prism(quad(t0 + 0.002, t1 - 0.002, 22.5, 24.2), 7.2, 10.5, col('#2A2D30'));   // vomitory mouth
      for (let s2 = 0; s2 < 13; s2++) {
        const e0 = 27 + s2 * 2.05, y = 11.4 + s2 * 1.35;
        const c2 = east && Math.abs(ca) < 0.3 ? gold : base;
        k.prism(quad(t0, t1, e0, e0 + 2.05), 0, y, c2);
      }
      // outside: dark base, brick piers, light band, silver back of the upper deck
      k.prism(quad(t0, t1, EX, EX + 1.4), 0, 11, col('#1F2530'));
      k.prism(quad(t0, t1, EX - 0.2, EX + 1.6), 11, 12.6, col('#D9DBDA'));
      k.prism(quad(t0, t1, EX, EX + 0.6), 12.6, 29.4, col('#B9BEC2'));
      if (i % 2 === 0) { const q = quad(t0, t0 + 0.35 / segs * 2, EX + 1.4, EX + 2.4); k.prism(q, 0, 10.6, K.brick); }
      k.prism(quad(t0, t1, EX - 1, EX + 0.6), 29.4, 30.6, col('#E8E9E6'));                    // rim rail
      L.solid(quad(t0, t1, 0, EX + 1.6), 30);
      // roofs: thin white canopy on posts along both sidelines; cabana canopy (east centre); dark canopy (south end)
      if (sideline && !(west && Math.abs(ca) < 0.32)) {
        k.prism(quad(t0, t1, 44, EX + 0.8), 33.6, 34.1, K.white);
        if (i % 3 === 0) { const [x, z] = rw(t0, EX + 0.3); k.cyl(0.25, 0.25, 34, x, 0, z, col('#DADCDA'), 6); }
      }
      if (east && Math.abs(ca) < 0.28) k.prism(quad(t0, t1, 33, EX + 0.8), 35.2, 35.8, col('#ECEDEA'));
      if (southEnd && Math.abs(sa) < 0.35) { k.prism(quad(t0, t1, 42, EX + 0.6), 33, 33.6, col('#202428')); if (i % 2 === 0) { const [x, z] = rw(t0, 43); k.cyl(0.25, 0.25, 33, x, 0, z, steel, 6); } }
      void northEnd;
    }
    // end-zone field-level cabanas (white tents)
    for (const su of [-1, 1]) for (let j = -3; j <= 3; j++) {
      const [x, z] = P(su * (ia - 3), j * 4.6), nx = -F.ca * su, nz = -F.sa * su;
      k.geo(new THREE.BoxGeometry(4.2, 2.6, 4), col('#F1F1EE'), faceM(x, 1.3, z, nx, nz));
      k.geo(new THREE.ConeGeometry(3.1, 1.2, 4).rotateY(Math.PI / 4), K.white, faceM(x, 3.2, z, nx, nz));
    }
    // ---- Roth Tower (2026), behind the west upper deck
    const tv = sW * (ib + EX + 7), [tx, tz] = P(0, tv), Z = new THREE.Vector3(...((p => [p[0], 0, p[1]])(F.uv(0, -sW)))).normalize(), Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(Z.z, 0, -Z.x);
    const TM = (x, y, z) => new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(tx, 0, tz).multiply(new THREE.Matrix4().makeTranslation(x, y, z));
    const TLen = 104;
    k.geo(new THREE.BoxGeometry(TLen, 26, 16), col('#3A4A52'), TM(0, 13 + 13, 0), { fh: 6.2, style: 3, base: 13, top: 39 });
    k.geo(new THREE.BoxGeometry(TLen + 2, 13, 18), col('#D5D7D6'), TM(0, 6.5, -1), { fh: 6.5, style: 0, base: 0, top: 13 });
    for (let l = 0; l < 4; l++) {
      const y = 17 + l * 6.2;
      k.geo(new THREE.BoxGeometry(TLen + 1, 0.6, 21), K.white, TM(0, y, 2.5));
      k.geo(new THREE.BoxGeometry(TLen, 1.1, 0.12), col('#9AA3A8'), TM(0, y + 0.85, 13));
    }
    const cs = new THREE.Shape([[-56, 9], [56, 9], [70, -4], [61, -24], [-61, -24], [-70, -4]].map(([x, y]) => new THREE.Vector2(x, y)));
    const cg = new THREE.ExtrudeGeometry(cs, { depth: 1.6, bevelEnabled: false }); cg.rotateX(-Math.PI / 2);
    k.geo(cg, K.white, TM(0, 40.5, 0).multiply(new THREE.Matrix4().makeRotationX(-0.05)));
    for (let x = -48; x <= 48; x += 12) k.geo(new THREE.BoxGeometry(0.5, 0.8, 22), col('#F4F2E8'), TM(x, 40.1, 14));
    L.solid([[-TLen / 2, -9], [TLen / 2, -9], [TLen / 2, 9], [-TLen / 2, 9]].map(([x, z]) => { const v = new THREE.Vector3(x, 0, z).applyMatrix4(TM(0, 0, 0)); return [v.x, v.z]; }), 42);
    // ---- video board above the north rim, on legs
    { const [bx, bz] = P(sN * (ia + EX + 4), 0), nx = -(F.ca * sN), nz = -(F.sa * sN);
      k.geo(new THREE.BoxGeometry(44, 15, 1.8), col('#15181C'), faceM(bx, 39, bz, nx, nz));
      for (const sd of [-1, 1]) k.geo(new THREE.BoxGeometry(2.2, 15, 2), col('#B3242C'), faceM(bx + nz * sd * 23 + nx * 0.1, 39, bz - nx * sd * 23 + nz * 0.1, nx, nz));
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(41, 12.5), new THREE.MeshBasicMaterial({ color: '#3E5F86' }));
      scr.position.set(bx + nx * 0.95, 39, bz + nz * 0.95); scr.rotation.y = Math.atan2(nx, nz); L.g.add(scr);
      for (const sd of [-1, -0.33, 0.33, 1]) { const px = bx + nz * sd * 16 - nx * 1.2, pz = bz - nx * sd * 16 - nz * 1.2; k.cyl(0.6, 0.6, 32, px, 0, pz, steel, 8); } }
    for (const t of [0.07, 0.43, 0.57, 0.93]) { const [x, z] = rw(t, EX + 6); k.cyl(0.7, 1.0, 58, x, 0, z, K.steel, 8); k.box(7, 5, 2, x, 58, z, col('#F5F3EA')); }
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(L.hit ? L.hit.ring.map(([x, z]) => [x - L.cx, z - L.cz]) : L.rect(230, 175), 4));
    { const [x, z] = P(0, -sW * (ib + EX + 60)), [lx, lz] = P(0, 0); L.travel(x, z, lx, lz); }
  }

  // ---------- UCF Soccer and Track Complex ----------
  // From aerial + street views: red eight-lane track with cream curve markings around a soccer pitch; the main
  // aluminium grandstand with a press box on the west side (toward The Venue), a small stand on the east; a brick
  // concession/ticket building with grey panels; black iron fence; tall light poles. Stands from mapped outlines.
  soccerTrack(c) {
    const W = this.world;
    const pitch = W.areas.find(a => a.k === 'pitch' && /soccer field/i.test(a.n || ''));
    if (!pitch) return;
    const [pcx, pcz] = centroid(pitch.ring);
    const L = this._place('UCF Soccer and Track Complex', null, [pcx, pcz, 0]);
    const k = new Kit(), pr = pitch.ring.map(([x, z]) => [x - pcx, z - pcz]), F = frame(pcaAngle(pr)), pe = extent(pr, F);
    const plen = pe.u1 - pe.u0, pwid = pe.v1 - pe.v0;
    const fm = new THREE.Mesh(new THREE.PlaneGeometry(plen, pwid).rotateX(-Math.PI / 2), patchWorld(new THREE.MeshLambertMaterial({ map: soccerTexture(), polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), { ground: true }));
    { const [x, z] = F.uv((pe.u0 + pe.u1) / 2, (pe.v0 + pe.v1) / 2); fm.position.set(x, 0.07, z); fm.rotation.y = F.ry; L.g.add(fm); }
    // lane lines on the track oval (stadium shape around the pitch)
    const R0 = pwid / 2 + 2, straight = plen / 2 - 6, oval = (rad) => { const pts = []; for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + i / 24 * Math.PI; pts.push([straight + Math.cos(a) * rad, Math.sin(a) * rad]); } for (let i = 0; i <= 24; i++) { const a = Math.PI / 2 + i / 24 * Math.PI; pts.push([-straight + Math.cos(a) * rad, Math.sin(a) * rad]); } return pts.map(([u, v]) => F.uv((pe.u0 + pe.u1) / 2 + u, (pe.v0 + pe.v1) / 2 + v)); };
    for (let ln = 0; ln <= 8; ln++) { const o = oval(R0 + ln * 1.22); for (let i = 0; i + 1 < o.length; i++) { const [x1, z1] = o[i], [x2, z2] = o[i + 1], l2 = Math.hypot(x2 - x1, z2 - z1); k.geo(new THREE.BoxGeometry(0.08, 0.03, l2), K.white, new THREE.Matrix4().makeRotationY(Math.atan2(x2 - x1, z2 - z1)).setPosition((x1 + x2) / 2, 0.1, (z1 + z2) / 2)); } }
    // grandstands: replace the mapped stand outlines with aluminium bleachers facing the field
    let biggest = null;
    for (const b of W.data.B) {
      if (b.n || b.k !== 'stad') continue;
      const rr = []; for (let i = 0; i < b.p.length; i += 2) rr.push([b.p[i] / 10 - pcx, b.p[i + 1] / 10 - pcz]);
      const [bx, bz] = centroid(rr); if (Math.hypot(bx, bz) > 120) continue;
      W.skipIds.add(b.i);
      const Fb = frame(pcaAngle(rr)), eb = extent(rr, Fb), depth = eb.v1 - eb.v0, len = eb.u1 - eb.u0;
      const toward = ((-bx) * (-Fb.sa) + (-bz) * Fb.ca) > 0 ? 1 : -1;     // +v toward the field?
      const rows = Math.max(4, Math.round(depth / 0.9)), H = Math.min(b.h / 10, 2 + rows * 0.42), rd = depth / rows;
      const vAt = (s2) => toward > 0 ? eb.v1 - (s2 + 0.5) * rd : eb.v0 + (s2 + 0.5) * rd;
      for (let s2 = 0; s2 < rows; s2++) {   // stepped aluminium rows on an open steel frame
        const y = 0.5 + s2 * H / rows, [x, z] = Fb.uv((eb.u0 + eb.u1) / 2, vAt(s2));
        k.geo(new THREE.BoxGeometry(len, 0.22, rd), s2 % 2 ? col('#C9CED1') : col('#BBC1C5'), new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(x, y, z));
        k.geo(new THREE.BoxGeometry(len, H / rows, 0.06), col('#A9AFB3'), new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(...Fb.uv((eb.u0 + eb.u1) / 2, vAt(s2) + (toward > 0 ? rd / 2 : -rd / 2)).slice(0, 1), y - H / rows / 2, Fb.uv((eb.u0 + eb.u1) / 2, vAt(s2) + (toward > 0 ? rd / 2 : -rd / 2))[1]));
      }
      const vBack = toward > 0 ? eb.v0 : eb.v1, vFront = toward > 0 ? eb.v1 : eb.v0, ob = toward > 0 ? -1 : 1;
      for (let u = eb.u0 + 1; u <= eb.u1 - 1; u += 4.5) for (const [vv, hh] of [[vBack, H], [(vBack + vFront) / 2, H / 2 + 0.5]]) { const [x, z] = Fb.uv(u, vv); k.box(0.22, hh, 0.22, x, 0, z, col('#5E6468')); }
      for (let u = eb.u0 + 1; u < eb.u1 - 4.5; u += 9) { const [x, z] = Fb.uv(u + 2.25, vBack), dl2 = Math.hypot(4.5, H * 0.8); k.geo(new THREE.BoxGeometry(dl2, 0.12, 0.12), col('#5E6468'), new THREE.Matrix4().makeRotationY(Fb.ry).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(H * 0.8, 4.5))).setPosition(x, H * 0.45, z)); }
      { const [x, z] = Fb.uv(eb.u1 - 6, vBack + ob * 1.6), sl = Math.hypot(10, H); k.geo(new THREE.BoxGeometry(sl, 0.3, 1.8), col('#9EA4A8'), new THREE.Matrix4().makeRotationY(Fb.ry).multiply(new THREE.Matrix4().makeRotationZ(-Math.atan2(H, 10))).setPosition(x, H / 2, z));
        for (const sd of [-0.9, 0.9]) { const [rx, rz] = Fb.uv(eb.u1 - 6, vBack + ob * 1.6 + sd); k.geo(new THREE.BoxGeometry(sl, 0.06, 0.06), col('#C8CDD0'), new THREE.Matrix4().makeRotationY(Fb.ry).multiply(new THREE.Matrix4().makeRotationZ(-Math.atan2(H, 10))).setPosition(rx, H / 2 + 1, rz)); } }
      if (len * depth > 300) {   // brick-pier iron fence along the back, between the stand and the parking lot
        const fv = vBack + ob * 5;
        const okF = (u) => { const [x, z] = Fb.uv(u, fv); return this._roadEdge(x + L.cx, z + L.cz) > 2.5 && this._roadEdge(x + L.cx, z + L.cz, /^east plaza drive$/i) > 10.5; };
        let fu0 = 0, fu1 = -1; { let st = null; for (let u = eb.u0 - 6; u <= eb.u1 + 6.01; u += 0.5) { if (okF(u) && okF(u - 0.6) && okF(u + 0.6)) { if (st === null) st = u; if (u - st > fu1 - fu0) { fu0 = st; fu1 = u; } } else st = null; } }
        if (fu1 - fu0 > 6) {
          for (let u = fu0; u <= fu1; u += 0.45) { const [x, z] = Fb.uv(u, fv); k.box(0.04, 1.8, 0.04, x, 0, z, col('#141517')); }
          for (const y of [0.25, 1.65]) { const [x, z] = Fb.uv((fu0 + fu1) / 2, fv); k.geo(new THREE.BoxGeometry(fu1 - fu0, 0.06, 0.06), col('#141517'), new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(x, y, z)); }
          const np = Math.max(1, Math.round((fu1 - fu0) / 8));
          for (let j = 0; j <= np; j++) { const u = fu0 + (fu1 - fu0) * j / np, [x, z] = Fb.uv(u, fv); k.box(0.8, 2.2, 0.8, x, 0, z, K.brick, { fh: 2.2, style: 10 }, -Fb.ry - Math.PI / 2); k.box(0.95, 0.18, 0.95, x, 2.2, z, col('#C9C2B4'), null, -Fb.ry - Math.PI / 2); }
          const [f1x, f1z] = Fb.uv(fu0, fv), [f2x, f2z] = Fb.uv(fu1, fv); L.solid([[f1x, f1z], [f2x, f2z], [f2x + 0.1, f2z + 0.1], [f1x + 0.1, f1z + 0.1]], 1.8);
        }
      }
      L.solid(rr, H);
      if (!biggest || len * depth > biggest.A) biggest = { A: len * depth, Fb, eb, toward, H, len };
    }
    if (biggest) {   // press box on the main stand
      const { Fb, eb, toward, H, len } = biggest, [x, z] = Fb.uv((eb.u0 + eb.u1) / 2, toward > 0 ? eb.v0 + 2 : eb.v1 - 2);
      k.geo(new THREE.BoxGeometry(len * 0.35, 3.4, 4), col('#9FA6AA'), new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(x, H + 1.7, z), { fh: 3.4, style: 3, base: H, top: H + 3.4 });
      k.geo(new THREE.BoxGeometry(len * 0.35 + 1, 0.4, 5), K.white, new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(x, H + 3.6, z));
      // brick concession / ticket building at the stand's north end
      const ob2 = toward > 0 ? -1 : 1, vB = toward > 0 ? eb.v0 : eb.v1, Mb = (u, v, y) => { const [x, z] = Fb.uv(u, v); return new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(x, y, z); };
      k.geo(new THREE.BoxGeometry(8, 9, 7), K.brick, Mb(eb.u1 + 4, vB + ob2 * 1, 4.5), { fh: 3, style: 10, base: 0, top: 9 });
      k.geo(new THREE.BoxGeometry(6.4, 5.2, 7.2), col('#9DA3A6'), Mb(eb.u1 + 4, vB + ob2 * 1, 5.6));
      k.geo(new THREE.BoxGeometry(11, 3.6, 7), col('#A3A8AA'), Mb(eb.u1 + 4, vB + ob2 * 8, 1.8), { fh: 3.6, style: 0, base: 0, top: 3.6 });
      k.geo(hipGeo(11, 7, 1.6, 0.6), col('#C7B48E'), Mb(eb.u1 + 4, vB + ob2 * 8, 3.6));
      { const [qx, qz] = Fb.uv(eb.u1 + 4, vB + ob2 * 4.5); L.solid(L.circle(7, qx, qz, 8), 9); }
    }
    // fence + light poles around the complex
    const outer = (rad) => oval(rad);
    const fence = outer(R0 + 16);
    for (let i = 0; i + 1 < fence.length; i++) { const [x1, z1] = fence[i], [x2, z2] = fence[i + 1], l2 = Math.hypot(x2 - x1, z2 - z1); k.geo(new THREE.BoxGeometry(0.06, 1.8, l2), col('#141618'), new THREE.Matrix4().makeRotationY(Math.atan2(x2 - x1, z2 - z1)).setPosition((x1 + x2) / 2, 0.9, (z1 + z2) / 2)); }
    for (const [u, v] of [[-35, 1], [0, 1], [35, 1], [-35, -1], [0, -1], [35, -1]]) {
      const [x, z] = F.uv((pe.u0 + pe.u1) / 2 + u, (pe.v0 + pe.v1) / 2 + v * (R0 + 13)); k.cyl(0.4, 0.6, 30, x, 0, z, K.steel, 6); k.box(3.6, 3, 1, x, 30, z, col('#F5F3EA'));
    }
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(pr, 18));
    { const [x, z] = F.uv((pe.u0 + pe.u1) / 2, (pe.v0 + pe.v1) / 2 + R0 + 30); L.travel(x, z, 0, 0); }
  }

  // ---------- John Euliano Park (UCF baseball) ----------
  // From photos + aerials: the grandstand curves behind home plate - grey seats, a suite/press level of grey
  // panels and glass, a long white metal roof sloping over the seats; dirt infield, red-brown warning track, black
  // outfield wall with a video board in centre field, tall light poles; indoor practice buildings (dark roofs, light
  // grey walls) on the first-base side. Field from the mapped pitch (home plate = vertex nearest the stands).
  ballpark(c) {
    const W = this.world;
    const pitch = W.areas.filter(a => a.k === 'pitch' && /bergman|baseball/i.test(a.n || '')).sort((p, q) => Math.hypot(centroid(p.ring)[0] - c[0], centroid(p.ring)[1] - c[1]) - Math.hypot(centroid(q.ring)[0] - c[0], centroid(q.ring)[1] - c[1]))[0];
    if (!pitch) return;
    const [pcx, pcz] = centroid(pitch.ring);
    // the mapped stands/practice-building outline nearest the field
    let st = null, sd0 = 1e9;
    for (const b of W.data.B) { if (b.n) continue; const rr = []; for (let i = 0; i < b.p.length; i += 2) rr.push([b.p[i] / 10, b.p[i + 1] / 10]); if (ringArea(rr) < 4000) continue; const [x, z] = centroid(rr), d = Math.hypot(x - pcx, z - pcz); if (d < 120 && d < sd0) { sd0 = d; st = { b, rr }; } }
    const sc = st ? centroid(st.rr) : [pcx - 60, pcz + 60];
    let home = pitch.ring[0], hd = 1e9; for (const p of pitch.ring) { const d = Math.hypot(p[0] - sc[0], p[1] - sc[1]); if (d < hd) { hd = d; home = p; } }
    const L = this._place('John Euliano Park', null, [home[0], home[1], 0]);
    const k = new Kit(), loc = (r) => r.map(([x, z]) => [x - home[0], z - home[1]]);
    let fx = pcx - home[0], fz = pcz - home[1]; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const rot = (a) => [fx * Math.cos(a) - fz * Math.sin(a), fx * Math.sin(a) + fz * Math.cos(a)];
    const pr = loc(pitch.ring), dirt = '#B9774A', track = '#A55A3A';
    // warning track ring, then grass is the world's pitch; infield on top
    L.g.add(decal(shapeOf(pr, [offsetRing(pr, -5)]), track, 0.05, 0));
    const th = Math.atan2(-fz, fx);
    L.g.add(decal(new THREE.CircleGeometry(40, 40, th - Math.PI / 4 - 0.12, Math.PI / 2 + 0.24).rotateX(-Math.PI / 2), dirt, 0.06, 1));
    { const sq = [[0, 0], rot(-Math.PI / 4), [0, 0], rot(Math.PI / 4)]; const bp = 27.4, b1 = rot(-Math.PI / 4).map(v => v * bp), b3 = rot(Math.PI / 4).map(v => v * bp), b2 = [b1[0] + b3[0], b1[1] + b3[1]];
      const inset = (p, d) => { const cx = (b1[0] + b3[0]) / 2, cz = (b1[1] + b3[1]) / 2; return [p[0] + (cx - p[0]) * d, p[1] + (cz - p[1]) * d]; };
      L.g.add(decal(shapeOf([inset([0, 0], 0.13), inset(b1, 0.13), inset(b2, 0.13), inset(b3, 0.13)]), '#5E9A3C', 0.07, 2));
      L.g.add(decal(new THREE.CircleGeometry(2.8, 20).rotateX(-Math.PI / 2).translate(fx * 18.4, 0, fz * 18.4), dirt, 0.08, 3));
      L.g.add(decal(new THREE.CircleGeometry(4, 20).rotateX(-Math.PI / 2), dirt, 0.08, 3));
      for (const b of [b1, b2, b3]) k.box(0.4, 0.1, 0.4, b[0], 0.06, b[1], K.white);
      void sq; }
    for (const sgn of [-1, 1]) {                                        // foul lines
      const [dx2, dz2] = rot(sgn * Math.PI / 4); let len = 0; for (let d = 2; d < 140; d += 1) { if (!pointInRing(dx2 * d, dz2 * d, pr)) { len = d - 4; break; } }
      k.geo(new THREE.BoxGeometry(0.12, 0.04, len), K.white, new THREE.Matrix4().makeRotationY(Math.atan2(dx2, dz2)).setPosition(dx2 * len / 2, 0.1, dz2 * len / 2));
    }
    // outfield wall along the far edges, video board in centre field
    let A = 0; for (let i = 0; i < pr.length; i++) { const [x1, z1] = pr[i], [x2, z2] = pr[(i + 1) % pr.length]; A += x1 * z2 - x2 * z1; }
    const sg = A > 0 ? 1 : -1;
    for (let i = 0; i < pr.length; i++) {
      const [x1, z1] = pr[i], [x2, z2] = pr[(i + 1) % pr.length], mx = (x1 + x2) / 2, mz = (z1 + z2) / 2, ln = Math.hypot(x2 - x1, z2 - z1);
      if (Math.hypot(mx, mz) < 85 || ln < 0.5) continue;
      const nx = (z2 - z1) / ln * sg, nz = -(x2 - x1) / ln * sg;
      k.geo(new THREE.BoxGeometry(ln + 0.4, 3.2, 0.4), col('#16181A'), faceM(mx - nx * 0.4, 1.6, mz - nz * 0.4, nx, nz));
      L.solid([[x1, z1], [x2, z2], [x2 - nx * 0.8, z2 - nz * 0.8], [x1 - nx * 0.8, z1 - nz * 0.8]], 3.2);
    }
    { let d = 0; for (let q = 60; q < 160; q += 1) { if (!pointInRing(fx * q, fz * q, pr)) { d = q; break; } }
      const [bx, bz] = [fx * (d + 10), fz * (d + 10)], nx = -fx, nz = -fz;
      k.geo(new THREE.BoxGeometry(17, 9, 1.2), col('#15181C'), faceM(bx, 11, bz, nx, nz));
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(15.5, 7.6), new THREE.MeshBasicMaterial({ color: '#3E5F86' })); scr.position.set(bx + nx * 0.65, 11, bz + nz * 0.65); scr.rotation.y = Math.atan2(nx, nz); L.g.add(scr);
      for (const s2 of [-1, 1]) k.cyl(0.5, 0.5, 7, bx + nz * s2 * 6 - nx * 0.5, 0, bz - nx * s2 * 6 - nz * 0.5, K.steel, 8); }
    for (const [a, d] of [[1.05, 30], [-1.05, 30], [0.95, 78], [-0.95, 78], [0.42, 128], [-0.42, 128]]) {   // light poles
      const [dx2, dz2] = rot(a); k.cyl(0.45, 0.7, 34, dx2 * d, 0, dz2 * d, K.steel, 6); k.box(5, 4, 1.2, dx2 * d, 34, dz2 * d, col('#F5F3EA'), null, -Math.atan2(dz2, dx2) + Math.PI / 2);
    }
    // grandstand behind home: seats, suite level, white sloping roof
    const arc = (r0, r1, a0, a1, y0, y1, color, fac, n = 18) => { for (let i = 0; i < n; i++) { const t0 = a0 + (a1 - a0) * i / n, t1 = a0 + (a1 - a0) * (i + 1) / n, p = (rad, t) => rot(Math.PI + t).map(v => v * rad); k.prism([p(r0, t0), p(r0, t1), p(r1, t1), p(r1, t0)], y0, y1, color, fac); } };
    for (let s2 = 0; s2 < 6; s2++) arc(21 + s2 * 2.6, 23.6 + s2 * 2.6, -1.95, 1.95, 0, 0.9 + s2 * 1.15, s2 % 3 === 2 ? col('#7F868C') : col('#A9AFB4'));
    arc(37, 44, -1.35, 1.35, 0, 7.6, col('#C7CBCE'), { fh: 3.8, style: 0 });
    arc(36.6, 44, -1.35, 1.35, 7.6, 12.4, col('#38454D'), { fh: 4.8, style: 3 });
    arc(24, 46, -1.55, 1.55, 14.2, 14.7, col('#E4E6E4'));
    for (let a = -1.4; a <= 1.41; a += 0.35) { const [x, z] = rot(Math.PI + a).map(v => v * 37.2); k.cyl(0.3, 0.3, 14.2, x, 0, z, col('#D9DBDB'), 6); }
    for (let i = 0; i < 18; i++) { const t0 = -1.95 + 3.9 * i / 18, t1 = t0 + 3.9 / 18, p = (rad, t) => rot(Math.PI + t).map(v => v * rad); L.solid([p(21, t0), p(21, t1), p(44, t1), p(44, t0)], 9); }
    // practice buildings: the mapped outline, light grey walls, dark roofs
    if (st) {
      W.skipIds.add(st.b.i);
      const rr = loc(st.rr).filter(Boolean);
      // the outline wraps the stands behind home; keep its two wings out along the baselines (practice halls)
      for (const [qx, qz] of [[-fz, fx], [fz, -fx]]) {
        const wing = clipHalf(rr, qx, qz, 40); if (!wing || ringArea(wing) < 300) continue;
        k.prism(wing, 0, 8.5, col('#CDD1D3'), { fh: 4.2, style: 0 });
        k.prism(offsetRing(wing, -0.3), 8.5, 8.6, col('#2C3034'));
        L.solid(wing, 8.6);
      }
    }
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(pr, 6));
    L.travel(...rot(Math.PI).map(v => v * 62), 0, 0);
  }

  // ---------- Towers at Knights Plaza ----------
  // From street views + aerials: 7-storey U/L residence halls around courtyards that open to the street.
  // Taupe ground storey with teal awnings, cream-yellow upper walls, peach full-height bays at the wing ends,
  // white cornice bands; at the back of each courtyard a darker taupe entry tower with a white window column and
  // arched top, crowned by the teal pyramid cupola. Along East Plaza Drive the ground floors are a two-storey
  // terracotta retail podium (Barnes & Noble, Burger U...) with cream columns, teal awnings and teal-capped turrets.
  towers(c) {
    const W = this.world, plaza = W.areas.find(a => a.k === 'plaza' && /knights plaza/i.test(a.n || ''));
    const real = [];
    for (const nm of ['I', 'II', 'III', 'IV']) { const hit = W.claim(new RegExp(`^tower ${nm}$`, 'i'), c, 450); if (hit) real.push(hit); }
    if (real.length < 2) return this._towersCluster(c);
    const [cx, cz] = plaza ? centroid(plaza.ring) : centroid(real.map(h => [h.cx, h.cz]));
    const L = this._place('Towers at Knights Plaza', null, [cx, cz, 0]);
    const k = new Kit(), loc = (r) => r.map(([x, z]) => [x - cx, z - cz]);
    const cream = col('#EADFC2'), peach = col('#EDB79F'), taupe = col('#8C7F72'), base = col('#B9AA9C'), teal = col('#3E9C8C'), terra = col('#D48C6E');
    const roads = roadsNamed(W, /^east plaza drive$/i).map(rd => rd.pts.map(([x, z]) => [x - cx, z - cz]));
    const roadD = (x, z) => { let d = 1e9; for (const p of roads) for (let i = 0; i + 1 < p.length; i++) d = Math.min(d, segDist(x, z, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1])); return d; };
    const awning = (x, z, nx, nz, y, w = 2.6) => { k.geo(new THREE.BoxGeometry(w, 0.12, 1.3), teal, faceM(x + nx * 0.6, y, z + nz * 0.6, nx, nz).multiply(new THREE.Matrix4().makeRotationX(0.45))); };
    real.forEach((hit) => {
      const r = loc(hit.ring), H = Math.max(18, hit.h || 24), n = r.length;
      k.prism(r, 0, 4.2, base, { fh: 4.2, style: 1 });
      k.prism(r, 4.2, H, cream, { fh: 3.2, style: 1, base: 4.2 });
      k.prism(offsetRing(r, 0.18), 4.0, 4.45, K.white);
      k.prism(offsetRing(r, 0.3), H - 1.1, H + 0.4, K.white);
      k.prism(offsetRing(r, -0.3), H + 0.4, H + 0.46, col('#E6E4DF'));
      let A = 0; for (let i = 0; i < n; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % n]; A += x1 * z2 - x2 * z1; }
      const sg = A > 0 ? 1 : -1;
      // courtyard mouth: the longest hull edge that skips ring vertices
      const hi = hullIdx(r); let mouth = null, ml = 0;
      for (let j = 0; j < hi.length; j++) { const a2 = hi[j], b2 = hi[(j + 1) % hi.length]; const gap = (b2 - a2 + n) % n; if (gap <= 1 || gap === n - 1) continue; const l = Math.hypot(r[b2][0] - r[a2][0], r[b2][1] - r[a2][1]); if (l > ml) { ml = l; mouth = [(r[a2][0] + r[b2][0]) / 2, (r[a2][1] + r[b2][1]) / 2]; } }
      let back = null, bs = -1;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % n], len = Math.hypot(x2 - x1, z2 - z1); if (len < 3) continue;
        const tx = (x2 - x1) / len, tz = (z2 - z1) / len, nx = tz * sg, nz = -tx * sg, mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        const at = (t, o) => [x1 + tx * t + nx * o, z1 + tz * t + nz * o];
        const retail = len > 10 && roadD(mx + nx * 6, mz + nz * 6) < roadD(mx, mz) && roadD(mx, mz) < 30;
        if (retail) {   // terracotta podium
          k.geo(new THREE.BoxGeometry(len, 8.2, 1.6), terra, faceM(...at(len / 2, 0.8).slice(0, 1), 4.1, at(len / 2, 0.8)[1], nx, nz), { fh: 4.1, style: 2, base: 0, top: 8.2 });
          k.geo(new THREE.BoxGeometry(len + 0.3, 0.5, 2.0), col('#E9DCC0'), faceM(at(len / 2, 1)[0], 8.3, at(len / 2, 1)[1], nx, nz));
          for (let t = 2; t < len - 1; t += 6) { const [x, z] = at(t, 2.4); k.box(0.9, 4, 0.9, x, 0, z, col('#E9DCC0')); }
          k.geo(new THREE.BoxGeometry(len - 1, 0.14, 2.4), teal, faceM(at(len / 2, 2.4)[0], 4.6, at(len / 2, 2.4)[1], nx, nz).multiply(new THREE.Matrix4().makeRotationX(0.35)));
          if (len > 22) for (const t of [6, len - 6]) { const [x, z] = at(t, 2.2); k.box(7, 12.5, 6, x, 0, z, terra, { fh: 4.1, style: 1 }, -Math.atan2(tz, tx)); k.box(7.6, 0.5, 6.6, x, 12.5, z, col('#E9DCC0'), null, -Math.atan2(tz, tx)); const cone = new THREE.ConeGeometry(5.2, 2.6, 4, 1).rotateY(Math.PI / 4); k.geo(cone, teal, new THREE.Matrix4().makeRotationY(-Math.atan2(tz, tx)).setPosition(x, 13 + 1.3, z)); L.solid(L.circle(4, x, z, 8), 14); }
        } else if (len > 5) for (let t = 3.2; t < len - 2; t += 6.4) { const [x, z] = at(t, 0); awning(x, z, nx, nz, 3.3); }
        if (len > 14) {   // peach bays at both ends
          const bw = Math.min(11, len * 0.3);
          for (const t of [bw / 2 + 0.4, len - bw / 2 - 0.4]) { const [x, z] = at(t, 0.25); k.geo(new THREE.BoxGeometry(bw, H - 4.4, 0.5), peach, faceM(x, 4.4 + (H - 4.4) / 2 - 0.4, z, nx, nz), { fh: 3.2, style: 1, base: 4.4, top: H - 1.1 }); }
        }
        if (mouth && len > 12) { const dx = mouth[0] - mx, dz = mouth[1] - mz, dl = Math.hypot(dx, dz) || 1; if ((nx * dx + nz * dz) / dl > 0.7 && dl > bs) { bs = dl; back = { mx, mz, nx, nz, tx, tz }; } }
      }
      if (!back) { let bl = 0; for (let i = 0; i < n; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % n], len = Math.hypot(x2 - x1, z2 - z1); if (len > bl) { bl = len; const tx = (x2 - x1) / len, tz = (z2 - z1) / len; back = { mx: (x1 + x2) / 2, mz: (z1 + z2) / 2, nx: tz * sg, nz: -tx * sg, tx, tz }; } } }
      // entry tower at the back of the courtyard
      const { mx, mz, nx, nz } = back;
      k.geo(new THREE.BoxGeometry(10, H + 3, 2), taupe, faceM(mx + nx * 1, (H + 3) / 2, mz + nz * 1, nx, nz), { fh: 3.2, style: 0, base: 0, top: H + 3 });
      k.geo(new THREE.BoxGeometry(3.2, H - 7, 0.12), K.white, faceM(mx + nx * 2.05, 4.4 + (H - 7) / 2, mz + nz * 2.05, nx, nz), { fh: 3.2, style: 1, base: 4.4, top: H - 2.6 });
      k.geo(new THREE.CylinderGeometry(1.6, 1.6, 0.12, 16, 1, false, -Math.PI / 2, Math.PI), K.white, faceM(mx + nx * 2.05, H - 2.6, mz + nz * 2.05, nx, nz).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
      k.geo(new THREE.CircleGeometry(0.7, 16), K.white, faceM(mx + nx * 2.07, H + 0.5, mz + nz * 2.07, nx, nz));
      k.geo(new THREE.BoxGeometry(10.6, 0.5, 2.6), K.white, faceM(mx + nx * 1, H + 3.2, mz + nz * 1, nx, nz));
      let qx = mx - nx * 6, qz = mz - nz * 6; if (!pointInRing(qx, qz, r)) { qx = mx - nx * 3; qz = mz - nz * 3; }
      k.box(9, 3.4, 9, qx, H + 0.4, qz, cream, { fh: 3.4, style: 1 }, -Math.atan2(back.tz, back.tx));
      const cone = new THREE.ConeGeometry(7, 4.6, 4, 1).rotateY(Math.PI / 4); k.geo(cone, teal, new THREE.Matrix4().makeRotationY(-Math.atan2(back.tz, back.tx)).setPosition(qx, H + 3.8 + 2.3, qz));
      L.solid(r, H);
    });
    if (plaza) k.prism(loc(plaza.ring), 0, 0.08, K.concrete);
    L.mesh = k.mesh(this.mat);
    L.label(plaza ? loc(plaza.ring) : L.rect(180, 130));
    const t0 = real.slice().sort((p, q) => Math.hypot(p.cx - cx, p.cz - cz) - Math.hypot(q.cx - cx, q.cz - cz))[0];
    const dx = cx - t0.cx, dz = cz - t0.cz, dl = Math.hypot(dx, dz) || 1;
    let ext = 0; for (const [x, z] of t0.ring) ext = Math.max(ext, Math.hypot(x - t0.cx, z - t0.cz));
    L.travel(t0.cx + dx / dl * (ext + 25) - cx, t0.cz + dz / dl * (ext + 25) - cz, t0.cx - cx, t0.cz - cz); L.look = [t0.cx, t0.cz];
  }

  // ---------- East Plaza Drive streetscape (between the arena / The Venue and the Towers' shops) ----------
  // From street views: two lanes with a double yellow line, parallel parking both sides, raised brick-paver
  // crosswalks, paver sidewalks, rows of sabal and date palms, black lamp posts with bell lamps and team banners,
  // string lights across the street, concrete bench blocks.
  plazaStreet() {
    const W = this.world, k = new Kit(), cars = [], palms = [];
    let seed = 5; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bannerCols = ['#1C2B4A', '#7A1E22', '#14161A', '#B88A2A', '#2E4A7A', '#6B1F3A'];
    for (const rd of roadsNamed(W, /^east plaza drive$/i)) {
      const P = rd.pts; let run = 0, lastX = -999;
      for (let i = 0; i + 1 < P.length; i++) {
        const [x1, z1] = P[i], [x2, z2] = P[i + 1], len = Math.hypot(x2 - x1, z2 - z1); if (len < 0.5) continue;
        const tx = (x2 - x1) / len, tz = (z2 - z1) / len, nx = -tz, nz = tx, ry = Math.atan2(tx, tz);
        const at = (t, o) => [x1 + tx * t + nx * o, z1 + tz * t + nz * o];
        const [mx, mz] = at(len / 2, 0), M = new THREE.Matrix4().makeRotationY(ry);
        const clr = (t) => { const [gx, gz] = at(t, 0); return this._roadEdge(gx, gz, /gemini/i) >= 14; };
        let ta = 0, tb = len; while (ta < len && !clr(ta)) ta += 0.5; while (tb > ta && !clr(tb)) tb -= 0.5;
        if (tb - ta < 1) { run += len; continue; }
        const sl = tb - ta, tm = (ta + tb) / 2;
        const strip = (o, w, color, y, layer) => { const g = new THREE.PlaneGeometry(w, sl + 0.4).rotateX(-Math.PI / 2); const m = decal(g, color, y, layer); const [px, pz] = at(tm, o); m.position.x = px; m.position.z = pz; m.rotation.y = ry; this.group.add(m); };
        strip(0, 13, '#55585C', 0.03, 1);
        for (const sd of [-1, 1]) strip(sd * 9.5, 6, '#D6CFC2', 0.03, 1);
        for (const o of [-0.18, 0.18]) { const [x, z] = at(tm, o); k.geo(new THREE.BoxGeometry(0.12, 0.03, sl), col('#E3B22B'), M.clone().setPosition(x, 0.09, z)); }
        for (const sd of [-1, 1]) { const [x, z] = at(tm, sd * 6.5); k.geo(new THREE.BoxGeometry(0.3, 0.16, sl), col('#CFCAC0'), M.clone().setPosition(x, 0.08, z)); }
        for (let t = 0; t < len; t += 1) {
          const d = Math.round(run) + t;
          { const [gx, gz] = at(t, 0); if (this._roadEdge(gx, gz, /gemini/i) < 14) continue; }
          if (d - lastX >= 55) { lastX = d; const [x, z] = at(t, 0); const g = new THREE.PlaneGeometry(13, 7).rotateX(-Math.PI / 2); const m = decal(g, '#8A5A48', 0.05, 3); m.position.set(x, 0, z); m.rotation.y = ry; this.group.add(m); continue; }
          if (d % 11 === 0) for (const sd of [-1, 1]) { const [x, z] = at(t, sd * 7.6); if (!this._inBuilding(x, z, 1.2)) palms.push([x, z]); }
          if (d % 22 === 5) {
            const tops = [];
            for (const sd of [-1, 1]) {
              const [x, z] = at(t, sd * 7.2); if (this._inBuilding(x, z, 0.8)) continue;
              k.cyl(0.1, 0.14, 6.2, x, 0, z, col('#1B1D20'), 8); k.cyl(0.25, 0.3, 0.5, x, 0, z, col('#1B1D20'), 8);
              const [ax, az] = at(t, sd * 6.4); k.geo(new THREE.BoxGeometry(0.08, 0.08, 1.0), col('#1B1D20'), M.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).setPosition((x + ax) / 2, 6.1, (z + az) / 2));
              k.geo(new THREE.ConeGeometry(0.42, 0.45, 12, 1, true), col('#2A2D31'), new THREE.Matrix4().makeTranslation(ax, 5.8, az));
              const [bx, bz] = at(t + 0.1, sd * 7.2 + sd * 0.55); k.geo(new THREE.BoxGeometry(0.04, 1.5, 0.75), col(bannerCols[Math.floor(R() * bannerCols.length)]), M.clone().setPosition(bx, 4.4, bz));
              tops.push([x, z]);
            }
            if (tops.length === 2) {   // string lights with a sag
              const [p, q] = tops, N = 10;
              for (let j = 0; j < N; j++) { const t0 = j / N, t1 = (j + 1) / N, y = (tt) => 6.1 - 0.9 * 4 * tt * (1 - tt), ax = p[0] + (q[0] - p[0]) * t0, az = p[1] + (q[1] - p[1]) * t0, bx = p[0] + (q[0] - p[0]) * t1, bz = p[1] + (q[1] - p[1]) * t1, sl = Math.hypot(bx - ax, bz - az, y(t1) - y(t0));
                k.geo(new THREE.BoxGeometry(0.03, 0.03, sl), col('#202224'), new THREE.Matrix4().lookAt(new THREE.Vector3(ax, y(t0), az), new THREE.Vector3(bx, y(t1), bz), new THREE.Vector3(0, 1, 0)).setPosition((ax + bx) / 2, (y(t0) + y(t1)) / 2, (az + bz) / 2));
                k.geo(new THREE.SphereGeometry(0.09, 6, 4), col('#FFF3C9'), new THREE.Matrix4().makeTranslation(bx, y(t1) - 0.12, bz)); }
            }
          }
          if (d % 15 === 8) for (const sd of [-1, 1]) { const [x, z] = at(t, sd * 8.6); if (!this._inBuilding(x, z, 1)) k.geo(new THREE.BoxGeometry(2.2, 0.55, 0.8), col('#D9D4C9'), M.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).setPosition(x, 0.27, z)); }
          if (d % 6.5 < 1 && d - lastX > 6 && d - lastX < 49) for (const sd of [-1, 1]) if (R() < 0.7) { const [x, z] = at(t, sd * 5.0); if (!this._inBuilding(x, z, 1.5)) cars.push([x, z, Math.atan2(-tz, tx) + (sd > 0 ? Math.PI : 0), CAR_COLS[Math.floor(R() * CAR_COLS.length)]]); }
        }
        run += len;
      }
    }
    if (k.parts.length) this.group.add(k.mesh(this.mat));
    this._cars(cars);
    if (palms.length) { const palm = makePalm(), im = new THREE.InstancedMesh(palm, patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true })), palms.length), m = new THREE.Matrix4(); palms.forEach(([x, z], i) => { m.makeRotationY(i * 1.9).setPosition(x, 0, z); m.multiply(new THREE.Matrix4().makeScale(1.05, 1.1 + (i % 3) * 0.08, 1.05)); im.setMatrixAt(i, m); }); im.castShadow = true; this.group.add(im); for (const [x, z] of palms) this.world.addSolid(circleRing(x, z, 0.3, 6), 8, null, 0); }
  }

  // ---------- Fairwinds Alumni Center ----------
  // From street views + the aerial. The OSM outline includes the porte-cochère, which straddles the entry drive
  // that runs from Pictor Lane to the West Plaza Drive / Gemini corner. So the outline is split into parts. The
  // main wing is brown brick with round-arched openings and Bahama shutters under a khaki standing-seam hip roof,
  // and faces the lawn toward Pictor Lane. Behind it is a flat-roofed block, grey stucco over brick. A glass atrium
  // joins the main wing to a small one-storey brick gatehouse with its own hip roof, by the corner. The gateway
  // over the drive has brick piers with white steel posts and X-trusses under a khaki hip roof. The knight on
  // horseback stands on a boulder in a planted bed by the corner sidewalk, past the gatehouse.
  fairwinds(c) {
    const L = this._place('Fairwinds Alumni Center', /fairwinds/i, [c[0], c[1], 0, 'fixed'], 100);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const W = this.world, k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]);
    const r = loc(L.hit.ring);
    const brick = col('#7A6250'), khaki = col('#B9B190'), grey = col('#B9BBB8'), white = col('#ECEDEA'), glass = col('#3F5660');
    { const T = W.data.T, keep = [], bb2 = bbox(r); for (let i = 0; i < T.length; i += 2) { const tx = T[i] / 10 - L.cx, tz = T[i + 1] / 10 - L.cz; if (tx < bb2.x0 - 3 || tx > bb2.x1 + 3 || tz < bb2.z0 - 3 || tz > bb2.z1 + 3) keep.push(T[i], T[i + 1]); } W.data.T = keep; }
    // parts of the mapped outline (world coords from the OSM way); if the outline ever changes, fall back to a plain massing
    const known = Math.abs(L.hit.cx - 318) < 12 && Math.abs(L.hit.cz + 700) < 12 && r.length >= 18;
    if (!known) { k.prism(r, 0, 3.8, brick, { fh: 3.8, style: 11 }); k.prism(r, 3.8, 8.6, grey, { fh: 4.8, style: 1, base: 3.8 }); L.mesh = k.mesh(this.mat); L.solid(r, 8.6); L.label(offsetRing(r, 5)); return; }
    const gate = loc([[319.6, -714.9], [315.8, -726.0], [304.5, -722.2], [308.2, -711.1]]);
    const house = loc([[328.1, -697.1], [332.0, -704.8], [335.3, -703.0], [341.9, -715.1], [330.5, -719.8], [323.0, -710.2]]);
    const main = loc([[316.2, -713.8], [313.0, -712.7], [309.9, -707.1], [304.7, -709.6], [285.0, -668.7], [301.4, -660.9], [302.4, -662.9], [317.5, -655.5], [334.2, -689.2], [335.1, -693.8], [328.1, -697.1], [323.0, -710.2]]);
    const atrium = loc([[309.9, -707.1], [313.0, -712.7], [316.2, -713.8], [323.0, -710.2], [326.0, -702.5], [313.5, -699.0]]);
    // ---- main wing: hip-roofed band along the long SW facade, flat block behind it
    const [ax, az] = loc([[304.7, -709.6]])[0], [bx, bz] = loc([[285.0, -668.7]])[0], fl = Math.hypot(bx - ax, bz - az);
    const tx = (bx - ax) / fl, tz = (bz - az) / fl, [gx, gz] = centroid(main);
    let nx = tz, nz = -tx; if ((gx - ax) * nx + (gz - az) * nz < 0) { nx = -nx; nz = -nz; }   // inward normal
    const depth = 17, cIn = nx * ax + nz * az + depth;
    const band = clipHalf(main, -nx, -nz, -cIn), rear = clipHalf(main, nx, nz, cIn);
    k.prism(main, 0, 3.8, brick, { fh: 3.8, style: 10 });
    if (band) {
      k.prism(band, 3.8, 7.8, brick, { fh: 4, style: 11, base: 3.8 });
      const F = frame(Math.atan2(tz, tx)), ex = extent(band, F), [hx, hz] = F.uv((ex.u0 + ex.u1) / 2, (ex.v0 + ex.v1) / 2);
      k.geo(hipGeo(ex.u1 - ex.u0, ex.v1 - ex.v0, 4.2, 1.1), khaki, new THREE.Matrix4().makeRotationY(F.ry).setPosition(hx, 7.8, hz));
      L.solid(band, 12);
    }
    if (rear) {
      k.prism(rear, 3.8, 8.8, grey, { fh: 5, style: 1, base: 3.8 });
      k.prism(offsetRing(rear, 0.12), 8.7, 9.2, col('#A9ABA8')); k.prism(offsetRing(rear, -0.3), 9.2, 9.26, col('#E6E4DF'));
      L.solid(rear, 9.2);
      // three door bays with small canopies on the rear (NE) face
      const be = edgeFacing(rear, nx, nz, 10);
      if (be) for (const t of [0.22, 0.5, 0.8]) { const x = be.a[0] + be.tx * be.L * t + be.nx * 0.06, z = be.a[1] + be.tz * be.L * t + be.nz * 0.06; k.geo(new THREE.PlaneGeometry(4, 2.8), col('#46525A'), faceM(x, 1.4, z, be.nx, be.nz)); k.geo(new THREE.BoxGeometry(5, 0.2, 1.4), col('#8F9497'), faceM(x + be.nx * 0.7, 3.1, z + be.nz * 0.7, be.nx, be.nz)); }
    }
    // arcade arches below, Bahama shutters above, along the SW facade
    for (let t = 3; t < fl - 2; t += 4.3) {
      const x = ax + tx * t - nx * 0.06, z = az + tz * t - nz * 0.06;
      k.geo(new THREE.PlaneGeometry(2.4, 2.3), col('#2A2622'), faceM(x, 1.15, z, -nx, -nz));
      k.geo(new THREE.CircleGeometry(1.2, 12, 0, Math.PI), col('#2A2622'), faceM(x, 2.3, z, -nx, -nz));
      if (Math.round(t / 4.3) % 3 !== 1) { k.geo(new THREE.BoxGeometry(1.5, 1.4, 0.1), col('#3C4A50'), faceM(x - nx * 0.02, 5.6, z - nz * 0.02, -nx, -nz)); k.geo(new THREE.BoxGeometry(1.7, 0.06, 1.2), col('#C9C6B8'), faceM(x - nx * 0.5, 6.2, z - nz * 0.5, -nx, -nz).multiply(new THREE.Matrix4().makeRotationX(0.55))); }
    }
    L.solid(main, 9);
    // ---- glass atrium with a brick stair tower behind it
    k.prism(offsetRing(atrium, 0.25), 0, 10.2, glass, { fh: 3.4, style: 3 });
    k.prism(offsetRing(atrium, 0.45), 10.2, 10.6, grey);
    { const [cx2, cz2] = centroid(atrium); k.box(5, 12.8, 5, cx2 + nx * 6, 0, cz2 + nz * 6, brick, { fh: 3.2, style: 10 }, -Math.atan2(tz, tx)); k.box(5.4, 0.4, 5.4, cx2 + nx * 6, 12.8, cz2 + nz * 6, grey, null, -Math.atan2(tz, tx)); }
    L.solid(atrium, 10.6);
    // ---- gatehouse
    const da = Math.atan2(-3.8, 11.3), Fd = frame(da);
    k.prism(house, 0, 4.4, brick, { fh: 4.4, style: 10 });
    { const ex = extent(house, Fd), [hx, hz] = Fd.uv((ex.u0 + ex.u1) / 2, (ex.v0 + ex.v1) / 2); k.geo(hipGeo(ex.u1 - ex.u0, ex.v1 - ex.v0, 3.0, 1.0), khaki, new THREE.Matrix4().makeRotationY(Fd.ry).setPosition(hx, 4.4, hz)); }
    L.solid(house, 7.4);
    // ---- gateway over the drive: brick piers, white posts and X-trusses, khaki hip roof
    { const ex = extent(gate, Fd), gw = ex.u1 - ex.u0, gd = ex.v1 - ex.v0, [gcx, gcz] = Fd.uv((ex.u0 + ex.u1) / 2, (ex.v0 + ex.v1) / 2), M = (u, v, y) => { const [x, z] = Fd.uv(u, v); return new THREE.Matrix4().makeRotationY(Fd.ry).setPosition(gcx + x, y, gcz + z); };
      for (const su of [-1, 1]) for (const sv of [-1, 1]) {
        const u = su * (gw / 2 - 0.9), v = sv * (gd / 2 - 0.9), [px, pz] = Fd.uv(u, v);
        k.geo(new THREE.BoxGeometry(1.5, 5, 1.5), brick, M(u, v, 2.5), { fh: 2.5, style: 10, base: 0, top: 5 });
        k.geo(new THREE.BoxGeometry(1.7, 0.25, 1.7), col('#CFC8B8'), M(u, v, 5.1));
        for (const o of [-0.4, 0.4]) k.geo(new THREE.BoxGeometry(0.28, 5, 0.28), white, M(u + o, v, 7.7));
        L.solid(L.circle(1, gcx + px, gcz + pz, 6), 10);
      }
      for (const [len, along, off] of [[gw, true, gd / 2 - 0.9], [gw, true, -(gd / 2 - 0.9)], [gd, false, gw / 2 - 0.9], [gd, false, -(gw / 2 - 0.9)]]) {
        const span = len - 1.8, n = Math.max(2, Math.round(span / 3)), seg = span / n, dl = Math.hypot(seg, 1.6), ang = Math.atan2(1.6, seg);
        for (const y of [8.6, 10.2]) k.geo(new THREE.BoxGeometry(along ? span : 0.22, 0.22, along ? 0.22 : span), white, along ? M(0, off, y) : M(off, 0, y));
        for (let i = 0; i < n; i++) { const m0 = -span / 2 + (i + 0.5) * seg; for (const sd of [-1, 1]) k.geo(new THREE.BoxGeometry(along ? dl : 0.14, 0.14, along ? 0.14 : dl), white, (along ? M(m0, off, 9.4) : M(off, m0, 9.4)).multiply(along ? new THREE.Matrix4().makeRotationZ(sd * ang) : new THREE.Matrix4().makeRotationX(sd * ang))); }
      }
      k.geo(hipGeo(gw, gd, 3.0, 1.8), khaki, M(0, 0, 10.3));
    }
    // ---- knight statue on its boulder, in a planted bed by the corner sidewalk past the gatehouse
    { const [x, z] = loc([[337.5, -722.5]])[0];
      const bed = decal(new THREE.CircleGeometry(4.2, 20).rotateX(-Math.PI / 2), '#6B4E36', 0.07, 4); bed.position.x = x; bed.position.z = z; L.g.add(bed);
      k.geo(new THREE.DodecahedronGeometry(1.8, 0).scale(1.4, 0.6, 1), col('#8F8C86'), new THREE.Matrix4().makeTranslation(x, 0.75, z));
      const bronze = col('#2E2B28'), Mx = (dx2, dy, dz2) => faceM(x, -0.2, z, -0.8, 0.6).multiply(new THREE.Matrix4().makeTranslation(dx2, dy, dz2));
      k.geo(new THREE.BoxGeometry(0.9, 1.0, 2.4), bronze, Mx(0, 2.6, 0)); k.geo(new THREE.BoxGeometry(0.6, 1.2, 0.6), bronze, Mx(0, 3.4, 1.3).multiply(new THREE.Matrix4().makeRotationX(-0.6)));
      for (const [a2, b2] of [[-0.3, 0.9], [0.3, 0.9], [-0.3, -0.9], [0.3, -0.9]]) k.geo(new THREE.BoxGeometry(0.2, 1.1, 0.2), bronze, Mx(a2, 1.8, b2));
      k.geo(new THREE.BoxGeometry(0.6, 1.1, 0.5), bronze, Mx(0, 3.6, -0.1)); k.geo(new THREE.SphereGeometry(0.25, 8, 6), bronze, Mx(0, 4.4, -0.1));
      L.solid(L.circle(2.3, x, z, 8), 3); }
    L.mesh = k.mesh(this.mat);
    L.label(offsetRing(r, 5));
    { const mx = (ax + bx) / 2 - nx * 32, mz = (az + bz) / 2 - nz * 32; L.travel(mx, mz, (ax + bx) / 2, (az + bz) / 2); }
  }

  // ---------- Psychology Building ----------
  // From street views + aerial: three storeys of cream brick with broad red-brown brick bands at each floor and
  // long ribbon windows; grey metal fins; at the south-east corner (toward Memory Mall) a big rounded drum, glass
  // behind white floor-slab rings, with a cream crown and a red band; a glass stair bay where the drum meets the
  // north wing; a smaller rounded bay at the north-west corner.
  psychology(c) {
    const L = this._place('Psychology Building', /^psychology building$/i, [c[0], c[1], 0, 'fixed'], 80);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), r = loc(L.hit.ring);
    const cream = col('#E6DECB'), red = col('#9A5B46'), fin = col('#C3C8CB'), white = col('#F1F1EE'), glass = col('#4D6570');
    const H = 14.5, fh = 4.6;
    k.prism(r, 0, H, cream, { fh, style: 2 });
    for (let f = 0; f < 3; f++) k.prism(offsetRing(r, 0.06), f * fh + 0.2, f * fh + 1.1, red);
    k.prism(offsetRing(r, 0.06), H - 2.2, H - 1.4, red);
    k.prism(offsetRing(r, 0.2), H - 0.3, H + 0.3, white); k.prism(offsetRing(r, -0.3), H + 0.3, H + 0.36, col('#E4E3DE'));
    let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; } const sg = A > 0 ? 1 : -1;
    for (let i = 0; i < r.length; i++) {   // grey fins on the long faces
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length], ln = Math.hypot(x2 - x1, z2 - z1); if (ln < 18) continue;
      const ex = (z2 - z1) / ln * sg, ez = -(x2 - x1) / ln * sg, n = Math.round(ln / 13);
      for (let j = 1; j < n; j++) { const t = j / n; k.geo(new THREE.BoxGeometry(1.3, H + 0.6, 0.7), fin, faceM(x1 + (x2 - x1) * t + ex * 0.35, (H + 0.6) / 2, z1 + (z2 - z1) * t + ez * 0.35, ex, ez)); }
    }
    const known = Math.abs(L.hit.cx - 214) < 25 && Math.abs(L.hit.cz + 572) < 25;
    if (known) {
      const [dx, dz] = loc([[237.8, -551.2]])[0], R = 11.2;
      k.cyl(R - 1.2, R - 1.2, H + 1.4, dx, 0, dz, glass, 28, { fh, style: 3 });
      for (let f = 1; f <= 3; f++) k.cyl(R, R, 0.45, dx, f * fh - 0.5, dz, white, 28);
      k.cyl(R + 0.05, R + 0.05, 2.6, dx, H - 1.2, dz, cream, 28); k.cyl(R + 0.1, R + 0.1, 0.8, dx, H - 0.4, dz, red, 28); k.cyl(R + 0.3, R + 0.3, 0.5, dx, H + 1.4, dz, white, 28);
      k.cyl(R - 1.3, R - 1.3, 0.1, dx, H + 1.5, dz, col('#E4E3DE'), 28);
      for (const a of [-0.35, 0.65, 1.65]) k.box(1.4, H + 1.8, 1.0, dx + Math.cos(a) * R, 0, dz + Math.sin(a) * R, fin, null, -a);
      for (const a of [0.15, 1.15]) for (const sd of [-1, 1]) k.box(0.3, fh * 3 - 1, 0.3, dx + Math.cos(a + sd * 0.1) * (R - 0.2), 0, dz + Math.sin(a + sd * 0.1) * (R - 0.2), white);
      L.solid(L.circle(R, dx, dz, 20), H + 2);
      const [sx, sz] = loc([[251.5, -562.5]])[0]; k.box(6, H + 1.2, 6, sx, 0, sz, glass, { fh, style: 3 }, -Math.atan2(43, 21)); k.box(6.4, 0.5, 6.4, sx, H + 1.2, sz, white, null, -Math.atan2(43, 21));
      const [wx, wz] = loc([[198.5, -586.5]])[0]; k.cyl(9, 9, H - fh, wx, 0, wz, glass, 20, { fh, style: 3 }); k.cyl(9.3, 9.3, 0.5, wx, H - fh, wz, white, 20);
      // entry plaza steps under the drum
      for (let s2 = 0; s2 < 3; s2++) k.cyl(R + 5 - s2 * 1.2, R + 5 - s2 * 1.2, 0.18, dx, s2 * 0.18, dz, col('#D7D3CA'), 28);
    }
    L.solid(r, H + 0.4);
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    const [mx, mz] = known ? loc([[262, -530]])[0] : [0, 40]; L.travel(mx, mz, 0, 0);
  }

  // ---------- Kenneth G. Dixon Career Development Center ----------
  // From street views: red-brown brick with ribbon windows and tan pilasters; at the corner toward Memory Mall a
  // four-storey glass curtain-wall prism whose roof edge curves up to the front; stacked horizontal sunshades
  // on the long face; a raised entry plaza with tan planter walls and steps.
  careerCenter(c) {
    const L = this._place('Career Development Center', /career development|dixon/i, [c[0], c[1], 0, 'fixed'], 80);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), r = loc(L.hit.ring);
    const brick = col('#8A4F3B'), tan = col('#D1BF9C'), glass = col('#3E5F78'), grey = col('#C4C7C8');
    const H = 15, fh = 3.75;
    const known = Math.abs(L.hit.cx - 281) < 15 && Math.abs(L.hit.cz + 619) < 15;
    const bump = known ? loc([[294.6, -615.4], [297.6, -614.1], [302.2, -624.0], [295.2, -627.4]]) : null;
    const body = known ? (clipHalf(r, -1, 0, -(295 - L.cx)) || r) : r;
    k.prism(body, 0, H, brick, { fh, style: 12 });
    k.prism(offsetRing(body, 0.15), H - 0.3, H + 0.5, tan); k.prism(offsetRing(body, -0.3), H + 0.5, H + 0.56, col('#E4E3DE'));
    L.solid(body, H + 0.5);
    let A = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; A += x1 * z2 - x2 * z1; } const sg = A > 0 ? 1 : -1;
    for (let i = 0; i < body.length; i++) {
      const [x1, z1] = body[i], [x2, z2] = body[(i + 1) % body.length], ln = Math.hypot(x2 - x1, z2 - z1); if (ln < 12) continue;
      const ex = (z2 - z1) / ln * sg, ez = -(x2 - x1) / ln * sg, n = Math.round(ln / 11);
      for (let j = 1; j < n; j++) { const t = j / n; k.geo(new THREE.BoxGeometry(1.6, H + 0.4, 0.6), tan, faceM(x1 + (x2 - x1) * t + ex * 0.3, (H + 0.4) / 2, z1 + (z2 - z1) * t + ez * 0.3, ex, ez)); }
      if (known && ln > 25 && ez * 1 + ex * 0.4 > 0.3) for (let f = 1; f < 4; f++) for (const dz2 of [0, 0.5]) k.geo(new THREE.BoxGeometry(ln - 6, 0.08, 1.4), grey, faceM((x1 + x2) / 2 + ex * 0.8, f * fh + 0.9 + dz2, (z1 + z2) / 2 + ez * 0.8, ex, ez));
    }
    if (bump) {
      k.prism(bump, 0, 19, glass, { fh: 4.2, style: 3 });
      const [bx, bz] = centroid(bump), Fb = frame(Math.atan2(-9.9, 4.6)), eb = extent(bump.map(([x, z]) => [x - bx, z - bz]), Fb);
      for (let i = 0; i < 4; i++) { const t = i / 4, y = 19 + 0.5 + t * 1.6; const [x, z] = Fb.uv(0, eb.v0 + (eb.v1 - eb.v0) * (t + 0.125)); k.geo(new THREE.BoxGeometry(eb.u1 - eb.u0 + 1.6, 0.35, (eb.v1 - eb.v0) / 4 + 0.3), grey, new THREE.Matrix4().makeRotationY(Fb.ry).setPosition(bx + x, y, bz + z)); }
      k.prism(bump, 19, 19.5, grey);
      L.solid(bump, 21);
      // raised entry plinth hugging the glass corner (part of the building footprint, clear of the sidewalks):
      // a low stone terrace with tan planter walls, two steps, and a dark flat canopy over the doors
      const plinth = offsetRing(bump, 3.0);
      k.prism(plinth, 0, 0.5, col('#D7D3CA')); k.prism(offsetRing(bump, 3.4), 0, 0.25, col('#CFCAC0'));
      for (let i = 0; i < bump.length; i++) {
        const [x1, z1] = plinth[i], [x2, z2] = plinth[(i + 1) % plinth.length], ln = Math.hypot(x2 - x1, z2 - z1); if (ln < 2) continue;
        const tx2 = (x2 - x1) / ln, tz2 = (z2 - z1) / ln, mx2 = (x1 + x2) / 2, mz2 = (z1 + z2) / 2, ins = pointInRing(mx2, mz2, body);
        if (ins) continue;
        for (const [a0, a1] of [[0.4, ln * 0.38], [ln * 0.62, ln - 0.4]]) { const cx3 = x1 + tx2 * (a0 + a1) / 2, cz3 = z1 + tz2 * (a0 + a1) / 2; k.geo(new THREE.BoxGeometry(a1 - a0, 0.9, 0.5), tan, new THREE.Matrix4().makeRotationY(Math.atan2(-tz2, tx2)).setPosition(cx3, 0.95, cz3)); }
      }
      { const de = edgeFacing(bump, 1, 0.4, 3); if (de) { k.geo(new THREE.BoxGeometry(Math.min(6, de.L), 0.3, 2.2), col('#2B3033'), faceM(de.mx + de.nx * 1.1, 3.4, de.mz + de.nz * 1.1, de.nx, de.nz)); k.geo(new THREE.PlaneGeometry(3, 2.6), col('#1F2A30'), faceM(de.mx + de.nx * 0.05, 1.8, de.mz + de.nz * 0.05, de.nx, de.nz)); } }
    }
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    const [cx2, cz2] = known ? loc([[315, -608]])[0] : [0, 40]; L.travel(cx2, cz2, 0, 0);
    this._loopLot();
  }

  // Parking behind the Career Center: the lot sits inside the Pictor Lane loop (aerial): asphalt, a long grass
  // island down the middle with a palm or two, a row of 90-degree stalls on each side of the island, parked cars.
  _loopLot() {
    const W = this.world, pts = [];
    for (const rd of roadsNamed(W, /^pictor lane$/i)) for (const [x, z] of rd.pts) if (x > 215 && x < 262 && z > -652 && z < -598) pts.push([x, z]);
    if (pts.length < 8) return;
    const [cx, cz] = centroid(pts); pts.sort((a, b) => Math.atan2(a[1] - cz, a[0] - cx) - Math.atan2(b[1] - cz, b[0] - cx));
    const ring = []; for (const p of pts) if (!ring.length || Math.hypot(p[0] - ring[ring.length - 1][0], p[1] - ring[ring.length - 1][1]) > 0.8) ring.push(p);
    const inner = offsetRing(ring, -4.0); if (!inner || ringArea(inner) < 150) return;
    const k = new Kit(), cars = [], stripe = col('#E6E6E0');
    this.group.add(decal(shapeOf(inner), '#4F5357', 0.04, 1));
    const r = inner.map(([x, z]) => [x - cx, z - cz]), F = frame(pcaAngle(r)), ex = extent(r, F), vm = (ex.v0 + ex.v1) / 2;
    const ins = (u, v) => { const [x, z] = F.uv(u, v); return pointInRing(x, z, r); };
    let u0 = 1e9, u1 = -1e9; for (let u = ex.u0; u <= ex.u1; u += 0.5) if (ins(u, vm - 1.4) && ins(u, vm + 1.4)) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); }
    if (u1 - u0 > 6) {
      const [ix, iz] = F.uv((u0 + u1) / 2 - 1, vm), isl = decal(new THREE.PlaneGeometry(u1 - u0 - 4, 2.6).rotateX(-Math.PI / 2), '#7FA65A', 0.06, 3);
      isl.position.x = ix + cx; isl.position.z = iz + cz; isl.rotation.y = F.ry; this.group.add(isl);
      k.geo(new THREE.BoxGeometry(u1 - u0 - 4, 0.15, 2.8), col('#CFCAC0'), new THREE.Matrix4().makeRotationY(F.ry).setPosition(ix + cx, 0.04, iz + cz));
      let seed = 23; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (const sd of [-1, 1]) for (let u = u0 + 1; u < u1 - 3; u += 2.7) {
        const v = vm + sd * (1.3 + 2.6); if (!ins(u, v + sd * 2.7) || !ins(u + 2.7, v + sd * 2.7)) continue;
        const [x, z] = F.uv(u, v); k.geo(new THREE.BoxGeometry(0.16, 0.05, 5.2), stripe, new THREE.Matrix4().makeRotationY(F.ry).setPosition(x + cx, 0.12, z + cz));
        if (R() < 0.55) { const [qx, qz] = F.uv(u + 1.35, v); cars.push([qx + cx, qz + cz, F.ry + Math.PI / 2 + (sd > 0 ? 0 : Math.PI), CAR_COLS[Math.floor(R() * CAR_COLS.length)]]); }
      }
      { const [x, z] = F.uv(u0 + 4, vm); this._treeLike = true; const palm = makePalm(), im = new THREE.InstancedMesh(palm, patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true })), 2), m = new THREE.Matrix4();
        [[x, z], F.uv(u1 - 6, vm)].forEach(([px, pz], i) => { m.makeRotationY(i * 2).setPosition(px + cx, 0, pz + cz); im.setMatrixAt(i, m); this.world.addSolid(circleRing(px + cx, pz + cz, 0.3, 6), 8, null, 0); }); im.castShadow = true; this.group.add(im); }
    }
    this.group.add(k.mesh(this.mat)); this._cars(cars);
  }

  // ---------- Boardwalk through the cypress swamp behind the Student Union ----------
  // Street views + photos: a wide raised deck of grey-brown composite planks, slatted wooden rails (four boards and
  // a broad cap) on both sides, black gooseneck lamps with dome shades, black metal benches against the rails,
  // threading through tall pines and cypress over a damp, ferny understory; it meets a brick patio with tables and
  // umbrellas at the back of the Union. OSM tags two runs as boardwalk; the other footways inside the mapped wood
  // around the Union are built the same way.
  boardwalks() {
    const W = this.world, X = W.data.X || {}, lines = [];
    const resample = (p, step = 1) => { const o = []; for (let i = 0; i + 1 < p.length; i++) { const [ax, az] = p[i], [bx, bz] = p[i + 1], l = Math.hypot(bx - ax, bz - az); for (let t = 0; t < l; t += step) o.push([ax + (bx - ax) * t / l, az + (bz - az) * t / l]); } if (p.length) o.push(p[p.length - 1]); return o; };
    for (const f of (X.bw || [])) { const p = []; for (let i = 0; i < f.length; i += 2) p.push([f[i], f[i + 1]]); if (Math.abs(p[0][0]) < 3000 && Math.abs(p[0][1]) < 3000) lines.push(resample(p)); }
    const un = W.data.B.find(b => b.n === 'Student Union'), ux = un ? un.p[0] / 10 : 1e9, uz = un ? un.p[1] / 10 : 1e9;
    const woods = W.areas.filter(a => (a.k === 'wood' || a.k === 'scrub') && a.ring.some(([x, z]) => Math.hypot(x - ux, z - uz) < 160) && ringArea(a.ring) < 40000);
    const inWood = (x, z) => woods.some(a => pointInRing(x, z, a.ring));
    const nearLine = (x, z, d) => lines.some(l => l.some(([qx, qz]) => Math.abs(qx - x) < d && Math.abs(qz - z) < d && Math.hypot(qx - x, qz - z) < d));
    if (woods.length) for (const rd of W.data.R) {
      if (rd.k !== 'walk') continue;
      const p = []; for (let i = 0; i < rd.p.length; i += 2) p.push([rd.p[i] / 10, rd.p[i + 1] / 10]);
      const sm = resample(p); let run = [];
      const flush = () => { if (run.length >= 8) lines.push(run); run = []; };
      for (const q of sm) { if (inWood(...q) && !nearLine(q[0], q[1], 3)) run.push(q); else flush(); } flush();
    }
    this._bwLines = lines;
    if (!lines.length) return;
    // ---- sunken swamp floor: everything inside the wood/scrub, clear of buildings, roads and ordinary paths, drops
    // about 1.7 m below the boardwalk, easing back up over ~6 m at the edges
    if (woods.length) {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const a of woods) for (const [x, z] of a.ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      // ponds touching the swamp (pond 4-B2 between the Union and Health Sciences I) sit at the swamp's low level,
      // with ~6 m grass banks sloping down to them
      const lakes = W.areas.filter(a => a.k === 'water' && a !== W.pond && ringArea(a.ring) < 20000 && (() => { const bb = bbox(a.ring); return bb.x1 > x0 - 30 && bb.x0 < x1 + 30 && bb.z1 > z0 - 30 && bb.z0 < z1 + 30; })() && a.ring.some(([x, z]) => woods.some(w => { const bb = bbox(w.ring); return x > bb.x0 - 25 && x < bb.x1 + 25 && z > bb.z0 - 25 && z < bb.z1 + 25; })));
      for (const a of lakes) for (const [x, z] of a.ring) { x0 = Math.min(x0, x - 10); z0 = Math.min(z0, z - 10); x1 = Math.max(x1, x + 10); z1 = Math.max(z1, z + 10); }
      const inLake = (x, z) => lakes.some(a => pointInRing(x, z, a.ring));
      const nearLake = (x, z, d) => lakes.some(a => a.ring.some((p, i) => { const q = a.ring[(i + 1) % a.ring.length]; return Math.abs(p[0] - x) < d + 30 && Math.abs(p[1] - z) < d + 30 && segDist(x, z, p[0], p[1], q[0], q[1]) < d; }));
      const cs = 2; x0 -= 4; z0 -= 4; const nx = Math.ceil((x1 - x0 + 8) / cs) + 1, nz = Math.ceil((z1 - z0 + 8) / cs) + 1;
      const plain = []; for (const rd of W.data.R) { if (rd.k !== 'walk') continue; const p = []; for (let i = 0; i < rd.p.length; i += 2) p.push([rd.p[i] / 10, rd.p[i + 1] / 10]); for (const q of resample(p, 2)) if (q[0] > x0 - 5 && q[0] < x1 + 5 && q[1] > z0 - 5 && q[1] < z1 + 5 && !nearLine(q[0], q[1], 2.5)) plain.push(q); }
      const ur2 = []; if (un) for (let i = 0; i < un.p.length; i += 2) ur2.push([un.p[i] / 10, un.p[i + 1] / 10]);
      const D = new Float32Array(nx * nz), WM = new Uint8Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + i * cs, z = z0 + j * cs;
        let ok = inWood(x, z) && !this._inBuilding(x, z, 6) && this._roadEdge(x, z) > 4;
        let lakeCell = false;
        if (lakes.length) { if (inLake(x, z)) { ok = true; lakeCell = true; } else if (!ok && nearLake(x, z, 6) && !this._inBuilding(x, z, 4) && this._roadEdge(x, z) > 3) ok = true; }
        if (ok && ur2.length) for (let e = 0; e < ur2.length && ok; e++) { const [ax, az] = ur2[e], [bx, bz] = ur2[(e + 1) % ur2.length]; if (segDist(x, z, ax, az, bx, bz) < 13) ok = false; }
        if (ok && !lakeCell) for (const [qx, qz] of plain) if (Math.abs(qx - x) < 3.5 && Math.abs(qz - z) < 3.5) { ok = false; break; }
        D[j * nx + i] = ok ? 1e6 : 0; WM[j * nx + i] = inWood(x, z) ? 1 : 0;
      }
      for (let pass = 0; pass < 2; pass++) for (let jj = 0; jj < nz; jj++) for (let ii = 0; ii < nx; ii++) {   // chamfer distance (cells)
        const i = pass ? nx - 1 - ii : ii, j = pass ? nz - 1 - jj : jj, d = pass ? -1 : 1; let v = D[j * nx + i]; if (!v) continue;
        if (i - d >= 0 && i - d < nx) v = Math.min(v, D[j * nx + i - d] + 1); if (j - d >= 0 && j - d < nz) v = Math.min(v, D[(j - d) * nx + i] + 1);
        if (i - d >= 0 && i - d < nx && j - d >= 0 && j - d < nz) v = Math.min(v, D[(j - d) * nx + i - d] + 1.414); if (i + d >= 0 && i + d < nx && j - d >= 0 && j - d < nz) v = Math.min(v, D[(j - d) * nx + i + d] + 1.414);
        D[j * nx + i] = v;
      }
      const Hh = new Float32Array(nx * nz); for (let q = 0; q < D.length; q++) { const t = Math.min(1, D[q] * cs / 6); Hh[q] = -1.7 * t * t * (3 - 2 * t); }
      W.setSwamp({ x0, z0, cs, nx, nz, h: Hh, w: WM });
    }
    const k = new Kit(), wood = col('#7E6A57'), plank = [col('#8B7763'), col('#857160')], blk = col('#1E2022'), hw = 1.75;
    const others = (li) => (x, z, d) => lines.some((l, j) => j !== li && l.some(([qx, qz]) => Math.abs(qx - x) < d && Math.abs(qz - z) < d && Math.hypot(qx - x, qz - z) < d));
    const endJoined = (li, pt) => others(li)(pt[0], pt[1], hw + 1.5);
    // ---- Union back: one continuous wooden deck between the back wall and the swamp (street views). Built before
    // the boardwalks so they can stop at its edge and its fence can run unbroken except where a boardwalk leaves.
    const DY = 0.12, deckQ = [], ur = [], edges = [];
    let sgU = 1, between = () => true, J1 = null, J2 = null, eastOf = null, JD = 0;
    // west of the medallion tower the boardwalk runs on its own beside a blank brick wall (no deck)
    const westBridge = (x, z) => eastOf !== null && eastOf(x, z) < -8;
    if (un) {
      for (let i = 0; i < un.p.length; i += 2) ur.push([un.p[i] / 10, un.p[i + 1] / 10]);
      let A2 = 0; for (let i = 0; i < ur.length; i++) { const [x1, z1] = ur[i], [x2, z2] = ur[(i + 1) % ur.length]; A2 += x1 * z2 - x2 * z1; } sgU = A2 > 0 ? 1 : -1;
      const all = lines.flat();
      for (let i = 0; i < ur.length; i++) {
        const [x1, z1] = ur[i], [x2, z2] = ur[(i + 1) % ur.length], l = Math.hypot(x2 - x1, z2 - z1); if (l < 2.5) continue;
        const tx = (x2 - x1) / l, tz = (z2 - z1) / l, nx = tz * sgU, nz = -tx * sgU, mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        let best = null, bd = 1e9; for (const q of all) { const d = Math.hypot(q[0] - mx, q[1] - mz); if (d < bd) { bd = d; best = q; } }
        if (!best || bd > 40 || ((best[0] - mx) * nx + (best[1] - mz) * nz) / bd < 0.3) continue;
        if (this._inBuilding(mx + nx * 6, mz + nz * 6)) continue;
        const e = { i, x1, z1, l, tx, tz, nx, nz, ry: Math.atan2(-tz, tx) }; e.at = (t, o) => [x1 + tx * t + nx * o, z1 + tz * t + nz * o];
        // deck depth at each metre: out to where the swamp starts dropping
        const ts = []; for (let t = 0; t < l; t += 1) ts.push(t); ts.push(l);
        const raw = ts.map(t => { let o = 0.5; while (o < 26 && W.swampH(...e.at(t, o)) > -0.12) o += 0.5; return o; });
        e.ts = ts; const mn = raw.map((o, k2) => Math.min(...[raw[k2 - 1], o, raw[k2 + 1]].filter(v => v !== undefined)));
        e.o = raw.map((o, k2) => { if (o >= 26) return null; let sm = 0, c = 0; for (let j = k2 - 3; j <= k2 + 3; j++) if (mn[j] !== undefined && mn[j] < 26) { sm += mn[j]; c++; } return Math.max(2, sm / c - 0.3); });
        // bridge short stretches where the swamp is out of reach (path junctions) by interpolating the deck edge
        for (let k2 = 0; k2 < e.o.length; k2++) if (e.o[k2] === null) {
          let a2 = k2 - 1; while (a2 >= 0 && e.o[a2] === null) a2--; let b2 = k2 + 1; while (b2 < e.o.length && e.o[b2] === null) b2++;
          const va = a2 >= 0 ? e.o[a2] : null, vb = b2 < e.o.length ? e.o[b2] : null;
          if (va !== null && vb !== null && b2 - a2 <= 14) e.o[k2] = va + (vb - va) * (k2 - a2) / (b2 - a2);
          else if ((va !== null && k2 - a2 <= 6) || (vb !== null && b2 - k2 <= 6)) e.o[k2] = va !== null && k2 - a2 <= 6 ? va : vb;
        }
        edges.push(e);
      }
      const nearUnion = all.filter(([x, z]) => ur.some((p0, i) => { const p1 = ur[(i + 1) % ur.length]; return segDist(x, z, p0[0], p0[1], p1[0], p1[1]) < 16; }));
      const groups = []; for (const q of nearUnion) { const g = groups.find(g => Math.hypot(g[0] - q[0], g[1] - q[1]) < 10); if (g) { g[2]++; g[0] += (q[0] - g[0]) / g[2]; g[1] += (q[1] - g[1]) / g[2]; } else groups.push([q[0], q[1], 1]); }
      let jd = 0, bs2 = -1; for (const a of groups) for (const b of groups) { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d > 30 && a[2] + b[2] > bs2) { bs2 = a[2] + b[2]; jd = d; J1 = a; J2 = b; } }
      if (J1 && jd >= 10) { const wJ = J1[0] < J2[0] ? J1 : J2, eJ = wJ === J1 ? J2 : J1; eastOf = (x, z) => ((x - wJ[0]) * (eJ[0] - wJ[0]) + (z - wJ[1]) * (eJ[1] - wJ[1])) / jd; JD = jd; }
      if (J1 && jd >= 10) between = (x, z, m = 3.5) => { const dx = J2[0] - J1[0], dz = J2[1] - J1[1], t = ((x - J1[0]) * dx + (z - J1[1]) * dz) / (jd * jd); return t > m / jd && t < 1 - m / jd; };
      for (const e of edges) {
        e.fence = []; let ch = null;
        for (let k2 = 0; k2 < e.ts.length; k2++) {
          const o = e.o[k2]; if (o === null || westBridge(...e.at(e.ts[k2], 3))) { ch = null; continue; }
          if (!ch) { ch = []; e.fence.push(ch); } ch.push(e.at(e.ts[k2], o));
          if (k2 > 0 && e.o[k2 - 1] !== null) deckQ.push([e.at(e.ts[k2 - 1], -0.05), e.at(e.ts[k2], -0.05), e.at(e.ts[k2], o + 0.35), e.at(e.ts[k2 - 1], e.o[k2 - 1] + 0.35)]);
        }
      }
      // fill the corners between neighbouring edges
      const fenced = edges.filter(e => e.fence.length);
      for (let q = 0; q < fenced.length; q++) {
        const ea = fenced[q], eb = fenced[(q + 1) % fenced.length]; if (ea === eb) continue;
        const la = ea.fence[ea.fence.length - 1], fb = eb.fence[0]; if (!la || !fb) continue;
        const pa = la[la.length - 1], pb = fb[0], gap = (eb.i - ea.i + ur.length) % ur.length;
        if (gap < 1 || gap > 4 || Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > 26) continue;
        const poly = [pa]; for (let j = 1; j <= gap; j++) poly.push(ur[(ea.i + j) % ur.length]); poly.push(pb);
        deckQ.push(poly); ea.join = [pa, pb]; ea.joinIx = deckQ.length - 1;
      }
    }
    const deckBB = deckQ.map(r2 => bbox(r2));
    const inDeck = (x, z) => deckQ.some((r2, j) => { const bb = deckBB[j]; return x > bb.x0 - 0.05 && x < bb.x1 + 0.05 && z > bb.z0 - 0.05 && z < bb.z1 + 0.05 && pointInRing(x, z, r2); });
    W.noPath = inDeck;
    lines.forEach((L, li) => {
      const n = L.length, H = 0.55, j0 = endJoined(li, L[0]), j1 = endJoined(li, L[n - 1]), oth = others(li);
      const inD = L.map(([x, z]) => inDeck(x, z)); let s0 = inD.indexOf(false), s1 = inD.lastIndexOf(false); if (s0 < 0) return;
      const yAt = (i) => Math.min(H, j0 && !inD[0] ? H : DY + Math.max(0, i - s0) * 0.12, j1 && !inD[n - 1] ? H : DY + Math.max(0, s1 - i) * 0.12);
      let lampAcc = 6, benchAcc = 14, side = 1;
      for (let i = 0; i + 1 < n; i++) {
        const [ax, az] = L[i], [bx, bz] = L[i + 1], l = Math.hypot(bx - ax, bz - az); if (l < 0.05) continue;
        const tx = (bx - ax) / l, tz = (bz - az) / l, nx = -tz, nz = tx, ry = Math.atan2(-tz, tx), ya = yAt(i), yb = yAt(i + 1), y = (ya + yb) / 2, mx = (ax + bx) / 2, mz = (az + bz) / 2;
        if (inD[i] && inD[i + 1]) continue;
        k.geo(new THREE.BoxGeometry(l + 0.04, 0.18, hw * 2), plank[i % 2], new THREE.Matrix4().makeRotationY(ry).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(yb - ya, l))).setPosition(mx, y - 0.09, mz));
        W.addDeck(ax, az, bx, bz, hw, ya, yb);
        for (const sd of [-1, 1]) { const px = mx + nx * sd * (hw - 0.3), pz = mz + nz * sd * (hw - 0.3), fl = Math.min(0, W.swampH(px, pz)) - 0.1; if (y - fl > 0.25) k.box(0.18, y - fl, 0.18, px, fl, pz, col('#5E5042'), null, ry); }
        { const fl = Math.min(0, W.swampH(mx, mz)); if (fl < -0.3) k.geo(new THREE.BoxGeometry(l + 0.04, Math.max(0.1, y - 0.18 - fl), 0.12), col('#4E4236'), new THREE.Matrix4().makeRotationY(ry).setPosition(mx, (y - 0.18 + fl) / 2, mz)); }
        for (const sd of [-1, 1]) {
          const rx = mx + nx * sd * (hw + 0.05), rz = mz + nz * sd * (hw + 0.05);
          if (oth(rx, rz, hw + 0.4) || inDeck(rx, rz)) continue;
          if (westBridge(rx, rz) && ur.length) { const dU = (qx, qz) => { let d = 1e9; for (let j = 0; j < ur.length; j++) { const [x1, z1] = ur[j], [x2, z2] = ur[(j + 1) % ur.length]; d = Math.min(d, segDist(qx, qz, x1, z1, x2, z2)); } return d; };
            const dr = dU(rx, rz); if (dr < 16 && dr < dU(mx, mz)) { k.geo(new THREE.BoxGeometry(l + 0.06, 0.85, 0.5), col('#BDB9B0'), new THREE.Matrix4().makeRotationY(ry).setPosition(rx, y + 0.42 - 0.1, rz)); k.geo(new THREE.BoxGeometry(l + 0.06, 0.1, 0.6), col('#CFCBC2'), new THREE.Matrix4().makeRotationY(ry).setPosition(rx, y + 0.82, rz));
              W.addSolid([[rx, rz], [rx + tx * l, rz + tz * l], [rx + tx * l + nx * sd * 0.3, rz + tz * l + nz * sd * 0.3], [rx + nx * sd * 0.3, rz + nz * sd * 0.3]].map(([qx, qz]) => [qx - tx * l / 2, qz - tz * l / 2]), y + 0.9, null, 0); continue; } }
          for (const h of [0.22, 0.45, 0.68, 0.91]) k.geo(new THREE.BoxGeometry(l + 0.04, 0.13, 0.05), wood, new THREE.Matrix4().makeRotationY(ry).setPosition(rx, y + h, rz));
          k.geo(new THREE.BoxGeometry(l + 0.04, 0.06, 0.3), wood, new THREE.Matrix4().makeRotationY(ry).setPosition(rx - nx * sd * 0.1, y + 1.06, rz - nz * sd * 0.1));
          if (i % 2 === 0) k.box(0.14, 1.06, 0.14, rx, y, rz, col('#6E5C4B'), null, ry);
          W.addSolid([[rx, rz], [rx + tx * l, rz + tz * l], [rx + tx * l + nx * sd * 0.2, rz + tz * l + nz * sd * 0.2], [rx + nx * sd * 0.2, rz + nz * sd * 0.2]].map(([qx, qz]) => [qx - tx * l / 2, qz - tz * l / 2]), y + 1.1, null, 0);
        }
        lampAcc += l; benchAcc += l;
        if (lampAcc > 18) { lampAcc = 0; side = -side; const px = mx + nx * side * (hw + 0.35), pz = mz + nz * side * (hw + 0.35);
          if (!oth(px, pz, hw + 0.6)) { k.cyl(0.07, 0.09, 4.6, px, 0, pz, blk, 6); k.geo(new THREE.TorusGeometry(0.45, 0.05, 4, 10, Math.PI), blk, new THREE.Matrix4().makeTranslation(px - nx * side * 0.45, 4.6, pz - nz * side * 0.45).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(nx * side, nz * side) + Math.PI / 2)));
            k.geo(new THREE.CylinderGeometry(0.12, 0.42, 0.3, 12, 1, true), blk, new THREE.Matrix4().makeTranslation(px - nx * side * 0.9, 4.35, pz - nz * side * 0.9)); k.geo(new THREE.CircleGeometry(0.12, 8).rotateX(Math.PI / 2), col('#FFF2D0'), new THREE.Matrix4().makeTranslation(px - nx * side * 0.9, 4.2, pz - nz * side * 0.9)); } }
        if (benchAcc > 26 && l > 0.5) { benchAcc = 0; const bx2 = mx - nx * side * (hw - 0.45), bz2 = mz - nz * side * (hw - 0.45);
          k.geo(new THREE.BoxGeometry(1.9, 0.08, 0.5), blk, new THREE.Matrix4().makeRotationY(ry).setPosition(bx2, y + 0.45, bz2)); k.geo(new THREE.BoxGeometry(1.9, 0.5, 0.06), blk, new THREE.Matrix4().makeRotationY(ry).setPosition(bx2 - nx * side * 0.25, y + 0.72, bz2 - nz * side * 0.25));
          for (const s2 of [-0.8, 0.8]) k.box(0.06, 0.45, 0.45, bx2 + tx * s2, y, bz2 + tz * s2, blk, null, ry); }
      }
    });
    // ---- deck surface, fence, raised brick dining terrace, entrances, west dining area
    if (un && edges.length) {
      const deckCol = col('#8E7B67'), brick2 = col('#A0705C'), conc = col('#C9C6BE'), cream = col('#E2D6BE');
      for (const r2 of deckQ) k.prism(r2, -0.05, DY, deckCol);
      for (const r2 of deckQ) { const [cx, cz] = centroid(r2); for (let j = 0; j < r2.length; j++) { const [x1, z1] = r2[j], [x2, z2] = r2[(j + 1) % r2.length]; W.addDeck((x1 + cx) / 2, (z1 + cz) / 2, (x2 + cx) / 2, (z2 + cz) / 2, Math.max(0.6, Math.hypot(x2 - x1, z2 - z1) / 2), DY, DY); } W.addDeck(cx, cz, cx + 0.01, cz, 0.8, DY, DY); }
      const rail = (p, q) => {   // slatted fence p->q, open where a boardwalk leaves the deck
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.05) return;
        const n = Math.max(1, Math.ceil(len)), tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, ry = Math.atan2(-tz, tx);
        for (let j = 0; j < n; j++) {
          const a0 = j * len / n, a1 = (j + 1) * len / n, mx = p[0] + tx * (a0 + a1) / 2, mz = p[1] + tz * (a0 + a1) / 2, sl = a1 - a0 + 0.04;
          if (nearLine(mx, mz, hw + 0.05)) continue;
          for (const h of [0.22, 0.45, 0.68, 0.91]) k.geo(new THREE.BoxGeometry(sl, 0.13, 0.05), wood, new THREE.Matrix4().makeRotationY(ry).setPosition(mx, DY + h, mz));
          k.geo(new THREE.BoxGeometry(sl, 0.06, 0.3), wood, new THREE.Matrix4().makeRotationY(ry).setPosition(mx, DY + 1.06, mz));
          k.box(0.14, 1.06 + DY + 0.4, 0.14, p[0] + tx * a0, -0.4, p[1] + tz * a0, col('#6E5C4B'), null, ry);
          W.addSolid([[mx - tx * sl / 2 - tz * 0.12, mz - tz * sl / 2 + tx * 0.12], [mx + tx * sl / 2 - tz * 0.12, mz + tz * sl / 2 + tx * 0.12], [mx + tx * sl / 2 + tz * 0.12, mz + tz * sl / 2 - tx * 0.12], [mx - tx * sl / 2 + tz * 0.12, mz - tz * sl / 2 - tx * 0.12]], DY + 1.1, null, 0);
        }
      };
      for (const e of edges) { let prev = null; for (let t = 0; t <= e.l; t += 0.25) { const wb = westBridge(...e.at(t, 3)); if (prev !== null && wb !== prev) { const k2 = Math.max(0, Math.min(e.o.length - 1, Math.round(t))), o = e.o[k2]; if (o !== null) rail(e.at(t, 0.25), e.at(t, o)); } prev = wb; } }
      // one smooth fence along the whole swamp edge: gather every edge's fence points, order them along the back of
      // the building, drop backtracking points, smooth, and widen the deck to meet it so no jogs or gaps remain
      if (eastOf) {
        const pts = []; for (const e of edges) for (const ch of e.fence) for (const p of ch) pts.push([p[0], p[1], eastOf(p[0], p[1])]);
        pts.sort((p, q) => p[2] - q[2]);
        const runs = []; let cur = [];
        for (const p of pts) { const lp = cur[cur.length - 1]; if (lp && (Math.hypot(p[0] - lp[0], p[1] - lp[1]) > 7)) { runs.push(cur); cur = []; } if (!lp || p[2] - lp[2] > 0.35) cur.push(p); }
        if (cur.length) runs.push(cur);
        for (const run of runs) {
          if (run.length < 2) continue;
          let sm = run.map(p => [p[0], p[1]]);
          for (let pass = 0; pass < 3; pass++) sm = sm.map((p, i) => { if (i === 0 || i === sm.length - 1) return p; const a2 = sm[i - 1], b2 = sm[i + 1]; return [(a2[0] + 2 * p[0] + b2[0]) / 4, (a2[1] + 2 * p[1] + b2[1]) / 4]; });
          for (let j = 0; j + 1 < sm.length; j++) {
            rail(sm[j], sm[j + 1]);
            // deck strip from the smoothed fence back toward the building so the floor always reaches the fence
            const p0 = sm[j], p1 = sm[j + 1], q0 = run[j], q1 = run[j + 1], len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
            let nx = -(p1[1] - p0[1]) / len, nz = (p1[0] - p0[0]) / len; const [cx2, cz2] = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
            if (!this._inBuilding(cx2 + nx * 6, cz2 + nz * 6) && this._inBuilding(cx2 - nx * 6, cz2 - nz * 6)) { nx = -nx; nz = -nz; }
            const dIn = 3.5, r2 = [[p0[0] + (nx * 0) - nx * -0.2, p0[1] + nz * 0.2], [p1[0] + nx * 0.2, p1[1] + nz * 0.2], [p1[0] + nx * dIn, p1[1] + nz * dIn], [p0[0] + nx * dIn, p0[1] + nz * dIn]];
            const inward = this._inBuilding(cx2 + nx * 30, cz2 + nz * 30) || ur.some(() => false);
            const strip = inward ? r2 : [[p0[0] - nx * 0.2, p0[1] - nz * 0.2], [p1[0] - nx * 0.2, p1[1] - nz * 0.2], [p1[0] - nx * dIn, p1[1] - nz * dIn], [p0[0] - nx * dIn, p0[1] - nz * dIn]];
            k.prism(strip, -0.05, DY - 0.005, deckCol);
            const [sx2, sz2] = centroid(strip); W.addDeck(sx2, sz2, sx2 + 0.01, sz2, 1.9, DY, DY);
          }
        }
      }
      // terrace: brick, 0.75 m up, behind a concrete retaining wall, only between the two main boardwalk arrivals
      const TY = 0.75, TD = 8.6, terr = [];
      for (const e of edges) { let ta = e.l, tb = 0; for (let t = 0; t <= e.l; t += 0.5) if (between(...e.at(t, 4.3), 0.5)) { ta = Math.min(ta, t); tb = Math.max(tb, t); } if (tb - ta >= 3) terr.push({ e, ta, tb }); }
      if (terr.length) {
        let W0 = null, E0 = null;
        for (const T of terr) for (const [t, sgn] of [[T.ta, 1], [T.tb, -1]]) { const [x] = T.e.at(t, 4.3); if (!W0 || x < W0.x) W0 = { T, t, sgn, x }; if (!E0 || x > E0.x) E0 = { T, t, sgn, x }; }
        let stair;
        { const cand = terr.filter(T => T.tb - T.ta >= 8.5).map(T => { const ea = eastOf(...T.e.at(T.ta, 4)), eb = eastOf(...T.e.at(T.tb, 4)); return { T, east: Math.max(ea, eb), sg: eb > ea ? -1 : 1 }; }).sort((p, q) => q.east - p.east);
          const C = cand[0] || { T: E0.T, sg: E0.sgn };
          const len = C.T.tb - C.T.ta, c = len < 16 ? (C.T.ta + C.T.tb) / 2 : (C.sg < 0 ? C.T.tb : C.T.ta) + C.sg * 6.5, hw2 = Math.min(4.5, (len - 0.8) / 2); stair = { T: C.T, t0: c - hw2, t1: c + hw2 }; }
        const wallSeg = (p, q, top = TY + 0.3) => { const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.05) return; const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len;
          k.geo(new THREE.BoxGeometry(len + 0.4, top, 0.4), conc, new THREE.Matrix4().makeRotationY(Math.atan2(-tz, tx)).setPosition((p[0] + q[0]) / 2, top / 2, (p[1] + q[1]) / 2));
          W.addSolid([[p[0] - tz * 0.2, p[1] + tx * 0.2], [q[0] - tz * 0.2, q[1] + tx * 0.2], [q[0] + tz * 0.2, q[1] - tx * 0.2], [p[0] + tz * 0.2, p[1] - tx * 0.2]], top, null, 0); };
        terr.forEach((T, q) => {
          const { e, ta, tb } = T, ring = [e.at(ta, -0.05), e.at(tb, -0.05), e.at(tb, TD), e.at(ta, TD)];
          k.prism(ring, 0, TY, brick2);
          for (let t = ta; t < tb; t += 1) { const t2 = Math.min(tb, t + 1); W.addDeck(...e.at((t + t2) / 2, 0.2), ...e.at((t + t2) / 2, TD - 0.2), 0.6, TY, TY); }
          const segs = T === stair.T ? [[ta, Math.max(ta, stair.t0)], [Math.min(tb, stair.t1), tb]] : [[ta, tb]];

          const nx2 = null;
          if (nx2 && Math.abs(tb - e.l) < 0.6 && nx2.ta < 0.6) { const pa = e.at(tb, TD + 0.2), pb = nx2.e.at(nx2.ta, TD + 0.2), poly = [e.at(tb, TD), ur[(e.i + 1) % ur.length], nx2.e.at(nx2.ta, TD)]; k.prism(poly, 0, TY, brick2); W.addDeck(...centroid(poly), ...centroid(poly), 3.5, TY, TY); wallSeg(pa, pb); T.joinedEnd = true; nx2.joinedStart = true; }
        });
        // one continuous retaining wall: each segment's outer line, mitred to its neighbours (works for inside and
        // outside corners), broken only by the stairs; brick fills the corners
        { const ord = terr.slice().sort((p, q) => eastOf(...p.e.at((p.ta + p.tb) / 2, 4)) - eastOf(...q.e.at((q.ta + q.tb) / 2, 4)));
          const info = ord.map(T => { const ea = eastOf(...T.e.at(T.ta, 4)), eb = eastOf(...T.e.at(T.tb, 4)); return { T, s: ea < eb ? T.ta : T.tb, f: ea < eb ? T.tb : T.ta }; });
          const isect = (p1, d1, p2, d2) => { const den = d1[0] * d2[1] - d1[1] * d2[0]; if (Math.abs(den) < 0.05) return null; const u = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den; return [p1[0] + d1[0] * u, p1[1] + d1[1] * u]; };
          const miter = (A, B, o) => { const pa = A.T.e.at(A.f, o), pb = B.T.e.at(B.s, o), X = isect(pa, [A.T.e.tx, A.T.e.tz], pb, [B.T.e.tx, B.T.e.tz]); return X && Math.hypot(X[0] - pa[0], X[1] - pa[1]) < 10 && Math.hypot(X[0] - pb[0], X[1] - pb[1]) < 10 ? X : [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]; };
          const OW = TD + 0.2, verts = [info[0].T.e.at(info[0].s, OW)];
          for (let q = 0; q < info.length; q++) {
            const I = info[q], e = I.T.e, endP = q + 1 < info.length ? miter(I, info[q + 1], OW) : e.at(I.f, OW), startP = verts[verts.length - 1];
            if (I.T === stair.T) {   // split around the stair gap
              const g0 = e.at(I.s < I.f ? stair.t0 : stair.t1, OW), g1 = e.at(I.s < I.f ? stair.t1 : stair.t0, OW); wallSeg(startP, g0); wallSeg(g1, endP);
            } else wallSeg(startP, endP);
            verts.push(endP);
            if (q + 1 < info.length) {
              const J = info[q + 1], X = miter(I, J, TD), wa = e.at(I.f, -0.05), wb = J.T.e.at(J.s, -0.05);
              const cr = ur.filter(([x, z]) => Math.hypot(x - (wa[0] + wb[0]) / 2, z - (wa[1] + wb[1]) / 2) < Math.hypot(wa[0] - wb[0], wa[1] - wb[1]) / 2 + 3);
              const poly = [wa, ...cr, wb, J.T.e.at(J.s, TD), X, e.at(I.f, TD)]; k.prism(poly, 0, TY, brick2);
              W.addDeck(X[0], X[1], (wa[0] + wb[0]) / 2, (wa[1] + wb[1]) / 2, 2.5, TY, TY);
            }
          }
          const F = info[0], Lst = info[info.length - 1];
          wallSeg(F.T.e.at(F.s, 0.2), F.T.e.at(F.s, OW)); wallSeg(Lst.T.e.at(Lst.f, 0.2), Lst.T.e.at(Lst.f, OW)); }
        // stairs up from the deck, wide, with steel rails
        { const e = stair.T.e, ry = e.ry, c = (stair.t0 + stair.t1) / 2, wdt = stair.t1 - stair.t0;
          for (let sN = 0; sN < 4; sN++) { const o = TD + 0.2 + 1.6 - sN * 0.4, h = DY + (TY - DY) * (sN + 1) / 4; const [x, z] = e.at(c, o); k.geo(new THREE.BoxGeometry(wdt, h, 0.4 + sN * 0.0), col('#D6D2CA'), new THREE.Matrix4().makeRotationY(ry).setPosition(x, h / 2, z)); }
          for (let t = stair.t0 + 0.3; t <= stair.t1; t += 1.2) W.addDeck(...e.at(t, TD + 2.0), ...e.at(t, TD), 0.65, DY, TY);
          for (let t = stair.t0 + 0.6; t < stair.t1; t += 1.6) { for (const o of [TD + 0.4, TD + 1.9]) { const [x, z] = e.at(t, o); k.cyl(0.03, 0.03, 0.95, x, o > TD + 1 ? DY : TY, z, col('#C9CCCE'), 6); } const [ax2, az2] = e.at(t, TD + 0.4), [bx2, bz2] = e.at(t, TD + 1.9); k.geo(new THREE.BoxGeometry(0.05, 0.05, 1.6), col('#C9CCCE'), new THREE.Matrix4().lookAt(new THREE.Vector3(ax2, TY + 0.95, az2), new THREE.Vector3(bx2, DY + 0.95, bz2), new THREE.Vector3(0, 1, 0)).setPosition((ax2 + bx2) / 2, (TY + DY) / 2 + 0.95, (az2 + bz2) / 2)); }
          // main back entrance: tall white frame, two storeys of glass over double doors
          const [mx, mz] = e.at(c, 0.6);
          k.geo(new THREE.BoxGeometry(7.6, 11, 1.2), col('#EEEDEA'), new THREE.Matrix4().makeRotationY(ry).setPosition(mx, 5.5, mz));
          const [gx, gz] = e.at(c, 1.22); k.geo(new THREE.BoxGeometry(5.6, 9, 0.06), col('#2A3640'), new THREE.Matrix4().makeRotationY(ry).setPosition(gx, 5.2, gz));
          for (const y of [3.6, 6.6]) { const [hx, hz] = e.at(c, 1.26); k.geo(new THREE.BoxGeometry(5.6, 0.2, 0.06), col('#F4F4F2'), new THREE.Matrix4().makeRotationY(ry).setPosition(hx, y, hz)); }
          for (let v = -2.1; v <= 2.1; v += 1.4) { const [vx, vz] = e.at(c + v, 1.26); k.geo(new THREE.BoxGeometry(0.1, 9, 0.06), col('#F4F4F2'), new THREE.Matrix4().makeRotationY(ry).setPosition(vx, 5.2, vz)); }
          W.addSolid([e.at(c - 3.8, 0), e.at(c + 3.8, 0), e.at(c + 3.8, 1.2), e.at(c - 3.8, 1.2)], 11, null, 0);
          stair.c = c;
        }
        // three cream-stone entrances along the terrace and the medallion tower with its arched door at the east end
        const doors = [];
        { const tot = terr.reduce((s3, T) => s3 + (T.tb - T.ta), 0);
          for (const f of [0.2, 0.35, 0.6, 0.85]) { let d = f * tot; for (const T of terr) { const L2 = T.tb - T.ta; if (d <= L2) { const t = T.ta + d; if (!(T === stair.T && t > stair.t0 - 4 && t < stair.t1 + 4)) doors.push({ e: T.e, t }); break; } d -= L2; } } }
        { const se = stair.T.e, [sx, sz] = se.at(stair.c, 0); for (let j = doors.length - 1; j >= 0; j--) if (Math.hypot(...doors[j].e.at(doors[j].t, 0).map((v, i) => v - [sx, sz][i])) < 20) doors.splice(j, 1); }
        for (const { e, t } of doors) {
          const ry = e.ry, [sx2, sz2] = e.at(t, 0.35); k.geo(new THREE.BoxGeometry(6.4, 4.6, 0.7), cream, new THREE.Matrix4().makeRotationY(ry).setPosition(sx2, TY + 2.3, sz2));
          const [dx2, dz2] = e.at(t, 0.72); k.geo(new THREE.BoxGeometry(4.2, 2.9, 0.06), col('#22303A'), new THREE.Matrix4().makeRotationY(ry).setPosition(dx2, TY + 1.45, dz2));
          for (const v of [-1.05, 0, 1.05]) { const [vx, vz] = e.at(t + v, 0.76); k.geo(new THREE.BoxGeometry(0.08, 2.9, 0.05), col('#ECEBE7'), new THREE.Matrix4().makeRotationY(ry).setPosition(vx, TY + 1.45, vz)); }
          const [cx3, cz3] = e.at(t, 1.4); k.geo(new THREE.BoxGeometry(7, 0.35, 2.2), col('#EEEDEA'), new THREE.Matrix4().makeRotationY(ry).setPosition(cx3, TY + 3.6, cz3));
          W.addSolid([e.at(t - 3.2, 0), e.at(t + 3.2, 0), e.at(t + 3.2, 0.7), e.at(t - 3.2, 0.7)], 5, null, 0);
        }
        { const T = W0.T, e = T.e, tt = Math.max(3.5, Math.min(e.l - 3.5, W0.t - W0.sgn * 3.6)), ry = e.ry, brickT = col('#9A5644');
          const [x, z] = e.at(tt, 0.6); k.geo(new THREE.BoxGeometry(7, 14, 1.2), brickT, new THREE.Matrix4().makeRotationY(ry).setPosition(x, 7, z), { fh: 3.5, style: 10, base: 0, top: 14 });
          const [fx, fz] = e.at(tt, 1.22); k.geo(new THREE.BoxGeometry(4.6, 4.6, 0.08), col('#D9C9A8'), new THREE.Matrix4().makeRotationY(ry).setPosition(fx, 9.6, fz));
          const [gx, gz] = e.at(tt, 1.27); k.geo(new THREE.BoxGeometry(3.6, 3.6, 0.06), col('#24303A'), new THREE.Matrix4().makeRotationY(ry).setPosition(gx, 9.6, gz));
          const M = (o, y) => { const [px, pz] = e.at(tt, o); return faceM(px, y, pz, e.nx, e.nz); };
          k.geo(new THREE.CircleGeometry(1.5, 28), col('#5FA8A0'), M(1.32, 9.6)); k.geo(new THREE.TorusGeometry(1.5, 0.12, 6, 28), col('#B23A30'), M(1.34, 9.6));
          k.geo(new THREE.CircleGeometry(0.55, 16), col('#E6F0EC'), M(1.36, 9.9));
          k.geo(new THREE.PlaneGeometry(4.4, 2.6), col('#1E2830'), M(1.24, 1.3 + DY)); k.geo(new THREE.CircleGeometry(2.2, 16, 0, Math.PI), col('#1E2830'), M(1.24, 2.6 + DY));
          k.geo(new THREE.TorusGeometry(2.45, 0.25, 4, 16, Math.PI), col('#D9C9A8'), M(1.3, 2.6 + DY));
          W.addSolid([e.at(tt - 3.5, 0), e.at(tt + 3.5, 0), e.at(tt + 3.5, 1.2), e.at(tt - 3.5, 1.2)], 14, null, 0); }
        // blank brick wall (no windows) where the west boardwalk runs along the building toward the bike area
        for (const e of edges) for (let t = 0; t < e.l; t += 1) {
          const t2 = Math.min(e.l, t + 1); if (!westBridge(...e.at(t + 0.5, 3)) || !nearLine(...e.at(t + 0.5, 6), 9)) continue;
          const [x, z] = e.at((t + t2) / 2, 0.12); k.geo(new THREE.BoxGeometry(t2 - t + 0.05, 12.4, 0.2), col('#8E4E3C'), new THREE.Matrix4().makeRotationY(e.ry).setPosition(x, 6.2, z), { fh: 3.1, style: 10, base: 0, top: 12.4 });
          for (const y of [9.2, 9.8, 10.4]) k.geo(new THREE.BoxGeometry(t2 - t + 0.05, 0.12, 0.26), col('#7A4234'), new THREE.Matrix4().makeRotationY(e.ry).setPosition(x, y, z));
        }
        // tables, chairs and white umbrellas on the brick, clear of doors and stairs
        let n = 0;
        for (const T of terr) for (let t = T.ta + 1.8; t < T.tb - 1.4; t += 3.2) for (const o of [2.8, 6.3]) {
          const e = T.e; if (T === stair.T && t > stair.t0 - 1.5 && t < stair.t1 + 1.5) continue;
          { const se = stair.T.e, E1 = se.at(stair.c, 0), S1 = se.at(stair.c, TD + 2), q2 = T.e.at(t, o); if (segDist(q2[0], q2[1], E1[0], E1[1], S1[0], S1[1]) < 6.5) continue; }
          if (doors.some(d => d.e === e && Math.abs(d.t - t) < 3.2 && o < 4)) continue;
          const [px, pz] = e.at(t, o); if (this._inBuilding(px, pz, 0.6)) continue;
          k.cyl(0.55, 0.55, 0.05, px, TY + 0.72, pz, col('#ECEBE6'), 14); k.cyl(0.05, 0.07, 0.72, px, TY, pz, blk, 6);
          for (let q = 0; q < 3; q++) { const qa = q * 2.1 + t; k.box(0.42, 0.46, 0.42, px + Math.cos(qa) * 0.95, TY, pz + Math.sin(qa) * 0.95, col('#7C8186'), null, -qa); k.box(0.42, 0.45, 0.05, px + Math.cos(qa) * 1.15, TY + 0.46, pz + Math.sin(qa) * 1.15, col('#7C8186'), null, -qa + Math.PI / 2); }
          if ((n++ % 3) === 0) { k.cyl(0.03, 0.03, 2.3, px, TY + 0.74, pz, col('#E8E8E6'), 6); k.geo(new THREE.ConeGeometry(1.35, 0.45, 10, 1, true), col('#F3F3F1'), new THREE.Matrix4().makeTranslation(px, TY + 2.85, pz)); k.geo(new THREE.ConeGeometry(1.35, 0.45, 10, 1, true).rotateX(Math.PI), col('#DCDCDA'), new THREE.Matrix4().makeTranslation(px, TY + 2.84, pz)); }
          W.addSolid(circleRing(px, pz, 1.15, 8), 1, null, TY);
        }
        // east dining area past the main entrance (street views): half brick by the wall with picnic tables under black
        // solar umbrellas, half deck with round black tables and mesh chairs; red-framed kitchen windows, exhaust fans,
        // and a dark-green construction screen fence at the far end
        if (eastOf) {
          const e0 = JD - 3.5, slots = [];
          for (const e of edges) for (let t = 0.5; t < e.l - 0.5; t += 1) { const p0 = e.at(t, 3), ep = eastOf(...p0); if (ep > e0 + 0.5 && inDeck(...p0)) slots.push({ e, t, ep }); }
          slots.sort((p, q) => p.ep - q.ep);
          const maxEp = slots.length ? slots[slots.length - 1].ep : 0, lastE = slots.length ? slots[slots.length - 1].e : null;
          const fs = slots.filter(s3 => s3.e === lastE && s3.ep >= maxEp - 8.5 && s3.ep <= maxEp - 0.5), fenceEp = fs.length ? Math.min(...fs.map(s3 => s3.ep)) : 1e9;
          if (fs.length >= 3) {   // construction screen fence where the boardwalk fence ends
            const e = lastE, ta = Math.min(...fs.map(s3 => s3.t)), tb = Math.max(...fs.map(s3 => s3.t)), dep = Math.min(...fs.map(s3 => e.o[Math.max(0, Math.min(e.o.length - 1, Math.round(s3.t)))] || 6)), o2 = Math.max(4.5, Math.min(dep - 0.6, 9));
            const g = col('#24332B'), pole = col('#9DA3A7'), sides = [[e.at(ta, 1.2), e.at(tb, 1.2)], [e.at(tb, 1.2), e.at(tb, o2)], [e.at(ta, 1.2), e.at(ta, o2)], [e.at(ta, o2), e.at(tb, o2)]];
            for (const [p, q] of sides) { const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.5) continue; const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, fry = Math.atan2(-tz, tx);
              k.geo(new THREE.BoxGeometry(len, 1.9, 0.05), g, new THREE.Matrix4().makeRotationY(fry).setPosition((p[0] + q[0]) / 2, DY + 1.1, (p[1] + q[1]) / 2));
              for (let a2 = 0; a2 <= len + 0.01; a2 += len / Math.max(1, Math.round(len / 3))) { k.cyl(0.04, 0.04, 2.1, p[0] + tx * a2, DY, p[1] + tz * a2, pole, 6); k.box(0.5, 0.12, 0.25, p[0] + tx * a2, DY, p[1] + tz * a2, col('#3D6FB8'), null, fry); }
              W.addSolid([[p[0] - tz * 0.1, p[1] + tx * 0.1], [q[0] - tz * 0.1, q[1] + tx * 0.1], [q[0] + tz * 0.1, q[1] - tx * 0.1], [p[0] + tz * 0.1, p[1] - tx * 0.1]], DY + 2.1, null, 0); }
            const [bx, bz] = e.at((ta + tb) / 2, (1.2 + o2) / 2); for (const d of [-1.2, 1.2]) k.cyl(0.35, 0.3, 1.0, bx + e.tx * d, DY, bz + e.tz * d, col('#2B2E31'), 10);
          }
          let lastEp = -1e9, m2 = 0, fenceDone = false;
          for (const sl of slots) {
            const { e, t, ep } = sl, ry = e.ry, depth = (() => { const k2 = Math.max(0, Math.min(e.o.length - 1, Math.round(t))); return e.o[k2] || 0; })();
            k.prism([e.at(t - 0.5, -0.05), e.at(t + 0.5, -0.05), e.at(t + 0.5, 4.4), e.at(t - 0.5, 4.4)], 0, DY + 0.03, brick2);
            const [wx, wz] = e.at(t, 0.05); k.geo(new THREE.BoxGeometry(1.02, 2.2, 0.05), col('#26323A'), new THREE.Matrix4().makeRotationY(ry).setPosition(wx, 2.1, wz));
            for (const y of [1.0, 3.2]) { const [rx, rz] = e.at(t, 0.1); k.geo(new THREE.BoxGeometry(1.02, 0.12, 0.06), col('#B3352B'), new THREE.Matrix4().makeRotationY(ry).setPosition(rx, y, rz)); }
            if (Math.round(t) % 2 === 0) { const [rx, rz] = e.at(t - 0.5, 0.1); k.geo(new THREE.BoxGeometry(0.12, 2.3, 0.06), col('#B3352B'), new THREE.Matrix4().makeRotationY(ry).setPosition(rx, 2.1, rz)); }
            if (false) {   // construction screen fence
              fenceDone = true; const g = col('#24332B'), pole = col('#9DA3A7'), sides = [[e.at(t, 2.4), e.at(t + 8, 2.4)], [e.at(t + 8, 2.4), e.at(t + 8, Math.min(depth - 0.5, 9))], [e.at(t, 2.4), e.at(t, Math.min(depth - 0.5, 9))], [e.at(t, Math.min(depth - 0.5, 9)), e.at(t + 8, Math.min(depth - 0.5, 9))]];
              for (const [p, q] of sides) { const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.5) continue; const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, fry = Math.atan2(-tz, tx);
                k.geo(new THREE.BoxGeometry(len, 1.9, 0.05), g, new THREE.Matrix4().makeRotationY(fry).setPosition((p[0] + q[0]) / 2, DY + 1.1, (p[1] + q[1]) / 2));
                for (let a2 = 0; a2 <= len + 0.01; a2 += len / Math.max(1, Math.round(len / 3))) { k.cyl(0.04, 0.04, 2.1, p[0] + tx * a2, DY, p[1] + tz * a2, pole, 6); k.box(0.5, 0.12, 0.25, p[0] + tx * a2, DY, p[1] + tz * a2, col('#3D6FB8'), null, fry); }
                W.addSolid([[p[0] - tz * 0.1, p[1] + tx * 0.1], [q[0] - tz * 0.1, q[1] + tx * 0.1], [q[0] + tz * 0.1, q[1] - tx * 0.1], [p[0] + tz * 0.1, p[1] - tx * 0.1]], DY + 2.1, null, 0); }
              const [bx, bz] = e.at(t + 4, 4.5); for (const d of [-1.2, 1.2]) k.cyl(0.35, 0.3, 1.0, bx + e.tx * d, DY, bz + e.tz * d, col('#2B2E31'), 10);
            }
            if (ep - lastEp < 4.2 || ep > fenceEp - 2.5) continue; lastEp = ep;
            // picnic table on the brick
            const [px, pz] = e.at(t, 2.4);
            if (!nearLine(px, pz, hw + 1.2)) {
              k.cyl(0.75, 0.75, 0.06, px, DY + 0.76, pz, col('#4A4F45'), 14); k.box(0.8, 0.76, 0.8, px, DY, pz, col('#1E2022'));
              for (const sd of [-1, 1]) { const [bx, bz] = e.at(t, 2.4 + sd * 1.3); k.geo(new THREE.BoxGeometry(1.8, 0.06, 0.35), col('#4A4F45'), new THREE.Matrix4().makeRotationY(ry).setPosition(bx, DY + 0.46, bz)); for (const q of [-0.7, 0.7]) { const [lx, lz] = e.at(t + q, 2.4 + sd * 1.3); k.box(0.06, 0.46, 0.3, lx, DY, lz, blk, null, ry); } }
              if ((m2++ % 2) === 0) { k.cyl(0.06, 0.06, 2.1, px, DY + 0.8, pz, col('#1E2022'), 6); k.box(0.35, 0.3, 0.35, px, DY + 0.82, pz, col('#E3B22B')); k.geo(new THREE.ConeGeometry(1.9, 0.7, 4, 1).rotateY(Math.PI / 4), col('#2A2D31'), new THREE.Matrix4().makeRotationY(ry).setPosition(px, DY + 3.2, pz)); }
              W.addSolid(circleRing(px, pz, 1.6, 8), 1, null, 0);
            }
            // round black tables with mesh chairs on the wood
            if (depth > 7.5) { const [qx, qz] = e.at(t + 1.6, 6.4); if (!nearLine(qx, qz, hw + 1.2)) {
              k.cyl(0.55, 0.55, 0.05, qx, DY + 0.72, qz, col('#2A2D31'), 14); k.cyl(0.05, 0.07, 0.72, qx, DY, qz, blk, 6);
              for (let q = 0; q < 4; q++) { const qa = q * Math.PI / 2 + 0.4; k.box(0.42, 0.04, 0.42, qx + Math.cos(qa) * 0.95, DY + 0.45, qz + Math.sin(qa) * 0.95, col('#2A2D31'), null, -qa); k.box(0.42, 0.5, 0.04, qx + Math.cos(qa) * 1.15, DY + 0.47, qz + Math.sin(qa) * 1.15, col('#2A2D31'), null, -qa + Math.PI / 2); k.box(0.04, 0.45, 0.04, qx + Math.cos(qa) * 0.95, DY, qz + Math.sin(qa) * 0.95, blk); }
              W.addSolid(circleRing(qx, qz, 1.15, 8), 1, null, 0); } }
          }
          // kitchen exhaust fans high on the wall near the far end
          const far = slots.filter(s3 => s3.ep > fenceEp - 6 && s3.ep < fenceEp);
          for (const s3 of far.filter((_, j) => j % 2 === 0).slice(0, 4)) { const M = (() => { const [x, z] = s3.e.at(s3.t, 0.5); return faceM(x, 5.2, z, s3.e.nx, s3.e.nz); })(); k.geo(new THREE.CylinderGeometry(0.55, 0.55, 0.9, 14).rotateX(Math.PI / 2), col('#8D9296'), M); }
        }
      }
    }
    this.group.add(k.mesh(this.mat));
    // swamp: damp dark ground, tall pines and cypress, ferny understory
    let seed = 77; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const waters = W.areas.filter(a => a.k === 'water'), wet = (x, z) => waters.some(a => pointInRing(x, z, a.ring));
    const trunks = [], crowns = [], shrubs = [];
    for (const a of woods) {
      const bb = bbox(a.ring), A = ringArea(a.ring);
      for (let t = 0, need = A / 11; t < need * 3 && trunks.length < 5200; t++) {
        const x = bb.x0 + R() * (bb.x1 - bb.x0), z = bb.z0 + R() * (bb.z1 - bb.z0);
        if (!pointInRing(x, z, a.ring) || nearLine(x, z, hw + 1.1) || this._inBuilding(x, z, 1.5) || this._roadEdge(x, z) < 2 || wet(x, z)) continue;
        if (W.swamp && W.swampH(x, z) > -0.35) continue;
        const y0 = Math.min(0, W.swampH(x, z)), tall = R() < 0.6, h = tall ? 11 + R() * 8 : 4.5 + R() * 4, pine = R() < 0.5;
        trunks.push([x, z, h, tall ? 0.15 + R() * 0.13 : 0.08 + R() * 0.06, y0]); crowns.push([x, z, h, pine, y0, tall]);
        if (R() < 0.9) { const sx = x + (R() - 0.5) * 4, sz = z + (R() - 0.5) * 4; if (!nearLine(sx, sz, hw + 0.5)) shrubs.push([sx, sz, 0.8 + R() * 1.1, Math.min(0, W.swampH(sx, sz))]); }
        if (R() < 0.6) { const sx = x + (R() - 0.5) * 6, sz = z + (R() - 0.5) * 6; if (!nearLine(sx, sz, hw + 0.7) && W.swampH(sx, sz) < -0.35) shrubs.push([sx, sz, 1.0 + R() * 1.4, Math.min(0, W.swampH(sx, sz))]); }
      }
    }
    if (trunks.length) {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
      const tG = new THREE.CylinderGeometry(0.75, 1, 1, 6).translate(0, 0.5, 0), tI = new THREE.InstancedMesh(tG, patchWorld(new THREE.MeshLambertMaterial({ color: '#6A5546' })), trunks.length);
      trunks.forEach(([x, z, h, r, y0], i) => { m.compose(v.set(x, y0, z), q.identity(), sc.set(r * 2, h, r * 2)); tI.setMatrixAt(i, m); });
      const cG = new THREE.DodecahedronGeometry(1, 0), cI = new THREE.InstancedMesh(cG, patchWorld(new THREE.MeshLambertMaterial({ color: '#ffffff' })), crowns.length * 2), cc = new THREE.Color();
      crowns.forEach(([x, z, h, pine, y0, tall], i) => { const s2 = tall ? 1 : 0.75; for (let j = 0; j < 2; j++) { m.compose(v.set(x + (j ? 0.8 : -0.5), y0 + h - (j ? 2.2 : 0.4) * s2, z + (j ? -0.6 : 0.4)), q.setFromAxisAngle(v.clone().set(0, 1, 0).normalize(), i * 1.3 + j), sc.set((pine ? 2.2 : 2.8) * s2, (pine ? 1.3 : 1.8) * s2 * (tall ? 1 : 1.5), (pine ? 2.2 : 2.8) * s2)); cI.setMatrixAt(i * 2 + j, m); cI.setColorAt(i * 2 + j, cc.set(pine ? '#3E5A2E' : (tall ? '#6E8F3E' : '#55772F'))); } });
      const sG = new THREE.DodecahedronGeometry(1, 0), sI = new THREE.InstancedMesh(sG, patchWorld(new THREE.MeshLambertMaterial({ color: '#4E6E34' })), shrubs.length);
      shrubs.forEach(([x, z, r, y0], i) => { m.compose(v.set(x, (y0 || 0) + r * 0.4, z), q.identity(), sc.set(r * 1.3, r * 0.8, r * 1.3)); sI.setMatrixAt(i, m); });
      tI.castShadow = cI.castShadow = true; cI.name = 'swampCrowns'; sI.name = 'swampShrubs'; this.group.add(tI, cI, sI);
      for (const [x, z, , r, y0] of trunks) W.addSolid(circleRing(x, z, r + 0.1, 6), 12, null, y0 - 0.5);
    }
  }

  // ---------- Shuttle stop + bike plaza at the end of the west boardwalk ----------
  // Street view: a paver plaza where the boardwalk comes out of the trees, rows of bikes in racks along its edge,
  // a shelter with a yellow hip roof at the shuttle stop, Student Union golf carts parked by the low wall, and
  // black gooseneck lamps.
  unionShuttleStop() {
    const W = this.world, k = new Kit(), blk = col('#1E2022');
    const sh = W.data.B.find(b => !b.n && Math.abs(b.p[0] / 10 - 92) < 8 && Math.abs(b.p[1] / 10 + 354) < 8);
    let sx = 92.5, sz = -353.8, sa = 0;
    if (sh) {
      W.skipIds.add(sh.i); const r = []; for (let i = 0; i < sh.p.length; i += 2) r.push([sh.p[i] / 10, sh.p[i + 1] / 10]);
      [sx, sz] = centroid(r); sa = pcaAngle(r.map(([x, z]) => [x - sx, z - sz]));
    }
    const F = frame(sa), Mt = (u, v, y) => { const [x, z] = F.uv(u, v); return new THREE.Matrix4().makeRotationY(F.ry).setPosition(sx + x, y, sz + z); };
    for (const [u, v] of [[-4, -2.2], [4, -2.2], [-4, 2.2], [4, 2.2]]) { k.geo(new THREE.BoxGeometry(0.3, 3, 0.3), col('#6B5242'), Mt(u, v, 1.5)); const [x, z] = F.uv(u, v); W.addSolid(circleRing(sx + x, sz + z, 0.25, 6), 3, null, 0); }
    k.geo(new THREE.BoxGeometry(8.8, 0.35, 5.2), col('#6B5242'), Mt(0, 0, 3.1));
    k.geo(hipGeo(8.8, 5.2, 1.7, 0.7), col('#E9C12E'), Mt(0, 0, 3.25));
    k.geo(new THREE.BoxGeometry(4.5, 0.12, 0.5), col('#5A5F63'), Mt(0, 1.6, 0.48)); k.geo(new THREE.BoxGeometry(4.5, 0.5, 0.06), col('#5A5F63'), Mt(0, 1.85, 0.8));
    k.geo(new THREE.BoxGeometry(8.4, 0.12, 4.8), col('#B9B3A6'), Mt(0, 0, 0.06));
    // bus-stop sign pole
    { const [x, z] = F.uv(5.2, -2.6); k.cyl(0.05, 0.05, 3, sx + x, 0, sz + z, col('#8D9296'), 6); k.box(0.6, 0.8, 0.05, sx + x, 2.4, sz + z, col('#2E5FA3'), null, F.ry); }
    // plaza pavers + bike racks + carts
    const plaza = W.areas.find(a => a.k === 'plaza' && pointInRing(88, -339, a.ring)) || W.areas.filter(a => a.k === 'plaza').sort((p, q) => Math.hypot(...centroid(p.ring).map((v, i) => v - [88, -339][i])) - Math.hypot(...centroid(q.ring).map((v, i) => v - [88, -339][i])))[0];
    if (plaza && Math.hypot(...centroid(plaza.ring).map((v, i) => v - [88, -339][i])) < 30) {
      this.group.add(decal(shapeOf(plaza.ring), '#A57B69', 0.05, 2));
      const [pcx, pcz] = centroid(plaza.ring), rl = plaza.ring.map(([x, z]) => [x - pcx, z - pcz]), Fp = frame(pcaAngle(rl)), ep = extent(rl, Fp);
      let seed = 9; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const bikeCols = ['#1E2022', '#B23A2E', '#2E5FA3', '#E06F1F', '#2F6B3A', '#8E9399'];
      for (const v of [ep.v0 + 1.2, ep.v1 - 1.2]) for (let u = ep.u0 + 2; u < ep.u1 - 2; u += 1.1) {
        const [x, z] = Fp.uv(u, v), wx = x + pcx, wz = z + pcz; if (!pointInRing(x, z, rl) || this._inBuilding(wx, wz, 1)) continue;
        const M = new THREE.Matrix4().makeRotationY(Fp.ry + Math.PI / 2).setPosition(wx, 0, wz);
        k.geo(new THREE.TorusGeometry(0.4, 0.04, 4, 10, Math.PI), col('#9A9EA2'), M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.45, 0)));
        if (R() < 0.75) { const bc = col(bikeCols[Math.floor(R() * bikeCols.length)]);
          for (const o of [-0.55, 0.55]) k.geo(new THREE.TorusGeometry(0.33, 0.035, 4, 12), blk, M.clone().multiply(new THREE.Matrix4().makeTranslation(o, 0.34, 0.12)));
          k.geo(new THREE.BoxGeometry(1.1, 0.06, 0.05), bc, M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.6, 0.12))); k.geo(new THREE.BoxGeometry(0.06, 0.5, 0.05), bc, M.clone().multiply(new THREE.Matrix4().makeTranslation(-0.1, 0.48, 0.12)));
          k.geo(new THREE.BoxGeometry(0.06, 0.05, 0.45), col('#2A2D31'), M.clone().multiply(new THREE.Matrix4().makeTranslation(0.5, 0.95, 0.12))); }
        W.addSolid(circleRing(wx, wz, 0.5, 6), 1, null, 0);
      }
      const end = (this._bwLines || []).map(l => [l[0], l[l.length - 1]]).flat().sort((p, q) => Math.hypot(p[0] - pcx, p[1] - pcz) - Math.hypot(q[0] - pcx, q[1] - pcz))[0];
      if (end && Math.hypot(end[0] - pcx, end[1] - pcz) < 40) for (const [o, c2] of [[-3.2, '#1E2022'], [3.2, '#2E5A35']]) {
        const dx = pcx - end[0], dz = pcz - end[1], dl = Math.hypot(dx, dz) || 1, nx = -dz / dl, nz = dx / dl, cx = end[0] + dx / dl * 6 + nx * o, cz = end[1] + dz / dl * 6 + nz * o, ry = Math.atan2(-dz, dx);
        const M = new THREE.Matrix4().makeRotationY(ry).setPosition(cx, 0, cz);
        k.geo(new THREE.BoxGeometry(2.6, 0.7, 1.25), col(c2), M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.55, 0)));
        k.geo(new THREE.BoxGeometry(1.0, 0.6, 1.1), col('#CDBB94'), M.clone().multiply(new THREE.Matrix4().makeTranslation(-0.2, 1.15, 0)));
        k.geo(new THREE.BoxGeometry(1.9, 0.06, 1.3), col(c2), M.clone().multiply(new THREE.Matrix4().makeTranslation(-0.1, 2.0, 0)));
        for (const a2 of [-0.9, 0.7]) for (const b2 of [-0.55, 0.55]) k.geo(new THREE.BoxGeometry(0.05, 1.1, 0.05), blk, M.clone().multiply(new THREE.Matrix4().makeTranslation(a2, 1.45, b2)));
        for (const a2 of [-0.9, 0.9]) for (const b2 of [-0.6, 0.6]) k.geo(new THREE.CylinderGeometry(0.25, 0.25, 0.18, 10).rotateX(Math.PI / 2), blk, M.clone().multiply(new THREE.Matrix4().makeTranslation(a2, 0.25, b2)));
        W.addSolid(circleRing(cx, cz, 1.3, 8), 2, null, 0);
      }
    }
    this.group.add(k.mesh(this.mat));
  }

  // ---------- Classroom Building II ----------
  // Photos + aerials: three-storey red-brown brick with cream cornice and string courses. Facing Memory Mall (east)
  // is the cream limestone ROTC front: a rounded entrance drum with two tall columns either side of a deep glass
  // recess, "ROTC" in the drum's frieze, and short cream wings, with a concave silver metal parapet rising behind
  // the drum between the brick. A silver-and-glass stair bay marks the main door, beside the long brick wing with tall
  // window strips. Broad steps and a ramp with white rails run along the front. On the north side (toward
  // Classroom Building I) is a brick-pier colonnade under a low roof; at the west end, a walled service yard.
  classroom2(c) {
    const L = this._place('Classroom Building II', /^classroom building ii$/i, [c[0], c[1], 0, 'fixed'], 80);
    if (!L.hit) { this.list.pop(); this.group.remove(L.g); return; }
    const k = new Kit(), loc = (pts) => pts.map(([x, z]) => [x - L.cx, z - L.cz]), r = loc(L.hit.ring);
    const brick = col('#8E5440'), cream = col('#E7DFC9'), silver = col('#D5D9DC'), glass = col('#3D5564'), white = col('#F2F2F0');
    const H = 16.5, fh = 4.1;
    k.prism(r, 0, H, brick, { fh, style: 11 });
    k.prism(offsetRing(r, 0.12), H - 0.5, H + 0.4, cream); k.prism(offsetRing(r, -0.3), H + 0.4, H + 0.46, col('#E4E3DE'));
    k.prism(offsetRing(r, 0.06), 12.1, 12.5, cream); k.prism(offsetRing(r, 0.06), 0, 0.9, col('#CDBFA6'));
    L.solid(r, H + 0.4);
    const known = Math.abs(L.hit.cx - 170) < 25 && Math.abs(L.hit.cz + 498) < 25;
    if (known) {
      // cream ROTC front block
      let front = clipHalf(r, 1, 0, 200.5 - L.cx); front = front && clipHalf(front, 0, 1, -498.2 - L.cz);
      if (front) { k.prism(offsetRing(front, 0.35), 0, 14, cream, { fh: 4.4, style: 1 }); k.prism(offsetRing(front, 0.6), 13.4, 14.3, cream); k.prism(offsetRing(front, 0.55), 4.3, 4.6, col('#DDD3BC')); }
      const [dx, dz] = loc([[211.0, -483.6]])[0], R0 = 5.7;
      k.cyl(R0, R0, 14.6, dx, 0, dz, cream, 24, { fh: 4.4, style: 0 }); k.cyl(R0 + 0.3, R0 + 0.3, 0.8, dx, 14.4, dz, cream, 24); k.cyl(R0 - 0.2, R0 - 0.2, 0.1, dx, 15.2, dz, col('#E4E3DE'), 24);
      k.box(0.2, 12.5, 3.2, dx + R0 + 0.02, 0, dz, glass);
      for (const s2 of [-1, 1]) k.cyl(0.75, 0.75, 12.2, dx + R0 + 0.4, 0, dz + s2 * 2.4, cream, 12);
      k.box(1.8, 0.8, 6.4, dx + R0 - 0.3, 12.2, dz, cream);
      { const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.0), new THREE.MeshLambertMaterial({ map: textTexture('R O T C', '#8C7A5C', '#E7DFC9', 512, 128, '700 80px Georgia, serif') }));
        sign.position.set(dx + R0 + 0.33, 13.4, dz); sign.rotation.y = Math.PI / 2; L.g.add(sign); }
      for (let j = 0; j < 8; j++) { const th = Math.PI * (1.25 + (j + 0.5) / 8 * 0.5), R2 = 8.5, px = dx + 4 + Math.sin(th) * R2, pz = dz + Math.cos(th) * R2; k.geo(new THREE.BoxGeometry(0.25, 3.8, 2 * R2 * Math.sin(Math.PI * 0.5 / 16) + 0.1), silver, new THREE.Matrix4().makeRotationY(th).setPosition(px, 16.9, pz)); }
      L.solid(L.circle(R0 + 1, dx, dz, 12), 15.2);
      // silver + glass stair bay at the main door
      const [gx, gz] = loc([[213.0, -500.8]])[0];
      k.box(1.6, 13, 5.2, gx, 0, gz, silver); k.box(0.2, 7.5, 4.4, gx + 0.8, 4, gz, glass, { fh: 2.5, style: 3 }); k.box(0.2, 3.2, 3, gx + 0.8, 0, gz, col('#2E3A42')); k.box(2.0, 0.4, 5.6, gx + 0.2, 13, gz, white);
      // steps across the cream front, ramp + white rails along the brick wing
      for (let sN = 0; sN < 3; sN++) k.box(3.2 - sN * 0.9, 0.17, 30, loc([[214.6, 0]])[0][0] + sN * 0.45, sN * 0.17, loc([[0, -483.5]])[0][1], col('#DAD5CB'));
      // accessible ramp: a gently rising concrete walkway along the brick wing up to the stair-bay door, with a
      // concrete curb wall and metal handrails on the outside
      { const [ax, az] = loc([[214.2, -526.5]])[0], [bx, bz] = loc([[214.2, -504.2]])[0], [cx2, cz2] = loc([[214.2, -499.6]])[0], H1 = 0.85, steel = col('#B8BCBF');
        const seg = (x1, z1, y1, x2, z2, y2) => { const l = Math.hypot(x2 - x1, z2 - z1), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2, ang = Math.atan2(y2 - y1, l);
          k.geo(new THREE.BoxGeometry(2.2, 0.25, l), col('#D6D2CA'), new THREE.Matrix4().makeTranslation(mx, (y1 + y2) / 2 - 0.12, mz).multiply(new THREE.Matrix4().makeRotationX(-ang * Math.sign(z2 - z1 || 1))));
          const wall = new THREE.BoxGeometry(0.25, 1, l); k.geo(wall, col('#C9C4BA'), new THREE.Matrix4().makeTranslation(mx + 1.15, ((y1 + y2) / 2) / 2, mz).multiply(new THREE.Matrix4().makeScale(1, Math.max(0.15, (y1 + y2) / 2), 1)));
          k.geo(new THREE.BoxGeometry(0.06, 0.06, l), steel, new THREE.Matrix4().makeTranslation(mx + 1.1, (y1 + y2) / 2 + 0.95, mz).multiply(new THREE.Matrix4().makeRotationX(-ang * Math.sign(z2 - z1 || 1))));
          for (let t = 0; t <= l; t += 1.8) { const f = t / l; k.box(0.05, 0.95, 0.05, mx + 1.1, y1 + (y2 - y1) * f, z1 + (z2 - z1) * f, steel); }
          this.world.addDeck(x1 + L.cx, z1 + L.cz, x2 + L.cx, z2 + L.cz, 1.1, y1, y2);
          L.solid([[x1 + 1.05, z1], [x2 + 1.05, z2], [x2 + 1.3, z2], [x1 + 1.3, z1]], Math.max(y1, y2) + 1);
        };
        seg(ax, az, 0.02, bx, bz, H1); seg(bx, bz, H1, cx2, cz2, H1); }
      // north colonnade toward Classroom Building I
      { const [ax, az] = loc([[124.5, -497.4]])[0], [bx, bz] = loc([[178.8, -495.9]])[0], l = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / l, tz = (bz - az) / l, nx = -tz, nz = tx;
        const ry = Math.atan2(-tz, tx), mx = (ax + bx) / 2, mz = (az + bz) / 2;
        k.geo(new THREE.BoxGeometry(l - 2, 0.9, 3.4), cream, new THREE.Matrix4().makeRotationY(ry).setPosition(mx + nx * 1.7, 8.6, mz + nz * 1.7));
        for (let t = 2; t <= l - 2; t += 4.4) { const px = ax + tx * t + nx * 3.1, pz = az + tz * t + nz * 3.1; k.box(1.1, 8.2, 1.1, px, 0, pz, brick, { fh: 4.1, style: 10 }, ry); L.solid(L.circle(0.7, px, pz, 6), 8.2); } }
      // two entrances on the north side (toward Psychology): tall white-framed window bays over glass doors,
      // a small canopy, a concrete stoop and planters; a projecting cornice ties them together at the roof
      const northZ = (X) => { let best = null; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; if ((x1 - X) * (x2 - X) > 0 || Math.abs(x2 - x1) < 1) continue; const z = z1 + (z2 - z1) * (X - x1) / (x2 - x1); if (best === null || z < best) best = z; } return best; };
      for (const X of [150, 184]) {
        const lx = X - L.cx, fz = northZ(lx); if (fz === null) continue;
        k.box(5.6, 9.5, 0.5, lx, 3.6, fz - 0.15, white); k.box(4.8, 8.6, 0.12, lx, 4.0, fz - 0.42, glass, { fh: 2.15, style: 3 });
        k.box(3.6, 2.9, 0.1, lx, 0.35, fz - 0.06, col('#22303A')); k.box(5.4, 0.25, 1.8, lx, 3.35, fz - 0.9, col('#D9D6CF'));
        for (let sN = 0; sN < 2; sN++) k.box(6.2 - sN * 1.2, 0.17, 3.2 - sN * 1.0, lx, sN * 0.17, fz - 1.6 + sN * 0.5, col('#D6D2CA'));
        for (const o of [-4.6, 4.6]) { k.box(1.8, 0.7, 1.0, lx + o, 0, fz - 0.8, col('#BFB7A8')); k.geo(new THREE.DodecahedronGeometry(0.6, 0).scale(1.3, 0.6, 0.7), col('#4E6E34'), new THREE.Matrix4().makeTranslation(lx + o, 0.9, fz - 0.8)); L.solid(L.circle(0.9, lx + o, fz - 0.8, 6), 0.9); }
      }
      { const z1 = northZ(150 - L.cx), z2 = northZ(184 - L.cx); if (z1 !== null && z2 !== null) k.box(34, 1.1, 1.4, (167 - L.cx), H - 0.6, Math.min(z1, z2) - 0.5, cream); }
      // back (west) end: brick-walled utility yard at the north corner, white-framed glass bay with the back door
      { const [wx, wz] = loc([[123.6, -521.5]])[0];
        for (const [ox, oz, w, d] of [[-9.6, 0, 0.4, 11.4], [-4.8, -5.5, 9.6, 0.4], [-7.3, 5.5, 4.6, 0.4]]) { k.box(w, 2.4, d, wx + ox, 0, wz + oz, brick, { fh: 2.4, style: 10 }); k.box(w + 0.1, 0.12, d + 0.1, wx + ox, 2.4, wz + oz, cream); L.solid([[wx + ox - w / 2, wz + oz - d / 2], [wx + ox + w / 2, wz + oz - d / 2], [wx + ox + w / 2, wz + oz + d / 2], [wx + ox - w / 2, wz + oz + d / 2]], 2.4); }
        const yard = decal(new THREE.PlaneGeometry(9.4, 11).rotateX(-Math.PI / 2), '#C9C5BB', 0.05, 3); yard.position.x = wx - 4.8; yard.position.z = wz; L.g.add(yard);
        k.box(3.2, 1.7, 1.6, wx - 6.5, 0, wz - 2.6, col('#EDEDEA')); k.box(1.8, 1.3, 1.2, wx - 3, 0, wz - 3.6, col('#3E6B4A')); k.box(1.2, 0.9, 0.9, wx - 2.2, 0, wz + 1.5, col('#8E6A44')); k.box(0.9, 0.7, 0.9, wx - 3.4, 0, wz + 2.2, col('#B33A2E'));
        L.solid(L.circle(1.8, wx - 6.5, wz - 2.6, 6), 1.7); L.solid(L.circle(1.1, wx - 3, wz - 3.6, 6), 1.3);
        for (const dz2 of [-2.0, 0.6]) k.box(0.1, 2.4, 1.1, wx - 0.05, 0, wz + dz2, col('#8F3A2E'));
        const [bx2, bz2] = loc([[123.6, -508.5]])[0];
        k.box(1.0, 12, 5.6, bx2 - 0.5, 0, bz2, white); k.box(0.12, 7.2, 4.6, bx2 - 1.02, 4.2, bz2, glass, { fh: 2.4, style: 3 }); k.box(0.12, 3.0, 3.0, bx2 - 1.02, 0.25, bz2, col('#22303A'));
        k.box(1.8, 0.2, 4.6, bx2 - 1.6, 3.4, bz2, col('#D9D6CF')); for (let sN = 0; sN < 2; sN++) k.box(2.4 - sN * 0.8, 0.17, 4.4, bx2 - 1.8 + sN * 0.4, sN * 0.17, bz2, col('#D6D2CA'));
        k.cyl(0.12, 0.12, 1.0, bx2 - 3.6, 0, bz2 + 3, col('#E3C23A'), 8); }
    }
    L.mesh = k.mesh(this.mat); L.label(offsetRing(r, 5));
    const [tx2, tz2] = known ? loc([[245, -492]])[0] : [0, 40]; L.travel(tx2, tz2, 0, 0);
  }

  // ---------- Footbridges ----------
  // Any mapped footway that crosses a pond becomes a bridge (street views of the 1-F pond bridge on Apollo Circle):
  // a concrete deck with a slight hump, dark bronze steel trusses with X-braced bays and horizontal cable infill,
  // a top rail, and concrete abutments at each bank.
  footbridges() {
    const W = this.world, waters = W.areas.filter(a => a.k === 'water'), k = new Kit(), steel = col('#5B4C3B'), cable = col('#9A9C9C');
    if (!waters.length) return;
    const inWater = (x, z) => waters.some(a => { const bb = a._bb || (a._bb = bbox(a.ring)); return x > bb.x0 && x < bb.x1 && z > bb.z0 && z < bb.z1 && pointInRing(x, z, a.ring); });
    for (const rd of W.data.R) {
      if (rd.k !== 'walk') continue;
      const p = []; for (let i = 0; i < rd.p.length; i += 2) p.push([rd.p[i] / 10, rd.p[i + 1] / 10]);
      const samp = []; for (let i = 0; i + 1 < p.length; i++) { const [ax, az] = p[i], [bx, bz] = p[i + 1], l = Math.hypot(bx - ax, bz - az); for (let t = 0; t < l; t += 0.5) samp.push([ax + (bx - ax) * t / l, az + (bz - az) * t / l]); }
      if (p.length) samp.push(p[p.length - 1]);
      let i = 0;
      while (i < samp.length) {
        if (!inWater(...samp[i])) { i++; continue; }
        let j = i; while (j + 1 < samp.length && inWater(...samp[j + 1])) j++;
        const a = Math.max(0, i - 5), b = Math.min(samp.length - 1, j + 5), span = (b - a) * 0.5;
        const mid = samp[(a + b) >> 1], nearBw = (this._bwLines || []).some(l => l.some(([x, z]) => Math.hypot(x - mid[0], z - mid[1]) < 6));
        if (span >= 8 && span <= 120 && !nearBw) this._bridge(k, samp.slice(a, b + 1), steel, cable);
        i = j + 1;
      }
    }
    if (k.parts.length) this.group.add(k.mesh(this.mat));
  }
  _bridge(k, pts, steel, cable) {
    const n = pts.length, Ltot = (n - 1) * 0.5, wd = 3.4;
    const yAt = (i) => 0.35 + 0.55 * Math.sin(Math.PI * i / (n - 1));
    for (let i = 0; i + 1 < n; i += 2) {
      const i2 = Math.min(n - 1, i + 2), [ax, az] = pts[i], [bx, bz] = pts[i2], l = Math.hypot(bx - ax, bz - az); if (l < 0.1) continue;
      const ry = Math.atan2(-(bz - az), bx - ax), y = (yAt(i) + yAt(i2)) / 2, nx = -(bz - az) / l, nz = (bx - ax) / l, mx = (ax + bx) / 2, mz = (az + bz) / 2;
      k.geo(new THREE.BoxGeometry(l + 0.05, 0.3, wd), col('#D2CFC8'), new THREE.Matrix4().makeRotationY(ry).setPosition(mx, y - 0.15, mz));
      this.world.addDeck(ax, az, bx, bz, wd / 2, yAt(i), yAt(i2));
      for (const sd of [-1, 1]) {
        const ox = mx + nx * sd * (wd / 2), oz = mz + nz * sd * (wd / 2);
        k.geo(new THREE.BoxGeometry(l + 0.05, 0.55, 0.22), steel, new THREE.Matrix4().makeRotationY(ry).setPosition(ox, y - 0.25, oz));
        k.geo(new THREE.BoxGeometry(l + 0.05, 0.14, 0.24), steel, new THREE.Matrix4().makeRotationY(ry).setPosition(ox, y + 1.25, oz));
        for (const h of [0.35, 0.6, 0.85, 1.05]) k.geo(new THREE.BoxGeometry(l + 0.05, 0.025, 0.025), cable, new THREE.Matrix4().makeRotationY(ry).setPosition(ox, y + h, oz));
      }
    }
    const bay = 3, nb = Math.max(1, Math.round(Ltot / bay));
    for (let j = 0; j <= nb; j++) {
      const fi = j / nb * (n - 1), i = Math.min(n - 2, Math.floor(fi)), [ax, az] = pts[i], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az) || 1, f = fi - i;
      const x = ax + (bx - ax) * f, z = az + (bz - az) * f, nx = -(bz - az) / l, nz = (bx - ax) / l, y = yAt(fi), ry = Math.atan2(-(bz - az), bx - ax);
      for (const sd of [-1, 1]) {
        const px = x + nx * sd * (wd / 2), pz = z + nz * sd * (wd / 2);
        k.box(0.16, 1.3, 0.2, px, y, pz, steel, null, ry);
        if (j < nb) { const dl = Math.hypot(bay, 1.1); for (const s2 of [-1, 1]) k.geo(new THREE.BoxGeometry(dl, 0.09, 0.09), steel, new THREE.Matrix4().makeRotationY(ry).multiply(new THREE.Matrix4().makeRotationZ(s2 * Math.atan2(1.1, bay))).setPosition(px + (bx - ax) / l * bay / 2, y + 0.65, pz + (bz - az) / l * bay / 2)); }
      }
    }
    for (const [[ax, az], [bx, bz]] of [[pts[0], pts[1]], [pts[n - 1], pts[n - 2]]]) { const l = Math.hypot(bx - ax, bz - az) || 1; k.geo(new THREE.BoxGeometry(1.2, 0.6, wd + 1), col('#BDB9B1'), new THREE.Matrix4().makeRotationY(Math.atan2(-(bz - az), bx - ax)).setPosition(ax, 0.1, az)); }
    for (let i = 0; i + 1 < n; i += 2) { const [ax, az] = pts[i], [bx, bz] = pts[Math.min(n - 1, i + 2)], l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l, nz = (bx - ax) / l;
      for (const sd of [-1, 1]) { const x0 = ax + nx * sd * (wd / 2 + 0.1), z0 = az + nz * sd * (wd / 2 + 0.1), x1 = bx + nx * sd * (wd / 2 + 0.1), z1 = bz + nz * sd * (wd / 2 + 0.1); this.world.addSolid([[x0, z0], [x1, z1], [x1 + nx * sd * 0.2, z1 + nz * sd * 0.2], [x0 + nx * sd * 0.2, z0 + nz * sd * 0.2]], 1.3, null, 0); } }
  }

  // ---------- Practice soccer field, substation, masts ----------
  // Practice field: black windscreen fence with KNIGHTS / SOCCER / CHARGE ON banners, goals, a ball-stop net on the
  // West Plaza Drive side. Substation: brick wall with piers under a black chain-link fence, a silver rail on the
  // road side, gravel yard with steel gantries, transformers and switches from OSM. Masts: monopoles with sector
  // antennas in a fenced gravel compound.
  athleticsEdge() {
    const W = this.world, k = new Kit(), dark = col('#151617'), steel = col('#9DA3A7'), chain = [];
    const field = W.areas.find(a => a.k === 'pitch' && /soccer practice/i.test(a.n || ''));
    if (field) {
      const [cx, cz] = centroid(field.ring), r = field.ring.map(([x, z]) => [x - cx, z - cz]), F = frame(pcaAngle(r)), ex = extent(r, F);
      const fm = new THREE.Mesh(new THREE.PlaneGeometry(ex.u1 - ex.u0 - 4, ex.v1 - ex.v0 - 4).rotateX(-Math.PI / 2), patchWorld(new THREE.MeshLambertMaterial({ map: soccerTexture(), polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), { ground: true }));
      { const [x, z] = F.uv((ex.u0 + ex.u1) / 2, (ex.v0 + ex.v1) / 2); fm.position.set(x + cx, 0.07, z + cz); fm.rotation.y = F.ry; } this.group.add(fm);
      const fr = offsetRing(r, 1.5);
      const banners = ['KNIGHTS', 'SOCCER', 'CHARGE ON', 'UCF', 'SOCCER', 'KNIGHTS'], bt = {};
      let bi = 0;
      for (let i = 0; i < fr.length; i++) {
        const [x1, z1] = fr[i], [x2, z2] = fr[(i + 1) % fr.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 1) continue;
        const tx = (x2 - x1) / len, tz = (z2 - z1) / len, ry = Math.atan2(tx, tz);
        k.geo(new THREE.BoxGeometry(0.05, 2.4, len), dark, new THREE.Matrix4().makeRotationY(ry).setPosition((x1 + x2) / 2 + cx, 1.2, (z1 + z2) / 2 + cz));
        for (let t = 0; t <= len; t += 3) k.cyl(0.05, 0.05, 2.6, x1 + tx * t + cx, 0, z1 + tz * t + cz, dark, 6);
        // banners on the side facing north (toward the road)
        const nxo = tz, nzo = -tx, outward = (nxo * (x1 + x2) / 2 + nzo * (z1 + z2) / 2) > 0 ? 1 : -1;
        if (nzo * outward < -0.5) for (let t = 8; t < len - 8; t += 16) {
          const txt = banners[bi++ % banners.length]; bt[txt] = bt[txt] || new THREE.MeshLambertMaterial({ map: textTexture(txt, txt === 'CHARGE ON' ? '#E8E2D4' : '#FFFFFF', '#141414', 512, 96, txt.length > 7 ? '900 64px Archivo, Arial, sans-serif' : '900 76px Archivo, Arial, sans-serif') });
          const b = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.9), bt[txt]); b.position.set(x1 + tx * t + cx + nxo * outward * 0.06, 1.25, z1 + tz * t + cz + nzo * outward * 0.06); b.rotation.y = Math.atan2(nxo * outward, nzo * outward); this.group.add(b);
        }
        if (nzo * outward < -0.5) for (let t = 0; t <= len; t += len / 5) { const x = x1 + tx * t + cx + nxo * outward * 3, z = z1 + tz * t + cz + nzo * outward * 3; k.cyl(0.12, 0.15, 12, x, 0, z, steel, 6); }
        if (nzo * outward < -0.5) { const nm = new THREE.Mesh(new THREE.PlaneGeometry(len, 9), new THREE.MeshBasicMaterial({ color: '#202224', transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false })); nm.position.set((x1 + x2) / 2 + cx + nxo * outward * 3, 7, (z1 + z2) / 2 + cz + nzo * outward * 3); nm.rotation.y = ry + Math.PI / 2; this.group.add(nm); }
        W.addSolid([[x1, z1], [x2, z2], [x2 + tz * 0.15, z2 - tx * 0.15], [x1 + tz * 0.15, z1 - tx * 0.15]].map(([x, z]) => [x + cx, z + cz]), 2.4, null, 0);
      }
      for (const su of [-1, 1]) {   // goals at both ends
        const [x, z] = F.uv(su * ((ex.u1 - ex.u0) / 2 - 4) + (ex.u0 + ex.u1) / 2, (ex.v0 + ex.v1) / 2), M = new THREE.Matrix4().makeRotationY(F.ry);
        for (const sd of [-1, 1]) { const [px, pz] = [x + (-F.sa) * sd * 3.66, z + F.ca * sd * 3.66]; k.cyl(0.06, 0.06, 2.44, px + cx, 0, pz + cz, K.white, 8); }
        k.geo(new THREE.BoxGeometry(0.12, 0.12, 7.32), K.white, M.clone().setPosition(x + cx, 2.44, z + cz));
      }
    }
    // substation
    for (const sub of (W.data.X?.sub || [])) {
      const ring = []; for (let i = 0; i < sub.length; i += 2) ring.push([sub[i], sub[i + 1]]);
      if (Math.abs(ring[0][0]) > 3000 || Math.abs(ring[0][1]) > 3000) continue;
      const [cx, cz] = centroid(ring);
      this.group.add(decal(shapeOf(ring), '#A9A6A0', 0.05, 2));
      for (let i = 0; i < ring.length; i++) {
        const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 1) continue;
        const tx = (x2 - x1) / len, tz = (z2 - z1) / len, ry = Math.atan2(tx, tz), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        k.geo(new THREE.BoxGeometry(0.4, 2.2, len), K.brick, new THREE.Matrix4().makeRotationY(ry).setPosition(mx, 1.1, mz), { fh: 2.2, style: 10, base: 0, top: 2.2 });
        k.geo(new THREE.BoxGeometry(0.5, 0.12, len), col('#9C5A44'), new THREE.Matrix4().makeRotationY(ry).setPosition(mx, 2.26, mz));
        for (let t = 0; t <= len; t += 11) { k.box(0.9, 2.9, 0.9, x1 + tx * t, 0, z1 + tz * t, K.brick, { fh: 2.9, style: 10 }, -ry + Math.PI / 2); k.box(1.05, 0.2, 1.05, x1 + tx * t, 2.9, z1 + tz * t, col('#9C5A44'), null, -ry + Math.PI / 2); }
        for (let t = 0; t <= len; t += 3.2) k.cyl(0.05, 0.05, 1.8, x1 + tx * t, 2.3, z1 + tz * t, dark, 6);
        k.geo(new THREE.BoxGeometry(0.05, 0.05, len), dark, new THREE.Matrix4().makeRotationY(ry).setPosition(mx, 4.1, mz));
        chain.push([mx, 3.2, mz, ry, len, 1.8]);
        // silver rail on the road side (outer side of the edge facing away from the centre)
        const nx = -tz, nz = tx, out = (nx * (mx - cx) + nz * (mz - cz)) > 0 ? 1 : -1;
        if (len > 30 && (nz * out) > 0.7) { for (let t = 0; t <= len; t += 3) k.cyl(0.05, 0.05, 1.0, x1 + tx * t + nx * out * 1.6, 0, z1 + tz * t + nz * out * 1.6, steel, 6); for (const y of [0.55, 1.0]) k.geo(new THREE.BoxGeometry(0.07, 0.07, len), steel, new THREE.Matrix4().makeRotationY(ry).setPosition(mx + nx * out * 1.6, y, mz + nz * out * 1.6)); }
        W.addSolid([[x1, z1], [x2, z2], [x2 - tz * 0.4, z2 + tx * 0.4], [x1 - tz * 0.4, z1 + tx * 0.4]], 4.1, null, 0);
      }
      for (const [kind, x, z] of (W.data.X.p || [])) {
        if (!pointInRing(x, z, ring)) continue;
        if (kind === 'portal') { for (const sd of [-1, 1]) { k.box(0.5, 13, 0.5, x, 0, z + sd * 4, steel); } k.box(0.6, 0.6, 9, x, 12.4, z, steel); for (const sd of [-2, 0, 2]) k.cyl(0.18, 0.18, 1.4, x, 11, z + sd * 1.6, col('#7E8F86'), 8); }
        else if (kind === 'transformer') { k.box(4.2, 3.4, 3.2, x, 0, z, col('#8E969A')); for (let j = -1; j <= 1; j++) { k.box(0.25, 2.6, 2.8, x + 2.3, 0.4, z + j * 0.9, col('#7C8488')); k.cyl(0.14, 0.2, 1.6, x + j * 1.1, 3.4, z, col('#6E7F76'), 8); } k.box(1.2, 1.4, 1.2, x - 1.8, 3.4, z + 1, col('#8E969A')); W.addSolid(circleRing(x, z, 2.6, 8), 4, null, 0); }
        else if (kind === 'switch') { for (let j = -1; j <= 1; j++) { k.box(0.3, 3.6, 0.3, x, 0, z + j * 1.6, steel); k.cyl(0.14, 0.14, 1.2, x, 3.6, z + j * 1.6, col('#7E8F86'), 8); } k.box(0.3, 0.3, 3.6, x, 4.6, z, steel); }
      }
      for (const [x, z] of ring.slice(0, 4)) { const [qx, qz] = [x + (cx - x) * 0.08, z + (cz - z) * 0.08]; k.cyl(0.18, 0.3, 19, qx, 0, qz, steel, 6); }
    }
    // masts: monopole with sector antennas; the compound replaces any small mapped building around it
    for (const [kind, x, z] of (W.data.X?.p || [])) {
      if (kind !== 'mast' || Math.abs(x) > 3000 || Math.abs(z) > 3000) continue;
      const host = W.data.B.find(b => { if (b.n) return false; const rr = []; for (let i = 0; i < b.p.length; i += 2) rr.push([b.p[i] / 10, b.p[i + 1] / 10]); return pointInRing(x, z, rr) && ringArea(rr) < 2500; });
      if (!host && this._inBuilding(x, z)) continue;
      if (host) {
        W.skipIds.add(host.i);
        const rr = []; for (let i = 0; i < host.p.length; i += 2) rr.push([host.p[i] / 10, host.p[i + 1] / 10]);
        this.group.add(decal(shapeOf(rr), '#B4B0A6', 0.05, 2));
        for (let i = 0; i < rr.length; i++) { const [x1, z1] = rr[i], [x2, z2] = rr[(i + 1) % rr.length], len = Math.hypot(x2 - x1, z2 - z1); if (len < 1) continue; const ry = Math.atan2((x2 - x1) / len, (z2 - z1) / len); chain.push([(x1 + x2) / 2, 1.2, (z1 + z2) / 2, ry, len, 2.4]); for (let t = 0; t <= len; t += 3) k.cyl(0.05, 0.05, 2.5, x1 + (x2 - x1) * t / len, 0, z1 + (z2 - z1) * t / len, steel, 6); W.addSolid([[x1, z1], [x2, z2], [x2 + 0.1, z2 + 0.1], [x1 + 0.1, z1 + 0.1]], 2.5, null, 0); }
        const [hx, hz] = centroid(rr); k.box(4, 3, 3, hx + 6, 0, hz + 3, col('#D9D6CE')); k.box(3, 2.4, 2.5, hx - 5, 0, hz - 5, col('#E4E2DC'));
      }
      k.cyl(0.42, 0.85, 45, x, 0, z, col('#C4C8CA'), 12);
      for (const y of [36, 41]) { k.cyl(2.6, 2.6, 0.25, x, y, z, steel, 3); for (let a = 0; a < 3; a++) for (const o of [-0.8, 0.8]) { const th = a / 3 * Math.PI * 2, px = x + Math.cos(th) * 2.4 - Math.sin(th) * o, pz = z + Math.sin(th) * 2.4 + Math.cos(th) * o; k.box(0.35, 2.4, 0.9, px, y - 0.2, pz, col('#E3E5E4'), null, -th); } }
      W.addSolid(circleRing(x, z, 0.9, 8), 45, null, 0);
    }
    if (k.parts.length) this.group.add(k.mesh(this.mat));
    if (chain.length) { const mat = new THREE.MeshBasicMaterial({ color: '#1E2022', transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }); for (const [x, y, z, ry, len, h] of chain) { const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mat); m.position.set(x, y + (h > 2 ? 0 : 0), z); m.rotation.y = ry + Math.PI / 2; this.group.add(m); } }
  }

  _towersCluster(c) {
    const L = this._place('Towers at Knights Plaza', /tower/i, [c[0], c[1], 0, 'fixed'], 60);
    const k = new Kit();
    const spots = [[-55, -40, 0], [55, -40, 0], [-55, 40, 0], [55, 40, 0]];
    spots.forEach(([x, z], i) => {
      k.box(58, 4.6, 22, x, 0, z, col('#5C7880'), { fh: 4.6, style: 3 });               // retail ground floor
      k.box(58, 24, 22, x, 4.6, z, i % 2 ? K.stucco : K.stuccoWarm, { fh: 3.3, style: 1 });
      k.box(10, 26, 23, x + (i % 2 ? -18 : 18), 4.6, z, K.terra, { fh: 3.3, style: 1 });
      k.box(59, 1.2, 23, x, 28.6, z, K.white);
      L.solid(L.rect(58, 22, x, z), 30);
    });
    // plaza paving
    k.box(120, 0.08, 56, 0, 0, 0, K.concrete);
    L.mesh = k.mesh(this.mat);
    L.label(L.rect(180, 130));
    L.travel(0, 0, 55, -40);
  }

  // ---------- Recreation and Wellness Center ----------
  rwc(c) {
    const L = this._place('Recreation and Wellness Center', /recreation and wellness|wellness center/i, [c[0], c[1], 0, 'fixed']);
    const k = new Kit(), w = 118, d = 66;
    k.box(w, 15, d, 0, 0, 0, col('#E4E1D8'), { fh: 5, style: 2 });
    k.box(44, 17, 10, -20, 0, -d / 2 - 4, col('#4A6B76'), { fh: 4.2, style: 3 });   // glass front
    k.box(46, 1, 14, -20, 17, -d / 2 - 4, K.white);
    k.box(w + 1, 1.2, d + 1, 0, 14, 0, K.terra);
    // leisure pool beside it
    k.box(44, 0.3, 24, w / 2 + 34, 0, 0, K.concrete);
    L.mesh = k.mesh(this.mat);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(40, 20).rotateX(-Math.PI / 2), new THREE.MeshPhongMaterial({ color: '#4FB3C4', specular: '#ffffff', shininess: 100 }));
    pool.position.set(w / 2 + 34, 0.34, 0); L.g.add(pool);
    L.solid(L.rect(w, d), 15); L.solid(L.rect(44, 10, -20, -d / 2 - 4), 17);
    L.label(L.rect(w + 80, d + 20));
    L.travel(-20, -d / 2 - 36, -20, 0);
  }

  // ---------- Arboretum ----------
  arboretum(c) {
    const W = this.world, sz = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; s += x1 * z2 - x2 * z1; } return Math.abs(s / 2); };
    const cands = W.areas.filter(a => /arboretum/i.test(a.n || '')).sort((a, b) => sz(b.ring) - sz(a.ring));
    const area = cands.find(a => { const [x, z] = centroid(a.ring); return pointInRing(x, z, a.ring); }) || cands[0];
    const [cx, cz] = area ? centroid(area.ring) : c;
    const L = this._place('UCF Arboretum', null, [cx, cz, 0]);
    const k = new Kit(), R = 60, n = 36;
    // boardwalk loop on posts
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2, r0 = R + Math.sin(a0 * 3) * 12, r1 = R + Math.sin(a1 * 3) * 12;
      const x0 = Math.cos(a0) * r0, z0 = Math.sin(a0) * r0, x1 = Math.cos(a1) * r1, z1 = Math.sin(a1) * r1;
      const len = Math.hypot(x1 - x0, z1 - z0), ry = -Math.atan2(z1 - z0, x1 - x0);
      k.box(len + 0.2, 0.15, 2.4, (x0 + x1) / 2, 0.45, (z0 + z1) / 2, K.wood, null, ry);
      k.box(0.2, 0.6, 0.2, x0, 0, z0, col('#6E5238'));
    }
    // welcome kiosk with a terracotta roof
    k.box(6, 3, 4, -R - 14, 0, 0, K.wood); k.geo(new THREE.ConeGeometry(5, 2, 4).rotateY(Math.PI / 4), K.terra, new THREE.Matrix4().makeTranslation(-R - 14, 4, 0));
    L.mesh = k.mesh(this.mat);
    L.solid(L.rect(6, 4, -R - 14, 0), 3);
    L.label(area ? area.ring.map(([x, z]) => [x - cx, z - cz]) : L.circle(R + 40));
    L.travel(-R - 26, 6, 0, 0);
  }

  update(dt) {}
}

// ---------- painted textures ----------
function sealTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  g.fillStyle = '#E9E2D3'; g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#1E1C1A'; g.beginPath(); g.arc(256, 256, 250, 0, 7); g.fill();
  g.strokeStyle = '#E8B422'; g.lineWidth = 14; g.beginPath(); g.arc(256, 256, 236, 0, 7); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.arc(256, 256, 200, 0, 7); g.stroke();
  // stars around the rim
  g.fillStyle = '#E8B422';
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; g.beginPath(); g.arc(256 + Math.cos(a) * 218, 256 + Math.sin(a) * 218, 4, 0, 7); g.fill(); }
  // a generic winged horse in profile (not the university seal)
  g.save(); g.translate(256, 262); g.fillStyle = '#E8B422'; g.strokeStyle = '#E8B422'; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.ellipse(-6, 34, 64, 30, -0.05, 0, 7); g.fill();                                   // barrel
  g.beginPath(); g.moveTo(40, 22); g.quadraticCurveTo(60, -10, 70, -38); g.lineTo(94, -30); g.quadraticCurveTo(82, 6, 62, 40); g.fill(); // neck
  g.beginPath(); g.moveTo(66, -44); g.lineTo(112, -24); g.quadraticCurveTo(120, -14, 110, -8); g.lineTo(86, -14); g.closePath(); g.fill(); // head
  g.beginPath(); g.moveTo(70, -44); g.lineTo(74, -62); g.lineTo(82, -42); g.fill();                    // ear
  g.lineWidth = 11;
  for (const [x0, y0, x1, y1, x2, y2] of [[36, 50, 54, 78, 46, 108], [20, 54, 30, 84, 26, 110], [-44, 50, -58, 78, -46, 106], [-30, 54, -34, 84, -26, 110]]) {
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.lineTo(x2, y2); g.stroke();                  // legs
  }
  g.lineWidth = 9; g.beginPath(); g.moveTo(-66, 26); g.quadraticCurveTo(-104, 30, -96, 88); g.stroke(); // tail
  g.beginPath(); g.moveTo(-20, 12);                                                                    // wing, swept up and back
  g.quadraticCurveTo(-30, -50, -96, -110); g.lineTo(-70, -92); g.lineTo(-84, -76); g.lineTo(-56, -66); g.lineTo(-66, -48); g.lineTo(-38, -40);
  g.quadraticCurveTo(-20, -6, 16, 10); g.closePath(); g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function muralTexture(len = 60) {
  const W = 2048, Hh = Math.max(40, Math.round(W * 1.5 / Math.max(10, len)));
  const c = document.createElement('canvas'); c.width = W; c.height = Hh; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#1F4FA8'); gr.addColorStop(1, '#2F7FC9');
  g.fillStyle = gr; g.fillRect(0, 0, W, Hh);
  const cols = ['#F08A2C', '#F5C83A', '#3FB6C9', '#8FD3F0', '#E5553B', '#1C2E6E'];
  let s = 7; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 46; i++) {
    g.fillStyle = cols[i % cols.length]; g.beginPath();
    const x = R() * W, y = R() * Hh, rx = 30 + R() * 120, ry = Hh * (0.2 + R() * 0.5);
    g.ellipse(x, y, rx, ry, R() * 3, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = '#FFFFFF'; g.font = `800 ${Math.round(Hh * 0.52)}px Archivo, Arial, sans-serif`; g.textBaseline = 'middle';
  g.fillText('JOHN T. WASHINGTON CENTER', W * 0.3, Hh * 0.55);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function stadiumFieldTexture() {   // 122 x 62 m: black border, field 110 x 48.8 with green end zones, white KNIGHTS
  const c = document.createElement('canvas'), S = 10; c.width = 122 * S; c.height = 62 * S; const g = c.getContext('2d');
  g.fillStyle = '#1C1E1D'; g.fillRect(0, 0, c.width, c.height);
  const x0 = 6 * S, y0 = 6.6 * S, fw = 110 * S, fh = 48.8 * S, ez = 9.14 * S;
  for (let i = 0; i < 20; i++) { g.fillStyle = i % 2 ? '#4F8A35' : '#5A9A3D'; g.fillRect(x0 + ez + i * (fw - 2 * ez) / 20, y0, (fw - 2 * ez) / 20 + 1, fh); }
  g.fillStyle = '#548F38'; g.fillRect(x0, y0, ez, fh); g.fillRect(x0 + fw - ez, y0, ez, fh);
  g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(x0, y0, fw, fh);
  for (let i = 0; i <= 20; i++) { const x = x0 + ez + i * (fw - 2 * ez) / 20; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + fh); g.stroke(); }
  g.fillStyle = '#ffffff'; g.font = `900 ${Math.round(5.6 * S)}px Archivo, Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.strokeStyle = '#111'; g.lineWidth = 6;
  for (const [x, r] of [[x0 + ez / 2, -Math.PI / 2], [x0 + fw - ez / 2, Math.PI / 2]]) { g.save(); g.translate(x, y0 + fh / 2); g.rotate(r); g.strokeText('KNIGHTS', 0, 0); g.fillText('KNIGHTS', 0, 0); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function soccerTexture() {
  const c = document.createElement('canvas'); c.width = 1050; c.height = 680; const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) { g.fillStyle = i % 2 ? '#4E8B36' : '#58963D'; g.fillRect(i * 75, 0, 76, 680); }
  g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(20, 20, 1010, 640); g.beginPath(); g.moveTo(525, 20); g.lineTo(525, 660); g.stroke();
  g.beginPath(); g.arc(525, 340, 91, 0, 7); g.stroke();
  for (const [x, w] of [[20, 165], [1030 - 165, 165]]) g.strokeRect(x, 138, w, 404);
  for (const [x, w] of [[20, 55], [1030 - 55, 55]]) g.strokeRect(x, 248, w, 184);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function fieldTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 466; const g = c.getContext('2d');
  for (let i = 0; i < 20; i++) { g.fillStyle = i % 2 ? '#5C973C' : '#67A445'; g.fillRect(i * 51.2, 0, 51.2, 466); }
  g.fillStyle = '#1E1C1A'; g.fillRect(0, 0, 85, 466); g.fillRect(939, 0, 85, 466);
  g.strokeStyle = '#ffffff'; g.lineWidth = 3;
  for (let i = 0; i <= 20; i++) { const x = 85 + i * (854 / 20); g.beginPath(); g.moveTo(x, 20); g.lineTo(x, 446); g.stroke(); }
  g.strokeRect(85, 20, 854, 426);
  g.fillStyle = '#FFFFFF'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.save(); g.translate(42, 233); g.rotate(-Math.PI / 2); g.fillText('KNIGHTS', 0, 0); g.restore();
  g.save(); g.translate(982, 233); g.rotate(Math.PI / 2); g.fillText('KNIGHTS', 0, 0); g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
