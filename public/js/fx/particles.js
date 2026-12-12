// GPU point particles: one draw call per pool. CPU simulates, the GPU draws soft round sprites.
// Colours can exceed 1.0 so fire feeds the bloom pass.
import * as THREE from 'three';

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

export class ParticlePool {
  constructor(scene, max, { additive = true, depthTest = true } = {}) {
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
      uniforms: { map: { value: softTexture() }, scale: sharedScale },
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
    const q = quality.particles;
    this.fire = new ParticlePool(scene, Math.round(2400 * q), { additive: true });
    this.smoke = new ParticlePool(scene, Math.round(900 * q), { additive: false });
    this.sparks = new ParticlePool(scene, Math.round(900 * q), { additive: true });
    this.blood = new ParticlePool(scene, Math.round(600 * q), { additive: false });
    this.embers = new ParticlePool(scene, 400, { additive: true });
    this.gore = false;
    this.tmp = new THREE.Vector3();
  }

  breath(pos, dir, vel, intensity = 1, color = 'fire') {
    const hot = color === 'acid' ? [1.4, 3.2, 0.8] : color === 'frost' ? [1.6, 2.6, 4.0] : [4.2, 2.6, 1.0];
    const cool = color === 'acid' ? [0.2, 0.9, 0.1] : color === 'frost' ? [0.3, 0.6, 1.4] : [2.2, 0.55, 0.12];
    this.fire.emit(Math.ceil(7 * intensity), {
      pos, dir, spread: 0.32, speed: [70, 95], vel, life: [0.35, 0.6], size: [1.2, 6.5],
      c0: hot, c1: cool, a0: 1, a1: 0, drag: 1.6, grav: -4, jitter: 0.6,
    });
    if (Math.random() < 0.5 * intensity) {
      this.smoke.emit(1, { pos: this.tmp.copy(pos).addScaledVector(dir, 22), dir, spread: 0.6, speed: [30, 45], vel, life: [0.8, 1.4], size: [5, 14], c0: [0.12, 0.1, 0.1], c1: [0.2, 0.18, 0.18], a0: 0.35, a1: 0, drag: 1.2, grav: -6 });
    }
  }

  explosion(pos, scale = 1, kind = 'fire') {
    const n = Math.round(40 * scale);
    this.fire.emit(n, { pos, speed: [10 * scale, 38 * scale], life: [0.35, 0.8], size: [3 * scale, 11 * scale], c0: [5, 3, 1.2], c1: [1.6, 0.3, 0.05], a0: 1, a1: 0, drag: 2.5, grav: -3, jitter: 2 * scale });
    this.smoke.emit(Math.round(n * 0.6), { pos, speed: [6 * scale, 18 * scale], life: [1.2, 2.4], size: [6 * scale, 22 * scale], c0: [0.15, 0.12, 0.12], c1: [0.28, 0.25, 0.25], a0: 0.55, a1: 0, drag: 1.4, grav: -5, jitter: 3 * scale });
    this.sparks.emit(Math.round(n * 0.8), { pos, speed: [25 * scale, 70 * scale], life: [0.4, 1.1], size: [0.6, 0.2], c0: [5, 3.2, 1.5], c1: [2, 0.6, 0.1], a0: 1, a1: 0, drag: 0.8, grav: 30 });
    if (kind === 'flesh') this.wound(pos, scale * 1.6);
  }

  /** Hit feedback on a creature: blood with gore on, hot sparks and ash with gore off. */
  wound(pos, scale = 1, dir) {
    if (this.gore) {
      this.blood.emit(Math.round(14 * scale), { pos, dir, spread: 1.6, speed: [8, 26 * scale], life: [0.6, 1.3], size: [0.9 * scale, 2.2 * scale], c0: [0.45, 0.02, 0.02], c1: [0.22, 0.01, 0.01], a0: 0.95, a1: 0, drag: 0.6, grav: 28 });
    } else {
      this.sparks.emit(Math.round(10 * scale), { pos, dir, spread: 1.6, speed: [10, 30], life: [0.25, 0.6], size: [0.7, 0.2], c0: [4, 2.4, 1], c1: [1, 0.3, 0.05], a0: 1, a1: 0, drag: 1, grav: 12 });
    }
  }

  trail(pos, color = [4, 2, 0.7], size = 3) {
    this.fire.emit(2, { pos, speed: [0, 3], life: [0.25, 0.45], size: [size, size * 0.3], c0: color, c1: [color[0] * 0.3, color[1] * 0.2, color[2] * 0.1], a0: 0.9, a1: 0, jitter: 0.8 });
  }

  ambientEmbers(center, color = [3, 1.2, 0.4]) {
    if (Math.random() < 0.5) {
      this.tmp.set(center.x + (Math.random() - 0.5) * 300, center.y - 60 + Math.random() * 60, center.z + (Math.random() - 0.5) * 300);
      this.embers.emit(1, { pos: this.tmp, dir: new THREE.Vector3(0, 1, 0), spread: 0.6, speed: [4, 10], life: [3, 6], size: [0.8, 0.3], c0: color, c1: [color[0] * 0.4, color[1] * 0.3, 0.05], a0: 1, a1: 0 });
    }
  }

  update(dt) {
    this.fire.update(dt); this.smoke.update(dt); this.sparks.update(dt); this.blood.update(dt); this.embers.update(dt);
  }

  clear() {
    for (const p of [this.fire, this.smoke, this.sparks, this.blood, this.embers]) p.clear();
  }
}
