// Valley mist: billboarded banks of fog lying in the low ground and drifting slowly.
// (The old sea-of-clouds plane is kept only for the fallback look and is hidden over the valley.)
import * as THREE from 'three';

const NOISE = /* glsl */`
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }`;

const SEA_VERT = /* glsl */`
varying vec3 vWorld;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const SEA_FRAG = /* glsl */`
uniform float time; uniform vec3 lit; uniform vec3 shade; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 camPos;
varying vec3 vWorld;
${NOISE}
void main() {
  vec2 p = vWorld.xz * 0.0018 + vec2(time * 0.006, time * 0.002);
  float n = fbm(p);
  float n2 = fbm(p + sunDir.xz * 0.04);           // a little toward the sun: cheap self-shadowing
  float detail = fbm(p * 3.7 + 11.0);
  float light = clamp(0.5 + (n - n2) * 9.0 + (detail - 0.5) * 0.35, 0.0, 1.0);
  float dens = smoothstep(0.36, 0.66, n + (detail - 0.5) * 0.12);
  vec3 col = mix(shade * 0.35, mix(shade, lit, light), dens);
  col += lit * pow(max(dot(normalize(vec3(sunDir.x, 0.25, sunDir.z)), normalize(vWorld - camPos)), 0.0), 6.0) * 0.25;
  float dist = length(vWorld.xz - camPos.xz);
  col = mix(col, horizon, 1.0 - exp(-dist * 0.00042));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PUFF_VERT = /* glsl */`
varying vec2 vUv; varying float vDist; varying float vShade;
void main() {
  vUv = uv;
  vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float sx = length(instanceMatrix[0].xyz); float sy = length(instanceMatrix[1].xyz);
  center.xy += position.xy * vec2(sx, sy);
  vDist = -center.z;
  vShade = instanceMatrix[3].y;
  gl_Position = projectionMatrix * center;
}`;

const PUFF_FRAG = /* glsl */`
uniform sampler2D map; uniform vec3 lit; uniform vec3 shade; uniform vec3 horizon; uniform float opacity;
varying vec2 vUv; varying float vDist; varying float vShade;
void main() {
  vec4 t = texture2D(map, vUv);
  vec3 col = mix(shade, lit, smoothstep(0.15, 0.85, vUv.y));
  float a = t.a * opacity;
  a *= smoothstep(0.5, 0.3, length(vUv - 0.5));     // never show the quad's edges
  a *= smoothstep(25.0, 110.0, vDist);              // fade when flying through, so the screen never whites out
  col = mix(col, horizon, 1.0 - exp(-vDist * 0.00035));
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const blob = (x, y, r, a) => {
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgba(255,255,255,${a})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  // a flat-bottomed cumulus: big lobes on a broad base
  for (let i = 0; i < 22; i++) {
    const x = 50 + Math.random() * 156;
    const y = 110 + Math.random() * 70 - Math.abs(x - 128) * 0.25;
    blob(x, y, 30 + Math.random() * 45, 0.55);
  }
  for (let i = 0; i < 8; i++) blob(40 + Math.random() * 176, 165 + Math.random() * 20, 40, 0.35);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Clouds {
  constructor(scene) {
    this.scene = scene;
    this.seaUniforms = {
      time: { value: 0 }, lit: { value: new THREE.Color() }, shade: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, camPos: { value: new THREE.Vector3() },
    };
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(16000, 16000),
      new THREE.ShaderMaterial({ vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, uniforms: this.seaUniforms, fog: false }),
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -160;
    sea.frustumCulled = false;
    this.sea = sea;
    scene.add(sea);
    this.texture = puffTexture();
    this.puffs = null;
    this.puffUniforms = {
      map: { value: this.texture }, lit: { value: new THREE.Color() }, shade: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() }, opacity: { value: 0.85 },
    };
    this.drift = [];
  }

  get seaLevel() { return 0; }

  apply(env, quality, valley, rand) {
    const u = this.seaUniforms;
    u.lit.value.set(env.clouds.lit);
    u.shade.value.set(env.clouds.shade);
    u.horizon.value.set(env.fog[0]);
    u.sunDir.value.set(...env.sunDir).normalize();
    this.sea.visible = false;
    this.puffUniforms.lit.value.set(env.clouds.puff);
    this.puffUniforms.shade.value.set(env.clouds.shade);
    this.puffUniforms.horizon.value.copy(valley.scene.fog ? valley.scene.fog.color : new THREE.Color(env.fog[0]));
    this.puffUniforms.opacity.value = (env.mist ?? 0.5) * 0.55;

    if (this.puffs) { this.scene.remove(this.puffs); this.puffs.geometry.dispose(); this.puffs.material.dispose(); }
    // Billboard banks cut hard lines where they meet the terrain, so the valley's haze comes from the
    // HDR sky and distance fog instead; the bank system stays for a future soft-particle pass.
    const count = 0;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, uniforms: this.puffUniforms,
      transparent: true, depthWrite: false, fog: false,
    });
    this.puffs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, count);
    this.puffs.frustumCulled = false;
    const m = new THREE.Matrix4();
    this.drift = [];
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 40; tries++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 1700;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const g = valley.ground(x, z);
      const low = true; // only valley-floor mist: banks against a mountainside read as stripes
      if (low && g > 60) continue;               // mist pools in the valley floor and along the river
      const s = low ? 260 + rand() * 300 : 380 + rand() * 420;
      const y = low ? g + 4 + rand() * 10 : g + 30 + rand() * 90; // the rest clings to the mountainsides
      m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.25, 1));
      this.puffs.setMatrixAt(placed, m);
      this.drift.push({ x, y, z, s, v: 0.2 + rand() * 0.5 });
      placed++;
    }
    this.puffs.count = placed;
    this.puffs.instanceMatrix.needsUpdate = true;
    this.puffs.renderOrder = 5;
    this.scene.add(this.puffs);
  }

  update(dt, time, camPos) {
    this.seaUniforms.time.value = time;
    this.seaUniforms.camPos.value.copy(camPos);
    this.sea.position.x = camPos.x;
    this.sea.position.z = camPos.z;
    // slow drift, updated in a rolling window to keep it cheap
    if (!this.puffs) return;
    const m = new THREE.Matrix4();
    const n = this.drift.length;
    const start = Math.floor(time * 30) % Math.max(1, n);
    for (let k = 0; k < Math.min(24, n); k++) {
      const i = (start + k) % n;
      const d = this.drift[i];
      d.x += d.v * 0.8;
      if (d.x > 1800) d.x = -1800;
      m.compose(new THREE.Vector3(d.x, d.y, d.z), new THREE.Quaternion(), new THREE.Vector3(d.s, d.s * 0.25, 1));
      this.puffs.setMatrixAt(i, m);
    }
    this.puffs.instanceMatrix.needsUpdate = true;
  }
}
