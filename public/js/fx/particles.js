// GPU point particles: one draw call per pool. CPU simulates, the GPU draws soft round sprites.
// Colours can exceed 1.0 so fire feeds the bloom pass.
import * as THREE from 'three';
import { Explosions } from './fire.js';
import { Snowfall } from './weather.js';

const VERT = /* glsl */`
attribute float size; attribute vec4 pcolor;
uniform float scale;
varying vec4 vColor;
void main() {
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * scale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
uniform sampler2D map;
varying vec4 vColor;
void main() {
  float a = texture2D(map, gl_PointCoord).a * vColor.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

let softTex = null;
function softTexture() {
  if (softTex) return softTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  softTex = new THREE.CanvasTexture(c);
  return softTex;
}

const sharedScale = { value: 600 };
export function setParticleScale(view) {
  const h = window.innerHeight * view.renderer.getPixelRatio();
  sharedScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(view.camera.fov) / 2));
}

function canvasTexture(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  draw(c.getContext('2d'));
  return new THREE.CanvasTexture(c);
}
let flameTex = null, smokeTex = null;
/** A ragged flame lick: hot centre, torn edges (no perfect circles). */
function flameTexture() {
  flameTex ??= canvasTexture((g) => {
    for (let i = 0; i < 9; i++) {
      const x = 32 + (Math.random() - 0.5) * 18, y = 34 + (Math.random() - 0.5) * 20, r = 9 + Math.random() * 14;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.55)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  });
  return flameTex;
}
/** Billowing smoke: lumpy, soft. */
function smokeTexture() {
  smokeTex ??= canvasTexture((g) => {
    for (let i = 0; i < 14; i++) {
      const x = 32 + (Math.random() - 0.5) * 26, y = 32 + (Math.random() - 0.5) * 26, r = 8 + Math.random() * 12;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.4)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  });
  return smokeTex;
}

export class ParticlePool {
  constructor(scene, max, { additive = true, depthTest = true, texture } = {}) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max).fill(1);
    this.maxLife = new Float32Array(max).fill(1);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 3); this.c1 = new Float32Array(max * 3);
    this.a0 = new Float32Array(max); this.a1 = new Float32Array(max);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.size = new Float32Array(max);
    this.color = new Float32Array(max * 4);
    this.alive = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { map: { value: texture || softTexture() }, scale: sharedScale },
      transparent: true, depthWrite: false, depthTest,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 20 : 15;
    scene.add(this.points);
  }

  /**
   * Emit n particles. o: { pos, dir?, spread, speed:[a,b], vel? (inherited), life:[a,b], size:[s0,s1],
   *   c0:[r,g,b], c1:[r,g,b], a0, a1, drag, grav, jitter }
   */
  emit(n, o) {
    const dir = o.dir;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const j = o.jitter || 0;
      this.pos[i * 3] = o.pos.x + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 1] = o.pos.y + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 2] = o.pos.z + (Math.random() - 0.5) * j;
      const sp = o.speed ? o.speed[0] + Math.random() * (o.speed[1] - o.speed[0]) : 0;
      let dx, dy, dz;
      if (dir) {
        const s = o.spread || 0;
        dx = dir.x + (Math.random() - 0.5) * s; dy = dir.y + (Math.random() - 0.5) * s; dz = dir.z + (Math.random() - 0.5) * s;
      } else {
        dx = Math.random() - 0.5; dy = Math.random() - 0.5; dz = Math.random() - 0.5;
      }
      const len = Math.hypot(dx, dy, dz) || 1;
      this.vel[i * 3] = (dx / len) * sp + (o.vel ? o.vel.x : 0);
      this.vel[i * 3 + 1] = (dy / len) * sp + (o.vel ? o.vel.y : 0);
      this.vel[i * 3 + 2] = (dz / len) * sp + (o.vel ? o.vel.z : 0);
      this.life[i] = 0;
      this.maxLife[i] = o.life[0] + Math.random() * (o.life[1] - o.life[0]);
      this.s0[i] = o.size[0] * (0.8 + Math.random() * 0.4);
      this.s1[i] = o.size[1] * (0.8 + Math.random() * 0.4);
      this.c0.set(o.c0, i * 3);
      this.c1.set(o.c1 || o.c0, i * 3);
      this.a0[i] = o.a0 ?? 1;
      this.a1[i] = o.a1 ?? 0;
      this.drag[i] = o.drag || 0;
      this.grav[i] = o.grav || 0;
    }
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] >= this.maxLife[i]) {
        this.size[i] = 0;
        this.color[i * 4 + 3] = 0;
        continue;
      }
      alive++;
      this.life[i] += dt;
      const t = Math.min(1, this.life[i] / this.maxLife[i]);
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      if (this.windK) { // light particles (smoke, embers) are carried by the wind
        this.vel[i * 3] += this.wind.x * this.windK * dt;
        this.vel[i * 3 + 2] += this.wind.z * this.windK * dt;
      }
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      const fadeIn = Math.min(1, this.life[i] / 0.04);
      this.color[i * 4] = this.c0[i * 3] + (this.c1[i * 3] - this.c0[i * 3]) * t;
      this.color[i * 4 + 1] = this.c0[i * 3 + 1] + (this.c1[i * 3 + 1] - this.c0[i * 3 + 1]) * t;
      this.color[i * 4 + 2] = this.c0[i * 3 + 2] + (this.c1[i * 3 + 2] - this.c0[i * 3 + 2]) * t;
      this.color[i * 4 + 3] = (this.a0[i] + (this.a1[i] - this.a0[i]) * t) * fadeIn;
    }
    this.alive = alive;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.pcolor.needsUpdate = true;
  }

  clear() {
    this.life.fill(1);
    this.maxLife.fill(1);
  }
}

/** All the effect pools plus ready-made effects used across the game. */
export class Effects {
  constructor(scene, quality) {
    this.snow = new Snowfall(scene, Math.round(7000 * (quality.particles || 1)));
    const q = quality.particles;
    this.fire = new ParticlePool(scene, Math.round(1400 * q), { additive: true, texture: flameTexture() });
    this.smoke = new ParticlePool(scene, Math.round(900 * q), { additive: false, texture: smokeTexture() });
    this.sparks = new ParticlePool(scene, Math.round(900 * q), { additive: true });
    this.blood = new ParticlePool(scene, Math.round(600 * q), { additive: false, texture: smokeTexture() });
    this.embers = new ParticlePool(scene, 400, { additive: true });
    this.explosions = new Explosions(scene, { lights: quality.shadows ? 2 : 0 });
    this.gore = false;
    this.tmp = new THREE.Vector3();
  }

  /** Supporting particles for a breath stream (the stream itself is a FlameStream mesh). */
  breath(pos, dir, vel, intensity = 1, color = 'fire') {
    const hot = color === 'acid' ? [1.0, 2.0, 0.5] : [1.9, 1.05, 0.35];
    const cool = color === 'acid' ? [0.15, 0.6, 0.08] : [0.9, 0.18, 0.04];
    // a few licks of flame riding the stream
    if (Math.random() < 0.6 * intensity) this.fire.emit(1, { pos: this.tmp.copy(pos).addScaledVector(dir, 6), dir, spread: 0.35, speed: [55, 80], vel, life: [0.3, 0.55], size: [2, 8], c0: [hot[0] * 0.8, hot[1] * 0.7, hot[2] * 0.6], c1: cool, a0: 0.4, a1: 0, drag: 1.4, grav: -6, jitter: 0.8 });
    // embers that fly out and fall
    if (Math.random() < 0.7 * intensity) this.sparks.emit(1, { pos, dir, spread: 0.6, speed: [45, 85], vel, life: [0.5, 1.0], size: [0.5, 0.15], c0: [2.4, 1.3, 0.4], c1: [1.2, 0.25, 0.05], a0: 1, a1: 0, drag: 0.8, grav: 22 });
    // smoke rolling off the end of the flame
    if (Math.random() < 0.45 * intensity) {
      this.smoke.emit(1, { pos: this.tmp.copy(pos).addScaledVector(dir, 34 + Math.random() * 14), dir, spread: 0.8, speed: [8, 18], vel, life: [1.2, 2.2], size: [6, 18], c0: [0.09, 0.07, 0.07], c1: [0.16, 0.14, 0.14], a0: 0.42, a1: 0, drag: 1.4, grav: -7 });
    }
  }

  /** Wind for light particles: smoke drifts strongly, embers a little. */
  setWind(wind) {
    for (const [pool, k] of [[this.smoke, 0.9], [this.embers, 0.5], [this.fire, 0.15]]) { pool.wind = wind; pool.windK = k; }
  }

  /** Something hit the ground hard: a burst of dust and rock chips thrown off the slope. */
  impact(pos, normal, strength = 20) {
    const s = Math.min(2.2, strength / 25);
    this.smoke.emit(Math.round(10 * s + 4), { pos, dir: normal, spread: 1.3, speed: [6, 22 * s], life: [1.2, 2.6], size: [4 * s, 16 * s], c0: [0.26, 0.22, 0.17], c1: [0.34, 0.31, 0.27], a0: 0.55, a1: 0, drag: 1.4, grav: -2, jitter: 2 });
    this.sparks.emit(Math.round(14 * s + 4), { pos, dir: normal, spread: 1.1, speed: [14, 45 * s], life: [0.6, 1.4], size: [0.9, 0.5], c0: [0.22, 0.19, 0.16], c1: [0.12, 0.1, 0.09], a0: 1, a1: 0.6, drag: 0.4, grav: 40 });
  }

  explosion(pos, scale = 1, kind = 'fire') {
    this.explosions.spawn(pos, scale);
    const n = Math.round(18 * scale);
    this.sparks.emit(n, { pos, speed: [25 * scale, 70 * scale], life: [0.5, 1.2], size: [0.7, 0.2], c0: [2.6, 1.6, 0.7], c1: [1.2, 0.3, 0.06], a0: 1, a1: 0, drag: 0.7, grav: 28 });
    this.smoke.emit(Math.round(n * 0.6), { pos, speed: [5 * scale, 16 * scale], life: [1.6, 3.0], size: [8 * scale, 26 * scale], c0: [0.12, 0.1, 0.1], c1: [0.22, 0.2, 0.2], a0: 0.5, a1: 0, drag: 1.2, grav: -6, jitter: 3 * scale });
    if (kind === 'flesh') this.wound(pos, scale * 1.6);
  }

  /** Hit feedback on a creature: blood with gore on, hot sparks and ash with gore off. */
  wound(pos, scale = 1, dir) {
    if (this.gore) {
      this.blood.emit(Math.round(14 * scale), { pos, dir, spread: 1.6, speed: [8, 26 * scale], life: [0.6, 1.3], size: [1.2 * scale, 3.2 * scale], c0: [0.42, 0.015, 0.02], c1: [0.2, 0.01, 0.01], a0: 0.95, a1: 0, drag: 0.6, grav: 28 });
    } else {
      this.sparks.emit(Math.round(10 * scale), { pos, dir, spread: 1.6, speed: [10, 30], life: [0.25, 0.6], size: [0.6, 0.15], c0: [2.4, 1.5, 0.6], c1: [1, 0.3, 0.05], a0: 1, a1: 0, drag: 1, grav: 12 });
    }
  }

  trail(pos, color = [1.9, 0.9, 0.3], size = 3) {
    this.fire.emit(1, { pos, speed: [0, 2], life: [0.25, 0.45], size: [size, size * 0.25], c0: color, c1: [color[0] * 0.4, color[1] * 0.2, color[2] * 0.1], a0: 0.7, a1: 0, jitter: 0.6 });
  }

  ambientEmbers(center, color = [2.2, 0.9, 0.3]) {
    if (Math.random() < 0.5) {
      this.tmp.set(center.x + (Math.random() - 0.5) * 300, center.y - 60 + Math.random() * 60, center.z + (Math.random() - 0.5) * 300);
      this.embers.emit(1, { pos: this.tmp, dir: new THREE.Vector3(0, 1, 0), spread: 0.6, speed: [4, 10], life: [3, 6], size: [0.8, 0.3], c0: color, c1: [color[0] * 0.4, color[1] * 0.3, 0.05], a0: 1, a1: 0 });
    }
  }

  setWeather(kind) { this.snow.on = kind === 'snow'; }

  update(dt, camera) {
    this.snow.update(dt, camera, this.smoke.wind);
    this.fire.update(dt); this.smoke.update(dt); this.sparks.update(dt); this.blood.update(dt); this.embers.update(dt);
    this.explosions.update(dt, camera);
  }

  clear() {
    for (const p of [this.fire, this.smoke, this.sparks, this.blood, this.embers]) p.clear();
    this.explosions.clear();
  }
}
