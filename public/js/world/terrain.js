// The valley: a heightfield of meadows, forest, scree, cliffs and snowy peaks, with a river (or, in the
// last act, a river of lava), dense spruce forest, mossy boulders and a ruined castle on a crag.
// Textures are CC0 scans from Poly Haven, blended in the shader by slope and height.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise, mulberry32 } from '../engine/noise.js';
import { assets } from './assets.js';

const SIZE = 4800;          // world units across
export const WATER = 0;     // river surface

const GLSL_NOISE = /* glsl */`
float tHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x), u.y); }
float tFbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * tNoise(p); p = p * 2.07 + 13.1; a *= 0.5; } return s; }`;

/** Shared vertex injection: world position + world normal for the fragment stage. */
function worldVaryings(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_INSTANCING
        vec4 wp4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vWNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vec4 wp4 = modelMatrix * vec4(transformed, 1.0);
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);
      #endif
      vWPos = wp4.xyz;`);
}

// ------------------------------------------------------------------ terrain material
function terrainMaterial(look) {
  const T = assets.tex;
  const u = {
    tGrassD: { value: T.aerial_grass_rock.diff }, tGrassN: { value: T.aerial_grass_rock.nor },
    tRockD: { value: T.aerial_rocks_02.diff }, tRockN: { value: T.aerial_rocks_02.nor },
    tSnowD: { value: T.snow_field_aerial.diff }, tSnowN: { value: T.snow_field_aerial.nor },
    tCliffD: { value: T.rock_face_03.diff }, tCliffN: { value: T.rock_face_03.nor }, tCliffA: { value: T.rock_face_03.arm },
    uSnowLine: { value: look.snowLine }, uTint: { value: new THREE.Color(...look.tint) },
    uGolden: { value: look.golden }, uScorch: { value: look.scorch || 0 },
  };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec3 vWNrm;
        uniform sampler2D tGrassD, tGrassN, tRockD, tRockN, tSnowD, tSnowN, tCliffD, tCliffN, tCliffA;
        uniform float uSnowLine, uGolden, uScorch; uniform vec3 uTint;
        ${GLSL_NOISE}
        vec3 tN(sampler2D t, vec2 uv) { return texture2D(t, uv).xyz * 2.0 - 1.0; }
        vec3 gAlbedo; vec3 gNormalW; float gRough;`)
      .replace('#include <map_fragment>', `
        {
          vec3 n = normalize(vWNrm);
          float slope = 1.0 - n.y;
          vec2 xz = vWPos.xz;
          float big = tFbm(xz * 0.0035);                       // macro variation, kills visible tiling
          float brk = tFbm(xz * 0.03) - 0.5;                    // fine breakup of every boundary
          // weights
          float wCliff = smoothstep(0.30, 0.46, slope + brk * 0.12);
          float hiSnow = smoothstep(uSnowLine - 30.0, uSnowLine + 30.0, vWPos.y + brk * 70.0 + big * 50.0);
          float wSnow = hiSnow * (1.0 - smoothstep(0.5, 0.78, slope - smoothstep(uSnowLine + 150.0, uSnowLine + 400.0, vWPos.y) * 0.25));
          float wRock = smoothstep(0.14, 0.30, slope + brk * 0.16) * (1.0 - wCliff);
          float wGrass = max(0.0, 1.0 - wCliff - wRock);
          float riverBank = 1.0 - smoothstep(${(WATER + 2).toFixed(1)}, ${(WATER + 9).toFixed(1)}, vWPos.y + brk * 6.0);
          wRock = max(wRock, riverBank * 0.8); wGrass *= 1.0 - riverBank * 0.8;
          wSnow = min(wSnow, 1.0); float keep = 1.0 - wSnow;
          wCliff *= keep; wRock *= keep; wGrass *= keep;
          // samples (two scales on the large surfaces)
          vec2 uvA = xz / 70.0, uvB = xz / 260.0;
          vec3 grass = mix(texture2D(tGrassD, uvA).rgb, texture2D(tGrassD, uvB).rgb, 0.45);
          vec3 rock = mix(texture2D(tRockD, uvA * 1.3).rgb, texture2D(tRockD, uvB).rgb, 0.4);
          vec3 snow = texture2D(tSnowD, xz / 90.0).rgb;
          // triplanar cliffs
          vec3 bw = pow(abs(n), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
          vec2 cx = vWPos.zy / 55.0, cz = vWPos.xy / 55.0, cy = xz / 55.0;
          vec3 cliff = texture2D(tCliffD, cx).rgb * bw.x + texture2D(tCliffD, cz).rgb * bw.z + texture2D(tCliffD, cy).rgb * bw.y;
          // mountain stone reads grey-blue from the air, not sandstone: pull the scans toward cool grey
          float lc = dot(cliff, vec3(0.299, 0.587, 0.114)), lr = dot(rock, vec3(0.299, 0.587, 0.114));
          cliff = mix(cliff, vec3(lc) * vec3(0.92, 0.96, 1.04), 0.65) * 0.9;
          rock = mix(rock, vec3(lr) * vec3(0.95, 0.97, 1.0), 0.5);
          float cliffAO = texture2D(tCliffA, cx).r * bw.x + texture2D(tCliffA, cz).r * bw.z + texture2D(tCliffA, cy).r * bw.y;
          // golden autumn meadows in patches, darker damp grass in hollows
          float golden = smoothstep(0.45, 0.7, big + brk * 0.3) * uGolden;
          grass = mix(grass, grass * vec3(1.45, 1.18, 0.55), golden);
          grass *= 0.82 + 0.36 * big;
          vec3 alb = grass * wGrass + rock * wRock + cliff * cliffAO * wCliff + snow * 1.08 * wSnow;
          alb *= uTint;
          alb = mix(alb, alb * vec3(0.32, 0.22, 0.2), uScorch * (1.0 - wSnow));
          gAlbedo = alb;
          // normals: planar maps perturb world normal (whiteout-style), triplanar on cliffs
          vec3 ng = tN(tGrassN, uvA), nr = tN(tRockN, uvA * 1.3), ns = tN(tSnowN, xz / 90.0);
          vec3 pertXZ = (ng * wGrass + nr * wRock + ns * wSnow);
          vec3 nw = n + vec3(pertXZ.x, 0.0, pertXZ.y) * 0.9;
          vec3 nx = tN(tCliffN, cx), nz = tN(tCliffN, cz), ny = tN(tCliffN, cy);
          nw += (vec3(0.0, nx.y, nx.x) * bw.x + vec3(nz.x, nz.y, 0.0) * bw.z + vec3(ny.x, 0.0, ny.y) * bw.y) * wCliff * 1.2;
          gNormalW = normalize(nw);
          gRough = mix(0.97, 0.62, wSnow);
          diffuseColor.rgb *= gAlbedo;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gNormalW, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'ember-terrain';
  return m;
}

/** Triplanar PBR for buildings (castle stone): world-space UVs, so any box or cylinder tiles cleanly. */
function triplanarMaterial(set, scale, tint = [1, 1, 1]) {
  const u = { tD: { value: set.diff }, tN: { value: set.nor }, tA: { value: set.arm }, uScale: { value: scale }, uTint: { value: new THREE.Color(...tint) } };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec3 vWNrm; uniform sampler2D tD, tN, tA; uniform float uScale; uniform vec3 uTint;
        vec3 pNormalW; float pRough;`)
      .replace('#include <map_fragment>', `
        {
          vec3 n = normalize(vWNrm);
          vec3 bw = pow(abs(n), vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
          vec2 ux = vWPos.zy / uScale, uz = vWPos.xy / uScale, uy = vWPos.xz / uScale;
          vec3 c = texture2D(tD, ux).rgb * bw.x + texture2D(tD, uz).rgb * bw.z + texture2D(tD, uy).rgb * bw.y;
          vec3 a = texture2D(tA, ux).rgb * bw.x + texture2D(tA, uz).rgb * bw.z + texture2D(tA, uy).rgb * bw.y;
          vec3 nx = texture2D(tN, ux).xyz * 2.0 - 1.0, nz = texture2D(tN, uz).xyz * 2.0 - 1.0, ny = texture2D(tN, uy).xyz * 2.0 - 1.0;
          pNormalW = normalize(n + (vec3(0.0, nx.y, nx.x) * bw.x + vec3(nz.x, nz.y, 0.0) * bw.z + vec3(ny.x, 0.0, ny.y) * bw.y) * 1.1);
          pRough = a.g;
          diffuseColor.rgb *= c * a.r * uTint;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = pRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(pNormalW, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => `ember-triplanar-${scale}`;
  return m;
}

// ------------------------------------------------------------------ trees
/** A spruce: drooping, ragged tiers of branches on a thin trunk. Unit height ~16. */
function spruceGeometry(rand) {
  const parts = [];
  const bark = new THREE.Color('#3a2a21');
  const trunk = new THREE.CylinderGeometry(0.16, 0.45, 7, 6, 1).translate(0, 3.5, 0);
  paint(trunk, () => bark);
  parts.push(trunk);
  const tiers = 9;
  const inner = new THREE.Color('#0c1a13'), tip = new THREE.Color('#2b4a35');
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const r = 4.4 * Math.pow(1 - t, 1.1) + 0.45;
    const h = 3.4 - t * 1.4;
    const y = 2.0 + t * 12.2;
    const seg = 12;
    const cone = new THREE.ConeGeometry(r, h, seg, 1, true);
    const pos = cone.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      if (pos.getY(v) > -h / 2 + 0.01) continue; // only the bottom ring: ragged, drooping branch tips
      const k = Math.round((Math.atan2(pos.getZ(v), pos.getX(v)) / (Math.PI * 2)) * seg + seg) % seg;
      const long = k % 2 === 0;
      const j = (long ? 1.0 : 0.62) * (0.88 + ((k * 7 + i * 3) % 5) * 0.05);
      pos.setX(v, pos.getX(v) * j);
      pos.setZ(v, pos.getZ(v) * j);
      pos.setY(v, pos.getY(v) - (long ? 0.9 + rand() * 0.4 : 0.15));
    }
    cone.translate(0, y + h / 2, 0);
    cone.computeVertexNormals();
    paint(cone, (v, p) => (p.getY(v) > y + h * 0.4 ? inner : tip));
    parts.push(cone);
  }
  return mergeGeometries(parts);
}

function paint(geo, fn) {
  const p = geo.attributes.position;
  const arr = new Float32Array(p.count * 3);
  for (let v = 0; v < p.count; v++) { const c = fn(v, p); arr[v * 3] = c.r; arr[v * 3 + 1] = c.g; arr[v * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function treeMaterial(snow) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const u = { uSnow: { value: snow } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        {
          vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);   // view -> world (rotation transpose)
          float s = smoothstep(0.25, 0.75, wn.y) * uSnow;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), s);
        }`);
  };
  m.customProgramCacheKey = () => 'ember-tree';
  return m;
}

// ------------------------------------------------------------------ the valley
export class Valley {
  constructor(scene) {
    this.scene = scene;
    this.group = null;
    this.features = [];
    this.blockers = [];
    this.grid = null;
    this.waterMat = null;
    this.beacons = [];
  }

  dispose() {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry && !o.userData.shared) o.geometry.dispose();
      if (o.material && !o.userData.shared) [].concat(o.material).forEach((m) => m.dispose());
    });
    this.group = null;
    this.features = [];
    this.blockers = [];
    this.beacons = [];
    for (const m of this.pineMats || []) m.dispose();
    this.pineMats = [];
    this.treeTiles = [];
  }

  /** Analytic height: meadows and rolling hills in the middle, a winding river, mountains all around. */
  makeHeight(seed) {
    const noise = createNoise(seed);
    const r = mulberry32(seed + 9);
    const p1 = r() * 6.28, p2 = r() * 6.28, rot = r() * Math.PI * 2;
    const ca = Math.cos(rot), sa = Math.sin(rot);
    const castle = this.castleAt;
    const riverZ = (x) => 150 * Math.sin(x * 0.0021 + p1) + 80 * Math.sin(x * 0.0057 + p2);
    this.riverZ = (x, z) => { const xr = x * ca - z * sa; const zr = x * sa + z * ca; return { xr, zr, rz: riverZ(xr) }; };
    return (x, z) => {
      const xr = x * ca - z * sa, zr = x * sa + z * ca;
      const d = Math.hypot(x, z);
      const rd = Math.abs(zr - riverZ(xr));
      let h = 38 + 34 * noise.fbm2(x * 0.0021, z * 0.0021, 5); // the valley floor sits well above the river
      const ridged = 1 - Math.abs(noise.noise2(x * 0.0017 + 40, z * 0.0017 - 20));
      h += Math.pow(ridged, 3) * 150 * smoothstep(120, 520, rd);
      // mountains all around: broad shoulders rising to ridged, snow-capped peaks (not sheer walls)
      const wall = Math.pow(smoothstep(520, 1750, d), 1.15);
      const peaks = 1 - Math.abs(noise.fbm2(x * 0.0009 - 9, z * 0.0009 + 4, 5));
      h += wall * (260 + 420 * peaks * peaks) + smoothstep(400, 900, d) * 60 * noise.fbm2(x * 0.004, z * 0.004, 3);
      // the far rim slopes away, so the edge of the terrain mesh never shows as a sheer cut-off wall
      h *= 1 - 0.75 * smoothstep(SIZE / 2 - 600, SIZE / 2 - 10, Math.max(Math.abs(x), Math.abs(z)));
      // the river cuts a flat-bottomed channel through the valley floor
      const bank = smoothstep(30, 230, rd + noise.noise2(x * 0.006, z * 0.006) * 14);
      h = h * bank + (WATER - 7) * (1 - bank);
      // the castle crag
      if (castle) {
        const cd = Math.hypot(x - castle.x, z - castle.z);
        const crag = castle.top * (1 - smoothstep(castle.r * 0.92, castle.r * 2.2, cd + noise.noise2(x * 0.03, z * 0.03) * 10));
        h = cd < castle.r * 0.92 ? Math.max(h, castle.top) : Math.max(h, crag);
      }
      return h;
    };
  }

  /** Bilinear lookup in the same grid the mesh was built from, so collision matches what you see. */
  ground(x, z) {
    const g = this.grid;
    if (!g) return 0;
    const fx = (x / SIZE + 0.5) * g.n, fz = (z / SIZE + 0.5) * g.n;
    if (fx < 0 || fz < 0 || fx >= g.n || fz >= g.n) return this.height ? this.height(x, z) : 0;
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const w = g.n + 1;
    const a = g.h[iz * w + ix], b = g.h[iz * w + ix + 1], c = g.h[(iz + 1) * w + ix], e = g.h[(iz + 1) * w + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + e * tx) * tz;
  }

  /** Surface normal of the ground at (x, z). */
  normal(x, z, out = new THREE.Vector3()) {
    const s = 3;
    return out.set(this.ground(x - s, z) - this.ground(x + s, z), 2 * s, this.ground(x, z - s) - this.ground(x, z + s)).normalize();
  }

  slope(x, z) {
    const s = 4;
    const dx = this.ground(x + s, z) - this.ground(x - s, z), dz = this.ground(x, z + s) - this.ground(x, z - s);
    return 1 - 1 / Math.sqrt(1 + (dx * dx + dz * dz) / (4 * s * s));
  }

  build(env, seed, quality) {
    this.dispose();
    const rand = mulberry32(seed);
    const look = env.terrain;
    const group = new THREE.Group();
    this.group = group;

    // castle crag: somewhere in the middle ring, not on the river
    const ca = rand() * Math.PI * 2, cr = 260 + rand() * 160;
    this.castleAt = { x: Math.cos(ca) * cr, z: Math.sin(ca) * cr, r: env.specials.includes('citadel') ? 95 : 70, top: 120 + rand() * 40 };
    this.height = this.makeHeight(seed);

    // --- terrain mesh
    const n = quality.terrainSegs || 320;
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, n, n);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const h = new Float32Array((n + 1) * (n + 1));
    for (let i = 0; i < pos.count; i++) {
      const y = this.height(pos.getX(i), pos.getZ(i));
      pos.setY(i, y);
    }
    // PlaneGeometry rotated: row iz runs from -z to +z after rotation? read back by position to be safe
    for (let i = 0; i < pos.count; i++) {
      const ix = Math.round((pos.getX(i) / SIZE + 0.5) * n), iz = Math.round((pos.getZ(i) / SIZE + 0.5) * n);
      h[iz * (n + 1) + ix] = pos.getY(i);
    }
    this.grid = { n, h };
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, terrainMaterial(look));
    terrain.receiveShadow = true;
    terrain.castShadow = quality.shadows;
    group.add(terrain);

    // --- water (or lava)
    const lava = look.water === 'lava';
    this.waterMat = lava
      ? new THREE.MeshStandardMaterial({ color: '#1a0603', emissive: '#ff4a12', emissiveIntensity: 2.2, roughness: 0.55, emissiveMap: assets.tex.aerial_rocks_02.diff })
      : new THREE.MeshStandardMaterial({ color: look.waterColor || '#20343a', roughness: 0.05, metalness: 0.0, envMapIntensity: 1.3, normalMap: assets.tex.snow_field_aerial.nor, normalScale: new THREE.Vector2(0.18, 0.18) });
    const waterTex = lava ? this.waterMat.emissiveMap : this.waterMat.normalMap;
    this.waterRepeat = waterTex;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), this.waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = WATER;
    water.receiveShadow = true;
    group.add(water);

    // --- forest
    const noise = createNoise(seed + 77);
    const maxTrees = Math.round(15000 * quality.trees);
    const spots = [];
    const treeLine = look.snowLine + 20;
    const step = 7.5;
    for (let gx = -1500; gx < 1500 && spots.length < maxTrees; gx += step) {
      for (let gz = -1500; gz < 1500 && spots.length < maxTrees; gz += step) {
        const x = gx + (rand() - 0.5) * step * 1.6, z = gz + (rand() - 0.5) * step * 1.6;
        const forest = noise.fbm2(x * 0.0042, z * 0.0042, 3) + 0.25 * noise.noise2(x * 0.03, z * 0.03);
        if (forest < look.forest) continue;
        if (rand() > quality.trees * 0.8 + 0.15) continue;
        const y = this.ground(x, z);
        if (y < WATER + 5 || y > treeLine + noise.noise2(x * 0.02, z * 0.02) * 40) continue;
        if (Math.hypot(x - this.castleAt.x, z - this.castleAt.z) < this.castleAt.r * 1.2) continue;
        if (this.slope(x, z) > 0.32) continue;
        spots.push({ x, y, z, s: 0.65 + rand() * 0.75 });
      }
    }
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    shuffle(spots);
    // trees are split into tiles, so the camera and the small shadow frustum each draw only what they can see
    const treeGeo = spruceGeometry(rand);
    const treeMat = treeMaterial(look.treeSnow || 0);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), v = new THREE.Vector3();
    const tint = new THREE.Color();
    const base = look.treeTint || [1, 1, 1];
    const TILE = 200;
    const tiles = new Map();
    // near the camera each tile swaps its simple spruces for realistic EZ-Tree pines (high quality, unsnowed acts)
    const pines = quality.ao === 'Medium' && !look.treeSnow && !look.scorch ? assets.pines : [];
    const pineMats = pines.map((parts) => parts.map((p) => {
      const mat = p.material.clone();
      mat.color.multiply(new THREE.Color(...base));
      return mat;
    }));
    this.treeTiles = [];
    for (const sp of spots) {
      const key = `${Math.floor(sp.x / TILE)},${Math.floor(sp.z / TILE)}`;
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(sp);
    }
    let first = true;
    for (const list of tiles.values()) {
      const trees = new THREE.InstancedMesh(treeGeo, treeMat, list.length);
      if (!first) trees.userData.shared = true; // geometry/material are disposed once, with the first tile
      first = false;
      list.forEach((sp, i) => {
        e.set((rand() - 0.5) * 0.08, rand() * 6.28, (rand() - 0.5) * 0.08);
        q.setFromEuler(e);
        sc.set(sp.s, sp.s * (0.85 + rand() * 0.4), sp.s);
        m.compose(v.set(sp.x, sp.y - 0.6, sp.z), q, sc);
        trees.setMatrixAt(i, m);
        const k = 0.75 + rand() * 0.45;
        trees.setColorAt(i, tint.setRGB(base[0] * k, base[1] * k * (0.95 + rand() * 0.1), base[2] * k));
      });
      trees.computeBoundingSphere();
      trees.castShadow = quality.shadows;
      trees.receiveShadow = true;
      group.add(trees);
      const tile = { x: 0, z: 0, far: trees, near: [] };
      for (const sp of list) { tile.x += sp.x / list.length; tile.z += sp.z / list.length; }
      pines.forEach((parts, vi) => {
        const mine = list.filter((_, i) => i % pines.length === vi);
        if (!mine.length) return;
        parts.forEach((part, pi) => {
          const inst = new THREE.InstancedMesh(part.geometry, pineMats[vi][pi], mine.length);
          inst.userData.shared = true;
          mine.forEach((sp, i) => {
            q.setFromEuler(e.set(0, rand() * 6.28, 0));
            m.compose(v.set(sp.x, sp.y - 0.4, sp.z), q, sc.set(sp.s, sp.s * (0.9 + rand() * 0.3), sp.s));
            inst.setMatrixAt(i, m);
          });
          inst.computeBoundingSphere();
          inst.castShadow = false; // shadow casting from thousands of needle cards costs more than it shows; AO grounds them
          inst.receiveShadow = true;
          inst.visible = false;
          group.add(inst);
          tile.near.push(inst);
        });
      });
      if (tile.near.length) this.treeTiles.push(tile);
    }
    this.pineMats = pineMats.flat();
    this.lodT = 0;

    // --- boulders (CC0 mossy rock set)
    if (assets.rocks.length) {
      const count = Math.round(420 * quality.trees);
      const placed = [];
      for (let tries = 0; placed.length < count && tries < count * 20; tries++) {
        const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * 1300;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        const y = this.ground(x, z);
        if (y < WATER + 1) continue;
        const sl = this.slope(x, z);
        if (sl < 0.06 || sl > 0.5) continue;
        placed.push({ x, y, z, s: 3 + rand() * rand() * 16, k: Math.floor(rand() * assets.rocks.length), r: rand() * 6.28 });
      }
      for (let k = 0; k < assets.rocks.length; k++) {
        const list = placed.filter((p) => p.k === k);
        if (!list.length) continue;
        const rk = assets.rocks[k];
        const inst = new THREE.InstancedMesh(rk.geometry, rk.material, list.length);
        inst.userData.shared = true; // geometry/material live in the asset cache
        list.forEach((p, i) => {
          q.setFromEuler(e.set((rand() - 0.5) * 0.3, p.r, (rand() - 0.5) * 0.3));
          m.compose(v.set(p.x, p.y - p.s * 0.18, p.z), q, sc.set(p.s, p.s * (0.7 + rand() * 0.5), p.s));
          inst.setMatrixAt(i, m);
        });
        inst.computeBoundingSphere();
        inst.castShadow = quality.shadows;
        inst.receiveShadow = true;
        group.add(inst);
      }
    }

    // --- the castle, and places where ballista towers can stand
    const castle = this.buildCastle(group, env, rand);
    this.features.push(castle);
    this.addLookouts(rand);

    this.scene.add(group);
    return this.features;
  }

  /** A ruined castle on its crag: curtain wall, broken round towers, a tall keep. */
  buildCastle(group, env, rand) {
    const C = this.castleAt;
    const top = C.top;
    const parts = [];
    const ringR = C.r * 0.78;
    const nTowers = env.specials.includes('citadel') ? 8 : 6;
    const towerSpots = [];
    const towerPos = [];
    for (let i = 0; i < nTowers; i++) {
      const a = (i / nTowers) * Math.PI * 2 + rand() * 0.2;
      towerPos.push(new THREE.Vector3(C.x + Math.cos(a) * ringR, top, C.z + Math.sin(a) * ringR));
    }
    // walls between towers, some broken
    for (let i = 0; i < nTowers; i++) {
      const a = towerPos[i], b = towerPos[(i + 1) % nTowers];
      const len = a.distanceTo(b);
      const broken = rand() < 0.3;
      const wallH = broken ? 6 + rand() * 6 : 15;
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const ang = Math.atan2(b.z - a.z, b.x - a.x);
      const wall = new THREE.BoxGeometry(len, wallH, 4.5);
      wall.rotateY(-ang);
      wall.translate(mid.x, top + wallH / 2 - 1, mid.z);
      parts.push(wall);
      // collision: a row of short pillars along the wall
      for (let k = 0.5; k < len; k += 5) {
        const q = a.clone().lerp(b, k / len);
        this.blockers.push({ x: q.x, z: q.z, r: 3.2, top: top + wallH });
      }
      if (!broken) {
        // crenellations
        const merlons = Math.floor(len / 4);
        for (let k = 0; k < merlons; k += 2) {
          const t = (k + 0.5) / merlons;
          const p = a.clone().lerp(b, t);
          const mg = new THREE.BoxGeometry(2, 2.6, 5).rotateY(-ang).translate(p.x, top + wallH + 0.3, p.z);
          parts.push(mg);
        }
        if (rand() < 0.6) towerSpots.push(new THREE.Vector3(mid.x, top + wallH + 1, mid.z));
      }
    }
    for (const [i, p] of towerPos.entries()) {
      const ruined = rand() < 0.35;
      const th = ruined ? 14 + rand() * 10 : 30 + rand() * 14;
      const tower = new THREE.CylinderGeometry(7, 8, th, 14).translate(p.x, top + th / 2 - 1, p.z);
      parts.push(tower);
      if (!ruined) {
        const roof = new THREE.ConeGeometry(9, 12, 14).translate(p.x, top + th + 5.5, p.z);
        roof.userData = { roof: true };
        parts.push(roof);
      }
      this.blockers.push({ x: p.x, z: p.z, r: 8.5, top: top + th + (ruined ? 0 : 12) });
      if (i % 2 === 0) towerSpots.push(new THREE.Vector3(p.x, top + th + (ruined ? 1 : 13), p.z));
    }
    // the keep
    const kH = env.specials.includes('citadel') ? 80 : 46;
    const keepW = env.specials.includes('citadel') ? 30 : 22;
    parts.push(new THREE.BoxGeometry(keepW, kH, keepW).translate(C.x, top + kH / 2 - 1, C.z));
    parts.push(new THREE.CylinderGeometry(5, 6, kH + 22, 12).translate(C.x + keepW / 2, top + (kH + 22) / 2 - 1, C.z + keepW / 2));
    this.blockers.push({ x: C.x, z: C.z, r: keepW * 0.72, top: top + kH + 22 });
    const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { g.deleteAttribute('uv'); return g; }));
    geo.computeVertexNormals();
    const tintStone = env.terrain.stoneTint || [1, 1, 1];
    const castle = new THREE.Mesh(geo, triplanarMaterial(assets.tex.castle_wall_slates, 9, tintStone));
    castle.castShadow = true;
    castle.receiveShadow = true;
    group.add(castle);

    // banners (act 4) and the throne's beacon (act 5)
    if (env.specials.includes('banners') || env.specials.includes('citadel')) {
      const cloth = new THREE.MeshStandardMaterial({ color: env.specials.includes('citadel') ? '#5a0d12' : '#6b1e22', side: THREE.DoubleSide, roughness: 0.8 });
      for (const p of towerPos) {
        const b = new THREE.Mesh(new THREE.PlaneGeometry(4, 12), cloth);
        b.position.set(p.x, top + 22, p.z);
        b.lookAt(C.x, top + 22, C.z);
        b.translateZ(8.2);
        group.add(b);
      }
    }
    if (env.specials.includes('citadel')) {
      const glow = new THREE.MeshStandardMaterial({ color: '#2a0800', emissive: '#ff5a1a', emissiveIntensity: 4 });
      const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(6, 1), glow);
      ember.position.set(C.x, top + kH + 12, C.z);
      ember.userData.baseY = ember.position.y;
      this.beacons.push(ember);
      group.add(ember);
    }
    return {
      position: new THREE.Vector3(C.x, top, C.z), radius: C.r, topY: top + kH + 22, hero: true, towerSpots,
    };
  }

  /** High points around the valley where the enemy can plant ballista towers. */
  addLookouts(rand) {
    const spots = [];
    for (let tries = 0; spots.length < 18 && tries < 2000; tries++) {
      const a = rand() * Math.PI * 2, d = 120 + Math.sqrt(rand()) * 700;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = this.ground(x, z);
      if (y < WATER + 12 || this.slope(x, z) > 0.25) continue;
      // a local high point: higher than the ring around it
      let higher = true;
      for (let k = 0; k < 6 && higher; k++) {
        const b = (k / 6) * Math.PI * 2;
        if (this.ground(x + Math.cos(b) * 40, z + Math.sin(b) * 40) > y + 2) higher = false;
      }
      if (!higher) continue;
      if (spots.some((s) => s.distanceTo(new THREE.Vector3(x, y, z)) < 120)) continue;
      spots.push(new THREE.Vector3(x, y, z));
    }
    for (const s of spots) this.features.push({ position: s.clone(), radius: 40, topY: s.y, towerSpots: [s] });
  }

  /** Level of detail: realistic pines in the tiles around the camera, light spruces everywhere else. */
  updateTreeLod(camera) {
    const NEAR = 230;
    for (const t of this.treeTiles) {
      const near = Math.hypot(t.x - camera.position.x, t.z - camera.position.z) < NEAR;
      if (t.far.visible === !near) continue;
      t.far.visible = !near;
      for (const n of t.near) n.visible = near;
    }
  }

  update(dt, time, camera) {
    if (camera && this.treeTiles && this.treeTiles.length) {
      this.lodT -= dt;
      if (this.lodT <= 0) { this.lodT = 0.2; this.updateTreeLod(camera); }
    }
    if (this.waterRepeat) {
      this.waterRepeat.offset.x = time * 0.004;
      this.waterRepeat.offset.y = time * 0.002;
      this.waterRepeat.repeat.set(40, 40);
    }
    if (this.waterMat && this.waterMat.emissiveMap) this.waterMat.emissiveIntensity = 2.0 + Math.sin(time * 1.7) * 0.5;
    for (const b of this.beacons) {
      b.rotation.y += dt * 0.4;
      b.position.y = b.userData.baseY + Math.sin(time * 0.8) * 2.5;
    }
  }

  /** Sphere vs the ground and the castle. Returns { hit, push, floor? } like the old island test. */
  collide(p, radius) {
    const g = this.ground(p.x, p.z);
    if (p.y - radius < g) return { hit: true, push: new THREE.Vector3(0, 1, 0), floor: g + radius };
    for (const b of this.blockers) {
      const dx = p.x - b.x, dz = p.z - b.z;
      const d = Math.hypot(dx, dz);
      if (d < b.r + radius && p.y < b.top + radius) {
        if (p.y > b.top - 3) return { hit: true, push: new THREE.Vector3(0, 1, 0), floor: b.top + radius };
        return { hit: true, push: new THREE.Vector3(dx, 0, dz).normalize() };
      }
    }
    return { hit: false };
  }
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
