// The game: run -> 5 acts -> (story, 2 waves, boss, result, interlude). Owns the frame loop's gameplay half.
import * as THREE from 'three';
import * as R from './rules.js';
import { Player, ChaseCamera } from './player.js';
import { Combat } from './combat.js';
import { Telemetry } from './telemetry.js';
import { spawnWave } from './waves.js';
import { Boss } from '../actors/boss.js';
import { DRAGON_STYLES } from '../actors/dragon.js';
import { makeDragon } from '../actors/model-dragon.js';
import { VolumetricClouds } from '../fx/vclouds.js';
import { PowerUps } from '../fx/powerups.js';
import { ENVIRONMENTS } from '../world/environments.js';
import { mulberry32 } from '../engine/noise.js';
import { FlameStream } from '../fx/fire.js';

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

export class Game {
  constructor(sys) {
    Object.assign(this, sys); // view, scene, atmos, clouds, valley, effects, input, hud, screens, audio, ai
    this.vclouds = this.view.q.ao ? new VolumetricClouds(this.scene, this.view.q) : null; // medium/high quality only
    this.dragon = makeDragon(DRAGON_STYLES.player);
    this.powerups = new PowerUps(this.scene);
    this.scene.add(this.dragon.root);
    this.player = new Player(this.dragon);
    this.flame = new FlameStream(this.scene, { length: 60, radius: 9.5, light: this.view.q.shadows });
    this.mouth = new THREE.Vector3();
    this.chase = new ChaseCamera(this.view.camera);
    this.telemetry = new Telemetry();
    this.enemies = [];
    this.boss = null;
    this.state = 'title';
    this.time = 0;
    this.gore = store.get('ember.gore', false);
    this.effects.gore = this.gore;
    this.combat = new Combat(this.scene, this.effects, {
      onKill: (e, w) => this.onKill(e, w),
      onHit: () => {},
      onPlayerHurt: (amt, src) => this.onPlayerHurt(amt, src),
      sound: (n) => this.audio.play(n),
    });
    this.ctx = {
      dt: 0, time: 0, player: this.player, enemies: this.enemies, world: this.worldApi(), effects: this.effects,
      combat: this.combat, telemetry: this.telemetry,
      hooks: {
        bossCallout: (b, text) => { this.hud.callout(text); this.audio.play('roar'); },
        bossArrived: (b) => this.onBossArrived(b),
        bossPhase: (b, i) => this.onBossPhase(b, i),
        shake: (a) => this.chase.shake(a),
      },
      spawnAdds: (group) => this.spawnGroup(group),
    };
    this.combat.setContext(this.ctx);
    this.stageResolve = null;
    this.lastDirector = null;
  }

  worldApi() {
    const valley = this.valley;
    this.wind = this.wind || new THREE.Vector3();
    return {
      collide: (p, r) => valley.collide(p, r),
      ground: (x, z) => valley.ground(x, z),
      normal: (x, z, out) => valley.normal(x, z, out),
      wind: this.wind,
      get seaLevel() { return 0; }, // the river; flying low is limited by the ground itself now
    };
  }

  // ------------------------------------------------------------------ world
  buildWorld(act, seed) {
    const env = ENVIRONMENTS[act];
    this.env = env;
    this.atmos.apply(env, this.view.q);
    this.islands = this.valley.build(env, seed, this.view.q); // landmarks: the castle and the lookout hills
    this.clouds.apply(env, this.view.q, this.valley, mulberry32(seed + 3));
    if (this.vclouds) this.vclouds.apply(env.vclouds, this.atmos);
    this.effects.setWeather(env.specials.includes('snow') ? 'snow' : null);
    // threshold above anything the (rolled-off) sky can reach: only fire, lava, explosions and glowing eyes bloom
    this.view.setBloom(act >= 4 ? 0.7 : 0.5, 1.25);
    this.view.setGrade(act);
    // wind: a steady breeze per act plus gusts (stormy acts blow harder)
    this.windBase = new THREE.Vector3(...(env.wind || [3, 0, 1.5]));
    this.effects.setWind(this.wind);
    this.clearEnemies();
    this.powerups.clear();
    this.effects.clear();
    this.combat.clear();
    this.audio.mood(act);
    this.lightningT = 4;
    // the menu/story flyby circles the castle: fly above everything on (and near) that circle
    const hero = this.islands.find((f) => f.hero) || { position: new THREE.Vector3(0, 0, -40), topY: 70 };
    this.cineCenter = hero.position.clone();
    let alt = hero.topY + 25;
    for (let a = 0; a < Math.PI * 2; a += 0.1) {
      for (const rr of [150, 190, 230]) alt = Math.max(alt, this.valley.ground(hero.position.x + Math.cos(a) * rr, hero.position.z + Math.sin(a) * rr) + 45);
    }
    this.cineAlt = alt;
  }

  clearEnemies() {
    if (this.powerups) this.powerups.clear();
    if (this.bossIntro) { this.bossIntro = null; this.hud.cinematic(false); }
    this.pendingTaunt = null;
    for (const e of this.enemies) { this.scene.remove(e.object); e.dispose(); }
    this.enemies.length = 0;
    this.boss = null;
    this.hud.setBoss(null);
  }

  respawn() {
    const a = Math.random() * Math.PI * 2;
    const pos = new THREE.Vector3(Math.cos(a) * 380, 0, Math.sin(a) * 380);
    pos.y = Math.max(110, this.valley.ground(pos.x, pos.z) + 90);
    this.player.reset(pos, Math.atan2(-pos.x, -pos.z));
    this.player.invuln = 2.5;
    this.respawning = false;
    this.dragon.root.visible = true;
    this.chase.first = true;
  }

  // ------------------------------------------------------------------ the run
  async startRun() {
    this.audio.start();
    this.run = R.newRun();
    this.respawning = false;
    this.quitting = false;
    this.hud.resetRun();
    this.choices = [];
    this.betrayal = null;
    this.betrayalP = null;
    this.seed = Math.floor(Math.random() * 1e9);
    if (this.pdata) this.pdata.startPlay({ startAct: this.startAct || 1, quality: this.view.qualityName, ai: this.ai.live ? 'ai' : 'offline' });
    this.screens.loading(this.ai.live ? 'The storyteller is writing your saga…' : 'Unrolling an old saga…');
    const last = store.get('ember.lastSaga', null);
    const sagaRes = await this.ai.saga({ gore: this.gore, exclude: last ? [last] : [] });
    const { saga, source } = sagaRes;
    if (!saga) { this.screens.hideAll(); this.onQuit('Could not load a saga. Check that the server is running, then try again.'); return; }
    this.saga = saga;
    this.sagaSource = source;
    this.sagaRag = sagaRes.rag || null;
    store.set('ember.lastSaga', saga.id);
    // dev/testing: ?act=N starts at act N with the first option taken at every earlier interlude
    const startAct = Math.min(R.TOTAL_ACTS, Math.max(1, Math.floor(this.startAct || 1)));
    if (startAct > 1) {
      this.run.act = startAct;
      for (const inter of saga.interludes) {
        if (inter.after >= startAct) continue;
        const o = inter.choice.options[0];
        this.choices.push({ after: inter.after, option: 0, favors: o.favors, slights: o.slights });
      }
    }
    const run = this.run;
    if (startAct > 4) {
      // starting after the feast: the betrayal has already happened, so decide it now (the traitor's dragon is absent)
      this.screens.loading('The feast hall falls silent…');
      this.betrayal = await this.ai.betrayal({ saga: this.saga, choices: this.choices, gore: this.gore });
      if (this.run !== run) return;
    }
    for (let act = startAct; act <= R.TOTAL_ACTS; act++) {
      const ok = await this.playAct(act);
      if (!ok || this.run !== run) break;
    }
    if (this.run === run && !run.finished) this.finish();
  }

  member(id) { return this.saga.circle.find((m) => m.id === id); }

  speakerLine(l) {
    if (!l.speaker || l.speaker === 'narrator') return { who: '', text: l.text };
    if (l.speaker === 'usurper') return { who: this.saga.usurper.name, text: l.text, color: this.saga.usurper.dragon.color };
    if (l.speaker === 'you' || l.speaker === 'player') return { who: 'You', text: l.text, color: '#7a1418' };
    const m = this.member(l.speaker);
    return m ? { who: m.name, text: l.text, color: m.dragon.color } : { who: l.speaker, text: l.text };
  }

  async playAct(act) {
    const run = this.run;
    this.buildWorld(act, this.seed + act * 101);
    this.respawn();
    this.state = 'story';
    this.audio.music('story');
    this.cineSnap = true; // new act, new world: the story camera starts fresh
    this.hud.show(false);
    this.input.showTouch(false);
    const lastActPlay = this.telemetry.summary(); // the director plans wave 1 from how you fought last act
    this.telemetry.reset();
    const speaker = R.speakerForAct(act);
    const betrayalP = act === 4 ? (this.betrayalP || this.ai.betrayal({ saga: this.saga, choices: this.choices, gore: this.gore })) : null;
    // The very first fight is a scouting flight: the director has not seen the player yet, so it only watches.
    let planP = act === 1
      ? Promise.resolve({
        source: 'rules', ms: 0,
        plan: {
          analysis: 'The director has not seen you fight yet. It sends a scouting flight to learn how you fly, and every wave after this is built against what it sees.',
          tactic: 'Scouting flight', taunt: 'Fly, little rider. Show me how you fight.',
          groups: [{ type: 'wyvern', count: 4, formation: 'vee', approach: 'front', behavior: 'aggressive' }],
        },
      })
      : Promise.resolve(betrayalP).then((b) => this.ai.plan({ act, wave: 1, kind: 'wave', telemetry: lastActPlay, speaker, sagaId: this.saga.id, traitor: (b || this.betrayal || {}).traitor || null }));

    const actInfo = this.saga.acts.find((a) => a.act === act) || { title: ENVIRONMENTS[act].name, island: '', intro: '' };
    if (act === 4) {
      this.screens.loading('The feast hall falls silent…');
      this.betrayal = await betrayalP;
      await this.screens.story({ title: `Act IV: ${actInfo.title}`, lines: this.betrayal.scene.lines.map((l) => this.speakerLine(l)) });
    } else {
      await this.screens.story({ title: `Act ${ROMAN[act]}: ${actInfo.title}`, lines: [{ who: '', text: actInfo.intro }] });
    }
    await this.screens.actCard(`Act ${ROMAN[act]}`, actInfo.title, actInfo.island || ENVIRONMENTS[act].name);

    this.actStart = this.time;
    run.actStart = this.time;
    if (act > store.get('ember.maxAct', 1)) store.set('ember.maxAct', act); // unlocks "Replay an act" up to here
    this.state = 'play';
    this.audio.music('battle');
    this.hud.show(true);
    this.input.showTouch(true);
    this.input.enabled = true;
    this.tutorial = act === 1 && !store.get('ember.tutorialDone', false) ? { step: 0, t: 0 } : null;
    this.hud.hint(''); // a tutorial left unfinished in act 1 must not follow the player into act 2
    this.barkT = 14;

    // two waves
    for (let w = 1; w <= R.WAVES_PER_ACT; w++) {
      this.hud.setAct(`Act ${ROMAN[act]} · ${actInfo.title}`, `Wave ${w} of ${R.WAVES_PER_ACT}`);
      const res = await planP;
      if (run.over) return false;
      this.lastDirector = res;
      this.nextPlanP = null;
      this.nextPlanArgs = w < R.WAVES_PER_ACT
        ? { act, wave: w + 1, kind: 'wave', speaker, sagaId: this.saga.id, traitor: this.betrayal && this.betrayal.traitor }
        : { act, kind: 'boss', speaker, sagaId: this.saga.id, traitor: this.betrayal && this.betrayal.traitor };
      this.taunt(res.plan.taunt, speaker);
      this.waveSize = this.spawnPlan(res.plan);
      const out = await this.stage('wave');
      if (out === 'gameover') return false;
      R.waveCleared(run);
      planP = this.nextPlanP || this.ai.plan({ ...this.nextPlanArgs, telemetry: this.telemetry.summary() });
    }

    // the boss
    this.hud.setAct(`Act ${ROMAN[act]} · ${actInfo.title}`, 'Boss');
    const bossRes = await planP;
    if (run.over) return false;
    this.lastDirector = bossRes;
    this.spawnBoss(act, bossRes.plan);
    const out = await this.stage('boss');
    if (out === 'gameover') return false;

    // act cleared
    this.state = 'story';
    this.audio.music('story');
    this.input.enabled = false;
    this.input.showTouch(false);
    this.hud.show(false);
    this.audio.silenceBeds();
    if (act === 1) { store.set('ember.tutorialDone', true); this.tutorial = null; this.hud.hint(''); }
    const seconds = this.time - this.actStart;
    const r = R.actCleared(run, seconds);
    this.audio.play('win');
    await this.screens.result({
      kicker: `Act ${ROMAN[act]} complete`, title: actInfo.title,
      rows: [
        ['Act cleared', `+${(R.ACT_CLEAR_BONUS * act).toLocaleString('en-US')}`],
        ['Never fell', r.flawless ? `+${R.FLAWLESS_BONUS.toLocaleString('en-US')}` : '—'],
        [`Speed (${Math.round(seconds)} s)`, `+${r.speed.toLocaleString('en-US')}`],
        ['Glory so far', run.score.toLocaleString('en-US'), 'total'],
      ],
    });
    if (r.next === 'victory') return true;

    // interlude with a choice after acts 1-3
    const inter = this.saga.interludes.find((i) => i.after === act);
    if (inter) {
      const pick = await this.screens.story({
        title: 'Between battles', lines: inter.lines.map((l) => this.speakerLine(l)), choice: inter.choice,
      });
      if (pick >= 0) {
        const o = inter.choice.options[pick];
        this.choices.push({ after: act, option: pick, favors: o.favors, slights: o.slights });
        run.choices = this.choices;
      }
      // the betrayal is decided as soon as the last choice is made, while the player reads on
      if (act === 3) this.betrayalP = this.ai.betrayal({ saga: this.saga, choices: this.choices, gore: this.gore });
    }
    return true;
  }

  stage(kind) {
    this.stageKind = kind;
    if (this.run.over) return Promise.resolve('gameover'); // quit or fell while the director was still thinking
    return new Promise((resolve) => { this.stageResolve = resolve; });
  }

  endStage(result) {
    const r = this.stageResolve;
    this.stageResolve = null;
    if (r) r(result);
  }

  spawnPlan(plan) {
    const list = spawnWave(plan, { act: this.run.act, player: this.player, world: this.ctx.world, scene: this.scene, islands: this.islands, colors: this.houseColors(), rand: Math.random });
    this.enemies.push(...list);
    return list.length;
  }

  spawnGroup(group) {
    this.spawnPlan({ groups: [group] });
  }

  houseColors() {
    const h = this.saga.houses.find((x) => x.id === this.saga.usurper.house || x.name === this.saga.usurper.house) || this.saga.houses[0];
    return h ? h.colors : ['#6b1e22', '#c9a24a'];
  }

  spawnBoss(act, plan) {
    let name, title, color;
    if (act === 4 && this.betrayal) {
      const m = this.member(this.betrayal.traitor);
      name = this.betrayal.bossName || (m && m.name) || 'The Traitor';
      title = this.betrayal.bossTitle || '';
      color = m ? m.dragon.color : '#3a3a6a';
    } else if (act === 5) {
      name = this.saga.usurper.name; title = this.saga.usurper.title; color = this.saga.usurper.dragon.color;
    } else {
      const a = this.saga.acts.find((x) => x.act === act);
      name = (a && a.bossName) || 'The Warlord'; title = (a && a.bossTitle) || ''; color = null;
    }
    const boss = new Boss({ act, plan, name, title, color });
    boss.flame = new FlameStream(this.scene, { length: 95, radius: 11, light: false });
    // the entrance: it appears far off, high over the mountains ahead, and flies in to meet you
    const f = new THREE.Vector3(this.player.forward.x, 0, this.player.forward.z).normalize();
    const from = this.player.pos.clone().addScaledVector(f, 950);
    from.y = Math.max(this.player.pos.y + 240, this.valley.ground(from.x, from.z) + 160);
    boss.place(from, f.clone().negate());
    const p = this.player;
    boss.beginEntrance((out) => out.copy(p.pos).addScaledVector(p.forward, 120).setY(p.pos.y + 22), 4.4);
    this.bossIntro = { t: 0, dur: 4.6, boss };
    this.scene.add(boss.object);
    this.enemies.push(boss);
    this.boss = boss;
    this.hud.setBoss(boss);
    this.hud.cinematic(true, name, title);
    this.audio.play('roar');
    this.audio.music('boss');
    this.pendingTaunt = { text: plan.taunt, speaker: R.speakerForAct(act), name };
  }

  taunt(text, speaker, nameOverride) {
    if (!text) return;
    // models sometimes write "Name: line"; the HUD already shows who is speaking
    text = String(text).replace(/^\s*([^:."!?]{2,60}):\s+/, (m, who) => (who.trim().split(/\s+/).length <= 6 ? '' : m)).replace(/^["“]|["”]$/g, '');
    let who = this.saga.usurper.name, color = this.saga.usurper.dragon.color;
    if (speaker === 'traitor' && this.betrayal) {
      const m = this.member(this.betrayal.traitor);
      if (m) { who = m.name; color = m.dragon.color; }
    }
    this.hud.say({ who: nameOverride || who, text, color, kind: 'taunt' });
  }

  onBossPhase(boss, i) {
    const taunts = boss.act === 4 && this.betrayal ? this.betrayal.taunts : null;
    const line = taunts && taunts[i - 1];
    if (line) this.taunt(line, R.speakerForAct(boss.act), boss.name);
    this.hud.callout(i === 2 ? `${boss.name} is desperate!` : `${boss.name} grows furious!`);
    this.chase.shake(0.4);
  }

  // ------------------------------------------------------------------ events
  onKill(e, weapon) {
    const points = R.addKill(this.run, e.kind);
    this.hud.popPoints(points, this.run.combo.mult);
    this.audio.play(e.kind === 'boss' ? 'roar' : 'kill');
    if (e.kind === 'boss') { this.hud.callout(`${e.name} falls!`, 2600); this.chase.shake(1); }
    // rewards: fallen enemies sometimes drop a power-up where they died (never below the treetops)
    const drop = R.rollDrop(e.kind, this.run);
    if (drop && e.kind === 'boss') { this.onPowerUp(drop); return; } // the act ends moments later: claim the spoils at once
    if (drop && e.pos) {
      const at = e.pos.clone();
      at.y = Math.max(at.y, this.valley.ground(at.x, at.z) + 20);
      this.powerups.spawn(drop, at);
    }
  }

  /** Wingtip vapour in fast dives and boosts; dust or spray thrown up when skimming the ground or the river. */
  flightFx(dt, p) {
    if (!p.alive) return;
    this.fxT = (this.fxT || 0) - dt;
    if (this.fxT > 0) return;
    this.fxT = 1 / 30;
    const fx = this.effects;
    if (p.speed > 58) {
      const k = Math.min(1, (p.speed - 58) / 30);
      const step = p.speed / 30; // distance flown since the last puff: fill it so the trail reads as one streak
      for (const side of [-1, 1]) {
        for (let j = 0; j < 3; j++) {
          const tip = new THREE.Vector3().copy(p.pos).addScaledVector(p.right, side * 9.5).addScaledVector(p.forward, -2 - (j / 3) * step);
          fx.smoke.emit(1, { pos: tip, dir: p.forward.clone().negate(), spread: 0.03, speed: [1, 3], life: [0.45, 0.7], size: [1.2, 3.4], c0: [0.92, 0.94, 0.97], c1: [0.92, 0.94, 0.97], a0: 0.22 * k, a1: 0, drag: 2, grav: 0 });
        }
      }
    }
    const g = this.valley.ground(p.pos.x, p.pos.z);
    const alt = p.pos.y - Math.max(g, 0);
    if (alt < 22 && p.speed > 30) {
      const k = 1 - alt / 22;
      const below = new THREE.Vector3(p.pos.x, Math.max(g, 0) + 0.5, p.pos.z).addScaledVector(p.forward, -6);
      const water = g < 0.5;
      fx.smoke.emit(Math.ceil(2 * k), {
        pos: below, dir: new THREE.Vector3(0, 1, 0), spread: 1.2, speed: [4, 12], life: [0.8, 1.6], size: [3, 10 * k + 3],
        c0: water ? [0.75, 0.8, 0.85] : [0.3, 0.26, 0.2], c1: water ? [0.85, 0.88, 0.9] : [0.36, 0.33, 0.28],
        a0: (water ? 0.35 : 0.4) * k, a1: 0, drag: 1.6, grav: water ? 4 : -1,
      });
    }
  }

  onBossArrived(boss) {
    this.bossIntro = null;
    this.hud.cinematic(false);
    this.audio.play('roar');
    this.chase.shake(0.7);
    if (this.pendingTaunt) {
      const t = this.pendingTaunt;
      this.pendingTaunt = null;
      this.taunt(t.text, t.speaker, t.name);
    }
  }

  onPowerUp(type) {
    const pts = R.collectPowerUp(this.run, this.player, type);
    const msg = { heal: 'Healing ember: +40 health', flame: 'Dragonfire: endless flame for 8 s', shield: 'Wardstone: untouchable for 8 s', life: 'Phoenix feather: +1 life' }[type];
    this.hud.callout(msg, 1800);
    this.hud.popPoints(pts, 1);
    this.audio.play('win');
  }

  onPlayerHurt(amount, source) {
    this.telemetry.hurt(source, amount);
    this.run.stats.damageTaken += amount;
    this.hud.hurt(amount);
    this.chase.shake(Math.min(0.6, amount / 30));
    this.audio.play('hurt');
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    this.time += dt;
    this.ctx.dt = dt;
    this.ctx.time = this.time;
    const inp = this.input.update();
    if (this.state === 'play') {
      if (inp.pause) { this.pause(true); return; }
      this.updatePlay(dt, inp);
    } else if (this.state === 'title' || this.state === 'story') {
      this.updateCinematic(dt);
    }
    // the world always lives
    // the player's breath: a flame stream from the mouth along the aim
    const p = this.player;
    this.dragon.mouthWorld(this.mouth);
    this.flame.update(dt, this.state === 'play' && p.alive && p.breathing, this.mouth, p.forward);
    this.effects.update(dt, this.view.camera);
    if (this.env && this.env.specials.includes('embers')) this.effects.ambientEmbers(this.player.pos);
    if (this.env && this.env.specials.includes('lightning')) {
      this.lightningT -= dt;
      if (this.lightningT <= 0) { this.atmos.lightning(1); this.audio.play('thunder'); this.lightningT = 6 + Math.random() * 9; }
    }
    if (this.windBase) {
      const gust = 0.6 + 0.4 * Math.sin(this.time * 0.37) + 0.25 * Math.sin(this.time * 1.31 + 1.7);
      this.wind.copy(this.windBase).multiplyScalar(gust);
    }
    this.atmos.update(dt, this.view.camera.position);
    this.clouds.update(dt, this.time, this.view.camera.position);
    if (this.vclouds) this.vclouds.update(dt, this.view.camera);
    this.valley.update(dt, this.time, this.view.camera);
  }

  updateCinematic(dt) {
    // the dragon glides around the hero island while menus and story are up
    const t = this.time * 0.1;
    const r = 190;
    const alt = this.cineAlt || 70;
    const c = this.cineCenter || new THREE.Vector3(0, 0, -40);
    const pos = new THREE.Vector3(c.x + Math.cos(t) * r, alt + Math.sin(t * 2) * 8, c.z + Math.sin(t) * r);
    const ahead = new THREE.Vector3(c.x + Math.cos(t + 0.05) * r, alt, c.z + Math.sin(t + 0.05) * r);
    this.player.pos.copy(pos);
    this.player.yaw = Math.atan2(ahead.x - pos.x, ahead.z - pos.z);
    this.player.pitch = 0;
    this.player.bank = 0.35;
    this.player.updateBasis();
    this.player.applyToModel();
    this.dragon.glide = 0.5;
    this.dragon.turn = -0.3;
    this.dragon.jaw = 0;
    this.dragon.update(dt);
    const cam = this.view.camera;
    const ct = this.time * 0.05;
    const want = new THREE.Vector3().copy(pos).add(new THREE.Vector3(Math.cos(ct) * 40, 14, Math.sin(ct) * 40));
    // never let the menu camera pass through an island: climb over it instead
    for (let k = 0; k < 8 && this.valley.collide(want, 8).hit; k++) want.y += 12;
    // first cinematic frame (page load, or coming back from play): snap, don't glide in from inside an island
    if (this.cineSnap !== false) { cam.position.copy(want); this.cineSnap = false; }
    cam.position.lerp(want, 1 - Math.exp(-2 * dt));
    cam.up.set(0, 1, 0);
    cam.lookAt(pos);
    this.chase.first = true;
  }

  updatePlay(dt, inp) {
    const p = this.player;
    const run = this.run;
    if (this.bossIntro) {
      // the boss is flying in: hands off the controls (level flight, no fire) while the camera watches it come
      const bi = this.bossIntro;
      bi.t += dt;
      inp = { ...inp, steerX: 0, steerY: -p.pitch * 1.5, fire: false, fireball: false, dodge: 0, boost: false };
      p.invuln = Math.max(p.invuln, 0.5);
      if (bi.t > bi.dur + 2 || !bi.boss.alive) this.onBossArrived(bi.boss); // safety: never get stuck in the intro
    }
    const ev = p.update(dt, inp, this.ctx.world);
    if (ev.dodged) { this.telemetry.dodge(); this.audio.play('whoosh'); }
    if (ev.hitIsland) { const d = p.damage(ev.hitIsland); if (d) this.onPlayerHurt(d, 'collision'); }
    if (ev.impact) { this.effects.impact(ev.impact.pos, ev.impact.normal, ev.impact.strength); this.chase.shake(Math.min(0.8, ev.impact.strength / 40)); this.audio.play('bite'); }
    this.flightFx(dt, p);
    if (ev.crash) { this.effects.impact(ev.crash, new THREE.Vector3(0, 1, 0), 60); this.effects.explosion(ev.crash, 0.8); this.chase.shake(0.9); this.audio.play('explode'); }
    this.combat.update(dt, this.time, inp);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const remove = e.update(this.ctx);
      if (remove) { this.scene.remove(e.object); e.dispose(); this.enemies.splice(i, 1); }
    }
    for (const pu of this.powerups.update(dt, p.alive ? p.pos : null)) this.onPowerUp(pu.type);
    R.tickCombo(run, dt);

    // telemetry
    let nearest = Infinity, altSum = 0, n = 0;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      nearest = Math.min(nearest, e.pos.distanceTo(p.pos));
      altSum += p.pos.y - e.pos.y; n++;
    }
    this.telemetry.sample(dt, { boosting: p.boosting, nearestEnemyDist: nearest, altitudeVsEnemies: n ? altSum / n : NaN, yawVel: p.yawVel });

    // ask the director for the next plan while this wave is still being fought
    const alive = this.enemies.filter((e) => e.alive).length;
    if (this.stageKind === 'wave' && !this.nextPlanP && this.nextPlanArgs && alive <= Math.ceil(this.waveSize * 0.5)) {
      this.nextPlanP = this.ai.plan({ ...this.nextPlanArgs, telemetry: this.telemetry.summary() });
    }

    // falling and respawning
    if (!p.alive) {
      this.dragon.root.visible = p.falling < 2.6;
      if (p.falling > 2.4 && !this.respawning) {
        this.respawning = true;
        this.telemetry.died();
        const outcome = R.loseLife(run);
        if (outcome === 'gameover') {
          run.over = true;
          if (this.stageResolve) this.endStage('gameover');
          else this.finish(); // between waves (director still thinking): no stage to end, so end the run now
        }
        else {
          this.hud.callout(`Your dragon falls! ${run.lives} ${run.lives === 1 ? 'life' : 'lives'} left`, 2200);
          setTimeout(() => { if (this.run === run && !run.over) this.respawn(); }, 900);
        }
      }
    }

    // stage complete?
    if (this.stageResolve) {
      if (this.stageKind === 'wave' && this.enemies.every((e) => !e.alive)) this.endStage('clear');
      if (this.stageKind === 'boss' && this.boss && !this.boss.alive && this.boss.dying > 2.5) this.endStage('clear');
    }

    // ally radio chatter
    this.barkT -= dt;
    if (this.barkT <= 0) { this.bark(); this.barkT = 20 + Math.random() * 18; }
    if (this.tutorial) this.updateTutorial(dt, inp);

    this.audio.update(p.speed, p.breathing, p.boosting);
    if (this.bossIntro) {
      const bi = this.bossIntro;
      const w = Math.min(1, bi.t / 0.8) * Math.min(1, Math.max(0, (bi.dur - bi.t) / 0.6) + 0.15);
      this.chase.update(dt, p, bi.boss.pos, w);
    } else this.chase.update(dt, p);
    this.hbT = (this.hbT || 0) - dt;
    if (this.pdata && this.hbT <= 0) { this.hbT = 15; this.pdata.save(this.progress()); }
    this.hud.update(dt, { run, player: p, boss: this.boss, camera: this.view.camera, enemies: this.enemies, target: this.combat.target, warn: p.warn, actTime: this.time - this.actStart });
  }

  bark() {
    const traitor = this.betrayal && this.betrayal.traitor;
    const allies = this.saga.circle.filter((m) => m.id !== traitor && m.barks && m.barks.length);
    if (!allies.length) return;
    const m = allies[Math.floor(Math.random() * allies.length)];
    this.hud.say({ who: m.name, text: m.barks[Math.floor(Math.random() * m.barks.length)], color: m.dragon.color, kind: 'ally' });
  }

  updateTutorial(dt, inp) {
    const t = this.tutorial;
    const touch = this.input.isTouch;
    const steps = [
      { text: touch ? 'Drag on the left side of the screen to steer.' : 'Point the mouse where you want to fly (or use W A S D).', done: () => Math.abs(inp.steerX) > 0.3 || Math.abs(inp.steerY) > 0.3 },
      { text: touch ? 'Hold FIRE to breathe fire.' : 'Hold the left mouse button to breathe fire.', done: () => inp.fire },
      { text: touch ? 'Tap BLAST to hurl a fireball at the bracketed target.' : 'Right click (or F) to hurl a fireball at the bracketed target.', done: () => inp.fireball },
      { text: touch ? 'Tap ROLL to dodge. You cannot be hurt mid-roll.' : 'Press Space to barrel-roll. You cannot be hurt mid-roll.', done: () => inp.dodge },
      { text: touch ? 'Hold BOOST to fly faster.' : 'Hold Shift to boost.', done: () => inp.boost },
    ];
    const s = steps[t.step];
    if (!s) { this.hud.hint(''); this.tutorial = null; store.set('ember.tutorialDone', true); return; }
    this.hud.hint(s.text);
    t.t += dt;
    if (s.done() && t.t > 0.8) { t.step += 1; t.t = 0; this.audio.play('ui'); }
  }

  pause(on) {
    if (on) {
      if (this.state !== 'play') return;
      this.state = 'paused';
      this.audio.duck(true);
      this.input.enabled = false;
      this.audio.silenceBeds();
      this.screens.show('pause');
    } else if (this.state === 'paused') {
      this.state = 'play';
      this.audio.duck(false);
      this.input.enabled = true;
      this.input.clearEdges(); // an Esc pressed while paused must not pause again on the first frame
      this.screens.hideAll();
    }
  }

  quit() {
    this.run.over = true;
    this.quitting = true;
    if (this.stageResolve) this.endStage('gameover');
    else this.finish(); // between waves (director still thinking): leave now, the act loop stops on its next check
  }

  /** A short pop-up after a run (or when someone leaves): rating plus one line. */
  askFeedback() {
    if (this.pdata && this.pdata.signedIn) this.screens.dialog('feedback');
  }

  progress() {
    const r = this.run;
    return { maxAct: r.act, score: r.score, won: r.won, deaths: r.stats.deaths, kills: r.stats.kills };
  }

  finish() {
    if (this.run) this.run.finished = true;
    this.cineSnap = true; // back to the menu flyby: snap the camera, never glide through a mountain
    this.audio.music('story');
    this.state = 'title';
    this.input.enabled = false;
    this.input.showTouch(false);
    this.hud.show(false);
    this.audio.silenceBeds();
    this.clearEnemies();
    if (this.quitting) {
      this.quitting = false;
      if (this.pdata && this.run) this.pdata.endPlay({ maxAct: this.run.act, score: this.run.score, won: false, deaths: this.run.stats.deaths, kills: this.run.stats.kills });
      this.onQuit();
      setTimeout(() => { if (this.state === 'title') this.askFeedback(); }, 600);
      return;
    }
    const run = this.run;
    const won = run.won;
    if (this.pdata) this.pdata.endPlay({ maxAct: run.act, score: run.score, won, deaths: run.stats.deaths, kills: run.stats.kills });
    const prev = store.get('ember.high', 0);
    if (run.score > prev) store.set('ember.high', run.score);
    this.audio.play(won ? 'win' : 'lose');
    const ep = this.saga.epilogues || {};
    setTimeout(() => { if (this.state === 'title') this.askFeedback(); }, 1800);
    this.screens.end({
      won,
      title: won ? `${this.saga.usurper.name} has fallen` : `The war is lost on the ${['', 'first', 'second', 'third', 'fourth', 'fifth'][run.act]} battlefield`,
      epilogue: won ? ep.win : ep.lose,
      score: run.score,
      rank: R.rankFor(run.score, won),
      high: run.score > prev ? 'A new record of glory!' : `Highest glory: ${Math.max(prev, run.score).toLocaleString('en-US')}`,
      stats: [
        ['Acts cleared', `${won ? 5 : run.act - 1} of 5`],
        ['Beasts slain', run.stats.kills],
        ['Bosses felled', run.stats.bosses],
        ['Times you fell', run.stats.deaths],
        ['Best combo', `x${run.stats.bestCombo}`],
        ['Traitor', this.betrayal ? (this.member(this.betrayal.traitor) || {}).name || '—' : 'not yet revealed'],
      ],
    });
  }
}
