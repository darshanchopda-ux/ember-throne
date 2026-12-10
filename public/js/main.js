// Temporary world preview: /?act=1..5 with an orbiting camera. Replaced by the game boot later.
import * as THREE from 'three';
import { View, detectQuality } from './engine/renderer.js';
import { Atmosphere } from './world/sky.js';
import { Clouds } from './world/clouds.js';
import { Archipelago } from './world/islands.js';
import { ENVIRONMENTS } from './world/environments.js';
import { mulberry32 } from './engine/noise.js';

const params = new URLSearchParams(location.search);
const act = Number(params.get('act')) || 1;
const view = new View(document.getElementById('game'), params.get('q') || detectQuality());
const scene = new THREE.Scene();
const atmos = new Atmosphere(scene, view.renderer);
const clouds = new Clouds(scene);
const arch = new Archipelago(scene);
const env = ENVIRONMENTS[act];
atmos.apply(env, view.q);
const islands = arch.build(env, 1000 + act, view.q);
clouds.apply(env, view.q, islands, mulberry32(7));

const { Dragon, DRAGON_STYLES } = await import('./actors/dragon.js');
const showDragon = params.get('view') === 'dragon';
const dragon = new Dragon(DRAGON_STYLES[params.get('style') || 'player']);
dragon.root.position.set(0, 60, 80);
scene.add(dragon.root);
if (params.get('glide')) dragon.glide = 1;

const timer = new THREE.Timer();
timer.connect(document);
let t = 0;
view.renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
  t += dt;
  dragon.turn = Math.sin(t * 0.7) * 0.4;
  dragon.jaw = params.get('jaw') ? 1 : 0;
  dragon.update(dt);
  if (showDragon) {
    const a = t * 0.25 + Number(params.get('angle') || 0.9);
    const d = Number(params.get('dist') || 22);
    const top = Number(params.get('top') || 0.35);
    view.camera.position.set(Math.cos(a) * d * (1 - top * 0.8), 60 + d * top, 80 + Math.sin(a) * d * (1 - top * 0.8));
    view.camera.lookAt(0, 60, 80);
  } else {
    const a = t * 0.05 + 0.6;
    view.camera.position.set(Math.cos(a) * 260, 60, Math.sin(a) * 260 - 40);
    view.camera.lookAt(0, 10, -40);
  }
  atmos.update(dt, view.camera.position);
  clouds.update(dt, t, view.camera.position);
  arch.update(dt, t);
  view.render(scene);
});
Object.assign(window, { renderer: view.renderer, scene, view });
