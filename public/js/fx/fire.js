// Fire that reads as fire: a volumetric breath stream, burning fireball projectiles and dissolving explosions.
// All shaders share one 3D simplex noise; colour ramps run white-hot core -> orange -> deep red -> smoke.
import * as THREE from 'three';

// Ashima Arts / Stefan Gustavson 3D simplex noise (MIT).
export const SNOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm3(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*snoise(p); p=p*2.07+vec3(3.1,1.7,5.3); a*=0.5; } return s; }
`;

const PALETTES = {
  // values a little over 1.0 feed the bloom; much more and fire bleaches to white
  fire: { core: [1.6, 0.88, 0.26], mid: [1.3, 0.34, 0.04], edge: [0.45, 0.05, 0.012], light: '#ff7a2a' },
  acid: { core: [0.9, 1.6, 0.5], mid: [0.3, 1.0, 0.12], edge: [0.06, 0.3, 0.03], light: '#9aff5a' },
  royal: { core: [1.4, 1.0, 1.6], mid: [0.9, 0.25, 1.1], edge: [0.3, 0.04, 0.4], light: '#d07aff' },
};

const v3 = (a) => new THREE.Vector3(...a);

// ------------------------------------------------------------------ breath stream
const STREAM_VERT = /* glsl */`
uniform float uTime; uniform float uLength; uniform float uRadius; uniform float uExtend;
varying vec3 vLocal; varying float vT; varying vec3 vNormalV; varying vec3 vViewV;
${SNOISE}
void main() {
  float t = position.z;                               // 0 at the mouth .. 1 at the far end
  vec3 p = position;
  float r = uRadius * mix(0.1, 1.0, pow(t, 0.7));      // tight at the jaws, swelling along its length
  vec2 dir = normalize(position.xy + 1e-5);
  float wob = snoise(vec3(dir * 1.7, t * 3.0 - uTime * 4.5)) * 0.35 * t;
  p.xy = dir * r * (1.0 + wob);
  p.xy += vec2(snoise(vec3(t * 2.0 - uTime * 2.0, 1.3, 0.0)), snoise(vec3(t * 2.0 - uTime * 2.0, 7.1, 0.0))) * uRadius * 0.35 * t * t;
  p.z = t * uLength * uExtend;
  vLocal = vec3(p.xy, t * uLength);
  vT = t / max(uExtend, 0.001);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vNormalV = normalize(normalMatrix * vec3(dir, 0.0));
  vViewV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const STREAM_FRAG = /* glsl */`
uniform float uTime; uniform float uIntensity; uniform float uExtend;
uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge;
varying vec3 vLocal; varying float vT; varying vec3 vNormalV; varying vec3 vViewV;
${SNOISE}
void main() {
  float t = clamp(vT, 0.0, 1.0);
  float n = fbm3(vec3(vLocal.xy * 0.25, vLocal.z * 0.08 - uTime * 6.0));            // billows
  float streak = snoise(vec3(vLocal.xy * 0.9, vLocal.z * 0.045 - uTime * 11.0));   // fast streaks along the flow
  float facing = abs(dot(normalize(vNormalV), normalize(vViewV)));
  // seen from behind (the chase camera) the cone's walls are almost edge-on, so 'facing' is small everywhere:
  // lift it so the stream stays dense from any angle and only the true silhouette frays
  float f2 = max(facing, 0.35 + 0.25 * n);
  float heat = f2 * 0.85 * (1.0 - t * 0.9) + n * 0.75 + streak * 0.28 - t * 0.45;
  float soft = smoothstep(0.02, 0.3, facing + n * 0.35 + 0.08);                     // ragged, soft silhouette
  float body = smoothstep(0.0, 0.4, heat + 0.3 - t * 0.5) * soft;
  float tail = 1.0 - smoothstep(0.62 + n * 0.2, 1.0, t);                        // frays apart instead of ending in a rim
  float a = body * smoothstep(0.0, 0.05, t) * tail * uIntensity;
  vec3 col = mix(uEdge, uMid, smoothstep(0.08, 0.5, heat));
  col = mix(col, uCore, smoothstep(0.55, 0.92, heat));
  col = mix(col, vec3(1.6, 1.3, 0.85), smoothstep(1.05, 1.4, heat) * (1.0 - t) * 0.8); // white-hot only at the heart
  if (a < 0.01) discard;
  // premultiplied: the flame both glows and covers what is behind it, so it stays orange against a bright sky
  gl_FragColor = vec4(col * a, a * 0.85);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PREMULT = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation };

export class FlameStream {
  constructor(scene, { length = 54, radius = 6.2, palette = 'fire', light = true } = {}) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 26, 36, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0.5);
    const pal = PALETTES[palette];
    this.uniforms = {
      uTime: { value: 0 }, uLength: { value: length }, uRadius: { value: radius }, uExtend: { value: 0 }, uIntensity: { value: 0 },
      uCore: { value: v3(pal.core) }, uMid: { value: v3(pal.mid) }, uEdge: { value: v3(pal.edge) },
    };
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: STREAM_VERT, fragmentShader: STREAM_FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, ...PREMULT,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 25;
    this.mesh.visible = false;
    // a narrower inner jet fills the hollow middle, so the stream is solid fire even seen from straight behind
    const core = new THREE.Mesh(geo, this.mesh.material);
    core.scale.set(0.5, 0.5, 0.92);
    core.renderOrder = 26;
    core.frustumCulled = false;
    this.mesh.add(core);
    scene.add(this.mesh);
    if (light) {
      this.light = new THREE.PointLight(pal.light, 0, 90, 1.6);
      scene.add(this.light);
    }
    this.extend = 0;
    this.intensity = 0;
    this.time = Math.random() * 10;
    this.scale = 1;
    this.scene = scene;
  }

  /** active: breathing this frame. pos: mouth (world). dir: aim (world, unit). */
  update(dt, active, pos, dir) {
    this.time += dt;
    const k = 1 - Math.exp(-(active ? 9 : 7) * dt);
    this.extend += ((active ? 1 : 0) - this.extend) * k;
    this.intensity += ((active ? 1 : 0) - this.intensity) * (1 - Math.exp(-(active ? 14 : 5) * dt));
    const on = this.intensity > 0.01;
    this.mesh.visible = on;
    if (this.light) this.light.intensity = on ? (22 + Math.random() * 14) * this.intensity : 0; // firelight, not a floodlight
    if (!on) return;
    this.uniforms.uTime.value = this.time;
    this.uniforms.uExtend.value = Math.max(0.05, this.extend);
    this.uniforms.uIntensity.value = this.intensity;
    this.mesh.position.copy(pos);
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    this.mesh.scale.setScalar(this.scale);
    if (this.light) this.light.position.copy(pos).addScaledVector(dir, 10 * this.scale);
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    if (this.light) { this.light.intensity = 0; this.scene.remove(this.light); }
  }
}

// ------------------------------------------------------------------ fireball projectile (core + boiling shell)
const BALL_VERT = /* glsl */`
uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vP;
${SNOISE}
void main() {
  vec3 p = position;
  float d = snoise(normal * 2.2 + vec3(0.0, 0.0, uTime * 3.0)) * 0.22;
  p += normal * d;
  vP = position * 2.0 + vec3(0.0, 0.0, uTime * 2.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const BALL_FRAG = /* glsl */`
uniform float uTime; uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
${SNOISE}
void main() {
  float f = abs(dot(normalize(vN), normalize(vV)));
  float n = fbm3(vP - vec3(0.0, uTime * 1.5, 0.0));
  float heat = f * 0.9 + n * 0.45;
  vec3 col = mix(uEdge, uMid, smoothstep(0.1, 0.5, heat));
  col = mix(col, uCore, smoothstep(0.6, 0.95, heat));
  float a = smoothstep(0.05, 0.35, heat);
  gl_FragColor = vec4(col * a, a * 0.8);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.2, 'rgba(255,220,170,0.55)');
  grd.addColorStop(0.5, 'rgba(255,140,60,0.16)');
  grd.addColorStop(1, 'rgba(255,90,30,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export function makeFireballVisual(size = 1.6, palette = 'fire') {
  const pal = PALETTES[palette];
  const g = new THREE.Group();
  const uniforms = { uTime: { value: 0 }, uCore: { value: v3(pal.core) }, uMid: { value: v3(pal.mid) }, uEdge: { value: v3(pal.edge) } };
  const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(size, 3), new THREE.ShaderMaterial({
    vertexShader: BALL_VERT, fragmentShader: BALL_FRAG, uniforms, transparent: true, depthWrite: false, ...PREMULT,
  }));
  const core = new THREE.Mesh(new THREE.SphereGeometry(size * 0.45, 12, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.core[0] * 1.2, pal.core[1] * 1.2, pal.core[2]) }));
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(pal.mid[0], pal.mid[1] * 1.1, pal.mid[2] * 1.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  glow.scale.setScalar(size * 4.5);
  glow.material.opacity = 0.7;
  g.add(core, shell, glow);
  g.userData.uniforms = uniforms;
  g.userData.tick = (dt) => { uniforms.uTime.value += dt; shell.rotation.y += dt * 2; };
  return g;
}

// ------------------------------------------------------------------ explosions
const BOOM_VERT = /* glsl */`
uniform float uAge; uniform float uSeed; varying float vN; varying vec3 vNrm; varying vec3 vView; varying vec3 vPos;
${SNOISE}
void main() {
  float n = fbm3(normal * 1.6 + uSeed + vec3(0.0, -uAge * 1.2, 0.0));
  vN = n;
  vPos = position + uSeed;
  vec3 p = position * (1.0 + n * 0.38) + vec3(0.0, uAge * uAge * 0.6, 0.0);   // rolls and rises
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vNrm = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const BOOM_FRAG = /* glsl */`
uniform float uAge; uniform float uLife; uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge; uniform vec3 uSmoke;
varying float vN; varying vec3 vNrm; varying vec3 vView; varying vec3 vPos;
${SNOISE}
void main() {
  float age = clamp(uAge / uLife, 0.0, 1.0);
  float f = abs(dot(normalize(vNrm), normalize(vView)));
  float detail = fbm3(vPos * 2.6 + vec3(0.0, -uAge * 2.2, 0.0));                // fine boiling detail
  float n = vN * 0.5 + 0.5;
  float heat = n * 0.8 + detail * 0.4 + f * 0.5 - age * 1.55 - (1.0 - f) * 0.45; // hot heart, cooler sooty rim
  if (n + detail * 0.35 < age * 1.0 - 0.08) discard;                           // holes eat through as it cools
  vec3 fire = mix(uEdge, uMid, smoothstep(0.05, 0.45, heat));
  fire = mix(fire, uCore, smoothstep(0.55, 0.95, heat));
  vec3 col = mix(uSmoke, fire, smoothstep(-0.25, 0.12, heat));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RING_FRAG = /* glsl */`
uniform float uAge; uniform float uLife; varying vec2 vUv;
void main() {
  float age = clamp(uAge / uLife, 0.0, 1.0);
  float r = length(vUv - 0.5) * 2.0;
  float ring = smoothstep(0.82, 0.95, r) * (1.0 - smoothstep(0.95, 1.0, r));
  float a = ring * (1.0 - age) * 0.8;
  gl_FragColor = vec4(vec3(1.6, 0.9, 0.45) * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const RING_VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export class Explosions {
  constructor(scene, { max = 14, lights = 2 } = {}) {
    this.scene = scene;
    this.pool = [];
    this.live = [];
    this.geo = new THREE.IcosahedronGeometry(1, 4);
    this.ringGeo = new THREE.PlaneGeometry(1, 1);
    this.max = max;
    // A fixed set of lights that never leaves the scene: adding/removing lights would recompile every material.
    this.lights = [];
    for (let i = 0; i < lights; i++) {
      const l = new THREE.PointLight('#ff9a4a', 0, 140, 1.6);
      scene.add(l);
      this.lights.push({ light: l, owner: null });
    }
    this.nextLight = 0;
  }

  make() {
    const pal = PALETTES.fire;
    const uniforms = {
      uAge: { value: 0 }, uLife: { value: 1 }, uSeed: { value: 0 },
      uCore: { value: v3(pal.core) }, uMid: { value: v3(pal.mid) }, uEdge: { value: v3(pal.edge) }, uSmoke: { value: new THREE.Vector3(0.05, 0.04, 0.04) },
    };
    const ball = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ vertexShader: BOOM_VERT, fragmentShader: BOOM_FRAG, uniforms }));
    const ring = new THREE.Mesh(this.ringGeo, new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: RING_FRAG, uniforms: { uAge: uniforms.uAge, uLife: uniforms.uLife }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1.5, 0.95, 0.55) }));
    return { ball, ring, flash, uniforms, slot: null };
  }

  spawn(pos, scale = 1) {
    let e = this.pool.pop();
    if (!e && this.live.length >= this.max) e = this.live.shift(); // recycle the oldest
    if (!e) e = this.make();
    if (!e.ball.parent) this.scene.add(e.ball, e.ring, e.flash);
    const life = 0.9 + scale * 0.35;
    e.age = 0; e.life = life; e.scale = scale;
    e.uniforms.uAge.value = 0; e.uniforms.uLife.value = life; e.uniforms.uSeed.value = Math.random() * 100;
    for (const o of [e.ball, e.ring, e.flash]) o.position.copy(pos);
    if (this.lights.length && scale >= 0.4) {
      const slot = this.lights[this.nextLight];
      this.nextLight = (this.nextLight + 1) % this.lights.length;
      if (slot.owner) slot.owner.slot = null;
      slot.owner = e;
      e.slot = slot;
      slot.light.position.copy(pos);
    } else e.slot = null;
    this.live.push(e);
  }

  update(dt, camera) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const e = this.live[i];
      e.age += dt;
      const t = e.age / e.life;
      if (t >= 1) {
        this.scene.remove(e.ball, e.ring, e.flash);
        if (e.slot) { e.slot.light.intensity = 0; e.slot.owner = null; e.slot = null; }
        this.live.splice(i, 1);
        this.pool.push(e);
        continue;
      }
      e.uniforms.uAge.value = e.age;
      const grow = e.scale * (4 + 7 * (1 - Math.pow(1 - Math.min(1, t * 2.2), 3)));
      e.ball.scale.setScalar(grow);
      e.ring.scale.setScalar(e.scale * (6 + t * 46));
      const f = Math.max(0, 1 - t * 4);
      e.flash.scale.setScalar(e.scale * 30 * (0.6 + f));
      e.flash.material.opacity = f * 0.75;
      if (e.slot) e.slot.light.intensity = 420 * e.scale * Math.max(0, 1 - t * 2.5);
      if (camera) e.ring.quaternion.copy(camera.quaternion); // the shockwave faces the camera like a halo
    }
  }

  clear() {
    for (const e of this.live) {
      this.scene.remove(e.ball, e.ring, e.flash);
      if (e.slot) { e.slot.light.intensity = 0; e.slot.owner = null; e.slot = null; }
      this.pool.push(e);
    }
    this.live = [];
  }
}
