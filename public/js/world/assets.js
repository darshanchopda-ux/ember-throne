// CC0 art from Poly Haven (polyhaven.com): HDR skies, terrain/rock/castle textures, a mossy boulder set.
// Everything is fetched once at boot; acts only pick from what is already loaded.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const SKIES = {
  1: 'kloofendal_misty_morning_puresky',
  2: 'snow_field_puresky',
  3: 'table_mountain_1_puresky',
  4: 'kloppenheim_07_puresky',
  5: 'wasteland_clouds_puresky',
};
const TEXTURE_SETS = ['aerial_grass_rock', 'aerial_rocks_02', 'snow_field_aerial', 'rock_face_03', 'castle_wall_slates'];

export const assets = { sky: {}, tex: {}, rocks: [], ready: false };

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

export async function loadAssets(renderer, onProgress = () => {}) {
  if (assets.ready) return assets;
  const total = Object.keys(SKIES).length + TEXTURE_SETS.length * 3 + 1;
  let done = 0;
  const tick = () => onProgress(++done / total);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texLoader = new THREE.TextureLoader();
  const hdr = new HDRLoader();
  hdr.setDataType(THREE.HalfFloatType);

  const skyJobs = Object.entries(SKIES).map(async ([act, name]) => {
    const t = await hdr.loadAsync(`/assets/sky/${name}.hdr`);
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
  const rockJob = new GLTFLoader().loadAsync('/assets/models/rock_moss_set_01/rock_moss_set_01.gltf').then((g) => {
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
  await Promise.all([...skyJobs, ...texJobs, rockJob]);
  assets.ready = true;
  return assets;
}
