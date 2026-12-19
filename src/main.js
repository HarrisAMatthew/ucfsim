// Boot, input, loop, quality, title flyover and debug handles.
import * as THREE from 'three';
import { Look, MOODS, U } from './look.js';
import { World } from './world.js';
import { Landmarks } from './landmarks.js';
import { Player, CameraRig } from './player.js';
import { Game } from './game.js';

const $ = (id) => document.getElementById(id);
const store = { get(k, d) { try { const v = localStorage.getItem('chargeon.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('chargeon.' + k, JSON.stringify(v)); } catch { } } };
const status = (t, err = false) => { const s = $('status'); s.textContent = t; s.classList.toggle('err', err); };
const bar = (f) => { $('bar').firstElementChild.style.width = Math.round(f * 100) + '%'; };
const fail = (msg) => { status(msg, true); $('play').textContent = 'Unavailable'; };
addEventListener('error', (e) => fail('Something broke while building the campus: ' + (e.message || e.error)));
addEventListener('unhandledrejection', (e) => fail('Something broke while building the campus: ' + (e.reason?.message || e.reason)));

const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window && innerWidth < 1100;
if (touch) document.body.classList.add('touch');

async function fetchJSON(url, onP) {
  const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${url} returned ${r.status}`);
  const total = +r.headers.get('content-length') || 0, rd = r.body?.getReader?.();
  if (!rd) return r.json();
  const chunks = []; let got = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; onP(total ? got / total : Math.min(0.95, got / 2.5e6)); }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

const QUALITY = {
  low: { dpr: 1, px: 1.0e6, shadow: 1024, shadows: true },
  medium: { dpr: 1.5, px: 2.3e6, shadow: 2048, shadows: true },
  high: { dpr: 2, px: 3.7e6, shadow: 4096, shadows: true },
};

async function boot() {
  const canvas = $('c');
  const gl2 = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
  if (!gl2) return fail('This browser has no WebGL 2, which the campus needs. Try a recent Chrome, Safari, Edge or Firefox.');
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl2, antialias: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); store.set('quality', 'low'); fail('The graphics context was lost. Reload the page to continue (it will start on Low).'); });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.25, 12000);
  const look = new Look(renderer, scene);

  const slow = setTimeout(() => status('Still building the campus… this takes longer on phones.'), 12000);
  status('Fetching the campus map…');
  const data = await fetchJSON('./data/world.json', (f) => bar(f * 0.6));
  status('Laying out paths and buildings…'); bar(0.62);
  await new Promise(r => setTimeout(r, 16));

  const world = new World(scene, data, { mobile: touch });
  const marks = new Landmarks(world, scene);
  // landmarks claim (and replace) their map buildings first, then the world builds everything else
  status('Raising the landmarks…');
  marks.build(); bar(0.68);
  await new Promise(r => setTimeout(r, 16));
  status('Laying out paths, buildings and trees…');
  world.build((f) => bar(0.68 + f * 0.25));
  // Hand-placed travel spots don't know the real map: move any that land in or against a building or
  // tree onto the nearest open ground, still facing the landmark.
  const crowded = (x, z, R) => {
    for (const [dx, dz] of [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]]) for (const s of world.solids.at(x + dx, z + dz)) {
      const qx = Math.max(s.minx, Math.min(x, s.maxx)), qz = Math.max(s.minz, Math.min(z, s.maxz));
      if (Math.hypot(qx - x, qz - z) < R) return true;
    }
    return false;
  };
  for (const L of marks.list) {
    if (!L.spot || L.name === 'Reflecting Pond' || !crowded(L.spot.x, L.spot.z, 5)) continue;
    const { x: ox, z: oz } = L.spot; let found = null;
    for (let r = 6; r <= 150 && !found; r += 6) for (let i = 0; i < 24; i++) {
      const a = i / 24 * Math.PI * 2, x = ox + Math.cos(a) * r, z = oz + Math.sin(a) * r;
      if (!crowded(x, z, 5) && !(world.pondC && Math.hypot(x - world.pondC[0], z - world.pondC[1]) < (world.pondR || 24) + 4)) { found = [x, z]; break; }
    }
    if (!found) continue;
    const [lx, lz] = L.look || [L.cx, L.cz];
    L.spot = { x: found[0], z: found[1], yaw: Math.atan2(lx - found[0], lz - found[1]) };
  }
  const player = new Player(scene, world);
  const rig = new CameraRig(camera, world);
  const game = new Game(scene, world, marks, player, camera);
  $('credit').innerHTML = data.prov
    ? 'Provisional layout (real OSM footprints pending) · unofficial fan project, not affiliated with UCF'
    : '© <a href="https://www.openstreetmap.org/copyright" style="color:inherit;pointer-events:auto">OpenStreetMap contributors</a> · unofficial fan project, not affiliated with UCF';

  // spawn at the pond, facing the library
  const sp = marks.list.find(l => l.name === 'Reflecting Pond').spot;
  player.teleport(sp.x, sp.z, sp.yaw);
  rig.target.set(sp.x, 1.5, sp.z);
  game.onTravel = () => rig.target.copy(player.pos).setY(player.pos.y + 1.55);

  // ---------------- quality ----------------
  let qName = store.get('quality', 'auto'), autoScale = 1, sens = store.get('sens', 1);
  const qOf = () => QUALITY[qName === 'auto' ? (touch ? 'medium' : 'high') : qName];
  const resize = () => {
    const q = qOf(), w = innerWidth, h = innerHeight;
    let dpr = Math.min(devicePixelRatio || 1, q.dpr) * (qName === 'auto' ? autoScale : 1);
    if (w * h * dpr * dpr > q.px) dpr = Math.sqrt(q.px / (w * h));
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    look.setShadowSize(touch ? Math.min(2048, q.shadow) : q.shadow);
  };
  addEventListener('resize', resize); resize();

  // ---------------- input ----------------
  const keys = new Set(), input = { x: 0, y: 0, sprint: false, jump: false };
  const panel = (name) => { document.body.classList.remove('travel', 'map', 'settings', 'pause'); if (name) { document.body.classList.add(name, 'panel'); if (document.pointerLockElement) document.exitPointerLock(); } else document.body.classList.remove('panel'); if (name === 'map') game.drawFullMap(); };
  const inGame = () => !document.body.classList.contains('title') && !document.body.classList.contains('panel');
  addEventListener('keydown', (e) => {
    if (e.repeat && e.code !== 'KeyW') { }
    keys.add(e.code);
    if (e.code === 'Escape') { if (document.body.classList.contains('panel')) panel(null); else if (!document.body.classList.contains('title')) panel('pause'); return; }
    if (!inGame()) { if (e.code === 'KeyM' && document.body.classList.contains('map')) panel(null); return; }
    if (e.code === 'Space') { input.jump = true; e.preventDefault(); }
    if (e.code === 'KeyE') game.action();
    if (e.code === 'KeyF') panel('travel');
    if (e.code === 'KeyM') panel('map');
    if (e.code === 'KeyN') setLabels(!game.labelsOn);
    const mi = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code); if (mi >= 0) setMood(Object.keys(MOODS)[mi]);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  canvas.addEventListener('click', () => { if (inGame() && !touch) canvas.requestPointerLock?.()?.catch?.(() => { }); });
  let dragLook = null;
  addEventListener('mousemove', (e) => {
    if (!inGame()) return;
    if (document.pointerLockElement === canvas) look2(e.movementX, e.movementY, 0.0025);
    else if (dragLook) { look2(e.clientX - dragLook.x, e.clientY - dragLook.y, 0.005); dragLook = { x: e.clientX, y: e.clientY }; }
  });
  canvas.addEventListener('mousedown', (e) => { if (e.button === 2 || (e.button === 0 && !document.pointerLockElement)) dragLook = { x: e.clientX, y: e.clientY }; });
  addEventListener('mouseup', () => dragLook = null);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { rig.dist = THREE.MathUtils.clamp(rig.dist + e.deltaY * 0.01, 2.2, 14); }, { passive: true });
  function look2(dx, dy, k) { player.yaw -= dx * k * sens; rig.pitch = THREE.MathUtils.clamp(rig.pitch + dy * k * sens, -0.35, 1.25); }

  // touch: floating stick left, drag-look right, buttons
  const stick = $('stick'), knob = stick.firstElementChild; let stickId = null, sx = 0, sy = 0, lookId = null, lx = 0, ly = 0, tSprint = false;
  $('stickZone').addEventListener('pointerdown', (e) => { stickId = e.pointerId; sx = e.clientX; sy = e.clientY; stick.style.left = sx + 'px'; stick.style.top = sy + 'px'; stick.style.display = 'block'; e.target.setPointerCapture(e.pointerId); });
  $('stickZone').addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - sx, dy = e.clientY - sy; const d = Math.hypot(dx, dy), R = 52;
    input.tx = dx / R; input.ty = -dy / R; input.tSprint = d > R * 1.35;
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
  });
  const endStick = (e) => { if (e.pointerId !== stickId) return; stickId = null; input.tx = input.ty = 0; input.tSprint = false; stick.style.display = 'none'; knob.style.transform = ''; };
  $('stickZone').addEventListener('pointerup', endStick); $('stickZone').addEventListener('pointercancel', endStick);
  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' || !inGame()) return; lookId = e.pointerId; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== lookId) return; look2(e.clientX - lx, e.clientY - ly, 0.0065); lx = e.clientX; ly = e.clientY; });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);
  $('jumpBtn').addEventListener('pointerdown', () => input.jump = true);
  $('sprintBtn').addEventListener('pointerdown', () => { tSprint = !tSprint; $('sprintBtn').classList.toggle('held', tSprint); });
  $('actBtn').addEventListener('pointerdown', () => game.action());
  $('mapBtn').addEventListener('pointerdown', () => panel('map'));
  $('tmTravel').onclick = () => panel('travel'); $('tmMenu').onclick = () => panel('pause');
  $('tmMood').onclick = () => { const k = Object.keys(MOODS); setMood(k[(k.indexOf(look.name) + 1) % k.length]); };
  $('mini').addEventListener('click', () => inGame() && panel('map'));
  $('fullmap').addEventListener('click', (e) => game.mapClick(e));
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => panel(null));
  document.querySelectorAll('.panelBox').forEach(p => p.addEventListener('pointerdown', (e) => { if (e.target === p) panel(null); }));

  // ---------------- settings / moods ----------------
  const moodBtns = Object.entries(MOODS).map(([k, m], i) => `<button data-m="${k}" title="${i + 1}">${m.label}</button>`).join('');
  $('moods').innerHTML = moodBtns; $('mSeg').innerHTML = moodBtns;
  const setMood = (k) => { look.set(k); store.set('mood', k); document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === k)); if (inGame()) game.toast(MOODS[k].label, 1.2); };
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => setMood(b.dataset.m));
  const setQ = (q) => { qName = q; store.set('quality', q); autoScale = 1; document.querySelectorAll('#qSeg button').forEach(b => b.classList.toggle('on', b.dataset.q === q)); resize(); };
  document.querySelectorAll('#qSeg button').forEach(b => b.onclick = () => setQ(b.dataset.q));
  const setLabels = (on) => { game.labelsOn = on; store.set('labels', on); document.querySelectorAll('#nSeg button').forEach(b => b.classList.toggle('on', (b.dataset.n === '1') === on)); };
  document.querySelectorAll('#nSeg button').forEach(b => b.onclick = () => setLabels(b.dataset.n === '1'));
  $('sens').value = sens; $('sens').oninput = (e) => { sens = +e.target.value; store.set('sens', sens); };
  setQ(qName); setLabels(store.get('labels', true));
  const m0 = store.get('mood', 'afternoon'); look.set(MOODS[m0] ? m0 : 'afternoon', true); document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === look.name));
  $('tSettings').onclick = () => panel('settings'); $('pSettings').onclick = () => panel('settings');
  $('tTravel').onclick = () => { start(); panel('travel'); }; $('pTravel').onclick = () => panel('travel');
  $('pDucks').onclick = () => { game.resetDucks(); panel(null); game.toast('Fresh ducks in the Reflecting Pond', 2); };
  $('pTitle').onclick = () => { panel(null); document.body.classList.add('title'); flyT = 0; };
  const start = () => { setTimeout(() => document.body.classList.add('hintsoff'), 30000); document.body.classList.remove('title'); rig.target.copy(player.pos).setY(player.pos.y + 1.55); game.toast(touch ? 'Left thumb to move, right thumb to look' : 'Click the view to look around. WASD to move, Shift to sprint', 3.5); };
  $('play').onclick = start;

  // ---------------- loop ----------------
  const clock = new THREE.Clock(), focusV = new THREE.Vector3(); let t = 0, flyT = 0, frames = 0, acc = 0;
  const fly = marks.list.filter(l => l.spot && l.cx != null);
  function flyover(dt) {
    flyT += dt; const per = 9, i = Math.floor(flyT / per) % fly.length, L = fly[i], k = (flyT % per) / per;
    const c = L.name === 'Reflecting Pond' && world.pondC ? world.pondC : [L.cx, L.cz];
    const R = L.name === 'Acrisure Bounce House' ? 270 : L.name === 'UCF Arboretum' ? 230 : 150, a = k * 0.9 + i * 1.7;
    camera.position.set(c[0] + Math.cos(a) * R, R * 0.5, c[1] + Math.sin(a) * R);
    camera.lookAt(c[0], 6, c[1]); focusV.set(c[0], 0, c[1]);
    if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
  }
  function frame(dt) {
    t += dt;
    if (document.body.classList.contains('title')) flyover(dt);
    else {
      const kx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const ky = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      input.x = inGame() ? (kx || input.tx || 0) : 0; input.y = inGame() ? (ky || input.ty || 0) : 0;
      input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || input.tSprint || tSprint;
      player.update(dt, input); player.pose(dt);
      rig.update(dt, player, input.sprint, innerHeight > innerWidth);
    }
    game.update(dt, t); world.update(); world.updateLod(document.body.classList.contains('title') ? focusV : player.pos, touch ? 110 : 170);
    look.update(dt, camera.position, document.body.classList.contains('title') ? focusV : player.pos);
    renderer.render(scene, camera);
  }
  function loop() {
    const dt = Math.min(0.05, clock.getDelta());
    frame(dt);
    // Auto quality: steer resolution from real frame times
    frames++; acc += dt;
    if (acc > 2) {
      const ms = acc / frames * 1000; frames = 0; acc = 0;
      if (qName === 'auto') {
        const before = autoScale;
        if (ms > 21) autoScale = Math.max(0.55, autoScale - 0.12); else if (ms < 14 && autoScale < 1) autoScale = Math.min(1, autoScale + 0.06);
        if (before !== autoScale) resize();
      }
    }
    requestAnimationFrame(loop);
  }

  // first frame, then open the doors
  frame(0.016);
  clearTimeout(slow);
  bar(1); status(data.prov ? 'Ready. Provisional campus layout loaded.' : 'Ready.');
  $('play').disabled = false; $('play').textContent = 'Play'; $('tTravel').disabled = false;
  requestAnimationFrame(loop);

  // ---------------- debug handles ----------------
  window.game = {
    THREE, scene, camera, renderer, world, marks, player, game, look, rig,
    tp: (x, z, yaw) => { player.teleport(x, z, yaw ?? player.yaw); rig.target.copy(player.pos).setY(1.55); },
    goto: (name) => { const i = game.spots.findIndex(s => s.name.toLowerCase().includes(name.toLowerCase())); game.travel(i); },
    mood: (k) => setMood(k), start,
    step: (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) frame(dt); },
    bench(n = 60) {
      const g = renderer.getContext(), px = new Uint8Array(4);
      renderer.render(scene, camera); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
      const t0 = performance.now(); for (let i = 0; i < n; i++) renderer.render(scene, camera);
      g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
      return { ms: +((performance.now() - t0) / n).toFixed(2), calls: renderer.info.render.calls, tris: renderer.info.render.triangles, glError: g.getError() };
    },
    view(x, y, z, lx, ly, lz) { camera.position.set(x, y, z); camera.lookAt(lx, ly, lz); renderer.render(scene, camera); },
  };
}
boot().catch((e) => { console.error(e); fail('Could not build the campus: ' + e.message); });
