// Boot: build the systems, wire the menus, run the loop.
import * as THREE from 'three';
import { View, detectQuality } from './engine/renderer.js';
import { Input } from './engine/input.js';
import { Audio } from './engine/audio.js';
import { Atmosphere } from './world/sky.js';
import { Clouds } from './world/clouds.js';
import { Valley } from './world/terrain.js';
import { loadAssets } from './world/assets.js';
import { Effects, setParticleScale } from './fx/particles.js';
import { Hud } from './ui/hud.js';
import { Screens } from './ui/screens.js';
import { AiClient } from './game/ai-client.js';
import { Game } from './game/game.js';
import { PlayerData } from './game/player-data.js';
import { ENVIRONMENTS } from './world/environments.js';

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
  valley: new Valley(scene),
  effects: new Effects(scene, view.q),
  input: new Input($('#game'), uiRoot),
  hud: new Hud(uiRoot),
  screens: new Screens(uiRoot),
  audio: new Audio(),
  ai: new AiClient(),
};
setParticleScale(view);
window.addEventListener('resize', () => setParticleScale(view));

// the HDR skies and terrain scans (~43 MB) load once, before the game and its dragons are built
sys.screens.loading('Raising the mountains…');
try {
  await loadAssets(view.renderer, (p) => sys.screens.loading(`Raising the mountains… ${Math.round(p * 100)}%`), { full: view.qualityName === 'high' });
} catch (err) {
  console.error('Asset load failed', err);
  sys.screens.loading('Could not load the world art. Check that the server is running, then reload.');
  throw err;
}
const game = new Game(sys);
const urlAct = Number(params.get('act')) || 0; // dev/testing: ?act=N
game.startAct = urlAct || 1;
game.buildWorld(1, 7);
const { screens, hud, input, audio, ai } = sys;
const pdata = new PlayerData();
game.pdata = pdata;
// closing or leaving the tab mid-run still records how far the player got
window.addEventListener('pagehide', () => { if (game.run && !game.run.finished && game.state !== 'title') pdata.save(game.progress(), { beacon: true }); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && game.run && !game.run.finished && game.state !== 'title') pdata.save(game.progress(), { beacon: true }); });
let afterSignIn = null;
screens.bindPlayerUi({
  onSignIn: async (name, contact) => {
    if (!name) return false;
    await pdata.signIn(name, contact);
    if (!pdata.signedIn) pdata.player = { id: null, name }; // server unreachable: play on anyway
    const go = afterSignIn; afterSignIn = null;
    if (go) setTimeout(go, 0);
    return true;
  },
  onFeedback: (rating, comment) => pdata.sendFeedback(rating, comment),
});
/** Ask for a name once, then run `go`. */
function withPlayer(go) {
  if (pdata.signedIn || pdata.name) return go();
  afterSignIn = go;
  screens.dialog('player');
  setTimeout(() => document.querySelector('#player-name').focus(), 50);
}
input.invertY = store.get('ember.invert', false);
input.mouseSteer = store.get('ember.mouse', true);

function titleScreen(message) {
  game.state = 'title';
  audio.music('story'); // only once audio has been unlocked by a tap or click
  const s = ai.status;
  const status = message || (ai.forceOffline
    ? 'Offline: hand-written sagas and a rule-based war director.'
    : s.ai ? `The AI is awake (${s.model}). Your saga and your enemies will be written for you.`
      : 'Offline: no AI is configured on the server, so a hand-written saga and a rule-based war director are used.');
  screens.title({ status, high: store.get('ember.high', 0), maxAct: store.get('ember.maxAct', 1), who: pdata.name });
}

game.onQuit = (msg) => { game.buildWorld(1, 7); titleScreen(msg); };

screens.on('play', () => withPlayer(() => { audio.start(); audio.play('ui'); screens.hideAll(); game.startAct = urlAct || 1; game.startRun(); }));
screens.on('switch', () => { pdata.signOut(); afterSignIn = () => titleScreen(); screens.dialog('player'); setTimeout(() => { const n = document.querySelector('#player-name'); n.value = ''; n.focus(); }, 50); });
screens.on('acts', () => withPlayer(async () => {
  audio.start(); audio.play('ui');
  const act = await screens.pickAct(store.get('ember.maxAct', 1), Object.fromEntries(Object.entries(ENVIRONMENTS).map(([k, v]) => [k, v.name])));
  if (!act) return;
  screens.hideAll();
  game.startAct = act; // "Ride again" replays from the same act
  game.startRun();
}));
screens.on('again', () => { audio.play('ui'); screens.hideAll(); game.startRun(); });
screens.on('howto', () => screens.dialog('howto'));
screens.on('settings', () => openSettings());
screens.on('resume', () => game.pause(false));
screens.on('quit', () => { game.pause(false); game.quit(); });
screens.on('ai', () => openAi());
hud.on('pause', () => game.pause(true));
hud.on('ai', () => { if (game.state === 'play') { game.pause(true); resumeAfterDialog = true; } openAi(); });
hud.on('sound', () => { audio.start(); audio.setEnabled(!audio.enabled); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'm' || e.key === 'M') { audio.start(); audio.setEnabled(!audio.enabled); }
  if ((e.key === 't' || e.key === 'T') && game.state === 'play') { game.pause(true); resumeAfterDialog = true; openAi(); }
  // Esc or P while paused (and no dialog up) resumes, instead of being stored and re-pausing on the next frame
  if ((e.key === 'Escape' || e.key === 'p' || e.key === 'P') && game.state === 'paused' && !document.querySelector('dialog[open]') && !e.repeat) {
    e.preventDefault();
    game.pause(false);
  }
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
      rag: game.sagaRag || null,
      betrayalRag: game.betrayal && game.betrayal.rag,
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

// The AI panel opened mid-fight (T or the AI button) pauses play; closing it resumes. Dialogs opened from
// the pause menu (How to play, Settings, AI) return to the pause menu instead.
let resumeAfterDialog = false;
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', () => {
    if (document.querySelector('dialog[open]')) return;
    if (game.state === 'paused' && resumeAfterDialog) game.pause(false);
    resumeAfterDialog = false;
  });
}

// gamepad outside of play: A presses the focused (or main) button, Start resumes from pause
function menuPad() {
  const press = input.pollMenuPad();
  if (!press) return;
  if (press === 'start' && game.state === 'paused' && !document.querySelector('dialog[open]')) { game.pause(false); return; }
  const scope = document.querySelector('dialog[open]') || document;
  const focused = document.activeElement && document.activeElement.tagName === 'BUTTON' && scope.contains(document.activeElement) ? document.activeElement : null;
  const visible = (b) => b && b.offsetParent !== null && !b.disabled;
  const target = focused && visible(focused) ? focused
    : Array.from(scope.querySelectorAll('.btn.primary, dialog[open] .btn')).find(visible);
  if (target) target.click();
}

const timer = new THREE.Timer();
timer.connect(document);
view.renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(Math.max(timer.getDelta(), 0), 0.05);
  if (game.state !== 'play') menuPad();
  if (game.state !== 'paused') game.update(dt);
  view.render(scene);
});

await ai.loadStatus();
titleScreen();
Object.assign(window, { renderer: view.renderer, scene, view, game });
