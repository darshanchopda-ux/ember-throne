// A procedural, fully animated dragon. Local frame: +Z forward, +Y up, X sideways.
// The body is a tube swept along an animated spine; wings are bone chains with a membrane rebuilt every
// frame from the joint angles, so flapping, folding and gliding all deform naturally.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const BACK = new THREE.Vector3(0, 0, -1);
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const v4 = new THREE.Vector3();

export const DRAGON_STYLES = {
  // obsidian scales with an ember underglow: dark slate like an old storm-dragon, red where the fire lives
  player: { body: '#23262e', belly: '#4a3a32', wing: '#1a1c22', membrane: '#3a1512', bone: '#14151a', horn: '#a89c88', eye: '#ff6a1a', glow: '#ff6a2a', rim: '#8fa4c8', scale: 1, length: 13, span: 1.08, rider: true },
  wyvern: { modelTint: '#9fb894', body: '#3b4a40', belly: '#7d7458', wing: '#263029', membrane: '#3a4a30', bone: '#141a16', horn: '#b8ad92', eye: '#d4ff4a', glow: '#9aff4a', scale: 0.62, length: 11, span: 0.85, rider: false, wyvern: true },
  spitter: { modelTint: '#b4a2d2', body: '#3c3350', belly: '#7a7090', wing: '#241e36', membrane: '#3a2a4a', bone: '#110d18', horn: '#b9b0c8', eye: '#a6ff3a', glow: '#7aff3a', scale: 0.6, length: 11, span: 0.8, rider: false, wyvern: true },
  elite: { modelTint: '#8c8c9a', body: '#2b2b33', belly: '#6a5f53', wing: '#1c1c22', membrane: '#3a1a14', bone: '#0e0e12', horn: '#b9a27a', eye: '#ff3a2a', glow: '#ff3a2a', scale: 0.85, length: 12, span: 0.95, rider: true, wyvern: true },
  boss: { modelTint: '#a0a0ae', body: '#2b2b33', belly: '#8a7050', wing: '#1a1a20', membrane: '#40140f', bone: '#0b0b0e', horn: '#c8b690', eye: '#ff5a2a', glow: '#ff5a2a', scale: 2.4, length: 14, span: 1.1, rider: true },
};

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.04, ...extra });
}

/** Overlapping-scale normal + roughness maps, drawn once and shared by every dragon. */
let SCALES = null;
function scaleMaps() {
  if (SCALES) return SCALES;
  const N = 256;
  const h = new Float32Array(N * N);
  const cw = 16, ch = 13; // scale cell size in texels
  for (let row = -1; row < N / ch + 1; row++) {
    for (let col = -1; col < N / cw + 1; col++) {
      const cx = col * cw + (row % 2 ? cw / 2 : 0), cy = row * ch;
      for (let y = Math.floor(cy - ch); y < cy + ch * 1.2; y++) {
        for (let x = Math.floor(cx - cw * 0.7); x < cx + cw * 0.7; x++) {
          const dx = (x - cx) / (cw * 0.62), dy = (y - cy) / (ch * 1.05);
          const d = dx * dx + Math.max(0, dy) ** 2 * 1.0 + Math.min(0, dy) ** 2 * 0.35; // rounded tip, long base
          if (d >= 1) continue;
          const v = (1 - d) * (0.6 + 0.4 * (dy + 1) / 2) + row * 1e-3; // later rows overlap earlier ones
          const k = ((y % N + N) % N) * N + ((x % N + N) % N);
          if (v > h[k] - 0.15 || h[k] === 0) h[k] = Math.max(h[k] * (dy > 0.6 ? 1 : 0), v);
        }
      }
    }
  }
  const nrm = new Uint8Array(N * N * 4), rough = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const at = (xx, yy) => h[((yy + N) % N) * N + ((xx + N) % N)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2, dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
      const l = Math.hypot(dx, dy, 1);
      const k = (y * N + x) * 4;
      nrm[k] = (-dx / l * 0.5 + 0.5) * 255; nrm[k + 1] = (-dy / l * 0.5 + 0.5) * 255; nrm[k + 2] = (1 / l * 0.5 + 0.5) * 255; nrm[k + 3] = 255;
      const r = 0.58 + (1 - h[k / 4]) * 0.34; // a dull hide with a faint sheen on each scale; crevices rougher
      rough[k] = rough[k + 1] = rough[k + 2] = r * 255; rough[k + 3] = 255;
    }
  }
  const mk = (data) => { const t = new THREE.DataTexture(data, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
  SCALES = { normal: mk(nrm), rough: mk(rough) };
  return SCALES;
}

/** A tapered, curved horn: a tube along a quadratic curve that thins to a point. */
function hornGeometry(len, rad, curl, seg = 10) {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, len * 0.55, -len * 0.15), new THREE.Vector3(0, len * (1 - curl * 0.5), -len * curl));
  const geo = new THREE.TubeGeometry(curve, seg, rad, 7, false);
  const pos = geo.attributes.position;
  const p = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const ring = Math.floor(i / 8);
    const t = ring / seg;
    curve.getPoint(t, c);
    p.fromBufferAttribute(pos, i).sub(c).multiplyScalar(Math.max(0.04, 1 - t * 0.96)).add(c);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Rim light: a fresnel glow along the silhouette so a dragon reads against any sky. */
export function addRim(material, color, strength = 0.9, power = 3.2) {
  const rim = { value: new THREE.Color(color).multiplyScalar(strength) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = rim;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), ${power.toFixed(1)});
        totalEmissiveRadiance += uRim * rimF;`);
  };
  material.customProgramCacheKey = () => `rim${power}`;
  return rim;
}

export class Dragon {
  constructor(style = DRAGON_STYLES.player, overrides = {}) {
    this.style = { ...style, ...overrides };
    const s = this.style;
    this.root = new THREE.Group(); // flight controller moves/rotates this
    this.model = new THREE.Group(); // scaled visual
    this.model.scale.setScalar(s.scale);
    this.root.add(this.model);

    this.L = s.length;
    this.rings = 40;
    this.sides = 14;
    this.time = Math.random() * 10;
    this.flap = Math.random() * Math.PI * 2;
    this.flapRate = 1.6;          // Hz
    this.glide = 0;               // 0 = flapping, 1 = wings held out
    this.jaw = 0;                 // 0 closed .. 1 open (breathing fire)
    this.turn = 0;                // -1..1 yaw-rate hint, bends the spine
    this.climb = 0;               // -1..1 pitch-rate hint
    this.hurt = 0;                // flashes the body when hit
    this.spine = Array.from({ length: this.rings }, () => new THREE.Vector3());

    this.buildBody();
    this.buildHead();
    this.buildWings();
    this.buildLegs();
    if (s.rider) this.buildRider();
    // every surface of the beast gets the same rim light, so the whole silhouette glows at the edges
    const rimColor = s.rim || s.glow;
    const seen = new Set();
    this.model.traverse((o) => {
      if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !seen.has(o.material)) {
        seen.add(o.material);
        addRim(o.material, rimColor, o.material === this.wingMat ? 0.06 : 0.1);
      }
    });
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.update(0);
  }

  // ---------------------------------------------------------------- body: an animated tube
  radiusAt(t) {
    // t: 0 = neck base behind the head, 1 = tail tip
    if (t < 0.22) return 0.38 + (t / 0.22) * 0.55;               // neck thickening into chest
    if (t < 0.5) return 0.93 + Math.sin(((t - 0.22) / 0.28) * Math.PI) * 0.22; // chest/belly
    return Math.max(0.04, 0.93 * Math.pow(1 - (t - 0.5) / 0.5, 1.4)); // tail taper
  }

  buildBody() {
    const s = this.style;
    const S = this.sides + 1; // one extra column so the scale texture wraps without a seam
    const n = this.rings * S;
    const pos = new Float32Array((n + 1) * 3);
    const col = new Float32Array((n + 1) * 3);
    const uv = new Float32Array((n + 1) * 2);
    const top = new THREE.Color(s.body);
    const belly = new THREE.Color(s.belly);
    const c = new THREE.Color();
    for (let i = 0; i < this.rings; i++) {
      for (let j = 0; j < S; j++) {
        const a = -Math.PI / 2 + (j / this.sides) * Math.PI * 2; // seam along the belly
        const under = Math.max(0, -Math.sin(a));
        c.copy(top).lerp(belly, Math.pow(under, 1.3));
        col.set([c.r, c.g, c.b], (i * S + j) * 3);
        uv.set([(j / this.sides) * 3, (i / (this.rings - 1)) * 14], (i * S + j) * 2);
      }
    }
    col.set([top.r, top.g, top.b], n * 3);
    uv.set([0, 14], n * 2);
    const idx = [];
    for (let i = 0; i < this.rings - 1; i++) {
      for (let j = 0; j < this.sides; j++) {
        const a = i * S + j, b = i * S + j + 1;
        const c2 = a + S, d = b + S;
        idx.push(a, b, c2, b, d, c2); // counter-clockwise seen from outside
      }
    }
    const lastRing = (this.rings - 1) * S;
    for (let j = 0; j < this.sides; j++) idx.push(lastRing + j, lastRing + j + 1, n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const maps = scaleMaps();
    this.bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1, roughnessMap: maps.rough, metalness: 0.1,
      normalMap: maps.normal, normalScale: new THREE.Vector2(1.1, 1.1),
      emissive: new THREE.Color(s.glow), emissiveIntensity: 0,
    });
    this.body = new THREE.Mesh(geo, this.bodyMat);
    this.model.add(this.body);

    // a ridge of back-swept spines from the skull to the tail, and a blade at the tail's end
    const spikeGeo = new THREE.ConeGeometry(0.2, 1, 5);
    spikeGeo.translate(0, 0.5, 0);
    this.nSpikes = 26;
    this.spikes = new THREE.InstancedMesh(spikeGeo, mat(s.horn, { roughness: 0.45, color: new THREE.Color(s.horn).multiplyScalar(0.3) }), this.nSpikes + 2);
    this.model.add(this.spikes);
  }

  computeSpine() {
    const L = this.L;
    const tt = this.time;
    const beat = Math.sin(this.flap);
    for (let i = 0; i < this.rings; i++) {
      const t = i / (this.rings - 1);
      const z = L * (0.42 - t);
      let y = 0;
      if (t < 0.22) y += Math.pow(1 - t / 0.22, 2) * 1.6;         // neck lifted
      y += beat * 0.18 * (t < 0.3 ? 1 - t / 0.3 : 0);               // head bobs with the wingbeat
      y -= Math.max(0, t - 0.55) * 1.2;                             // tail trails a little low
      y += this.climb * Math.pow(Math.max(0, t - 0.5), 2) * -3.5;   // tail lags when climbing/diving
      y += Math.sin(tt * 2.1 - t * 6) * 0.22 * t * t;               // lazy tail wave
      let x = Math.sin(tt * 1.6 - t * 5.5) * 0.35 * t * t;          // tail sway
      x += this.turn * (Math.pow(t, 2) * 2.6 - Math.pow(Math.max(0, 0.25 - t), 2) * 8); // bend into turns
      this.spine[i].set(x, y, z);
    }
  }

  updateBody() {
    const geo = this.body.geometry;
    const pos = geo.attributes.position;
    const arr = pos.array;
    const S = this.sides + 1;
    const tangent = v1, normal = v2, binormal = v3;
    for (let i = 0; i < this.rings; i++) {
      const p = this.spine[i];
      const a = this.spine[Math.max(0, i - 1)], b = this.spine[Math.min(this.rings - 1, i + 1)];
      tangent.subVectors(a, b).normalize();          // points toward the head
      binormal.crossVectors(tangent, UP).normalize(); // sideways
      normal.crossVectors(binormal, tangent).normalize();
      const t = i / (this.rings - 1);
      const r = this.radiusAt(t);
      for (let j = 0; j < S; j++) {
        const ang = -Math.PI / 2 + (j / this.sides) * Math.PI * 2;
        const sn = Math.sin(ang);
        // a raised spine ridge on top, a flatter, broader belly underneath
        const ridge = 1 + 0.16 * Math.pow(Math.max(0, sn), 6);
        const cx = Math.cos(ang) * r * (sn < 0 ? 1.06 : 1), cy = sn * r * 0.84 * ridge;
        const k = (i * S + j) * 3;
        arr[k] = p.x + binormal.x * cx + normal.x * cy;
        arr[k + 1] = p.y + binormal.y * cx + normal.y * cy;
        arr[k + 2] = p.z + binormal.z * cx + normal.z * cy;
      }
    }
    const tip = this.spine[this.rings - 1];
    const back = this.spine[this.rings - 2];
    const n = this.rings * S;
    arr[n * 3] = tip.x + (tip.x - back.x) * 1.5;
    arr[n * 3 + 1] = tip.y + (tip.y - back.y) * 1.5;
    arr[n * 3 + 2] = tip.z + (tip.z - back.z) * 1.5;
    pos.needsUpdate = true;
    geo.computeVertexNormals();

    // spines from the back of the skull to the tail tip, longest over the shoulders
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let k = 0; k < this.nSpikes; k++) {
      const i = 1 + Math.floor((k / this.nSpikes) * (this.rings - 3));
      const t = i / (this.rings - 1);
      const p = this.spine[i];
      const nx = this.spine[Math.max(0, i - 1)];
      v1.subVectors(nx, p).normalize(); // toward the head
      const len = (t < 0.3 ? 0.45 + t * 2.0 : 1.05 * Math.pow(1 - (t - 0.3) / 0.7, 0.8) + 0.18) * (k % 2 ? 0.6 : 1);
      // lean back along the body
      v2.set(0, 1, 0).addScaledVector(v1, -0.85).normalize();
      q.setFromUnitVectors(UP, v2);
      m.compose(v3.set(p.x, p.y + this.radiusAt(t) * 0.92, p.z), q, v4.set(1 + len * 0.3, len, 1 + len * 0.3));
      this.spikes.setMatrixAt(k, m);
    }
    // tail blade: two flat spikes splayed at the tip
    const tp = this.spine[this.rings - 3];
    for (let k = 0; k < 2; k++) {
      v2.set(k ? 1 : -1, 0.25, -1.2).normalize();
      q.setFromUnitVectors(UP, v2);
      m.compose(v3.copy(tp), q, v4.set(1.6, 1.9, 0.5));
      this.spikes.setMatrixAt(this.nSpikes + k, m);
    }
    this.spikes.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- head
  buildHead() {
    const s = this.style;
    const head = new THREE.Group();
    const maps = scaleMaps();
    const skin = mat(s.body, { normalMap: maps.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: maps.rough, roughness: 1 });
    // long wedge skull: a sphere stretched forward and flattened, then a tapering snout
    const skullGeo = new THREE.SphereGeometry(0.62, 18, 12);
    skullGeo.scale(0.95, 0.72, 1.25);
    const skull = new THREE.Mesh(skullGeo, skin);
    head.add(skull);
    const snoutGeo = new THREE.CylinderGeometry(0.2, 0.46, 1.9, 12, 1);
    snoutGeo.rotateX(Math.PI / 2);
    snoutGeo.scale(1, 0.62, 1);
    const snout = new THREE.Mesh(snoutGeo, skin);
    snout.position.set(0, -0.08, 1.2);
    head.add(snout);
    // heavy brow ridges over the eyes
    const browMat = mat(new THREE.Color(s.body).multiplyScalar(0.8));
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.2, 6), browMat);
      brow.rotation.set(-Math.PI / 2 - 0.2, 0, side * 0.2);
      brow.position.set(side * 0.34, 0.3, 0.45);
      head.add(brow);
    }
    // lower jaw on a hinge, with a row of teeth
    this.jawPivot = new THREE.Group();
    this.jawPivot.position.set(0, -0.32, 0.2);
    const jawGeo = new THREE.CylinderGeometry(0.14, 0.38, 1.8, 10, 1);
    jawGeo.rotateX(Math.PI / 2);
    jawGeo.scale(1, 0.45, 1);
    const jaw = new THREE.Mesh(jawGeo, mat(s.belly));
    jaw.position.set(0, -0.02, 0.92);
    this.jawPivot.add(jaw);
    const toothMat = mat('#d8d0c0', { roughness: 0.35 });
    const toothGeo = new THREE.ConeGeometry(0.045, 0.2, 4);
    for (const side of [-1, 1]) {
      for (let k = 0; k < 6; k++) {
        const t = k / 5;
        const up = new THREE.Mesh(toothGeo, toothMat);
        up.position.set(side * (0.32 - t * 0.17), -0.3, 0.55 + t * 1.25);
        up.rotation.x = Math.PI;
        head.add(up);
        const low = new THREE.Mesh(toothGeo, toothMat);
        low.position.set(side * (0.26 - t * 0.13), 0.08, 0.3 + t * 1.2);
        this.jawPivot.add(low);
      }
    }
    head.add(this.jawPivot);
    // a crown of curved horns, swept back
    const hornMat = mat(s.horn, { roughness: 0.38, metalness: 0.05 });
    const crown = [
      [0.36, 0.38, -0.35, 2.4, 0.15, 0.55, -0.35, 0.25],
      [0.5, 0.18, -0.25, 1.5, 0.1, 0.45, -0.9, 0.5],
      [0.18, 0.48, -0.5, 1.2, 0.08, 0.5, -0.15, 0.1],
      [0.55, -0.12, -0.05, 0.9, 0.07, 0.3, -1.3, 0.8],
    ];
    for (const side of [-1, 1]) {
      for (const [x, y, z, len, rad, curl, tilt, splay] of crown) {
        const horn = new THREE.Mesh(hornGeometry(len, rad, curl), hornMat);
        horn.position.set(side * x, y, z);
        horn.rotation.set(tilt, 0, side * -splay);
        head.add(horn);
      }
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), new THREE.MeshStandardMaterial({ color: s.eye, emissive: s.eye, emissiveIntensity: 4 }));
      eye.position.set(side * 0.38, 0.15, 0.55);
      eye.scale.set(1, 0.6, 1.3);
      head.add(eye);
    }
    // a glow in the throat when breathing
    this.mouthGlow = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: s.glow, transparent: true, opacity: 0 }));
    this.mouthGlow.position.set(0, -0.25, 1.4);
    head.add(this.mouthGlow);
    this.mouth = new THREE.Object3D();
    this.mouth.position.set(0, -0.2, 2.1);
    head.add(this.mouth);
    this.head = head;
    this.model.add(head);
  }

  updateHead() {
    const p0 = this.spine[0], p1 = this.spine[1];
    v1.subVectors(p0, p1).normalize();
    this.head.position.copy(p0).addScaledVector(v1, 0.55);
    this.head.quaternion.setFromUnitVectors(v2.set(0, 0, 1), v1);
    this.head.rotateX(0.18); // head tips down slightly from the neck line
    this.jawPivot.rotation.x = 0.08 + this.jaw * 0.55;
    this.mouthGlow.material.opacity = this.jaw * 0.9;
  }

  // ---------------------------------------------------------------- wings
  buildWings() {
    const s = this.style;
    this.wings = [];
    const sp = s.span;
    const lengths = { hum: 2.3 * sp, fore: 2.9 * sp, fingers: [4.4, 5.2, 4.6, 3.5].map((x) => x * sp) };
    const boneMat = mat(s.bone, { roughness: 0.55 });
    // the membrane is dark leather; light coming through it glows a deep red (or the style's membrane colour)
    const memMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(s.wing).multiplyScalar(0.7), side: THREE.DoubleSide, roughness: 0.85, metalness: 0, emissive: new THREE.Color(s.membrane || s.wing), emissiveIntensity: 0.12 });
    this.wingMat = memMat;
    // fixed, per-dragon tears in the trailing edge
    let seed = (s.body.length * 9301 + Math.floor(this.time * 1000)) % 233280;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    this.tears = Array.from({ length: 12 }, () => ({ k: 0.15 + rnd() * 0.45, j: (rnd() - 0.5) * 0.25 }));
    for (const side of [-1, 1]) {
      const pts = 21; // fan centre (wrist) + 20 rim points
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts * 3), 3).setUsage(THREE.DynamicDrawUsage));
      const idx = [];
      for (let k = 1; k < pts - 1; k++) idx.push(0, k, k + 1);
      idx.push(0, pts - 1, 1);
      geo.setIndex(idx);
      const membrane = new THREE.Mesh(geo, memMat);
      this.model.add(membrane);
      const bones = [];
      for (let b = 0; b < 6; b++) {
        const g = new THREE.CylinderGeometry(b < 2 ? 0.16 : 0.07, b < 2 ? 0.2 : 0.1, 1, 5);
        g.translate(0, 0.5, 0);
        const bone = new THREE.Mesh(g, boneMat);
        this.model.add(bone);
        bones.push(bone);
      }
      const clawMat = mat(s.horn, { roughness: 0.4 });
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.75, 6), clawMat);
      this.model.add(claw);
      const tipClaws = [];
      for (let f = 0; f < 4; f++) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.5, 5), clawMat);
        this.model.add(c);
        tipClaws.push(c);
      }
      this.wings.push({ side, membrane, bones, claw, tipClaws, lengths });
    }
  }

  placeBone(bone, a, b) {
    v1.subVectors(b, a);
    const len = v1.length();
    bone.position.copy(a);
    bone.quaternion.setFromUnitVectors(UP, v1.normalize());
    bone.scale.set(1, len, 1);
  }

  updateWings() {
    const glide = this.glide;
    const ph = this.flap;
    const up = THREE.MathUtils.lerp(0.22 + 0.72 * Math.cos(ph), 0.16 + 0.05 * Math.sin(this.time * 1.3), glide);
    const spread = THREE.MathUtils.lerp(0.72 + 0.28 * Math.sin(ph), 1, glide);
    const shoulderI = 8, hipI = 19; // spine rings (of 40)
    for (const w of this.wings) {
      const sg = w.side;
      const sp = this.spine[shoulderI];
      const rr = this.radiusAt(shoulderI / (this.rings - 1));
      const S = new THREE.Vector3(sp.x + sg * rr * 0.75, sp.y + rr * 0.45, sp.z);
      const D = new THREE.Vector3(sg * Math.cos(up), Math.sin(up), 0);
      const hum = D.clone().addScaledVector(BACK, -0.1).normalize(); // slightly forward
      const E = S.clone().addScaledVector(hum, w.lengths.hum);
      const fold = 0.35 + (1 - spread) * 1.0;
      const fore = D.clone().multiplyScalar(Math.cos(fold)).addScaledVector(BACK, Math.sin(fold)).normalize();
      fore.y -= 0.12 * (1 - glide);
      const W = E.clone().addScaledVector(fore.normalize(), w.lengths.fore);
      const tips = [];
      for (let f = 0; f < 4; f++) {
        const ang = fold * 0.4 + (0.05 + f * 0.42) * (0.55 + 0.45 * spread);
        const dir = D.clone().multiplyScalar(Math.cos(ang)).addScaledVector(BACK, Math.sin(ang));
        dir.y -= 0.12 + f * 0.06;
        tips.push(W.clone().addScaledVector(dir.normalize(), w.lengths.fingers[f]));
      }
      const hp = this.spine[hipI];
      const H = new THREE.Vector3(hp.x + sg * this.radiusAt(hipI / (this.rings - 1)) * 0.6, hp.y + 0.2, hp.z);
      // rim: tip0, scallop, tip1, scallop, tip2, scallop, tip3, scallop-to-hip, hip, shoulder, elbow, (leading edge)
      // the trailing edge between fingers sags toward the wrist and is torn into ragged points
      let tear = 0;
      const ragged = (a, b) => {
        const out = [];
        for (const f of [0.28, 0.5, 0.72]) {
          const t = this.tears[tear++ % this.tears.length];
          const sag = Math.sin(f * Math.PI) * t.k;
          out.push(a.clone().lerp(b, f + t.j * 0.3).lerp(W, sag));
        }
        return out;
      };
      const rim = [tips[0], ...ragged(tips[0], tips[1]), tips[1], ...ragged(tips[1], tips[2]), tips[2], ...ragged(tips[2], tips[3]), tips[3],
        tips[3].clone().lerp(H, 0.35).lerp(W, 0.25), tips[3].clone().lerp(H, 0.7).lerp(W, 0.15),
        H, S.clone().lerp(H, 0.5).setY(S.y * 0.7 + H.y * 0.3), S, E];
      const arr = w.membrane.geometry.attributes.position.array;
      arr[0] = W.x; arr[1] = W.y; arr[2] = W.z;
      rim.forEach((p, k) => { arr[(k + 1) * 3] = p.x; arr[(k + 1) * 3 + 1] = p.y; arr[(k + 1) * 3 + 2] = p.z; });
      w.membrane.geometry.attributes.position.needsUpdate = true;
      this.placeBone(w.bones[0], S, E);
      this.placeBone(w.bones[1], E, W);
      for (let f = 0; f < 4; f++) this.placeBone(w.bones[2 + f], W, tips[f]);
      w.claw.position.copy(W);
      w.claw.quaternion.setFromUnitVectors(UP, v1.copy(D).addScaledVector(UP, 0.6).normalize());
      for (let f = 0; f < 4; f++) {
        // hooked claw at each finger tip, curling back and down
        v1.subVectors(tips[f], W).normalize();
        w.tipClaws[f].position.copy(tips[f]);
        w.tipClaws[f].quaternion.setFromUnitVectors(UP, v1.addScaledVector(BACK, 0.6).add(v2.set(0, -0.5, 0)).normalize());
      }
    }
  }

  // ---------------------------------------------------------------- legs and rider
  buildLegs() {
    const s = this.style;
    this.legs = [];
    const maps = scaleMaps();
    const legMat = mat(s.body, { normalMap: maps.normal, roughnessMap: maps.rough, roughness: 1 });
    const clawMat = mat(s.horn, { roughness: 0.4 });
    const pairs = s.wyvern ? [[19, 1]] : [[9, 0.7], [19, 1]];
    for (const [i, size] of pairs) {
      for (const side of [-1, 1]) {
        const leg = new THREE.Group();
        leg.scale.setScalar(size);
        const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.9, 4, 10), legMat);
        thigh.position.set(0, -0.45, -0.15);
        thigh.rotation.x = 0.7;
        leg.add(thigh);
        const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.9, 4, 8), legMat);
        shin.position.set(0, -1.05, -0.7);
        shin.rotation.x = -0.5;
        leg.add(shin);
        // three forward toes and a back spur, tucked up in flight
        for (let k = 0; k < 4; k++) {
          const toe = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.55, 5), clawMat);
          const back = k === 3;
          toe.position.set(back ? 0 : (k - 1) * 0.13, -1.45, back ? -0.95 : -1.0);
          toe.rotation.x = back ? 0.6 : 2.4;
          leg.add(toe);
        }
        this.model.add(leg);
        this.legs.push({ leg, i, side });
      }
    }
  }

  buildRider() {
    const rider = new THREE.Group();
    const armor = mat('#3a3a46', { metalness: 0.6, roughness: 0.35 });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.9, 6), armor);
    torso.position.y = 0.55;
    torso.rotation.x = 0.35;
    rider.add(torso);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), armor);
    helm.position.set(0, 1.12, 0.18);
    rider.add(helm);
    this.cape = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.4, 1, 3), new THREE.MeshStandardMaterial({ color: this.style.riderCape || '#7a1418', side: THREE.DoubleSide, roughness: 0.8 }));
    this.cape.position.set(0, 0.6, -0.45);
    this.cape.rotation.x = 1.15;
    rider.add(this.cape);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.25, 1.1), mat('#4a2a1a'));
    saddle.position.y = 0.05;
    rider.add(saddle);
    this.rider = rider;
    this.model.add(rider);
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    this.time += dt;
    const rate = THREE.MathUtils.lerp(this.flapRate, 0.2, this.glide);
    this.flap += dt * rate * Math.PI * 2;
    this.computeSpine();
    this.updateBody();
    this.updateHead();
    this.updateWings();
    for (const l of this.legs) {
      const p = this.spine[l.i];
      const r = this.radiusAt(l.i / (this.rings - 1));
      l.leg.position.set(p.x + l.side * r * 0.65, p.y - r * 0.55, p.z);
    }
    if (this.rider) {
      const p = this.spine[7];
      this.rider.position.set(p.x, p.y + this.radiusAt(7 / (this.rings - 1)) * 0.85, p.z);
      this.cape.rotation.x = 1.15 + Math.sin(this.time * 9) * 0.12;
    }
    if (this.hurt > 0) {
      this.hurt = Math.max(0, this.hurt - dt * 4);
    }
    this.bodyMat.emissiveIntensity = this.hurt * 1.5 + this.jaw * 0.25;
  }

  /** World position of the mouth and direction the head faces (for breath and fireballs). */
  mouthWorld(outPos, outDir) {
    this.mouth.getWorldPosition(outPos);
    if (outDir) {
      this.head.getWorldDirection(outDir);
    }
    return outPos;
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
  }
}
