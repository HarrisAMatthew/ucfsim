// Third-person student: body, distance-driven gait, walk/sprint/jump/wade, collision, and the camera rig.
import * as THREE from 'three';
import { patchWorld } from './look.js';

const WALK = 4.2, SPRINT = 9.0, WADE = 2.4, GRAV = 22, JUMP = 7.2, RAD = 0.35;

function part(geo, color, x, y, z) { const m = new THREE.Mesh(geo, patchWorld(new THREE.MeshLambertMaterial({ color }))); m.position.set(x, y, z); m.castShadow = true; return m; }

export class Player {
  constructor(scene, world) {
    this.world = world;
    this.pos = new THREE.Vector3(0, 0, 0); this.vel = new THREE.Vector3(); this.vy = 0;
    this.yaw = 0; this.face = 0; this.onGround = true; this.phase = 0; this.speed = 0; this.wading = false; this.riding = null;
    const g = new THREE.Group(); this.root = g; scene.add(g);
    const skin = '#B98A6A', shirt = '#FFC904', shorts = '#1F1F22', shoe = '#F2F0EA', hair = '#2B2119';
    this.hips = new THREE.Group(); this.hips.position.y = 0.92; g.add(this.hips);
    const torso = part(new THREE.BoxGeometry(0.46, 0.6, 0.26), shirt, 0, 0.32, 0); this.hips.add(torso);
    this.hips.add(part(new THREE.BoxGeometry(0.47, 0.06, 0.27), '#1F1F22', 0, 0.2, 0));       // shirt band
    const bag = part(new THREE.BoxGeometry(0.36, 0.44, 0.18), '#22252A', 0, 0.34, -0.22); this.hips.add(bag);
    this.head = new THREE.Group(); this.head.position.y = 0.72; this.hips.add(this.head);
    this.head.add(part(new THREE.IcosahedronGeometry(0.15, 1), skin, 0, 0.06, 0));
    this.head.add(part(new THREE.SphereGeometry(0.158, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 0.08, -0.01));
    this.head.add(part(new THREE.BoxGeometry(0.06, 0.05, 0.08), skin, 0, 0.03, 0.15));
    const limb = (len, w, color) => { const p = new THREE.Group(); const m = part(new THREE.BoxGeometry(w, len, w), color, 0, -len / 2, 0); p.add(m); return p; };
    this.armL = limb(0.56, 0.11, skin); this.armL.position.set(0.3, 0.58, 0); this.hips.add(this.armL);
    this.armR = limb(0.56, 0.11, skin); this.armR.position.set(-0.3, 0.58, 0); this.hips.add(this.armR);
    this.armL.children[0].add(part(new THREE.BoxGeometry(0.13, 0.2, 0.13), shirt, 0, 0.18, 0));
    this.armR.children[0].add(part(new THREE.BoxGeometry(0.13, 0.2, 0.13), shirt, 0, 0.18, 0));
    this.legL = limb(0.86, 0.15, skin); this.legL.position.set(0.12, 0, 0); this.hips.add(this.legL);
    this.legR = limb(0.86, 0.15, skin); this.legR.position.set(-0.12, 0, 0); this.hips.add(this.legR);
    for (const L of [this.legL, this.legR]) {
      L.children[0].add(part(new THREE.BoxGeometry(0.18, 0.34, 0.18), shorts, 0, 0.26, 0));
      L.children[0].add(part(new THREE.BoxGeometry(0.17, 0.1, 0.28), shoe, 0, -0.42, 0.05));
    }
    // blob contact shadow keeps the character grounded when the shadow map is low-res
    const sh = new THREE.Mesh(new THREE.CircleGeometry(0.45, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.22, depthWrite: false }));
    sh.position.y = 0.07; this.blob = sh; scene.add(sh);
  }

  teleport(x, z, yaw = this.yaw) { this.pos.set(x, this.world.heightAt(x, z), z); this.vel.set(0, 0, 0); this.vy = 0; this.yaw = yaw; this.face = yaw; this.riding = null; }

  update(dt, input) {
    if (this.riding) {
      const b = this.riding; this.pos.copy(b.seat); this.face = b.heading; this.root.visible = false; this.blob.visible = false;
      this.speed = 0; return;
    }
    this.root.visible = true; this.blob.visible = true;
    const W = this.world;
    const ground = W.heightAt(this.pos.x, this.pos.z);
    this.wading = ground < -0.5 && this.pos.y < -0.3;
    const max = this.wading ? WADE : (input.sprint ? SPRINT : WALK);
    // input relative to camera yaw (yaw 0 looks toward +z)
    const fx = input.x, fz = input.y, mag = Math.min(1, Math.hypot(fx, fz));
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const wx = (fz * s - fx * c), wz = (fz * c + fx * s);
    const tx = mag > 0.01 ? wx / Math.hypot(wx, wz) * max * mag : 0, tz = mag > 0.01 ? wz / Math.hypot(wx, wz) * max * mag : 0;
    const acc = this.onGround ? 14 : 4;
    this.vel.x += (tx - this.vel.x) * Math.min(1, acc * dt); this.vel.z += (tz - this.vel.z) * Math.min(1, acc * dt);
    if (input.jump && this.onGround) { this.vy = this.wading ? JUMP * 0.85 : JUMP; this.onGround = false; this.justJumped = true; }
    input.jump = false;
    // horizontal move in substeps, blocked by solids and by ground steps over 0.5 m
    const steps = Math.ceil(Math.hypot(this.vel.x, this.vel.z) * dt / 0.25) || 1;
    for (let i = 0; i < steps; i++) {
      const ox = this.pos.x, oz = this.pos.z;
      this.pos.x += this.vel.x * dt / steps; this.pos.z += this.vel.z * dt / steps;
      W.collide(this.pos, RAD);
      if (W.heightAt(this.pos.x, this.pos.z) > this.pos.y + 0.5) { this.pos.x = ox; this.pos.z = oz; }
    }
    // vertical
    this.vy -= GRAV * dt; this.pos.y += this.vy * dt;
    const g2 = W.heightAt(this.pos.x, this.pos.z);
    const wasAir = !this.onGround;
    if (this.pos.y <= g2) { this.pos.y = g2; if (wasAir) this.landed = this.vy; this.vy = 0; this.onGround = true; } else this.onGround = this.pos.y - g2 < 0.05;
    const hs = Math.hypot(this.vel.x, this.vel.z); this.speed = hs;
    if (hs > 0.2) { const want = Math.atan2(this.vel.x, this.vel.z); let d = ((want - this.face + Math.PI * 3) % (Math.PI * 2)) - Math.PI; this.face += d * Math.min(1, 12 * dt); }
    this.phase += hs * dt / (input.sprint ? 1.25 : 0.82); // distance-driven stride so feet don't slide
  }

  pose(dt) {
    const r = this.root; r.position.copy(this.pos); r.rotation.y = this.face;
    this.blob.position.set(this.pos.x, Math.max(this.world.heightAt(this.pos.x, this.pos.z), -0.9) + 0.07, this.pos.z);
    const k = Math.min(1, this.speed / 4), sw = Math.sin(this.phase * Math.PI * 2);
    const run = Math.min(1, Math.max(0, (this.speed - 4.5) / 4));
    const amp = 0.55 * k + 0.35 * run;
    this.legL.rotation.x = sw * amp; this.legR.rotation.x = -sw * amp;
    this.armL.rotation.x = -sw * amp * 0.9; this.armR.rotation.x = sw * amp * 0.9;
    this.armL.rotation.z = 0.08 + run * 0.1; this.armR.rotation.z = -0.08 - run * 0.1;
    this.hips.position.y = 0.92 + Math.abs(Math.cos(this.phase * Math.PI * 2)) * 0.06 * k;
    this.hips.rotation.x = 0.06 * k + 0.12 * run;
    if (!this.onGround) { this.legL.rotation.x = 0.5; this.legR.rotation.x = -0.25; this.armL.rotation.x = -2.4; this.armR.rotation.x = -2.6; }
    if (this.wading) { this.armL.rotation.z = 0.7 + Math.sin(this.phase * 6) * 0.2; this.armR.rotation.z = -0.7 - Math.sin(this.phase * 6) * 0.2; }
  }
}

// Third-person camera with pull-in when geometry blocks the view.
export class CameraRig {
  constructor(camera, world) {
    this.cam = camera; this.world = world; this.pitch = 0.22; this.dist = 5.2; this.want = 5.2; this.cur = 5.2;
    this.target = new THREE.Vector3(); this.fov = 55;
  }
  update(dt, player, sprint, portrait) {
    const ride = player.riding;
    const tgt = ride ? new THREE.Vector3(ride.pos.x, 2.5, ride.pos.z) : new THREE.Vector3(player.pos.x, player.pos.y + 1.55, player.pos.z);
    this.target.lerp(tgt, Math.min(1, (ride ? 6 : 14) * dt));
    const want = ride ? 16 : this.dist;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(-Math.sin(player.yaw) * cp, sp, -Math.cos(player.yaw) * cp);
    // march toward the desired spot; stop short of solids
    let d = want;
    for (let s = 0.6; s <= want; s += 0.35) {
      const p = this.target.clone().addScaledVector(dir, s);
      if (this.world.solidAt(p.x, p.z, p.y)) { d = Math.max(0.8, s - 0.45); break; }
    }
    this.cur += (d - this.cur) * Math.min(1, (d < this.cur ? 18 : 4) * dt);
    const pos = this.target.clone().addScaledVector(dir, this.cur);
    pos.y = Math.max(pos.y, this.world.heightAt(pos.x, pos.z) + 0.35);
    this.cam.position.copy(pos); this.cam.lookAt(this.target);
    const f = (portrait ? 72 : 55) + (sprint && player.speed > 6 ? 6 : 0);
    this.fov += (f - this.fov) * Math.min(1, 4 * dt);
    if (Math.abs(this.cam.fov - this.fov) > 0.01) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }
  }
}
