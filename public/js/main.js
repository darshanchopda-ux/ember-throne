// Boot: build the systems, wire the menus, run the loop.
import * as THREE from 'three';
import { View, detectQuality } from './engine/renderer.js';
import { Input } from './engine/input.js';
import { Audio } from './engine/audio.js';
import { Atmosphere } from './world/sky.js';
import { Clouds } from './world/clouds.js';
import { Archipelago } from './world/islands.js';
import { Effects, setParticleScale } from './fx/particles.js';
import { Hud } from './ui/hud.js';
import { Screens } from './ui/screens.js';
import { AiClient } from './game/ai-client.js';
import { Game } from './game/game.js';

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const params = new URLSearchParams(location.search);
const quality = params.get('q') || detectQuality();
const view = new View($('#game'), quality);
const scene = new THREE.Scene();
const uiRoot = $('#ui');
const sys = {
  view,
  scene,
  atmos: new Atmosphere(scene, view.renderer),
  clouds: new Clouds(scene),
  arch: new Archipelago(scene),
  effects: new Effects(scene, view.q),
  input: new Input($('#game'), uiRoot),
  hud: new Hud(uiRoot),
  screens: new Screens(uiRoot),
  audio: new Audio(),
  ai: new AiClient(),
};
setParticleScale(view);
window.addEventListener('resize', () => setParticleScale(view));

const game = new Game(sys);
game.startAct = Number(params.get('act')) || 1; // dev/testing only
game.buildWorld(1, 7);
const { screens, hud, input, audio, ai } = sys;
input.invertY = store.get('ember.invert', false);
input.mouseSteer = store.get('ember.mouse', true);

function titleScreen() {
  game.state = 'title';
  const s = ai.status;
  const status = ai.forceOffline
    ? 'Offline: hand-written sagas and a rule-based war director.'
    : s.ai ? `The AI is awake (${s.model}). Your saga and your enemies will be written for you.`
      : 'Offline: no AI is configured on the server, so a hand-written saga and a rule-based war director are used.';
  screens.title({ status, high: store.get('ember.high', 0) });
}

game.onQuit = () => { game.buildWorld(1, 7); titleScreen(); };

screens.on('play', () => { audio.start(); audio.play('ui'); screens.hideAll(); game.startRun(); });
screens.on('again', () => { audio.play('ui'); screens.hideAll(); game.startRun(); });
screens.on('howto', () => screens.dialog('howto'));
screens.on('settings', () => openSettings());
screens.on('resume', () => game.pause(false));
screens.on('quit', () => { game.pause(false); game.quit(); });
screens.on('ai', () => openAi());
hud.on('pause', () => game.pause(true));
hud.on('ai', () => { game.pause(true); openAi(); });
hud.on('sound', () => { audio.start(); audio.setEnabled(!audio.enabled); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'm' || e.key === 'M') { audio.start(); audio.setEnabled(!audio.enabled); }
  if ((e.key === 't' || e.key === 'T') && game.state === 'play') { game.pause(true); openAi(); }
});

function openAi() {
  screens.renderAi({
    status: ai.status,
    offline: !ai.live,
    director: game.lastDirector,
    story: game.saga ? {
      realm: game.saga.realm.name, source: game.sagaSource,
      traitor: game.betrayal ? (game.member(game.betrayal.traitor) || {}).name : null,
      betrayalSource: game.betrayal && game.betrayal.source,
    } : null,
  });
  screens.dialog('ai');
}

function openSettings() {
  const d = screens.dialog('settings');
  $('#opt-gore').checked = game.gore;
  $('#opt-sound').checked = audio.enabled;
  $('#opt-invert').checked = input.invertY;
  $('#opt-mouse').checked = input.mouseSteer;
  $('#opt-quality').value = view.qualityName;
  $('#opt-offline').checked = ai.forceOffline;
  d.addEventListener('close', () => {
    game.gore = $('#opt-gore').checked;
    sys.effects.gore = game.gore;
    store.set('ember.gore', game.gore);
    audio.start();
    audio.setEnabled($('#opt-sound').checked);
    input.invertY = $('#opt-invert').checked;
    store.set('ember.invert', input.invertY);
    input.mouseSteer = $('#opt-mouse').checked;
    store.set('ember.mouse', input.mouseSteer);
    ai.forceOffline = $('#opt-offline').checked;
    try { localStorage.setItem('ember.offline', ai.forceOffline ? '1' : '0'); } catch { /* ignore */ }
    const q = $('#opt-quality').value;
    if (q !== view.qualityName) {
      try { localStorage.setItem('ember.quality', q); } catch { /* ignore */ }
      location.reload(); // tiers change shadows, MSAA and particle budgets: a clean rebuild is simplest
    }
    if (game.state === 'title') titleScreen();
  }, { once: true });
}

// dialogs pause play; closing them resumes only if we paused for them
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', () => { if (game.state === 'paused' && !document.querySelector('dialog[open]')) game.pause(false); });
}

const timer = new THREE.Timer();
timer.connect(document);
view.renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(Math.max(timer.getDelta(), 0), 0.05);
  if (game.state !== 'paused') game.update(dt);
  view.render(scene);
});

await ai.loadStatus();
titleScreen();
Object.assign(window, { renderer: view.renderer, scene, view, game });
