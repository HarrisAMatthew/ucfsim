// Light, sky, fog, moods and weather. Every material reads the shared uniforms in U.
import * as THREE from 'three';

export const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uWet: { value: 0 },
  uGlass: { value: new THREE.Color('#3A5663') },
  uSkyRefl: { value: new THREE.Color('#9CC3E4') },
  uNoise: { value: null },
};

const C = (h) => new THREE.Color(h);
// Keyframes for each mood. Elevation/azimuth in degrees (azimuth from north, clockwise; +x east, +z south).
export const MOODS = {
  afternoon: {
    label: 'Afternoon', el: 62, az: 238, sun: C('#FFF5E4'), sunI: 3.1,
    hemiSky: C('#CFE3F5'), hemiGround: C('#B7A98C'), hemiI: 1.45,
    fog: C('#D2E4F0'), fogD: 0.00042, top: C('#3F86D6'), mid: C('#8BBDEB'), hor: C('#D2E4F0'),
    cloud: 0.42, cloudLit: C('#FFFFFF'), cloudShade: C('#B9CBE0'), night: 0, rain: 0, wet: 0, exposure: 1.1,
    refl: C('#A9CDEB'),
  },
  golden: {
    label: 'Golden Hour', el: 8, az: 262, sun: C('#FFB46E'), sunI: 2.7,
    hemiSky: C('#9DB0D4'), hemiGround: C('#B98A62'), hemiI: 1.05,
    fog: C('#F3C9A2'), fogD: 0.0006, top: C('#4E73B4'), mid: C('#D9A98E'), hor: C('#FFC48C'),
    cloud: 0.35, cloudLit: C('#FFD2A6'), cloudShade: C('#9A8FB0'), night: 0.08, rain: 0, wet: 0, exposure: 1.1,
    refl: C('#F2B98C'),
  },
  storm: {
    label: 'Pop-Up Storm', el: 48, az: 220, sun: C('#C8D0D8'), sunI: 0.45,
    hemiSky: C('#93A2B0'), hemiGround: C('#5D6458'), hemiI: 1.7,
    fog: C('#7F8C97'), fogD: 0.0024, top: C('#39434F'), mid: C('#58646F'), hor: C('#7F8C97'),
    cloud: 1.0, cloudLit: C('#8A96A2'), cloudShade: C('#3B4450'), night: 0.25, rain: 1, wet: 1, exposure: 1.1,
    refl: C('#7D8C99'),
  },
  night: {
    label: 'Campus Night', el: 38, az: 120, sun: C('#8FA8FF'), sunI: 0.85,
    hemiSky: C('#4664A8'), hemiGround: C('#30324A'), hemiI: 2.1,
    fog: C('#1C2846'), fogD: 0.0011, top: C('#050B1F'), mid: C('#0F1C44'), hor: C('#29395F'),
    cloud: 0.2, cloudLit: C('#2C3A60'), cloudShade: C('#141C36'), night: 1, rain: 0, wet: 0.15, exposure: 1.1,
    refl: C('#22305A'),
  },
};

function makeNoiseTexture() {
  const N = 256, d = new Uint8Array(N * N * 4);
  // tileable value noise lattice
  for (let i = 0; i < N * N; i++) { const v = Math.random() * 255; d[i * 4] = v; d[i * 4 + 1] = Math.random() * 255; d[i * 4 + 2] = Math.random() * 255; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export class Look {
  constructor(renderer, scene) {
    this.renderer = renderer; this.scene = scene;
    U.uNoise.value = makeNoiseTexture();
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    this.sun = new THREE.DirectionalLight('#FFF5E4', 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110; sc.near = 1; sc.far = 900;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.radius = 2;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#CFE3F5', '#B7A98C', 1.4);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2('#D2E4F0', 0.0004);

    this.skyU = {
      uTop: { value: C('#3F86D6') }, uMid: { value: C('#8BBDEB') }, uHor: { value: C('#D2E4F0') },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: C('#FFF5E4') },
      uCloud: { value: 0.4 }, uCloudLit: { value: C('#fff') }, uCloudShade: { value: C('#bcd') },
      uStars: { value: 0 }, uFlash: { value: 0 }, uTime: U.uTime, uNoise: U.uNoise,
    };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), new THREE.ShaderMaterial({
      uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w*0.99999; }`,
      fragmentShader: `
        uniform vec3 uTop,uMid,uHor,uSunDir,uSunCol,uCloudLit,uCloudShade; uniform float uCloud,uStars,uFlash,uTime; uniform sampler2D uNoise;
        varying vec3 vDir;
        float n2(vec2 p){ return texture2D(uNoise, p/256.0).r; }
        float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+vec2(17.1,9.3); a*=0.5;} return s; }
        void main(){
          vec3 d = normalize(vDir); float h = clamp(d.y,-0.2,1.0);
          float toSun = pow(max(dot(normalize(vec3(d.x,0.0,d.z)+1e-4), normalize(vec3(uSunDir.x,0.0,uSunDir.z)+1e-4)),0.0),4.0);
          vec3 hor = mix(uHor, uHor*1.06+uSunCol*0.06, toSun);
          vec3 sky = h < 0.16 ? mix(hor, uMid, smoothstep(0.0,0.16,h)) : mix(uMid, uTop, smoothstep(0.16,0.85,h));
          float c = max(dot(d,uSunDir),0.0);
          sky += uSunCol*(0.18*pow(c,8.0)+0.3*pow(c,90.0)) + uSunCol*smoothstep(0.9993,0.9996,c)*3.0;
          // stars
          vec2 sp = floor(d.xz/(d.y+0.3)*240.0);
          float st = step(0.996, n2(sp*1.7)) * smoothstep(0.05,0.4,d.y);
          sky += vec3(st)*uStars*0.9;
          // clouds: a deck painted on a plane above campus
          if (d.y > 0.0) {
            vec2 p = d.xz/(d.y+0.06)*38.0 + vec2(uTime*0.35, uTime*0.12);
            float n = fbm(p*0.35);
            float cov = smoothstep(0.62-0.36*uCloud, 0.86-0.2*uCloud, n);
            float lit = smoothstep(0.35, 0.9, fbm(p*0.35 + uSunDir.xz*1.8));
            vec3 cc = mix(uCloudLit, uCloudShade, lit*0.8 + uCloud*0.2);
            sky = mix(sky, cc, cov*smoothstep(0.0,0.12,d.y)*0.95);
          }
          sky += vec3(0.75,0.8,1.0)*uFlash;
          gl_FragColor = vec4(sky,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sky.renderOrder = -1; sky.frustumCulled = false;
    this.sky = sky; scene.add(sky);

    this.rain = this._makeRain(); scene.add(this.rain);
    this.cur = this._copy(MOODS.afternoon); this.from = null; this.to = null; this.t = 1;
    this.name = 'afternoon'; this.flash = 0; this.nextFlash = 5;
    this.shadowSize = 2048;
    this.apply(this.cur);
  }

  _copy(m) { const o = {}; for (const k in m) o[k] = m[k] && m[k].isColor ? m[k].clone() : m[k]; return o; }

  _makeRain() {
    const N = 5000, pos = new Float32Array(N * 6), seed = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = Math.random() * 70 - 35, y = Math.random() * 40, z = Math.random() * 70 - 35;
      pos.set([x, y, z, x, y, z], i * 6); seed[i * 2] = 0; seed[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(seed, 1));
    this.rainU = { uCam: { value: new THREE.Vector3() }, uTime: U.uTime, uAmt: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.rainU, transparent: true, depthWrite: false, fog: false,
      vertexShader: `attribute float aEnd; uniform vec3 uCam; uniform float uTime,uAmt; varying float vA;
        void main(){ vec3 p = position; p.y = mod(p.y - uTime*22.0, 40.0) - 12.0;
          p.x = mod(p.x - uCam.x + 35.0 + uTime*1.5, 70.0) - 35.0 + uCam.x; p.z = mod(p.z - uCam.z + 35.0, 70.0) - 35.0 + uCam.z;
          p.y += uCam.y; p += vec3(0.08,0.9,0.03)*aEnd; vA = uAmt*(0.25+0.2*aEnd);
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(0.82,0.87,0.93,vA); }`,
    });
    const l = new THREE.LineSegments(g, m); l.frustumCulled = false; l.visible = false;
    return l;
  }

  set(name, instant = false) {
    if (!MOODS[name]) return;
    this.name = name; this.from = this._copy(this.cur); this.to = MOODS[name]; this.t = instant ? 1 : 0;
    if (instant) { this.cur = this._copy(this.to); this.apply(this.cur); }
  }

  apply(m) {
    const el = THREE.MathUtils.degToRad(m.el), az = THREE.MathUtils.degToRad(m.az);
    this.sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.sun.color.copy(m.sun); this.sun.intensity = m.sunI;
    this.hemi.color.copy(m.hemiSky); this.hemi.groundColor.copy(m.hemiGround); this.hemi.intensity = m.hemiI;
    this.scene.fog.color.copy(m.fog); this.scene.fog.density = m.fogD;
    const s = this.skyU;
    s.uTop.value.copy(m.top); s.uMid.value.copy(m.mid); s.uHor.value.copy(m.hor); s.uSunDir.value.copy(this.sunDir);
    s.uSunCol.value.copy(m.sun).multiplyScalar(m.night > 0.5 ? 0.25 : 1); s.uCloud.value = m.cloud;
    s.uCloudLit.value.copy(m.cloudLit); s.uCloudShade.value.copy(m.cloudShade); s.uStars.value = m.night > 0.5 ? m.night : 0;
    U.uNight.value = m.night; U.uWet.value = m.wet; U.uSkyRefl.value.copy(m.refl);
    this.rainU.uAmt.value = m.rain; this.rain.visible = m.rain > 0.02;
    this.renderer.toneMappingExposure = m.exposure;
  }

  update(dt, camPos, focus) {
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / 1.6);
      const k = this.t * this.t * (3 - 2 * this.t), a = this.from, b = this.to, o = this.cur;
      for (const key in b) {
        if (b[key] && b[key].isColor) o[key].copy(a[key]).lerp(b[key], k);
        else if (typeof b[key] === 'number') {
          if (key === 'az') { let d = ((b.az - a.az + 540) % 360) - 180; o.az = a.az + d * k; }
          else o[key] = a[key] + (b[key] - a[key]) * k;
        }
      }
      this.apply(o);
    }
    U.uTime.value += dt;
    this.rainU.uCam.value.copy(camPos);
    // Lightning in storms
    if (this.cur.rain > 0.5) {
      this.nextFlash -= dt;
      if (this.nextFlash < 0) { this.flash = 1; this.nextFlash = 4 + Math.random() * 7; }
    }
    this.flash = Math.max(0, this.flash - dt * 4.5);
    const f = this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40)) : 0;
    this.skyU.uFlash.value = f * 0.8;
    this.hemi.intensity = this.cur.hemiI + f * 3.0;
    // Shadow camera follows the focus, snapped to texels to stop shimmer.
    const S = this.sun.shadow.camera.right * 2 / this.shadowSize;
    const fx = Math.round(focus.x / S) * S, fz = Math.round(focus.z / S) * S;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.sunDir.x * 400, this.sunDir.y * 400, fz + this.sunDir.z * 400);
    this.sky.position.copy(camPos);
  }

  setShadowSize(n) {
    if (this.shadowSize === n) return;
    this.shadowSize = n; this.sun.shadow.mapSize.set(n, n);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
  }
}

// Patch a Lambert/Standard material so it knows world position, wet darkening and night emission hooks.
export function patchWorld(mat, { facade = false, ground = false, emissiveNight = null } = {}) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${facade ? 'attribute vec4 aFac; attribute float aTop; varying vec4 vFac; varying float vTop;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vWPos = (modelMatrix * instanceMatrix * vec4(transformed,1.0)).xyz;
        #else
          vWPos = (modelMatrix * vec4(transformed,1.0)).xyz;
        #endif
        ${facade ? 'vFac = aFac; vTop = aTop;' : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; uniform float uNight, uWet, uTime; uniform vec3 uGlass, uSkyRefl; uniform sampler2D uNoise;
        ${facade ? 'varying vec4 vFac; varying float vTop;' : ''}
        float hash2(vec2 p){ return texture2D(uNoise, (p+0.5)/256.0).g; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${ground ? `
          float g1 = texture2D(uNoise, vWPos.xz*0.031).r, g2 = texture2D(uNoise, vWPos.xz*0.23).b;
          diffuseColor.rgb *= 0.86 + 0.16*g1 + 0.1*g2;
          diffuseColor.rgb *= 1.0 - 0.38*uWet;` : ''}
        ${facade ? `
          float winMask = 0.0; float litW = 0.0;
          float isBrick = step(9.5, vFac.z); float st = vFac.z - 10.0*isBrick;
          if (isBrick > 0.5) {
            // running-bond brick: per-brick tone and faint mortar courses, faded out with distance
            float near = 1.0 - smoothstep(18.0, 60.0, length(vWPos - cameraPosition));
            float cy = (vWPos.y - vFac.w)/0.2; float row = floor(cy);
            float bx = vFac.x/0.4 + 0.5*mod(row, 2.0); float bi = floor(bx);
            float tone = hash2(vec2(mod(bi, 256.0), mod(row*7.0, 256.0)));
            float mortar = max(step(fract(cy), 0.12), step(fract(bx), 0.06));
            diffuseColor.rgb *= mix(1.0, (0.9 + 0.2*tone) * mix(1.0, 1.28, mortar), near*0.85);
            diffuseColor.rgb *= 0.95 + 0.1*texture2D(uNoise, vec2(vFac.x*0.02, vWPos.y*0.05)).g;
          }
          if (st > 0.5) {
            float fh = vFac.y; float lv = (vWPos.y - vFac.w)/fh; float fy = fract(lv); float fl = floor(lv);
            float sp = st > 4.5 ? 3.9 : st > 3.5 ? 7.5 : (st > 2.5 ? 1.7 : (st > 1.5 ? 3.4 : 3.1));
            float cell = floor(vFac.x/sp); float fx = fract(vFac.x/sp);
            if (st > 4.5) winMask = step(0.45,fx)*step(fx,0.57)*step(0.1,fy)*step(fy,0.94)*step(0.45, hash2(vec2(mod(cell,256.0), mod(fl*13.0+3.0,256.0))));
            else if (st > 3.5) winMask = step(0.06,fx)*step(fx,0.97)*step(0.3,fy)*step(fy,0.9);
            else if (st > 2.5) winMask = step(0.05,fx)*step(fx,0.96)*step(0.1,fy)*step(fy,0.97);
            else if (st > 1.5) winMask = step(0.28,fy)*step(fy,0.82)*step(0.03,fx)*step(fx,0.97);
            else winMask = step(0.28,fx)*step(fx,0.74)*step(0.3,fy)*step(fy,0.82);
            winMask *= step(vWPos.y, vTop - 1.0) * step(0.15, vWPos.y - vFac.w);
            float hv = hash2(vec2(cell, fl*7.0 + floor(vFac.x*0.013)));
            vec3 gl = uGlass*(0.8+0.35*hv);
            gl = mix(gl, uSkyRefl, 0.22 + 0.25*smoothstep(0.0, 1.0, fy));
            if (st > 3.5 && st < 4.5) gl = vec3(0.16,0.16,0.17)*(0.85+0.3*hv);   // open garage deck: shade, not glass
            diffuseColor.rgb = mix(diffuseColor.rgb, gl, winMask);
            litW = winMask * step(0.42, hv) * (st > 3.5 && st < 4.5 ? 0.35 : 1.0);
            // base course and floor lines
            diffuseColor.rgb *= mix(0.8, 1.0, step(0.75, vWPos.y - vFac.w));
            if (st < 2.5) diffuseColor.rgb *= 1.0 - 0.07*step(fy, 0.04)*(1.0-winMask);
            diffuseColor.rgb *= 1.0 - 0.25*uWet*step(vWPos.y - vFac.w, 2.0);
          }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${facade ? 'totalEmissiveRadiance += vec3(1.0,0.6,0.26)*smoothstep(0.3,0.9,uNight)*litW*0.55;' : ''}
        ${emissiveNight ? `totalEmissiveRadiance += vec3(${emissiveNight})*smoothstep(0.3,0.9,uNight);` : ''}`);
  };
  mat.customProgramCacheKey = () => `w${facade ? 1 : 0}${ground ? 1 : 0}${emissiveNight || ''}`;
  return mat;
}
