// The map: ground, paths, ordinary buildings, trees, water, lamps, plus collision and place-name lookups.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { patchWorld, U } from './look.js';

export const PAL = {
  stucco: ['#D8CEBE', '#E1D7C6', '#CFC3AD', '#DCD3C3', '#D3C7B3'],
  concrete: '#DAD7CF', terracotta: '#A65943', glass: '#3A5663', oak: '#384F32',
  lawn: '#7E9A4E', lawn2: '#8AA557', scrub: '#8C9358', sand: '#CDBF98', asphalt: '#6E6E6A', aisle: '#7A7975',
  walk: '#DAD7CF', water: '#3F7F8C', pitch: '#5F9A3E', track: '#A65943', roofFlat: '#CBC6BC', roofRes: '#A65943',
};

const rnd = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const dec = (arr) => { const o = []; for (let i = 0; i < arr.length; i += 2) o.push([arr[i] / 10, arr[i + 1] / 10]); return o; };
export function signedArea(r) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
export function pointInRing(x, z, r) {
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
export function centroid(r) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }

// Uniform grid of polygons, used for collision, camera tests and names.
class Grid {
  constructor(cell = 24) { this.cell = cell; this.m = new Map(); }
  key(i, j) { return i * 100003 + j; }
  add(item, minx, minz, maxx, maxz) {
    const c = this.cell;
    for (let i = Math.floor(minx / c); i <= Math.floor(maxx / c); i++)
      for (let j = Math.floor(minz / c); j <= Math.floor(maxz / c); j++) {
        const k = this.key(i, j); let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push(item);
      }
  }
  at(x, z) { return this.m.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) || EMPTY; }
}
const EMPTY = [];

export class World {
  constructor(scene, data, opts) {
    this.scene = scene; this.data = data; this.opts = opts;
    const [x0, z0, x1, z1] = data.bb; this.bb = { x0, z0, x1, z1 };
    this.solids = new Grid(24);   // {ring, h, y0, name}
    this.names = [];              // {name, ring, cx, cz, imp}
    this.areas = data.A.map(a => ({ k: a.k, n: a.n, ring: dec(a.p), holes: (a.hs || []).map(dec) }));
    this.pond = this.areas.find(a => a.k === 'water' && /reflecting/i.test(a.n || ''));
    this.skipIds = new Set();
    if (this.pond) {
      const [cx, cz] = centroid(this.pond.ring); this.pondC = [cx, cz];
      this.pondR = Math.max(...this.pond.ring.map(([x, z]) => Math.hypot(x - cx, z - cz)));
    }
    this.group = new THREE.Group(); scene.add(this.group);
  }

  // Landmarks call this before build() to claim (and hide) the map building they replace.
  claim(re, near, radius = 140) {
    let best = null, bd = 1e9;
    for (const b of this.data.B) {
      if (!b.n || !re.test(b.n)) continue;
      const r = dec(b.p), [cx, cz] = centroid(r), d = near ? Math.hypot(cx - near[0], cz - near[1]) : 0;
      if (d < radius && d < bd) { bd = d; best = { b, ring: r, cx, cz }; }
    }
    if (!best) return null;
    this.skipIds.add(best.b.i);
    // principal axis of the footprint
    let sxx = 0, szz = 0, sxz = 0;
    for (const [x, z] of best.ring) { const dx = x - best.cx, dz = z - best.cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    best.angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    best.h = best.b.h / 10; best.name = best.b.n;
    return best;
  }

  addSolid(ring, h, name = null, y0 = 0) {
    let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
    for (const [x, z] of ring) { mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mnz = Math.min(mnz, z); mxz = Math.max(mxz, z); }
    const s = { ring, h, y0, name, minx: mnx, maxx: mxx, minz: mnz, maxz: mxz };
    this.solids.add(s, mnx - 1, mnz - 1, mxx + 1, mxz + 1);
    return s;
  }
  addName(name, ring, imp = 0) { const [cx, cz] = centroid(ring); this.names.push({ name, ring, cx, cz, imp }); }

  // Walkable raised decks (bridges, boardwalks): segments a->b with half-width hw, deck height ya at a, yb at b.
  addDeck(ax, az, bx, bz, hw, ya, yb) {
    if (!this.decks) this.decks = new Map();
    const d = { ax, az, bx, bz, hw, ya, yb }, x0 = Math.floor((Math.min(ax, bx) - hw) / 16), x1 = Math.floor((Math.max(ax, bx) + hw) / 16), z0 = Math.floor((Math.min(az, bz) - hw) / 16), z1 = Math.floor((Math.max(az, bz) + hw) / 16);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const k = i + ',' + j; if (!this.decks.has(k)) this.decks.set(k, []); this.decks.get(k).push(d); }
  }
  deckAt(x, z) {
    const L = this.decks && this.decks.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)); if (!L) return null;
    let best = null;
    for (const d of L) {
      const dx = d.bx - d.ax, dz = d.bz - d.az, l2 = dx * dx + dz * dz || 1, t = ((x - d.ax) * dx + (z - d.az) * dz) / l2;
      if (t < -0.05 || t > 1.05) continue;
      const tc = Math.max(0, Math.min(1, t)), px = d.ax + dx * tc - x, pz = d.az + dz * tc - z;
      if (px * px + pz * pz > d.hw * d.hw) continue;
      const y = d.ya + (d.yb - d.ya) * tc; if (best === null || y > best) best = y;
    }
    return best;
  }
  // Sunken terrain (the cypress swamp): a height grid {x0, z0, cs, nx, nz, h} with h <= 0.
  setSwamp(sw) { this.swamp = sw; }
  swampH(x, z) {
    const s = this.swamp; if (!s) return 0;
    const fx = (x - s.x0) / s.cs, fz = (z - s.z0) / s.cs; if (fx < 0 || fz < 0 || fx >= s.nx - 1 || fz >= s.nz - 1) return 0;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, H = s.h, n = s.nx;
    return (H[j * n + i] * (1 - u) + H[j * n + i + 1] * u) * (1 - v) + (H[(j + 1) * n + i] * (1 - u) + H[(j + 1) * n + i + 1] * u) * v;
  }
  // Raised polygon pads (planter beds etc.): you jump up onto them; walking into them is blocked by the 0.5 m step rule.
  addPad(ring, h) { if (!this.pads) this.pads = []; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } this.pads.push({ ring, h, x0, x1, z0, z1 }); }
  padAt(x, z) { let b = null; if (this.pads) for (const p of this.pads) if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && pointInRing(x, z, p.ring) && (b === null || p.h > b)) b = p.h; return b; }
  heightAt(x, z) {
    const pd = this.pads ? this.padAt(x, z) : null; if (pd !== null) return pd;
    const dk = this.decks ? this.deckAt(x, z) : null;
    if (dk !== null) return dk;
    if (this.swamp) { const sh = this.swampH(x, z); if (sh < -0.02) return sh; }
    if (this.pond && this.pondR && Math.hypot(x - this.pondC[0], z - this.pondC[1]) < this.pondR + 1 && pointInRing(x, z, this.pond.ring)) return -0.95;
    return 0;
  }
  inWater(x, z) { return this.heightAt(x, z) < -0.5; }

  solidAt(x, z, y = 0) {
    for (const s of this.solids.at(x, z)) {
      if (x < s.minx || x > s.maxx || z < s.minz || z > s.maxz) continue;
      if (y < s.y0 + s.h && y >= s.y0 - 0.5 && pointInRing(x, z, s.ring)) return s;
    }
    return null;
  }

  // Push a circle (x, z, r) out of every solid nearby. Returns the corrected position.
  collide(p, r) {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const s of this.solids.at(p.x, p.z)) {
        if (p.x < s.minx - r || p.x > s.maxx + r || p.z < s.minz - r || p.z > s.maxz + r) continue;
        if (p.y > s.y0 + s.h - 0.2 || p.y + 1.7 < s.y0) continue;
        const ring = s.ring, inside = pointInRing(p.x, p.z, ring);
        let bd = 1e9, bx = 0, bz = 0;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[(i + 1) % ring.length];
          const dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1e-9;
          const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[1]) * dz) / L));
          const qx = a[0] + t * dx, qz = a[1] + t * dz, d = Math.hypot(p.x - qx, p.z - qz);
          if (d < bd) { bd = d; bx = qx; bz = qz; }
        }
        if (inside || bd < r) {
          let nx = p.x - bx, nz = p.z - bz; const L = Math.hypot(nx, nz) || 1e-6; nx /= L; nz /= L;
          if (inside) { nx = -nx; nz = -nz; }
          p.x = bx + nx * (r + 0.001); p.z = bz + nz * (r + 0.001); moved = true;
        }
      }
      if (!moved) break;
    }
    return p;
  }

  placeAt(x, z) {
    let best = null, bs = 14;
    for (const n of this.names) {
      let d;
      if (n.line) {
        d = 1e9; const r = n.ring;
        for (let i = 0; i < r.length - 1; i++) {
          const [ax, az] = r[i], [bx, bz] = r[i + 1], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz));
        }
        d = d > 9 ? 1e9 : d + 6;
      } else {
        if (Math.hypot(x - n.cx, z - n.cz) > 320) continue;
        if (pointInRing(x, z, n.ring)) d = 0;
        else { d = 1e9; const r = n.ring; for (let i = 0; i < r.length; i++) { const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1e-9; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz)); } }
      }
      const s = d - n.imp * 3;
      if (d < 14 && s < bs) { bs = s; best = n; }
    }
    return best;
  }

  build(onProgress) {
    const tex = this._paintGround(); onProgress(0.3);
    this._ground(tex);
    this._swampMesh();
    this._roads(); onProgress(0.5);
    this._buildings(); onProgress(0.7);
    this._water();
    this._trees(); onProgress(0.9);
    this._lamps();
    for (const a of this.areas) if (a.n && a.k !== 'campus') this.addName(a.n, a.ring, a.k === 'grass' ? 0.5 : 0);
  }

  _paintGround() {
    const { x0, z0, x1, z1 } = this.bb, W = (x1 - x0), H = (z1 - z0);
    const big = !this.opts.mobile, cw = big ? 2048 : 1024, ch = Math.round(cw * H / W);
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const g = cv.getContext('2d'), sx = cw / W, sz = ch / H;
    this.groundScale = { sx, sz };
    const path = (ring, holes) => {
      g.beginPath();
      for (const r of [ring, ...(holes || [])]) r.forEach(([x, z], i) => { const px = (x - x0) * sx, pz = (z - z0) * sz; i ? g.lineTo(px, pz) : g.moveTo(px, pz); });
      g.closePath();
    };
    g.fillStyle = PAL.scrub; g.fillRect(0, 0, cw, ch);
    // macro patches
    const R = rnd(7);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = R() < 0.5 ? 'rgba(118,128,70,0.18)' : 'rgba(170,165,110,0.16)';
      g.beginPath(); g.arc(R() * cw, R() * ch, 4 + R() * 30, 0, 7); g.fill();
    }
    const order = ['campus', 'sand', 'scrub', 'wet', 'wood', 'grass', 'lot', 'pitch', 'track', 'plaza'];
    const col = { campus: PAL.lawn, sand: PAL.sand, scrub: PAL.scrub, wet: '#6F8A55', wood: '#55663A', grass: PAL.lawn, lot: PAL.asphalt, pitch: PAL.pitch, track: PAL.track, plaza: PAL.concrete };
    for (const k of order) for (const a of this.areas) if (a.k === k) {
      g.fillStyle = col[k]; path(a.ring, a.holes); g.fill('evenodd');
      if (k === 'lot') { g.strokeStyle = 'rgba(240,240,235,0.55)'; g.lineWidth = 0.6; g.stroke(); }
    }
    // lawn dabs
    for (let i = 0; i < 4000; i++) { g.fillStyle = R() < 0.5 ? 'rgba(150,175,90,0.12)' : 'rgba(80,105,55,0.12)'; g.beginPath(); g.arc(R() * cw, R() * ch, 1 + R() * 5, 0, 7); g.fill(); }
    // building aprons: concrete skirt around every building
    g.fillStyle = PAL.concrete; g.strokeStyle = PAL.concrete; g.lineJoin = 'round';
    for (const b of this.data.B) { path(dec(b.p)); g.lineWidth = 5 * sx; g.stroke(); g.fill(); }
    // pond hole (alpha 0 = cut out)
    if (this.pond) { g.globalCompositeOperation = 'destination-out'; path(this.pond.ring); g.fill(); g.globalCompositeOperation = 'source-over'; }
    if (this.swamp) {   // cut the sunken cells out of the flat ground; the swamp mesh fills them
      const S = this.swamp, H = S.h, n = S.nx; g.globalCompositeOperation = 'destination-out';
      for (let j = 0; j < S.nz - 1; j++) for (let i = 0; i < n - 1; i++) {
        if (Math.min(H[j * n + i], H[j * n + i + 1], H[(j + 1) * n + i], H[(j + 1) * n + i + 1]) > -0.05) continue;
        const x = S.x0 + i * S.cs + 0.15, z = S.z0 + j * S.cs + 0.15; g.fillRect((x - x0) * sx, (z - z0) * sz, (S.cs - 0.3) * sx, (S.cs - 0.3) * sz);
      }
      g.globalCompositeOperation = 'source-over';
    }
    this.groundCanvas = cv;
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  }

  _swampMesh() {
    const S = this.swamp; if (!S) return;
    const H = S.h, n = S.nx, act = new Uint8Array(S.nx * S.nz);
    for (let j = 0; j < S.nz - 1; j++) for (let i = 0; i < n - 1; i++) if (Math.min(H[j * n + i], H[j * n + i + 1], H[(j + 1) * n + i], H[(j + 1) * n + i + 1]) <= -0.05) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n - 1 && jj < S.nz - 1) act[jj * n + ii] = 1; }
    const pos = [], colr = [], top = new THREE.Color('#7E9150'), bot = new THREE.Color('#3B472A'), wet = new THREE.Color('#2F3B26'), c = new THREE.Color();
    let seed = 3; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const g1 = new THREE.Color('#8DB05A'), g2 = new THREE.Color('#78A04C');
    const vtx = (i, j) => { const h = H[j * n + i], t = Math.min(1, -h / 1.6); let wd = !S.w; if (S.w) for (let a = -2; a <= 2 && !wd; a++) for (let b = -2; b <= 2; b++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n && jj < S.nz && S.w[jj * n + ii]) { wd = true; break; } }
      if (wd) { c.copy(top).lerp(bot, t); if (t > 0.9 && R() < 0.35) c.lerp(wet, 0.6); } else c.copy(g1).lerp(g2, t);
      pos.push(S.x0 + i * S.cs, h, S.z0 + j * S.cs); colr.push(c.r, c.g, c.b); };
    for (let j = 0; j < S.nz - 1; j++) for (let i = 0; i < n - 1; i++) if (act[j * n + i]) { vtx(i, j); vtx(i, j + 1); vtx(i + 1, j); vtx(i + 1, j); vtx(i, j + 1); vtx(i + 1, j + 1); }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.computeVertexNormals();
    const m = patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }), { ground: true });
    const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.name = 'swamp'; this.group.add(mesh);
  }

  _ground(tex) {
    const { x0, z0, x1, z1 } = this.bb;
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0); geo.rotateX(-Math.PI / 2);
    geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const m = patchWorld(new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5 }), { ground: true });
    const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; mesh.name = 'ground';
    this.group.add(mesh);
    // Wide outer ground (a frame around the map rectangle) so the horizon is not an edge.
    const mx = (x1 - x0) * 0.6 + 6000, mz = (z1 - z0) * 0.6 + 6000, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const fr = new THREE.Shape([new THREE.Vector2(cx - mx, -(cz - mz)), new THREE.Vector2(cx + mx, -(cz - mz)), new THREE.Vector2(cx + mx, -(cz + mz)), new THREE.Vector2(cx - mx, -(cz + mz))]);
    fr.holes.push(new THREE.Path([new THREE.Vector2(x0 + 0.5, -(z0 + 0.5)), new THREE.Vector2(x0 + 0.5, -(z1 - 0.5)), new THREE.Vector2(x1 - 0.5, -(z1 - 0.5)), new THREE.Vector2(x1 - 0.5, -(z0 + 0.5))]));
    const fg = new THREE.ShapeGeometry(fr); fg.rotateX(-Math.PI / 2);
    const outer = new THREE.Mesh(fg, patchWorld(new THREE.MeshLambertMaterial({ color: '#7F8A52' }), { ground: true }));
    outer.position.y = -0.03; outer.receiveShadow = true;
    const fill = new THREE.Group();
    this.group.add(outer, fill);
  }

  _roads() {
    const parts = { road: [], walk: [], aisle: [] };
    const Y = { road: 0.03, aisle: 0.025, walk: 0.06 };
    for (const r of this.data.R) {
      const k = parts[r.k] ? r.k : 'walk', pts = dec(r.p), w = r.w / 20, y = Y[k];
      const pos = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        if (this.swamp && this.swampH(ax, az) < -0.25 && this.swampH(bx, bz) < -0.25) continue;
        if (this.noPath && this.noPath((ax + bx) / 2, (az + bz) / 2) && this.noPath(ax, az) && this.noPath(bx, bz)) continue;
        let dx = bx - ax, dz = bz - az; const L = Math.hypot(dx, dz) || 1; const nx = -dz / L * w, nz = dx / L * w;
        pos.push(ax + nx, y, az + nz, bx + nx, y, bz + nz, ax - nx, y, az - nz, ax - nx, y, az - nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz);
      }
      for (let i = 0; i < pts.length; i++) { // round joins
        const [cx, cz] = pts[i], n = 10; if (this.swamp && this.swampH(cx, cz) < -0.25) continue; if (this.noPath && this.noPath(cx, cz)) continue;
        for (let j = 0; j < n; j++) {
          const a0 = j / n * Math.PI * 2, a1 = (j + 1) / n * Math.PI * 2;
          pos.push(cx, y - 0.002, cz, cx + Math.cos(a1) * w, y - 0.002, cz + Math.sin(a1) * w, cx + Math.cos(a0) * w, y - 0.002, cz + Math.sin(a0) * w);
        }
      }
      parts[k].push(...pos);
      if (r.n) this.names.push({ name: r.n, ring: pts, line: true, imp: -1, cx: 0, cz: 0 });
    }
    const col = { road: PAL.asphalt, walk: PAL.walk, aisle: PAL.aisle };
    for (const k in parts) {
      if (!parts[k].length) continue;
      const g = new THREE.BufferGeometry(); const arr = new Float32Array(parts[k]);
      // make every triangle face up
      for (let i = 0; i < arr.length; i += 9) {
        const ux = arr[i + 3] - arr[i], uz = arr[i + 5] - arr[i + 2], vx = arr[i + 6] - arr[i], vz = arr[i + 8] - arr[i + 2];
        if (uz * vx - ux * vz < 0) { for (let c = 0; c < 3; c++) { const t = arr[i + 3 + c]; arr[i + 3 + c] = arr[i + 6 + c]; arr[i + 6 + c] = t; } }
      }
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3)); g.computeVertexNormals();
      const m = patchWorld(new THREE.MeshLambertMaterial({ color: col[k], polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { ground: true });
      const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.name = 'paths-' + k; this.group.add(mesh);
    }
  }

  _buildings() {
    const chunks = new Map(), CH = 250;
    const C = (h) => new THREE.Color(h);
    for (const b of this.data.B) {
      if (this.skipIds.has(b.i)) continue;
      const ring = dec(b.p); if (ring.length < 3) continue;
      const holes = (b.hs || []).map(dec);
      const h = Math.max(3, b.h / 10), y0 = (b.m || 0) / 10;
      const R = rnd(Math.abs(b.i) + 3);
      let wall, roof, style, fh;
      if (b.c) {
        // researched look baked into world.json (tools/build_world.py + tools/ucf_buildings.json)
        const j = 1 + (R() - 0.5) * 0.06;
        wall = C(b.c).multiplyScalar(j); roof = C(b.rc || PAL.roofFlat);
        style = b.s ?? 1; fh = b.f ? b.f / 10 : (b.l ? (h - 1.2) / b.l : 3.9);
        if (h < 4.5 && style !== 4) style = 0;
        const [cx, cz] = centroid(ring);
        const key = Math.floor(cx / CH) + ',' + Math.floor(cz / CH);
        let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { pos: [], col: [], fac: [], top: [] });
        const hip = b.rf === 'hip' && !holes.length ? this._hipFrame(ring) : null;
        this._extrude(ch, ring, holes, y0, y0 + h, wall, roof, style + (b.br ? 10 : 0), fh, !!hip);
        if (hip) this._hipRoof(ch, hip, y0 + h, roof);
        const ac = b.ac ? C(b.ac) : null, top = y0 + h;
        if (ac && b.ab === 'cap') this._band(ch, ring, top - 0.8, top, ac);
        if (ac && b.ab === 'floors') { this._band(ch, ring, top - 0.9, top, ac); for (let f = 1; f < (b.l || 1); f++) this._band(ch, ring, y0 + f * fh - 0.25, y0 + f * fh + 0.15, ac); }
        if (b.bs) this._band(ch, ring, y0, y0 + fh, C(b.bs)), this._band(ch, ring, y0 + fh - 0.1, y0 + fh + 0.45, C(b.bs).multiplyScalar(1.04));   // cream cast-stone ground storey
        if (b.pil) this._pilasters(ch, ring, y0, top - 0.3, C(b.pil), b.pe || 14, b.pw || 2.6, fh);
        if (b.awn) this._awnings(ch, ring, y0 + 3.2, C(b.awn));
        if (b.st) this._stairTowers(ch, ring, y0, top, C(b.stc || b.c), C(b.st), fh);
        if (ac && b.ab === 'metal') { this._band(ch, ring, top - 1.6, top, ac); if ((b.l || 1) > 1) this._band(ch, ring, y0 + fh - 0.3, y0 + fh + 0.2, C('#E4D8C2')); }
        this.addSolid(ring, y0 + h, b.n || null, y0);
        if (b.n) this.addName(b.n, ring, 1);
        continue;
      }
      if (b.k === 'res') { wall = C(['#E3D5BC', '#D8C6A8', '#E6DCCB'][Math.floor(R() * 3)]); roof = C(PAL.roofRes); style = 1; fh = 3.3; }
      else if (b.k === 'park') { wall = C('#D2CEC5'); roof = C('#BDB9B0'); style = 2; fh = 3.2; }
      else if (b.k === 'stad' || b.k === 'hall') { wall = C('#CFCBC2'); roof = C('#C2BEB5'); style = 3; fh = 4.5; }
      else {
        wall = C(PAL.stucco[Math.floor(R() * PAL.stucco.length)]); roof = C(PAL.roofFlat);
        const s = R(); style = s < 0.5 ? 1 : s < 0.78 ? 2 : 3; fh = b.l ? (h - 1.5) / b.l : 3.9;
        if (R() < 0.18) wall = C('#C9B79C');
      }
      if (h < 4.5) style = 0;
      const [cx, cz] = centroid(ring);
      const key = Math.floor(cx / CH) + ',' + Math.floor(cz / CH);
      let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { pos: [], col: [], fac: [], top: [] });
      this._extrude(ch, ring, holes, y0, y0 + h, wall, roof, style, fh);
      // terracotta accent band on some academic buildings
      if (b.k === 'edu' && R() < 0.35 && h > 8) this._band(ch, ring, y0 + h - 1.1, y0 + h, C(PAL.terracotta));
      this.addSolid(ring, y0 + h, b.n || null, y0);
      if (b.n) this.addName(b.n, ring, 1);
    }
    this.buildingMat = patchWorld(new THREE.MeshLambertMaterial({ vertexColors: true }), { facade: true });
    for (const [k, ch] of chunks) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(ch.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(ch.col, 3));
      g.setAttribute('aFac', new THREE.Float32BufferAttribute(ch.fac, 4));
      g.setAttribute('aTop', new THREE.Float32BufferAttribute(ch.top, 1));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.buildingMat); m.castShadow = m.receiveShadow = true; m.name = 'buildings-' + k;
      this.group.add(m);
    }
  }

  // Walls + flat roof. Appends to chunk arrays (non-indexed, flat shaded).
  _extrude(ch, ring, holes, y0, y1, wall, roof, style, fh, noRoof = false) {
    const push = (p, c, f, top) => { ch.pos.push(...p); ch.col.push(c.r, c.g, c.b); ch.fac.push(...f); ch.top.push(top); };
    const walls = (r, inner) => {
      let A = signedArea(r) > 0 ? 1 : -1; if (inner) A = -A;
      let u = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // outward normal (dz,-dx)*A ; choose vertex order so the face points outward
        const nx = (b[1] - a[1]) * A, nz = -(b[0] - a[0]) * A;
        const P = [[a[0], y0, a[1], u], [b[0], y0, b[1], u + L], [b[0], y1, b[1], u + L], [a[0], y1, a[1], u]];
        // triangle (0,1,2): normal = (P1-P0) x (P2-P0)
        const e1 = [b[0] - a[0], 0, b[1] - a[1]], e2 = [b[0] - a[0], y1 - y0, b[1] - a[1]];
        const cx = e1[1] * e2[2] - e1[2] * e2[1], cz = e1[0] * e2[1] - e1[1] * e2[0];
        const ok = cx * nx + cz * nz > 0;
        const tris = ok ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const t of tris) push([P[t][0], P[t][1], P[t][2]], wall, [P[t][3], fh, style, y0], y1);
        u += L;
      }
    };
    walls(ring, false); for (const h of holes) walls(h, true);
    if (noRoof) return;
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const hv = holes.map(h => h.map(([x, z]) => new THREE.Vector2(x, z)));
    const tri = THREE.ShapeUtils.triangulateShape(contour, hv);
    const all = [...contour, ...hv.flat()];
    for (const t of tri) {
      const p = t.map(i => all[i]);
      const cross = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[1].y - p[0].y) * (p[2].x - p[0].x);
      const ord = cross < 0 ? [0, 1, 2] : [0, 2, 1]; // up-facing in x/z with +z south
      for (const o of ord) push([p[o].x, y1, p[o].y], roof, [0, 1, 0, y0], y1);
    }
  }

  // A hip roof needs a footprint close to a rectangle: returns its oriented frame, or null.
  _hipFrame(ring) {
    const [cx, cz] = centroid(ring); let sxx = 0, szz = 0, sxz = 0;
    for (const [x, z] of ring) { const dx = x - cx, dz = z - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    const a = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(a), uz = Math.sin(a);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const [x, z] of ring) { const u = (x - cx) * ux + (z - cz) * uz, v = -(x - cx) * uz + (z - cz) * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const L = u1 - u0, W = v1 - v0;
    if (L < 3 || W < 3 || Math.abs(signedArea(ring)) / (L * W) < 0.82) return null;
    const P = (u, v) => [cx + u * ux - v * uz, cz + u * uz + v * ux];
    return { c: [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], r: [P(u0 + W / 2, (v0 + v1) / 2), P(u1 - W / 2, (v0 + v1) / 2)], rise: Math.min(W / 2 * 0.47, 6), over: 0.5 };
  }

  // Vertical stripes (pilasters) standing proud of every long wall.
  _pilasters(ch, ring, y0, y1, col, every, w, fh) {
    const A = signedArea(ring) > 0 ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < every * 0.9) continue;
      const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = tz * A, nz = -tx * A, n = Math.max(1, Math.round(L / every));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n * L, cx = a[0] + tx * t, cz = a[1] + tz * t, h = w / 2;
        const r = [[cx - tx * h, cz - tz * h], [cx + tx * h, cz + tz * h], [cx + tx * h + nx * 0.55, cz + tz * h + nz * 0.55], [cx - tx * h + nx * 0.55, cz - tz * h + nz * 0.55]];
        this._extrude(ch, r, [], y0, y1, col, col, 0, fh);
      }
    }
  }

  // Sloped fabric awnings along every wall at height y.
  _awnings(ch, ring, y, col) {
    const A = signedArea(ring) > 0 ? 1 : -1, d = 1.6;
    const quad = (P) => { for (const t of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) { ch.pos.push(...P[t]); ch.col.push(col.r, col.g, col.b); ch.fac.push(0, 1, 0, 0); ch.top.push(y + 0.9); } };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 4) continue;
      const nx = (b[1] - a[1]) / L * A, nz = -(b[0] - a[0]) / L * A, ta = 0.6 / L, tb = 1 - ta;
      const p = (t, o, yy) => [a[0] + (b[0] - a[0]) * t + nx * o, yy, a[1] + (b[1] - a[1]) * t + nz * o];
      quad([p(ta, 0.1, y + 0.9), p(tb, 0.1, y + 0.9), p(tb, d, y), p(ta, d, y)]);
      quad([p(ta, d, y), p(tb, d, y), p(tb, d, y - 0.35), p(ta, d, y - 0.35)]);
    }
  }

  // Square stair towers rising above the roof at the footprint's outer corners, with pyramid roofs.
  _stairTowers(ch, ring, y0, top, wall, roof, fh) {
    const [cx, cz] = centroid(ring); let sxx = 0, szz = 0, sxz = 0;
    for (const [x, z] of ring) { const dx = x - cx, dz = z - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    const a = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(a), uz = Math.sin(a);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const [x, z] of ring) { const u = (x - cx) * ux + (z - cz) * uz, v = -(x - cx) * uz + (z - cz) * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const P = (u, v) => [cx + u * ux - v * uz, cz + u * uz + v * ux], s = 3.6;
    for (const [u, v] of [[u0 + s, v0 + s], [u1 - s, v0 + s], [u1 - s, v1 - s], [u0 + s, v1 - s]]) {
      const [x, z] = P(u, v); if (!pointInRing(x, z, ring)) continue;
      const sq = [P(u - s, v - s), P(u + s, v - s), P(u + s, v + s), P(u - s, v + s)];
      this._extrude(ch, sq, [], y0, top + 3.5, wall, wall, 1, fh, true);
      this._hipRoof(ch, { c: sq, r: [P(u, v), P(u, v)], rise: 3, over: 0.4 }, top + 3.5, roof);
    }
  }

  _hipRoof(ch, f, y, col) {
    // eaves overhang a little; faces made to point up and out
    const [cx, cz] = centroid(f.c), ov = (p) => { const dx = p[0] - cx, dz = p[1] - cz, d = Math.hypot(dx, dz) || 1; return [p[0] + dx / d * f.over, p[1] + dz / d * f.over]; };
    const c = f.c.map(ov), r0 = f.r[0], r1 = f.r[1], yt = y + f.rise, ye = y - 0.15;
    const V = (p, yy) => [p[0], yy, p[1]];
    const tri = (a, b, d, down = false) => {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const ny = e1[2] * e2[0] - e1[0] * e2[2];
      for (const p of ((ny >= 0) !== down ? [a, b, d] : [a, d, b])) { ch.pos.push(...p); ch.col.push(col.r, col.g, col.b); ch.fac.push(0, 1, 0, y); ch.top.push(yt); }
    };
    // which ridge end is nearer corners 0/3 vs 1/2
    const near = (p) => Math.hypot(p[0] - r0[0], p[1] - r0[1]) < Math.hypot(p[0] - r1[0], p[1] - r1[1]) ? r0 : r1;
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4], ra = near(f.c[i]), rb = near(f.c[(i + 1) % 4]);
      tri(V(a, ye), V(b, ye), V(rb, yt));
      if (ra !== rb) tri(V(a, ye), V(rb, yt), V(ra, yt));
    }
    // soffit underneath so the overhang is not see-through
    tri(V(c[0], ye), V(c[2], ye), V(c[1], ye), true); tri(V(c[0], ye), V(c[3], ye), V(c[2], ye), true);
  }

  _band(ch, ring, ya, yb, col) {
    const A = signedArea(ring) > 0 ? 1 : -1, o = 0.12;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (b[1] - a[1]) / L * A * o, nz = -(b[0] - a[0]) / L * A * o;
      const P = [[a[0] + nx, ya, a[1] + nz], [b[0] + nx, ya, b[1] + nz], [b[0] + nx, yb, b[1] + nz], [a[0] + nx, yb, a[1] + nz]];
      const e1 = [b[0] - a[0], b[1] - a[1]]; const cx = -e1[1] * (yb - ya), cz = e1[0] * (yb - ya);
      const ok = (cx * nx + cz * nz) < 0;
      const tris = ok ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      for (const t of tris) { ch.pos.push(...P[t]); ch.col.push(col.r, col.g, col.b); ch.fac.push(0, 1, 0, 0); ch.top.push(yb); }
    }
  }

  _water() {
    const mat = new THREE.MeshPhongMaterial({ color: PAL.water, specular: '#9FB7C4', shininess: 90, transparent: true, opacity: 0.94 });
    for (const a of this.areas) {
      if (a.k !== 'water' || a === this.pond) continue;
      const shape = new THREE.Shape(a.ring.map(([x, z]) => new THREE.Vector2(x, -z)));
      for (const h of a.holes) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
      const g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.position.y = 0.08; m.receiveShadow = true; this.group.add(m);
      if (this.swamp) { const [wx, wz] = centroid(a.ring), sh = this.swampH(wx, wz); if (sh < -0.3) m.position.y = sh + 0.3; }
    }
    this.waterMat = mat;
  }

  _isWood(x, z) { for (const a of this.areas) if (a.k === 'wood' && pointInRing(x, z, a.ring)) return true; return false; }

  _trees() {
    const T = this.data.T, n = T.length / 2;
    const oak = [], palm = [], pine = [];
    const R = rnd(42);
    for (let i = 0; i < n; i++) {
      const x = T[i * 2] / 10, z = T[i * 2 + 1] / 10;
      if (this.solidAt(x, z, 1) || (this.pondR && Math.hypot(x - this.pondC[0], z - this.pondC[1]) < this.pondR + 3) || (this.swamp && this.swampH(x, z) < -0.2)) continue;
      const wood = this._isWood(x, z), r = R();
      (wood ? (r < 0.6 ? pine : oak) : (r < 0.24 ? palm : oak)).push([x, z, 0.7 + R() * 0.5, R() * 6.28, R()]);
    }
    this.treeSets = [
      [this._instTrees(makeOak(1), oak, 0.10), this._instTrees(makeOak(0), oak, 0.10), oak],
      [this._instTrees(makePalm(12), palm, 0.08), this._instTrees(makePalm(6), palm, 0.08), palm],
      [this._instTrees(makePine(1), pine, 0.08), this._instTrees(makePine(0), pine, 0.08), pine],
    ];
    this.lodAt = new THREE.Vector3(1e9, 0, 0);
    this.treeColliders = [...oak, ...palm, ...pine];
    for (const [x, z, s] of oak) this.addSolid(circleRing(x, z, 0.45 * s, 6), 4);
    for (const [x, z] of [...palm, ...pine]) this.addSolid(circleRing(x, z, 0.3, 6), 6);
  }

  _instTrees(geo, list, jit) {
    if (!list.length) return null;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    patchWorld(mat);
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    list.forEach(([x, z, s, a, v], i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
      m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s * (0.9 + v * 0.25), s));
      im.setMatrixAt(i, m);
      const k = 1 + (v - 0.5) * jit * 2.4, w = (((v * 7.31) % 1) - 0.5) * jit; c.setRGB(k * (1 + w), k, k * (1 - w));
      im.setColorAt(i, c);
    });
    im.castShadow = true; im.receiveShadow = true; im.name = 'trees';
    im.userData.colors = im.instanceColor.array.slice();
    this.group.add(im); return im;
  }

  _lamps() {
    // posts every ~32 m along walks inside the Gemini ring area (or everywhere if small)
    const pts = [];
    for (const r of this.data.R) {
      if (r.k !== 'walk') continue;
      const p = dec(r.p), w = r.w / 20 + 0.6; let acc = 0;
      for (let i = 0; i < p.length - 1; i++) {
        const [ax, az] = p[i], [bx, bz] = p[i + 1], L = Math.hypot(bx - ax, bz - az);
        let t = (32 - acc);
        while (t < L) { const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L; pts.push([x - (bz - az) / L * w, z + (bx - ax) / L * w]); t += 32; }
        acc = (acc + L) % 32;
      }
    }
    const wat = this.areas.filter(a => a.k === 'water').map(a => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of a.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return { r: a.ring, x0, x1, z0, z1 }; });
    const wet = (x, z) => wat.some(w => x > w.x0 - 3 && x < w.x1 + 3 && z > w.z0 - 3 && z < w.z1 + 3 && (pointInRing(x, z, w.r) || pointInRing(x + 2.5, z, w.r) || pointInRing(x - 2.5, z, w.r) || pointInRing(x, z + 2.5, w.r) || pointInRing(x, z - 2.5, w.r)));
    const list = pts.filter(([x, z]) => !this.solidAt(x, z, 1) && !wet(x, z) && !(this.swamp && this.swampH(x, z) < -0.2)).slice(0, 1800);
    this.lampPts = list;
    const post = new THREE.CylinderGeometry(0.07, 0.1, 4.2, 6).translate(0, 2.1, 0);
    const head = new THREE.CylinderGeometry(0.28, 0.18, 0.45, 8).translate(0, 4.35, 0);
    const pm = patchWorld(new THREE.MeshLambertMaterial({ color: '#2A2A2A' }));
    const hm = patchWorld(new THREE.MeshLambertMaterial({ color: '#F2EDE0' }), { emissiveNight: '2.4,1.75,1.0' });
    const P = new THREE.InstancedMesh(post, pm, list.length), H = new THREE.InstancedMesh(head, hm, list.length);
    const glowTex = radialTexture();
    const gm = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: '#FFB866', opacity: 0 });
    const G = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), gm, list.length);
    const m = new THREE.Matrix4();
    list.forEach(([x, z], i) => { m.makeTranslation(x, 0, z); P.setMatrixAt(i, m); H.setMatrixAt(i, m); m.makeTranslation(x, 0.09, z); G.setMatrixAt(i, m); });
    P.castShadow = true; this.group.add(P, H, G); this.lampGlow = gm;
    this.lampGlow.fog = true;
  }

  // Re-pick which trees are drawn full and which light, every 25 m of travel.
  updateLod(p, near = 170) {
    if (Math.hypot(p.x - this.lodAt.x, p.z - this.lodAt.z) < 25) return; this.lodAt.copy(p);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
    for (const [N, F, list] of this.treeSets) {
      if (!N) continue; let a = 0, b = 0;
      list.forEach(([x, z, sc, ang, vv], i) => {
        const tgt = Math.hypot(x - p.x, z - p.z) < near ? N : F, j = tgt === N ? a++ : b++;
        q.setFromAxisAngle(Y, ang); m.compose(v.set(x, 0, z), q, s.set(sc, sc * (0.9 + vv * 0.25), sc)); tgt.setMatrixAt(j, m);
        tgt.instanceColor.array.set(N.userData.colors.subarray(i * 3, i * 3 + 3), j * 3);
      });
      N.count = a; F.count = b;
      for (const im of [N, F]) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.computeBoundingSphere(); }
    }
  }

  update() { this.lampGlow.opacity = Math.max(0, U.uNight.value - 0.3) * 0.55; }
}

export function circleRing(x, z, r, n = 12) { const o = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; o.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); } return o; }

function radialTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

// --- tree prototypes, one merged geometry each, vertex coloured ---
function colorize(g, fn) {
  if (g.index) g = g.toNonIndexed(); const p = g.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) { fn(col, p.getX(i), p.getY(i), p.getZ(i)); c.set([col.r, col.g, col.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g;
}
function blob(r, x, y, z, sy = 0.62, seed = 1, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail); const p = g.attributes.position; const R = rnd(seed);
  for (let i = 0; i < p.count; i++) { const k = 0.85 + R() * 0.3; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * sy, p.getZ(i) * k); }
  g.translate(x, y, z); return g;
}
export function makeOak(detail = 1) {
  const bark = new THREE.Color('#5A4A3B'), leaf = new THREE.Color('#384F32');
  const parts = [colorize(new THREE.CylinderGeometry(0.32, 0.5, 3.4, 7).translate(0, 1.7, 0), c => c.copy(bark))];
  // limbs spreading low and wide, like a live oak
  for (let i = 0; i < (detail ? 4 : 0); i++) {
    const a = i * 1.7 + 0.4, L = 4.2;
    const limb = new THREE.CylinderGeometry(0.14, 0.26, L, 5); limb.translate(0, L / 2, 0); limb.rotateZ(1.0); limb.rotateY(a); limb.translate(0, 2.9, 0);
    parts.push(colorize(limb, c => c.copy(bark)));
  }
  const crowns = detail ? [[0, 6.2, 0, 3.6], [3.4, 5.6, 0.6, 3.0], [-3.0, 5.5, 1.4, 3.0], [0.6, 5.4, -3.2, 2.9], [-1.0, 5.9, 3.2, 2.7], [2.2, 6.8, 2.4, 2.4]] : [[0, 6.0, 0, 4.6], [2.8, 5.6, 1.0, 3.4], [-2.6, 5.7, -1.0, 3.4]];
  crowns.forEach(([x, y, z, r], i) => parts.push(colorize(blob(r, x, y, z, 0.6, i + 3, detail), (c, px, py, pz) => {
    const shade = THREE.MathUtils.clamp((py - 4.3) / 3.4, 0, 1);
    c.copy(leaf).multiplyScalar(0.62 + 0.55 * shade); c.r *= 0.97; c.b *= 0.92;
  })));
  const g = mergeGeometries(parts); g.computeVertexNormals(); return g;
}
export function makePalm(fronds = 12) {
  const bark = new THREE.Color('#8C7B63'), leaf = new THREE.Color('#5F7A3B');
  const parts = [colorize(new THREE.CylinderGeometry(0.2, 0.28, 8.6, 6).translate(0, 4.3, 0), (c, x, y) => c.copy(bark).multiplyScalar(0.85 + 0.15 * Math.sin(y * 6)))];
  parts.push(colorize(new THREE.SphereGeometry(0.55, 6, 4).translate(0, 8.6, 0), c => c.copy(bark).multiplyScalar(0.7)));
  for (let i = 0; i < fronds; i++) {
    const a = i / fronds * Math.PI * 2, tilt = 0.25 + (i % 3) * 0.28;
    const f = new THREE.ConeGeometry(1.0, 3.6, 4, 1, true); f.scale(1, 1, 0.15); f.translate(0, 1.8, 0);
    f.rotateZ(-(Math.PI / 2 - tilt)); f.rotateY(a); f.translate(0, 8.7, 0);
    parts.push(colorize(f, (c, x, y) => c.copy(leaf).multiplyScalar(0.8 + 0.25 * ((y - 8) / 2))));
  }
  const g = mergeGeometries(parts); g.computeVertexNormals(); return g;
}
export function makePine(detail = 1) {
  const bark = new THREE.Color('#6B5641'), leaf = new THREE.Color('#3E5A35');
  const parts = [colorize(new THREE.CylinderGeometry(0.2, 0.35, 13, 6).translate(0, 6.5, 0), c => c.copy(bark))];
  [[0, 13.5, 0, 2.6], [1.2, 12.4, 0.4, 1.8], [-1.1, 12.8, -0.6, 1.9], [0.3, 11.6, -1.2, 1.5]].forEach(([x, y, z, r], i) =>
    parts.push(colorize(blob(r, x, y, z, 0.55, 20 + i, detail), (c, px, py) => c.copy(leaf).multiplyScalar(0.7 + 0.4 * ((py - 11) / 3)))));
  const g = mergeGeometries(parts); g.computeVertexNormals(); return g;
}
