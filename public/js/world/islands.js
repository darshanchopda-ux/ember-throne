// Procedural floating islands: noise-sculpted tops, jagged undersides, instanced trees and rocks,
// and per-act set dressing (crystals, waterfalls, spires, ruins, banners, lava, the citadel).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise, mulberry32 } from '../engine/noise.js';

const tmpColor = new THREE.Color();

function colored(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

function pineGeometry() {
  const parts = [colored(new THREE.CylinderGeometry(0.35, 0.5, 2.4, 5).translate(0, 1.2, 0), '#5a3b26')];
  let y = 2;
  for (let i = 0; i < 3; i++) {
    const r = 2.6 - i * 0.7;
    parts.push(colored(new THREE.ConeGeometry(r, 3.4 - i * 0.5, 7).translate(0, y + 1.5, 0), '#ffffff'));
    y += 1.9;
  }
  return mergeGeometries(parts);
}

function roundTreeGeometry() {
  return mergeGeometries([
    colored(new THREE.CylinderGeometry(0.3, 0.45, 2.6, 5).translate(0, 1.3, 0), '#5a3b26'),
    colored(new THREE.IcosahedronGeometry(2.6, 0).translate(0, 4.2, 0), '#ffffff'),
    colored(new THREE.IcosahedronGeometry(1.8, 0).translate(1.3, 3.4, 0.4), '#ffffff'),
  ]);
}

/** One island's mesh data + an analytic height function for placing things on it. */
function islandGeometry({ radius, bump, depth, seed, noise, palette, rand }) {
  const rings = 10;
  const segs = Math.max(28, Math.min(72, Math.round(radius * 0.9)));
  const so = seed * 13.7;
  const edgeR = (a) => radius * (1 + 0.2 * noise.fbm2(Math.cos(a) * 1.4 + so, Math.sin(a) * 1.4 - so, 3));
  const topH = (x, z) => {
    const d = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    const t = Math.min(1, d / edgeR(a));
    let h = bump * (0.55 * noise.fbm2(x * 0.025 + so, z * 0.025 - so, 4) + 0.45 * (1 - t * t));
    h -= Math.pow(t, 6) * 3.5;
    return h;
  };

  const pos = [];
  const col = [];
  const idx = [];
  const grassA = new THREE.Color(palette.grass[0]);
  const grassB = new THREE.Color(palette.grass[1]);
  const rockA = new THREE.Color(palette.rock[0]);
  const rockB = new THREE.Color(palette.rock[1]);
  const under = new THREE.Color(palette.under);
  const push = (x, y, z, c) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); return pos.length / 3 - 1; };

  // top surface: centre + rings
  const centre = push(0, topH(0, 0), 0, grassB);
  const ringStart = [];
  for (let i = 1; i <= rings; i++) {
    ringStart.push(pos.length / 3);
    const t = i / rings;
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const r = t * edgeR(a);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = topH(x, z);
      const n = noise.fbm2(x * 0.05 + 3, z * 0.05 - 7, 2) * 0.5 + 0.5;
      tmpColor.copy(grassA).lerp(grassB, n);
      if (t > 0.88) tmpColor.lerp(rockA, (t - 0.88) / 0.12 * 0.8);
      push(x, y, z, tmpColor);
    }
  }
  for (let j = 0; j < segs; j++) idx.push(centre, ringStart[0] + ((j + 1) % segs), ringStart[0] + j);
  for (let i = 0; i < rings - 1; i++) {
    const a0 = ringStart[i], b0 = ringStart[i + 1];
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
    }
  }

  // underside: a cliff band, then rings tapering to a jagged point
  const lastTop = ringStart[rings - 1];
  const under0 = pos.length / 3;
  const uRings = 9;
  const tipJitter = (rand() - 0.5) * radius * 0.3;
  for (let k = 1; k <= uRings; k++) {
    const t = k / uRings;
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const er = edgeR(a);
      const wob = 0.82 + 0.36 * (noise.fbm2(Math.cos(a) * 2.1 + k * 0.7 + so, Math.sin(a) * 2.1 - k, 3) * 0.5 + 0.5);
      const r = er * Math.pow(1 - t * 0.97, 1.35) * (k === 1 ? 1.02 : wob);
      const x = Math.cos(a) * r + tipJitter * t * t, z = Math.sin(a) * r;
      const y = (k === 1 ? -4 : 0) - depth * Math.pow(t, 0.85) + noise.noise2(a * 3 + k, so) * depth * 0.05;
      tmpColor.copy(rockA).lerp(rockB, Math.min(1, t * 1.4 + noise.noise2(x * 0.08, y * 0.08) * 0.25));
      tmpColor.lerp(under, Math.max(0, t - 0.3));
      if (k <= 2 && noise.noise2(x * 0.1, z * 0.1) > 0.2) tmpColor.lerp(grassA, 0.35); // moss lip
      push(x, y, z, tmpColor);
    }
  }
  const tip = push(tipJitter, -depth * 1.08, 0, under);
  // stitch top edge -> first under ring
  for (let j = 0; j < segs; j++) {
    const j1 = (j + 1) % segs;
    idx.push(lastTop + j, lastTop + j1, under0 + j, lastTop + j1, under0 + j1, under0 + j);
  }
  for (let k = 0; k < uRings - 1; k++) {
    const a0 = under0 + k * segs, b0 = under0 + (k + 1) * segs;
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
    }
  }
  const lastU = under0 + (uRings - 1) * segs;
  for (let j = 0; j < segs; j++) idx.push(lastU + j, lastU + ((j + 1) % segs), tip);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, topH, edgeR };
}

const WATERFALL_VERT = /* glsl */`
varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const WATERFALL_FRAG = /* glsl */`
uniform float time; uniform vec3 color; varying vec2 vUv;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
void main() {
  float s = n(vec2(vUv.x * 10.0, vUv.y * 4.0 + time * 2.2)) * 0.6 + n(vec2(vUv.x * 23.0, vUv.y * 9.0 + time * 3.1)) * 0.4;
  float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
  float a = (0.35 + 0.65 * smoothstep(0.35, 0.8, s)) * edge * smoothstep(0.0, 0.45, vUv.y);
  gl_FragColor = vec4(mix(color, vec3(1.0), s * 0.6), a * 0.85);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Archipelago {
  constructor(scene) {
    this.scene = scene;
    this.group = null;
    this.islands = [];
    this.animated = [];
    this.waterfallMats = [];
    this.lavaMats = [];
  }

  dispose() {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
    this.group = null;
    this.islands = [];
    this.animated = [];
    this.waterfallMats = [];
    this.lavaMats = [];
  }

  build(env, seed, quality) {
    this.dispose();
    const rand = mulberry32(seed);
    const noise = createNoise(seed);
    const group = new THREE.Group();
    this.group = group;
    const specials = new Set(env.specials || []);
    const islandMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 });

    // --- layout: a hero island near the middle, the rest spread through the arena ---
    const plan = [];
    const heroR = specials.has('citadel') ? 95 : 70 + rand() * 20;
    plan.push({ x: 0, y: 0, z: -40, r: heroR, hero: true });
    let attempts = 0;
    while (plan.length < env.islands && attempts++ < 800) {
      const spire = specials.has('spires') && rand() < 0.35;
      const r = spire ? 12 + rand() * 10 : 22 + rand() * 48;
      const a = rand() * Math.PI * 2;
      const d = 140 + rand() * 520;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = -50 + rand() * 150;
      if (plan.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 55)) continue;
      plan.push({ x, y, z, r, spire });
    }

    const pine = pineGeometry();
    const round = roundTreeGeometry();
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
    const treeSpots = [];
    const rockSpots = [];

    for (const [i, p] of plan.entries()) {
      const depth = p.spire ? 140 + rand() * 80 : p.r * (0.9 + rand() * 0.6);
      const bump = p.spire ? 2 : 4 + p.r * 0.09;
      const { geo, topH, edgeR } = islandGeometry({ radius: p.r, bump, depth, seed: seed + i * 31, noise, palette: env.palette, rand });
      const mesh = new THREE.Mesh(geo, islandMat);
      mesh.position.set(p.x, p.y, p.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      const island = {
        position: new THREE.Vector3(p.x, p.y, p.z), radius: p.r, depth, hero: !!p.hero,
        topY: p.y + bump, height: (lx, lz) => p.y + topH(lx, lz), edgeR, towerSpots: [],
      };
      this.islands.push(island);

      // trees and rocks on the top
      const treeCount = Math.round((p.spire ? 2 : p.r * 0.5) * quality.trees);
      for (let t = 0; t < treeCount; t++) {
        const a = rand() * Math.PI * 2;
        const rr = Math.sqrt(rand()) * edgeR(a) * 0.82;
        const lx = Math.cos(a) * rr, lz = Math.sin(a) * rr;
        if (p.hero && specials.has('citadel') && rr < p.r * 0.55) continue;
        treeSpots.push({ x: p.x + lx, y: p.y + topH(lx, lz) - 0.3, z: p.z + lz, s: 0.8 + rand() * 1.1, kind: rand() < 0.6 ? 0 : 1, c: Math.floor(rand() * env.palette.trees.length) });
      }
      for (let t = 0; t < Math.round(p.r * 0.12); t++) {
        const a = rand() * Math.PI * 2;
        const rr = (0.6 + rand() * 0.35) * edgeR(a);
        const lx = Math.cos(a) * rr, lz = Math.sin(a) * rr;
        rockSpots.push({ x: p.x + lx, y: p.y + topH(lx, lz), z: p.z + lz, s: 1 + rand() * 3, r: rand() * 6 });
      }
      // places where a ballista tower can stand
      for (let t = 0; t < (p.r > 40 ? 2 : 1); t++) {
        const a = rand() * Math.PI * 2;
        const rr = edgeR(a) * 0.5;
        const lx = Math.cos(a) * rr, lz = Math.sin(a) * rr;
        island.towerSpots.push(new THREE.Vector3(p.x + lx, p.y + topH(lx, lz), p.z + lz));
      }

      if (specials.has('waterfalls') && !p.spire && rand() < 0.55) this.addWaterfall(group, island, rand);
      if (specials.has('crystals') && rand() < 0.6) this.addCrystals(group, island, rand);
      if ((specials.has('ruins') || specials.has('banners')) && !p.spire && rand() < 0.6) this.addRuins(group, island, rand, env, specials.has('banners'));
      if (specials.has('lava') && !p.hero && rand() < 0.7) this.addLava(group, island, rand);
    }

    // instanced trees (two shapes) and rocks
    const kinds = [pine, round];
    for (let k = 0; k < 2; k++) {
      const spots = treeSpots.filter((s) => s.kind === k);
      if (!spots.length) continue;
      const inst = new THREE.InstancedMesh(kinds[k], treeMat, spots.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      spots.forEach((s, i) => {
        q.setFromEuler(new THREE.Euler((rand() - 0.5) * 0.15, rand() * 6.28, (rand() - 0.5) * 0.15));
        m.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(s.s, s.s * (0.9 + rand() * 0.4), s.s));
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, tmpColor.set(env.palette.trees[s.c]).offsetHSL(0, 0, (rand() - 0.5) * 0.08));
      });
      inst.castShadow = true;
      inst.receiveShadow = true;
      group.add(inst);
    }
    if (rockSpots.length) {
      const rockGeo = colored(new THREE.DodecahedronGeometry(1, 0), env.palette.rock[0]);
      const inst = new THREE.InstancedMesh(rockGeo, treeMat, rockSpots.length);
      const m = new THREE.Matrix4();
      rockSpots.forEach((s, i) => {
        m.compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(s.r, s.r * 2, 0)), new THREE.Vector3(s.s, s.s * 0.7, s.s));
        inst.setMatrixAt(i, m);
      });
      inst.castShadow = true;
      group.add(inst);
    }

    if (specials.has('citadel')) this.addCitadel(group, this.islands[0], env);
    this.addDebris(group, rand, env);
    this.scene.add(group);
    return this.islands;
  }

  addWaterfall(group, island, rand) {
    const a = rand() * Math.PI * 2;
    const er = island.edgeR(a) * 0.97;
    const lx = Math.cos(a) * er, lz = Math.sin(a) * er;
    const top = island.height(lx * 0.95, lz * 0.95);
    const h = island.depth + 220;
    const w = 6 + rand() * 8;
    const mat = new THREE.ShaderMaterial({
      vertexShader: WATERFALL_VERT, fragmentShader: WATERFALL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { time: { value: 0 }, color: { value: new THREE.Color('#9fd4ff') } },
    });
    this.waterfallMats.push(mat);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 1, 1), mat);
    plane.position.set(island.position.x + lx, top - h / 2 + 1, island.position.z + lz);
    plane.rotation.y = -a + Math.PI / 2;
    group.add(plane);
  }

  addCrystals(group, island, rand) {
    const mat = new THREE.MeshStandardMaterial({ color: '#7fe8ff', emissive: '#38c7ff', emissiveIntensity: 2.2, roughness: 0.2, flatShading: true });
    const n = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(1.5 + rand() * 2.5, 0), mat);
      const a = rand() * Math.PI * 2;
      const r = island.radius * (1.1 + rand() * 0.5);
      c.position.set(island.position.x + Math.cos(a) * r, island.position.y - island.depth * rand() * 0.6, island.position.z + Math.sin(a) * r);
      c.scale.y = 1.8;
      c.userData.spin = 0.3 + rand() * 0.6;
      c.userData.baseY = c.position.y;
      c.userData.phase = rand() * 6;
      this.animated.push(c);
      group.add(c);
    }
  }

  addRuins(group, island, rand, env, banners) {
    const stone = new THREE.MeshStandardMaterial({ color: env.palette.rock[0], flatShading: true, roughness: 0.95 });
    const n = 2 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const r = island.edgeR(a) * (0.2 + rand() * 0.55);
      const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
      const h = 6 + rand() * 14;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.7, h, 7), stone);
      col.position.set(island.position.x + lx, island.height(lx, lz) + h / 2 - 0.5, island.position.z + lz);
      col.rotation.z = (rand() - 0.5) * 0.25;
      col.castShadow = true;
      group.add(col);
      if (banners && rand() < 0.7) {
        const cloth = new THREE.Mesh(new THREE.PlaneGeometry(3, 8), new THREE.MeshStandardMaterial({ color: '#8a1d24', side: THREE.DoubleSide, roughness: 0.8 }));
        cloth.position.copy(col.position).add(new THREE.Vector3(1.6, h * 0.15, 0));
        cloth.userData.wave = rand() * 6;
        this.animated.push(cloth);
        group.add(cloth);
      }
    }
  }

  addLava(group, island, rand) {
    const mat = new THREE.MeshStandardMaterial({ color: '#ff5a1f', emissive: '#ff3a0a', emissiveIntensity: 2.5, roughness: 0.6 });
    this.lavaMats.push(mat);
    const a = rand() * Math.PI * 2;
    const r = island.edgeR(a) * 0.3;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    const pool = new THREE.Mesh(new THREE.CircleGeometry(island.radius * 0.28, 12), mat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(island.position.x + lx, island.height(lx, lz) + 0.4, island.position.z + lz);
    group.add(pool);
    // a glowing drip under the island
    const drip = new THREE.Mesh(new THREE.ConeGeometry(2.5, island.depth * 0.6, 6), mat);
    drip.rotation.x = Math.PI;
    drip.position.set(island.position.x + lx * 0.3, island.position.y - island.depth * 0.75, island.position.z + lz * 0.3);
    group.add(drip);
  }

  addCitadel(group, island, env) {
    const stone = new THREE.MeshStandardMaterial({ color: '#3b3036', flatShading: true, roughness: 0.85 });
    const roof = new THREE.MeshStandardMaterial({ color: '#5a1018', flatShading: true, roughness: 0.6 });
    const glow = new THREE.MeshStandardMaterial({ color: '#ffb070', emissive: '#ff6a2a', emissiveIntensity: 3 });
    const base = island.height(0, 0);
    const keep = new THREE.Mesh(new THREE.CylinderGeometry(14, 18, 46, 8), stone);
    keep.position.set(island.position.x, base + 23, island.position.z);
    group.add(keep);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(16, 34, 8), roof);
    spire.position.set(island.position.x, base + 63, island.position.z);
    group.add(spire);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const x = island.position.x + Math.cos(a) * 48, z = island.position.z + Math.sin(a) * 48;
      const y = island.height(Math.cos(a) * 48, Math.sin(a) * 48);
      const t = new THREE.Mesh(new THREE.CylinderGeometry(5, 6, 30, 7), stone);
      t.position.set(x, y + 15, z);
      const r = new THREE.Mesh(new THREE.ConeGeometry(7, 14, 7), roof);
      r.position.set(x, y + 37, z);
      const w = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 3), glow);
      w.position.set(x, y + 24, z);
      group.add(t, r, w);
      island.towerSpots.push(new THREE.Vector3(x, y + 30, z));
    }
    // the throne's beacon
    const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(6, 1), glow);
    ember.position.set(island.position.x, base + 86, island.position.z);
    ember.userData.spin = 0.4;
    ember.userData.baseY = ember.position.y;
    ember.userData.phase = 0;
    this.animated.push(ember);
    group.add(ember);
    for (const m of [keep, spire]) { m.castShadow = true; m.receiveShadow = true; }
  }

  addDebris(group, rand, env) {
    // a few fragments drifting near the islands they broke from
    const n = Math.min(24, this.islands.length * 2);
    const geo = colored(new THREE.DodecahedronGeometry(1, 0), env.palette.rock[1]);
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }), n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const isl = this.islands[i % this.islands.length];
      const a = rand() * Math.PI * 2;
      const d = isl.radius * (1.15 + rand() * 0.6);
      const s = 1.5 + rand() * 3.5;
      m.compose(new THREE.Vector3(isl.position.x + Math.cos(a) * d, isl.position.y - isl.depth * rand() * 0.5, isl.position.z + Math.sin(a) * d), new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 3, rand() * 3, 0)), new THREE.Vector3(s, s * 0.8, s));
      inst.setMatrixAt(i, m);
    }
    group.add(inst);
  }

  update(dt, time) {
    for (const m of this.waterfallMats) m.uniforms.time.value = time;
    for (const m of this.lavaMats) m.emissiveIntensity = 2.2 + Math.sin(time * 2.1) * 0.6;
    for (const o of this.animated) {
      if (o.userData.spin) {
        o.rotation.y += o.userData.spin * dt;
        o.position.y = o.userData.baseY + Math.sin(time * 0.8 + o.userData.phase) * 2.5;
      } else if (o.userData.wave !== undefined) {
        o.rotation.y = Math.sin(time * 2 + o.userData.wave) * 0.35;
      }
    }
  }

  /** Collision against the island shapes. Returns { hit, push: Vector3 } for a sphere at p. */
  collide(p, radius) {
    for (const isl of this.islands) {
      const dx = p.x - isl.position.x, dz = p.z - isl.position.z;
      const horiz = Math.hypot(dx, dz);
      if (horiz > isl.radius * 1.3 + radius) continue;
      const dy = p.y - isl.position.y;
      if (dy > isl.topY - isl.position.y + radius + 2 || dy < -isl.depth - radius) continue;
      const a = Math.atan2(dz, dx);
      const er = isl.edgeR(a);
      const allowed = dy >= 0 ? er : er * Math.pow(Math.max(0, 1 + dy / isl.depth), 1.35);
      if (horiz < allowed + radius) {
        const topHere = isl.height(dx, dz);
        if (dy >= -4 && p.y < topHere + radius) return { hit: true, push: new THREE.Vector3(0, 1, 0), floor: topHere + radius, island: isl };
        const out = new THREE.Vector3(dx, 0, dz).normalize();
        if (dy < 0) out.y = -0.35;
        return { hit: true, push: out.normalize(), island: isl };
      }
    }
    return { hit: false };
  }
}
