// CC0 art from Poly Haven (polyhaven.com): HDR skies, terrain/rock/castle textures, a mossy boulder set.
// Everything is fetched once at boot; acts only pick from what is already loaded.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const SKIES = {
  1: 'kloofendal_misty_morning_puresky',
  2: 'snow_field_puresky',
  3: 'table_mountain_1_puresky',
  4: 'kloppenheim_07_puresky',
  5: 'wasteland_clouds_puresky',
};
const TEXTURE_SETS = ['aerial_grass_rock', 'aerial_rocks_02', 'snow_field_aerial', 'rock_face_03', 'castle_wall_slates'];

export const assets = { sky: {}, tex: {}, rocks: [], dragon: null, airship: null, wyvern: null, pines: [], ready: false };

// "Mega Wyvern" by ArachnoBoy (sketchfab.com/vang807), CC-BY-NC-SA-4.0 (non-commercial, share-alike): a skinned
// wyvern with 11 clips. Used for the wyvern and acid-spitter enemies; see the licence notes in the README.
const WYVERN_URL = '/assets/models/wyvern/scene.gltf';

/** Measure the wyvern in its hovering "Idle" pose: wingspan, centre and its head bone. */
function prepareWyvern(gltf) {
  const scene = gltf.scene;
  const find = (n) => THREE.AnimationClip.findByName(gltf.animations, n);
  const idle = find('Idle') || gltf.animations[0];
  const mixer = new THREE.AnimationMixer(scene);
  mixer.clipAction(idle).play();
  mixer.update(0.6);
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true);
  let head = null;
  scene.traverse((o) => { if (!head && o.isBone && /Head/.test(o.name)) head = o; });
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  const size = box.getSize(new THREE.Vector3());
  return { scene, idle, death: find('Death'), spit: find('Fire Balls'), bite: find('Combo Hit'), span: size.x, center: box.getCenter(new THREE.Vector3()), headName: head ? head.name : null };
}

// "ADD YOUR PART TO THIS SCENE" by pinguinoconpulgares (sketchfab.com/pinguinoconpulgares), CC-BY-4.0: a steampunk
// airship whose texture is a baked grey clay render; the game tints it with each enemy house's colours.
const AIRSHIP_URL = '/assets/models/airship/scene.gltf';

// "Dragon flying" by NORBERTO-3D (sketchfab.com/norberto3d), CC-BY-4.0: a sculpted dragon and armoured rider whose
// 1.7 s wingbeat is baked into 51 morph-target frames. See public/assets/models/dragon_flying/license.txt.
// Meshopt-compressed GLB (gltf-transform optimize: 9.5 MB -> 3.2 MB); hierarchy, names and the morph clip kept.
const DRAGON_URL = '/assets/models/dragon_flying/dragon.glb';
const DRAGON_BODY = 'yh_rd_long001'; // the beast's meshes; everything else is the rider and his gear

/** Measure the dragon once, over the whole wingbeat: wingspan, centre, and where its snout is. */
function prepareDragon(gltf) {
  const scene = gltf.scene;
  const clip = gltf.animations[0];
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.play();
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const riderNames = [];
  const snouts = [];
  scene.traverse((o) => { if (o.isMesh && !o.name.startsWith(DRAGON_BODY)) riderNames.push(o.name); });
  for (let f = 0; f < 6; f++) {
    action.time = (f / 6) * clip.duration;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    const frame = new THREE.Box3();
    const pts = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.name.startsWith(DRAGON_BODY)) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 2) {
        o.getVertexPosition(i, v); // applies the current morph frame
        v.applyMatrix4(o.matrixWorld);
        frame.expandByPoint(v);
        pts.push(v.clone());
      }
    });
    box.union(frame);
    // the snout: the most forward point near the centre line (wing tips can sweep further forward than the head)
    const cx = (frame.min.x + frame.max.x) / 2, halfW = (frame.max.x - frame.min.x) * 0.05;
    let front = null;
    for (const p of pts) if (Math.abs(p.x - cx) < halfW && (!front || p.z > front.z)) front = p;
    if (front) snouts.push(front);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  const size = box.getSize(new THREE.Vector3());
  const mouth = snouts.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / snouts.length);
  mouth.z -= size.z * 0.01;
  return { scene, clip, center: box.getCenter(new THREE.Vector3()), span: size.x, length: size.z, height: size.y, mouth, riderNames };
}

/** Brightest direction and average horizon colour of an equirect HDR, so the sun light and fog match the photo. */
function analyseSky(tex) {
  const { data, width, height } = tex.image;
  const half = data instanceof Uint16Array;
  const f = half ? THREE.DataUtils.fromHalfFloat : (v) => v;
  const stride = data.length / (width * height);
  let best = -1, bx = 0, by = 0;
  const hz = [0, 0, 0]; let hn = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * stride;
      const r = f(data[i]), g = f(data[i + 1]), b = f(data[i + 2]);
      const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (y < height * 0.5 && l > best) { best = l; bx = x; by = y; }
      if (y > height * 0.44 && y < height * 0.5) { hz[0] += r; hz[1] += g; hz[2] += b; hn++; }
    }
  }
  // three's equirect lookup: u = atan(z, x) / 2π + 0.5, v = asin(y) / π + 0.5, with row 0 at the top (v = 1)
  const phi = (bx / width - 0.5) * Math.PI * 2;
  const theta = (0.5 - by / height) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.sin(theta), Math.sin(phi) * Math.cos(theta)).normalize();
  const horizon = new THREE.Color(hz[0] / hn, hz[1] / hn, hz[2] / hn);
  return { sunDir: dir, sunLum: best, horizon };
}

function loadTex(loader, url, srgb, maxAniso) {
  return new Promise((resolve, reject) => loader.load(url, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = maxAniso;
    resolve(t);
  }, undefined, reject));
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.full] high quality: 2K skies and the realistic EZ-Tree pines. Otherwise 1K skies (made by
 *   scripts/hdr-half.mjs) and no pine generator, which keeps a phone's download near 11 MB instead of 38 MB.
 */
export async function loadAssets(renderer, onProgress = () => {}, { full = true } = {}) {
  if (assets.ready) return assets;
  const total = Object.keys(SKIES).length + TEXTURE_SETS.length * 3 + 5;
  let done = 0;
  const tick = () => onProgress(++done / total);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texLoader = new THREE.TextureLoader();
  const hdr = new HDRLoader();
  hdr.setDataType(THREE.HalfFloatType);

  const skyJobs = Object.entries(SKIES).map(async ([act, name]) => {
    const t = await hdr.loadAsync(`/assets/sky/${name}${full ? '' : '_1k'}.hdr`);
    t.mapping = THREE.EquirectangularReflectionMapping;
    assets.sky[act] = { texture: t, ...analyseSky(t) };
    tick();
  });
  const texJobs = TEXTURE_SETS.map(async (name) => {
    const [diff, nor, arm] = await Promise.all([
      loadTex(texLoader, `/assets/tex/${name}_diff.jpg`, true, aniso).then((t) => (tick(), t)),
      loadTex(texLoader, `/assets/tex/${name}_nor.jpg`, false, aniso).then((t) => (tick(), t)),
      loadTex(texLoader, `/assets/tex/${name}_arm.jpg`, false, aniso).then((t) => (tick(), t)),
    ]);
    assets.tex[name] = { diff, nor, arm };
  });
  const rockJob = new GLTFLoader().loadAsync('/assets/models/rock_moss_set_01/rock_moss_set_01.gltf').catch((err) => { console.warn('Boulders failed to load; the valley goes without', err); return null; }).then((g) => {
    if (!g) { tick(); return; }
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      geo.computeBoundingBox();
      const c = new THREE.Vector3(); geo.boundingBox.getCenter(c);
      const size = new THREE.Vector3(); geo.boundingBox.getSize(size);
      geo.translate(-c.x, -geo.boundingBox.min.y, -c.z);
      geo.scale(1 / Math.max(size.x, size.z), 1 / Math.max(size.x, size.z), 1 / Math.max(size.x, size.z)); // unit footprint
      assets.rocks.push({ geometry: geo, material: o.material });
    });
    tick();
  });
  const dragonJob = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(DRAGON_URL).then((g) => { assets.dragon = prepareDragon(g); tick(); })
    .catch((err) => { console.warn('Dragon model failed to load; using the procedural dragon', err); tick(); });
  // realistic near-camera pines from EZ-Tree (MIT, github.com/dgreenheck/ez-tree), two variants, generated once
  const pineJob = (full ? import('@dgreenheck/ez-tree') : Promise.reject(new Error('skipped below high quality'))).then(({ Tree }) => {
    for (const seed of [11, 29]) {
      const t = new Tree();
      t.loadPreset('Pine Medium');
      const o = t.options;
      o.seed = seed;
      // trimmed from the preset (~20k triangles) to ~4k, with big needle cards so the crown stays full
      o.branch.children[0] = 44; o.branch.sections[0] = 6; o.branch.sections[1] = 3;
      o.branch.segments[0] = 5; o.branch.segments[1] = 3;
      o.leaves.count = 20; o.leaves.size = 4.0; o.leaves.sizeVariance = 0.3;
      t.generate();
      const parts = [];
      t.traverse((m) => {
        if (!m.isMesh) return;
        const geo = m.geometry.clone();
        geo.scale(0.34, 0.34, 0.34); // ~17 units tall, like the spruces it stands in for
        const src = m.material;
        const mat = new THREE.MeshStandardMaterial({
          map: src.map || null, normalMap: src.normalMap || null, alphaTest: src.alphaTest || 0,
          side: src.side, color: src.color ? src.color.clone() : new THREE.Color(1, 1, 1), roughness: 0.9, metalness: 0,
        });
        parts.push({ geometry: geo, material: mat, leaves: src.alphaTest > 0 });
      });
      assets.pines.push(parts);
    }
    tick();
  }).catch((err) => { if (full) console.warn('EZ-Tree pines unavailable; using spruces everywhere', err); tick(); });
  const airshipJob = new GLTFLoader().loadAsync(AIRSHIP_URL).then((g) => {
    g.scene.updateMatrixWorld(true);
    let mesh = null;
    g.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    geometry.translate(-c.x, -box.min.y, -c.z); // centred on its keel line, bottom at y = 0
    const map = mesh.material.map;
    if (map) map.colorSpace = THREE.SRGBColorSpace;
    assets.airship = { geometry, map, size };
    tick();
  }).catch((err) => { console.warn('Airship model failed to load; using the built-in one', err); tick(); });
  const wyvernJob = new GLTFLoader().loadAsync(WYVERN_URL).then((g) => { assets.wyvern = prepareWyvern(g); tick(); })
    .catch((err) => { console.warn('Wyvern model failed to load; wyverns use the dragon model', err); tick(); });
  await Promise.all([...skyJobs, ...texJobs, rockJob, dragonJob, pineJob, airshipJob, wyvernJob]);
  assets.ready = true;
  return assets;
}
