// Things to do: Spirit Splash ducks, the Gemini shuttle, fast travel, place names, labels, minimap.
import * as THREE from 'three';
import { patchWorld } from './look.js';
import { pointInRing, centroid, PAL } from './world.js';

const $ = (id) => document.getElementById(id);

export class Game {
  constructor(scene, world, marks, player, camera) {
    this.scene = scene; this.world = world; this.marks = marks; this.player = player; this.camera = camera;
    this.placeT = 0; this.place = null; this.onSeal = false; this.sealCount = 0;
    this._ducks(); this._shuttle(); this._minimap(); this._travelList(); this._labels();
    this.toastT = 0; this.bannerT = 0;
  }

  // ---------- toasts and banners ----------
  toast(html, secs = 3.2) { const t = $('toast'); t.innerHTML = html; t.classList.add('on'); this.toastT = secs; }
  banner(title, sub = '') {
    const b = $('banner'); b.querySelector('b').textContent = title; b.querySelector('span').textContent = sub;
    b.classList.remove('on'); void b.offsetWidth; b.classList.add('on'); this.bannerT = 3.2;
  }

  // ---------- Spirit Splash ----------
  _ducks() {
    const ring = this.marks.pondRing; this.duckList = [];
    const [cx, cz] = this.world.pondC || centroid(ring);
    const body = new THREE.SphereGeometry(0.24, 10, 7).scale(1.25, 0.8, 1);
    const head = new THREE.SphereGeometry(0.14, 9, 6).translate(0.2, 0.2, 0);
    const beak = new THREE.ConeGeometry(0.06, 0.14, 6).rotateZ(-Math.PI / 2).translate(0.36, 0.18, 0);
    const tail = new THREE.ConeGeometry(0.09, 0.16, 5).rotateZ(Math.PI / 2 + 0.6).translate(-0.3, 0.08, 0);
    const mk = (geo, color, n) => { const m = new THREE.InstancedMesh(geo, patchWorld(new THREE.MeshLambertMaterial({ color })), n); m.castShadow = true; m.frustumCulled = false; this.scene.add(m); return m; };
    const N = 24; this.duckN = N;
    this.duckMeshes = [mk(body, '#FFD21F', N), mk(head, '#FFD21F', N), mk(beak, '#F08A1C', N), mk(tail, '#FFD21F', N)];
    this.goldMesh = new THREE.Group();
    const gm = patchWorld(new THREE.MeshLambertMaterial({ color: '#FFC904', emissive: '#6B4C00' }));
    for (const g of [body, head, tail]) this.goldMesh.add(new THREE.Mesh(g, gm));
    this.goldMesh.add(new THREE.Mesh(beak, patchWorld(new THREE.MeshLambertMaterial({ color: '#1E1C1A' }))));
    this.goldMesh.scale.setScalar(1.35); this.scene.add(this.goldMesh);
    const R = this.world.pondR || 22;
    let tries = 0;
    while (this.duckList.length < N + 1 && tries++ < 4000) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (Math.hypot(x - cx, z - cz) < 3.2) continue;
      if (!pointInRing(x, z, ring)) continue;
      if (this.world.pond && !this._insideBy(x, z, ring, 1.5)) continue;
      this.duckList.push({ x, z, x0: x, z0: z, a: Math.random() * 6.28, got: false, gold: this.duckList.length === N });
    }
    this.ducksGot = 0; this.duckTotal = this.duckList.length; this.updateDuckHud();
  }
  _insideBy(x, z, ring, m) { for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; if (!pointInRing(x + Math.cos(a) * m, z + Math.sin(a) * m, ring)) return false; } return true; }
  updateDuckHud() { $('ducks').innerHTML = `<i class="duck"></i>${this.ducksGot}<small>/${this.duckTotal}</small>`; }
  resetDucks() { for (const d of this.duckList) d.got = false; this.ducksGot = 0; this.updateDuckHud(); }

  _tickDucks(dt, t) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), Y = new THREE.Vector3(0, 1, 0);
    const P = this.player.pos, wading = this.player.wading || this.player.pos.y < -0.3;
    let i = 0;
    for (const d of this.duckList) {
      d.a += dt * 0.25;
      const bob = Math.sin(t * 2.1 + d.x0) * 0.04;
      const x = d.x0 + Math.cos(t * 0.13 + d.z0) * 0.8, z = d.z0 + Math.sin(t * 0.11 + d.x0) * 0.8;
      d.x = x; d.z = z;
      if (!d.got && wading && Math.hypot(P.x - x, P.z - z) < 1.25) {
        d.got = true; this.ducksGot++; this.updateDuckHud(); this.splash = 0.4;
        if (d.gold) this.banner('Signature duck!', 'You caught the golden one');
        else this.toast(`Quack! <b>${this.ducksGot}</b> of ${this.duckTotal} ducks`, 1.6);
        if (this.ducksGot === this.duckTotal) { this.banner('Spirit Splash champion', 'Every duck in the pond. Charge On!'); setTimeout(() => this.resetDucks(), 25000); }
      }
      if (d.gold) {
        this.goldMesh.visible = !d.got; this.goldMesh.position.set(x, -0.2 + bob, z); this.goldMesh.rotation.set(Math.sin(t * 1.7) * 0.08, d.a, 0);
        continue;
      }
      q.setFromAxisAngle(Y, d.a); p.set(x, -0.2 + bob, z); s.setScalar(d.got ? 0 : 1);
      m.compose(p, q, s);
      for (const mesh of this.duckMeshes) mesh.setMatrixAt(i, m);
      i++;
    }
    for (const mesh of this.duckMeshes) { mesh.count = i; mesh.instanceMatrix.needsUpdate = true; }
  }

  // ---------- Gemini shuttle ----------
  _geminiLoop() {
    const pts = [];
    for (const r of this.world.data.R) if (r.n && /gemini/i.test(r.n)) for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i] / 10, r.p[i + 1] / 10]);
    let cx, cz;
    if (pts.length > 20) { [cx, cz] = centroid(pts); } else { const pc = this.world.pondC || [0, 0]; cx = pc[0] + 170; cz = pc[1] - 140; }
    const bins = 72, rs = Array.from({ length: bins }, () => []);
    for (const [x, z] of pts) { const a = Math.atan2(z - cz, x - cx); rs[Math.floor(((a + Math.PI) / (Math.PI * 2)) * bins) % bins].push(Math.hypot(x - cx, z - cz)); }
    const med = rs.map(a => a.length ? a.sort((p, q) => p - q)[a.length >> 1] : null);
    const fallback = med.filter(v => v).sort((a, b) => a - b)[Math.floor(med.filter(v => v).length / 2)] || 620;
    const loop = [];
    for (let i = 0; i < bins; i++) {
      // smooth with neighbours, fill gaps
      let s = 0, n = 0; for (let k = -2; k <= 2; k++) { const v = med[(i + k + bins) % bins]; if (v) { s += v; n++; } }
      const r = (n ? s / n : fallback) - 3.4;
      const a = -Math.PI + (i + 0.5) / bins * Math.PI * 2; loop.push(new THREE.Vector3(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
    }
    return { curve: new THREE.CatmullRomCurve3(loop, true, 'centripetal'), cx, cz };
  }

  _shuttle() {
    const { curve, cx, cz } = this._geminiLoop(); this.loop = curve; this.loopLen = curve.getLength();
    const g = new THREE.Group();
    const M = (c) => patchWorld(new THREE.MeshLambertMaterial({ color: c }));
    const add = (geo, c, x, y, z) => { const m = new THREE.Mesh(geo, M(c)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    add(new THREE.BoxGeometry(2.55, 2.6, 11.5), '#F4F2EC', 0, 1.75, 0);
    add(new THREE.BoxGeometry(2.6, 0.95, 10.2), '#1E2328', 0, 2.25, 0.4);
    add(new THREE.BoxGeometry(2.62, 0.28, 11.52), '#FFC904', 0, 1.35, 0);
    add(new THREE.BoxGeometry(2.4, 0.3, 11), '#D7D4CC', 0, 3.15, 0);
    add(new THREE.BoxGeometry(2.3, 1.1, 0.1), '#1E2328', 0, 2.3, 5.76);
    for (const [x, z] of [[1.2, 3.8], [-1.2, 3.8], [1.2, -3.6], [-1.2, -3.6]]) add(new THREE.CylinderGeometry(0.5, 0.5, 0.35, 12).rotateZ(Math.PI / 2), '#1B1B1B', x, 0.5, z);
    const sign = add(new THREE.BoxGeometry(1.8, 0.35, 0.06), '#FFC904', 0, 2.95, 5.78); sign.castShadow = false;
    this.scene.add(g); this.bus = { mesh: g, s: 0, wait: 0, pos: new THREE.Vector3(), seat: new THREE.Vector3(), heading: 0, speed: 0 };
    // stops: six evenly spaced, with shelters outside the lane
    this.stops = [];
    const names = ['Library Stop', 'Arena Stop', 'Engineering Stop', 'Arboretum Stop', 'Rec Center Stop', 'Welcome Center Stop'];
    for (let i = 0; i < 6; i++) {
      const u = (i + 0.08) / 6, p = curve.getPointAt(u), tan = curve.getTangentAt(u);
      const out = new THREE.Vector3(p.x - cx, 0, p.z - cz).normalize();
      const sp = p.clone().addScaledVector(out, -6.5); // inside the ring, next to the bus lane
      const sh = new THREE.Group();
      const roof = new THREE.Mesh(new THREE.BoxGeometry(5, 0.2, 2.2), M('#A65943')); roof.position.y = 2.7;
      const back = new THREE.Mesh(new THREE.BoxGeometry(5, 2.4, 0.12), M('#3A5663')); back.position.set(0, 1.3, -0.9);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6), M('#2A2A2A')); post.position.set(3.2, 1.6, 0.4);
      const flag = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.7, 0.9), M('#FFC904')); flag.position.set(3.2, 2.9, 0.8);
      for (const m of [roof, back, post, flag]) { m.castShadow = true; sh.add(m); }
      sh.position.copy(sp); sh.rotation.y = Math.atan2(out.x, out.z) + Math.PI;
      this.scene.add(sh);
      this.stops.push({ u, p: sp, name: names[i] });
      this.world.addName(names[i], [[sp.x - 4, sp.z - 4], [sp.x + 4, sp.z - 4], [sp.x + 4, sp.z + 4], [sp.x - 4, sp.z + 4]], 1);
    }
    this.bus.s = this.stops[0].u * this.loopLen + 1;
  }

  _tickBus(dt) {
    const b = this.bus, L = this.loopLen;
    if (b.wait > 0) { b.wait -= dt; b.speed = 0; }
    else {
      const prev = b.s;
      b.speed = Math.min(12, b.speed + 3 * dt);
      // slow toward the next stop
      let next = null, dmin = 1e9;
      for (const st of this.stops) { let d = st.u * L - b.s; if (d < 0) d += L; if (d < dmin) { dmin = d; next = st; } }
      if (dmin < 30) b.speed = Math.max(2, Math.min(b.speed, dmin * 0.45 + 1.5));
      b.s = (b.s + b.speed * dt) % L;
      if (dmin < b.speed * dt + 0.05) { b.s = next.u * L; b.wait = 9; b.atStop = next; if (this.player.riding) this.toast(`${next.name} — press <b>E</b> to hop off`, 3); }
      else b.atStop = null;
    }
    const u = b.s / L, p = this.loop.getPointAt(u), t = this.loop.getTangentAt(u);
    b.heading = Math.atan2(t.x, t.z);
    b.pos.copy(p); b.mesh.position.copy(p); b.mesh.rotation.y = b.heading;
    b.seat.set(p.x, 1.2, p.z);
  }

  action() {
    const P = this.player, b = this.bus;
    if (P.riding) {
      const side = new THREE.Vector3(Math.cos(b.heading), 0, -Math.sin(b.heading));
      const out = b.pos.clone().addScaledVector(side, -4.2);
      P.teleport(out.x, out.z, P.yaw); this.toast('Hopped off the shuttle', 1.8); return;
    }
    if (P.pos.distanceTo(new THREE.Vector3(b.pos.x, P.pos.y, b.pos.z)) < 8) {
      P.riding = b; this.toast('Riding the Gemini shuttle. <b>E</b> to hop off', 2.6); return;
    }
  }

  // ---------- place names, seal ----------
  _tickPlace(dt) {
    this.placeT -= dt; if (this.placeT > 0) return; this.placeT = 0.25;
    const P = this.player.riding ? this.bus.pos : this.player.pos;
    const n = this.world.placeAt(P.x, P.z), name = n ? n.name : 'UCF Main Campus';
    $('where').textContent = name;
    if (n && n.imp >= 2) { if (n.name !== this.lastBanner) { this.banner(n.name, 'University of Central Florida'); this.lastBanner = n.name; } }
    else this.lastBanner = null;
    this.place = n;
    // prompt
    const b = this.bus, near = !this.player.riding && this.player.pos.distanceTo(new THREE.Vector3(b.pos.x, this.player.pos.y, b.pos.z)) < 8;
    const pr = $('prompt');
    if (this.player.riding) { pr.innerHTML = '<kbd>E</kbd> Hop off'; pr.classList.add('on'); }
    else if (near) { pr.innerHTML = '<kbd>E</kbd> Board the shuttle'; pr.classList.add('on'); }
    else pr.classList.remove('on');
    $('actBtn').classList.toggle('hot', near || !!this.player.riding);
  }

  _tickSeal() {
    const s = this.marks.seal; if (!s) return;
    const P = this.player.pos, on = !this.player.riding && Math.hypot(P.x - s.x, P.z - s.z) < s.r && P.y < 0.6;
    if (on && !this.onSeal) {
      this.sealCount++;
      const lines = ['Whoa, off the Pegasus! Step on the seal and legend says you won\'t graduate on time.',
        'Again?! The Pegasus remembers. Maybe add a semester to your plan.',
        'Walk <i>around</i> the seal, Knight. Everybody does.'];
      this.toast(`<b>Pegasus warning</b><br>${lines[Math.min(this.sealCount - 1, 2)]}`, 4.2);
      document.body.classList.add('warn'); setTimeout(() => document.body.classList.remove('warn'), 700);
    }
    this.onSeal = on;
  }

  // ---------- fast travel ----------
  _travelList() {
    this.spots = this.marks.list.filter(L => L.spot).map(L => ({ name: L.name, ...L.spot }));
    const ul = $('travelList');
    ul.innerHTML = this.spots.map((s, i) => `<button data-i="${i}">${s.name.replace(/[&<>"]/g, '')}</button>`).join('');
    ul.onclick = (e) => { const b = e.target.closest('button'); if (b) this.travel(+b.dataset.i); };
  }
  travel(i) {
    const s = this.spots[i]; if (!s) return;
    const f = $('fade'); f.classList.add('on');
    setTimeout(() => { this.player.teleport(s.x, s.z, s.yaw); this.onTravel && this.onTravel(); f.classList.remove('on'); this.lastBanner = null; }, 380);
    document.body.classList.remove('travel', 'map');
  }

  // ---------- floating labels ----------
  _labels() {
    this.labelsOn = true; this.labelEls = [];
    const host = $('labels');
    this.labelItems = this.marks.list.map(L => ({ name: L.name, p: new THREE.Vector3(L.cx ?? 0, 0, L.cz ?? 0) }));
    for (const L of this.marks.list) if (L.name === 'Reflecting Pond' && this.world.pondC) { const it = this.labelItems.find(i => i.name === L.name); it.p.set(this.world.pondC[0], 0, this.world.pondC[1]); }
    // a handful of tall named map buildings too
    for (const n of this.world.names) if (n.imp === 1 && !/stop$/i.test(n.name)) this.labelItems.push({ name: n.name, p: new THREE.Vector3(n.cx, 0, n.cz), minor: true });
    for (const it of this.labelItems) { const el = document.createElement('div'); el.className = 'lbl' + (it.minor ? ' minor' : ''); el.textContent = it.name; host.appendChild(el); it.el = el; }
  }
  _tickLabels() {
    const cam = this.camera, P = this.player.pos, v = new THREE.Vector3(), w = innerWidth, h = innerHeight;
    for (const it of this.labelItems) {
      const d = Math.hypot(it.p.x - P.x, it.p.z - P.z);
      const show = this.labelsOn && d < (it.minor ? 90 : 420) && d > 6;
      if (!show) { if (it.vis) { it.el.style.opacity = 0; it.vis = false; } continue; }
      v.set(it.p.x, it.minor ? 14 : 26, it.p.z).project(cam);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { if (it.vis) { it.el.style.opacity = 0; it.vis = false; } continue; }
      it.el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px,${(-v.y * 0.5 + 0.5) * h}px) translate(-50%,-100%)`;
      it.el.style.opacity = Math.max(0.35, 1 - d / 460); it.vis = true;
    }
  }

  // ---------- minimap ----------
  _minimap() {
    const W = this.world, { x0, z0, x1, z1 } = W.bb, S = 0.5; // px per metre
    const c = document.createElement('canvas'); c.width = Math.round((x1 - x0) * S); c.height = Math.round((z1 - z0) * S);
    const g = c.getContext('2d'); this.mapS = S; this.mapC = c;
    const tp = (x, z) => [(x - x0) * S, (z - z0) * S];
    const path = (r) => { g.beginPath(); r.forEach(([x, z], i) => { const [px, pz] = tp(x, z); i ? g.lineTo(px, pz) : g.moveTo(px, pz); }); g.closePath(); };
    g.fillStyle = '#9BA36D'; g.fillRect(0, 0, c.width, c.height);
    const fills = { campus: '#A7B977', grass: '#A7B977', wood: '#6F8550', scrub: '#97A06A', water: '#6FA8BC', lot: '#B8B4AA', pitch: '#7DB45A', plaza: '#ECE7DC', track: '#C07A5E', wet: '#8AA07A', sand: '#DCCDA6' };
    for (const k of ['campus', 'scrub', 'wood', 'grass', 'lot', 'pitch', 'plaza', 'water'])
      for (const a of W.areas) if (a.k === k) { g.fillStyle = fills[k]; path(a.ring); g.fill(); }
    g.lineCap = g.lineJoin = 'round';
    for (const r of W.data.R) {
      g.strokeStyle = r.k === 'road' ? '#FBF8F0' : '#F0EBE0'; g.lineWidth = Math.max(1, r.w / 10 * S * (r.k === 'road' ? 1.2 : 1));
      g.beginPath(); for (let i = 0; i < r.p.length; i += 2) { const [px, pz] = tp(r.p[i] / 10, r.p[i + 1] / 10); i ? g.lineTo(px, pz) : g.moveTo(px, pz); } g.stroke();
    }
    g.fillStyle = '#C9BBA3';
    for (const b of W.data.B) { if (W.skipIds.has(b.i)) continue; const r = []; for (let i = 0; i < b.p.length; i += 2) r.push([b.p[i] / 10, b.p[i + 1] / 10]); path(r); g.fill(); }
    // landmark footprints from their solids
    g.fillStyle = '#B36A50';
    for (const cell of W.solids.m.values()) for (const s of cell) if (s.name && this.marks.list.some(L => L.name === s.name) && s.h > 5) { path(s.ring); g.fill(); }
    this.mini = $('mini').getContext('2d'); this.fullMap = $('fullmap');
    // full map uses the same canvas
    const fm = this.fullMap; fm.width = c.width; fm.height = c.height;
    this.pins = this.spots || [];
  }

  _tickMini() {
    const m = this.mini, cv = m.canvas, size = cv.width, S = this.mapS, { x0, z0 } = this.world.bb;
    const P = this.player.riding ? this.bus.pos : this.player.pos;
    m.save(); m.clearRect(0, 0, size, size);
    m.beginPath(); m.arc(size / 2, size / 2, size / 2, 0, 7); m.clip();
    m.fillStyle = '#9BA36D'; m.fillRect(0, 0, size, size);
    m.translate(size / 2, size / 2); m.rotate(Math.PI + this.player.yaw); const zoom = 2.0 * (size / 180); m.scale(zoom, zoom);
    m.drawImage(this.mapC, -(P.x - x0) * S, -(P.z - z0) * S);
    m.restore();
    // bus dot
    const bx = (this.bus.pos.x - P.x), bz = (this.bus.pos.z - P.z), a = Math.PI + this.player.yaw, k = S * 2.0 * (size / 180);
    const rx = (bx * Math.cos(a) - bz * Math.sin(a)) * k, rz = (bx * Math.sin(a) + bz * Math.cos(a)) * k;
    if (Math.hypot(rx, rz) < size / 2 - 6) { m.fillStyle = '#FFC904'; m.strokeStyle = '#15120D'; m.lineWidth = 2; m.beginPath(); m.roundRect(size / 2 + rx - 5, size / 2 + rz - 4, 10, 8, 2); m.fill(); m.stroke(); }
    // player arrow (map rotates, arrow points up)
    m.save(); m.translate(size / 2, size / 2); m.rotate(this.player.face - this.player.yaw + Math.PI);
    m.fillStyle = '#FFF8E8'; m.strokeStyle = '#15120D'; m.lineWidth = 2;
    m.beginPath(); m.moveTo(0, 8); m.lineTo(6, -6); m.lineTo(0, -3); m.lineTo(-6, -6); m.closePath(); m.fill(); m.stroke(); m.restore();
  }

  drawFullMap() {
    const fm = this.fullMap, g = fm.getContext('2d'), S = this.mapS, { x0, z0 } = this.world.bb;
    g.drawImage(this.mapC, 0, 0);
    const fs = Math.round(Math.max(fm.width, fm.height) / 42); g.font = `600 ${fs}px Archivo, sans-serif`; g.textAlign = 'center';
    this.spots.forEach((s, i) => {
      const L = this.marks.list.find(l => l.name === s.name), x = ((L.name === 'Reflecting Pond' && this.world.pondC ? this.world.pondC[0] : L.cx) - x0) * S, z = ((L.name === 'Reflecting Pond' && this.world.pondC ? this.world.pondC[1] : L.cz) - z0) * S;
      g.fillStyle = '#15120D'; g.beginPath(); g.arc(x, z, fs * 0.5, 0, 7); g.fill(); g.fillStyle = '#FFC904'; g.beginPath(); g.arc(x, z, fs * 0.34, 0, 7); g.fill();
      g.lineWidth = fs * 0.22; g.strokeStyle = 'rgba(21,18,13,0.85)'; g.strokeText(s.name, x, z - fs * 0.8); g.fillStyle = '#FFF8E8'; g.fillText(s.name, x, z - fs * 0.8);
      s.mx = x; s.mz = z;
    });
    const P = this.player.pos; g.fillStyle = '#FFF8E8'; g.strokeStyle = '#15120D'; g.lineWidth = 3; g.beginPath(); g.arc((P.x - x0) * S, (P.z - z0) * S, fs * 0.45, 0, 7); g.fill(); g.stroke();
  }
  mapClick(ev) {
    const fm = this.fullMap, r = fm.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * fm.width, z = (ev.clientY - r.top) / r.height * fm.height;
    let best = -1, bd = 40 * fm.width / r.width;
    this.spots.forEach((s, i) => { const d = Math.hypot(s.mx - x, s.mz - z); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) this.travel(best);
  }

  update(dt, t) {
    this._tickBus(dt); this._tickDucks(dt, t); this._tickPlace(dt); this._tickSeal(); this._tickLabels(); this._tickMini();
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) $('toast').classList.remove('on'); }
  }
}
