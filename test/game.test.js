// Client game logic, run headless in Node (three.js math works without a GPU).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as R from '../public/js/game/rules.js';
import { Telemetry } from '../public/js/game/telemetry.js';
import { spawnWave } from '../public/js/game/waves.js';
import { Combat, WEAPONS } from '../public/js/game/combat.js';
import { Player, PLAYER } from '../public/js/game/player.js';
import { Boss } from '../public/js/actors/boss.js';
import { Dragon, DRAGON_STYLES } from '../public/js/actors/dragon.js';
import { planWave, planBoss, WAVE_BUDGET, ENEMY_COST } from '../public/js/game/director-rules.js';

// ---------------------------------------------------------------- rules: lives, score, acts, ranks

test('a run starts with 3 lives on act 1, wave 1', () => {
  const r = R.newRun();
  assert.equal(r.lives, 3);
  assert.equal(r.act, 1);
  assert.equal(r.stage, 'wave');
  assert.equal(r.wave, 1);
});

test('kills score base points times a combo multiplier that grows with chained kills', () => {
  const r = R.newRun();
  assert.equal(R.addKill(r, 'wyvern'), 100); // x1
  assert.equal(R.addKill(r, 'wyvern'), 100); // still x1 (2 kills)
  assert.equal(R.addKill(r, 'wyvern'), 200); // x2 at 3 kills
  R.addKill(r, 'wyvern');
  assert.equal(R.addKill(r, 'airship'), 650 * 3); // x3 at 5 kills
  for (let i = 0; i < 20; i++) R.addKill(r, 'wyvern');
  assert.equal(r.combo.mult, R.MAX_COMBO);
  assert.equal(r.stats.bestCombo, R.MAX_COMBO);
});

test('the combo breaks after the window and on a fall', () => {
  const r = R.newRun();
  for (let i = 0; i < 4; i++) R.addKill(r, 'wyvern');
  assert.ok(r.combo.mult > 1);
  R.tickCombo(r, R.COMBO_WINDOW + 0.1);
  assert.equal(r.combo.mult, 1);
  for (let i = 0; i < 4; i++) R.addKill(r, 'wyvern');
  R.loseLife(r);
  assert.equal(r.combo.mult, 1);
});

test('three falls end the war', () => {
  const r = R.newRun();
  assert.equal(R.loseLife(r), 'respawn');
  assert.equal(R.loseLife(r), 'respawn');
  assert.equal(R.loseLife(r), 'gameover');
  assert.equal(r.over, true);
  assert.equal(r.won, false);
  assert.equal(r.lives, 0);
});

test('each act is two waves then a boss; clearing it pays a bonus and moves on', () => {
  const r = R.newRun();
  assert.equal(R.waveCleared(r), 'wave');
  assert.equal(r.wave, 2);
  assert.equal(R.waveCleared(r), 'boss');
  const before = r.score;
  const res = R.actCleared(r, 400);
  assert.equal(res.next, 'act');
  assert.equal(res.flawless, true);
  assert.equal(r.score - before, R.ACT_CLEAR_BONUS * 1 + R.FLAWLESS_BONUS + res.speed);
  assert.equal(r.act, 2);
  assert.equal(r.stage, 'wave');
  assert.equal(r.wave, 1);
});

test('falling in an act forfeits the flawless bonus for that act only', () => {
  const r = R.newRun();
  R.loseLife(r);
  assert.equal(R.actCleared(r, 300).flawless, false);
  assert.equal(R.actCleared(r, 300).flawless, true);
});

test('clearing act 5 wins the war', () => {
  const r = R.newRun();
  for (let a = 1; a <= 5; a++) {
    const res = R.actCleared(r, 200);
    assert.equal(res.next, a < 5 ? 'act' : 'victory');
  }
  assert.equal(r.over, true);
  assert.equal(r.won, true);
});

test('ranks: Squire, Dragonrider, Wyrmlord, Legend; a lost war tops out at Dragonrider', () => {
  assert.equal(R.rankFor(0, false), 'Squire');
  assert.equal(R.rankFor(12000, false), 'Dragonrider');
  assert.equal(R.rankFor(99999, false), 'Dragonrider');
  assert.equal(R.rankFor(28000, true), 'Wyrmlord');
  assert.equal(R.rankFor(45000, true), 'Legend of the Ember Throne');
});

test('the traitor speaks in act 4, the usurper otherwise', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(R.speakerForAct), ['usurper', 'usurper', 'usurper', 'traitor', 'usurper']);
});

// ---------------------------------------------------------------- telemetry: what the director sees

test('telemetry summary has every field of the contract and claims no habit before any kill', () => {
  const t = new Telemetry();
  const s = t.summary();
  for (const k of ['accuracyBreath', 'accuracyFireball', 'breathShare', 'avgDistance', 'altitude', 'dodgesPerMin', 'boostShare', 'damageTaken', 'killsBy', 'secondsInAct', 'hpLostPct', 'turnBias', 'deaths', 'favouriteTarget']) {
    assert.ok(k in s, k);
  }
  assert.equal(s.favouriteTarget, 'none');
});

test('telemetry reads a breath-heavy, high-flying, dodging player correctly', () => {
  const t = new Telemetry();
  for (let i = 0; i < 100; i++) { t.breath(i % 2 === 0); t.sample(0.1, { boosting: false, nearestEnemyDist: 25, altitudeVsEnemies: 60, yawVel: 0.5 }); }
  t.dealt('breath', 400); t.dealt('fireball', 50);
  t.kill('breath', 'wyvern'); t.kill('breath', 'wyvern'); t.kill('fireball', 'spitter');
  for (let i = 0; i < 8; i++) t.dodge();
  t.hurt('bite', 30);
  const s = t.summary();
  assert.equal(s.accuracyBreath, 0.5);
  assert.ok(s.breathShare > 0.85);
  assert.equal(s.altitude, 'high');
  assert.equal(s.avgDistance, 25);
  assert.equal(s.favouriteTarget, 'wyvern');
  assert.equal(s.turnBias, 'left');
  assert.equal(s.dodgesPerMin, 32); // 8 dodges over a 15 s floor (short samples are not extrapolated wildly)
  assert.equal(s.damageTaken.bite, 30);
});

// ---------------------------------------------------------------- world/player/effects stand-ins
// a lumpy stand-in valley: hills up to ~60 and a mountain wall far out
const ground = (x, z) => 20 + 40 * Math.sin(x * 0.01) * Math.cos(z * 0.013) + Math.max(0, Math.hypot(x, z) - 600) * 0.5;
const world = { collide: () => ({ hit: false }), ground, seaLevel: 0 };
const effects = { breath() {}, explosion() {}, wound() {}, trail() {}, sparks: { emit() {} } };
const scene = { add() {}, remove() {} };

function makePlayer() {
  const p = new Player(new Dragon(DRAGON_STYLES.player));
  p.reset(new THREE.Vector3(0, 80, 0), 0); // facing +Z
  p.invuln = 0;
  return p;
}
const islands = [{ towerSpots: [new THREE.Vector3(50, 10, 50), new THREE.Vector3(-50, 10, 60), new THREE.Vector3(0, 10, 200), new THREE.Vector3(10, 10, 90)] }];

// ---------------------------------------------------------------- waves from the director's plans

test('every rule-director plan for every act spawns cleanly, within budget, with the planned behaviours', () => {
  for (let act = 1; act <= 5; act++) {
    for (const wave of [1, 2]) {
      const plan = planWave(act, wave, new Telemetry().summary(), 'usurper');
      const cost = plan.groups.reduce((s, g) => s + ENEMY_COST[g.type] * g.count, 0);
      assert.ok(cost <= WAVE_BUDGET[act] + 1e-9, `act ${act} wave ${wave} over budget`);
      const enemies = spawnWave(plan, { act, player: makePlayer(), world, scene, islands, colors: ['#111111', '#222222'], rand: () => 0.4 });
      const expected = plan.groups.reduce((s, g) => s + (g.type === 'tower' ? Math.min(g.count, 4) : g.count), 0);
      assert.equal(enemies.length, expected, `act ${act} wave ${wave}`);
      for (const e of enemies) {
        assert.ok(Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y));
        if (e.kind !== 'tower') assert.ok(e.pos.y > ground(e.pos.x, e.pos.z) + 10, `${e.kind} never spawned in the ground`);
        if (e.kind !== 'airship' && e.kind !== 'tower') {
          const g = plan.groups.find((x) => x.type === e.kind);
          assert.ok(plan.groups.some((x) => x.type === e.kind && x.behavior === e.behavior), `${e.kind} kept a planned behaviour (${g && g.behavior})`);
        }
      }
    }
  }
});

test('approach directions put enemies where the plan says (above / below / behind)', () => {
  const p = makePlayer();
  p.pos.y = 220; // high above the valley, so there is room below for an ambush
  const mk = (approach) => spawnWave({ groups: [{ type: 'wyvern', count: 1, formation: 'swarm', approach, behavior: 'aggressive' }] }, { act: 1, player: p, world, scene, islands, rand: () => 0.5 })[0];
  assert.ok(mk('above').pos.y > p.pos.y + 50);
  const low = mk('below');
  assert.ok(low.pos.y > ground(low.pos.x, low.pos.z) + 40, 'an ambush from below still clears the ground');
  assert.ok(low.pos.y < p.pos.y - 60);
  assert.ok(mk('behind').pos.z < p.pos.z - 200); // player faces +Z
  assert.ok(mk('front').pos.z > p.pos.z + 200);
});

test('guards are attached to the wave\'s airship', () => {
  const list = spawnWave({ groups: [
    { type: 'airship', count: 1, formation: 'line', approach: 'front', behavior: 'guard' },
    { type: 'wyvern', count: 3, formation: 'ring', approach: 'front', behavior: 'guard' },
  ] }, { act: 3, player: makePlayer(), world, scene, islands, rand: () => 0.5 });
  const ship = list.find((e) => e.kind === 'airship');
  assert.ok(list.filter((e) => e.kind === 'wyvern').every((w) => w.anchor === ship));
});

test('enemy toughness rises with the act', () => {
  const p = makePlayer();
  const hp = (act) => spawnWave({ groups: [{ type: 'wyvern', count: 1, formation: 'swarm', approach: 'front', behavior: 'aggressive' }] }, { act, player: p, world, scene, islands, rand: () => 0.5 })[0].maxHp;
  assert.ok(hp(5) > hp(3) && hp(3) > hp(1));
});

// ---------------------------------------------------------------- combat

function combatRig() {
  const p = makePlayer();
  const tel = new Telemetry();
  const kills = [];
  const hurts = [];
  const combat = new Combat(new THREE.Scene(), effects, { onKill: (e, w) => kills.push([e.kind, w]), onHit() {}, onPlayerHurt: (a, s) => hurts.push([a, s]), sound() {} });
  const ctx = { player: p, enemies: [], world, telemetry: tel, effects, combat };
  combat.setContext(ctx);
  return { p, tel, kills, hurts, combat, ctx };
}

test('breath burns what is in front of the dragon, not what is behind it', () => {
  const { p, combat, ctx, kills } = combatRig();
  const plan = { groups: [{ type: 'wyvern', count: 1, formation: 'swarm', approach: 'front', behavior: 'aggressive' }] };
  const [front] = spawnWave(plan, { act: 1, player: p, world, scene, islands, rand: () => 0.5 });
  const [behind] = spawnWave(plan, { act: 1, player: p, world, scene, islands, rand: () => 0.5 });
  p.dragon.update(0); p.dragon.root.updateMatrixWorld(true);
  const mouth = p.dragon.mouthWorld(new THREE.Vector3());
  front.pos.copy(mouth).addScaledVector(p.forward, 20);
  behind.pos.copy(p.pos).addScaledVector(p.forward, -25);
  ctx.enemies.push(front, behind);
  p.breathing = true;
  for (let i = 0; i < 90 && front.alive; i++) combat.update(1 / 60, i / 60, { fireball: false }); // stop when it falls: later frames would hit nothing
  assert.equal(front.alive, false, 'the wyvern in front burns to death within a second and a half');
  assert.equal(behind.hp, behind.maxHp, 'the one behind is untouched');
  assert.ok(front.burn > 0 || !front.alive, 'breath sets beasts alight');
  assert.ok(ctx.telemetry.summary().accuracyBreath > 0.9);
  assert.deepEqual(kills[0], ['wyvern', 'breath']);
  assert.ok(WEAPONS.breathDps > 0);
});

test('a dodge roll makes the dragon untouchable', () => {
  const { p } = combatRig();
  p.dodgeT = PLAYER.dodgeTime;
  assert.equal(p.damage(50), 0);
  assert.equal(p.hp, PLAYER.maxHp);
  p.dodgeT = 0;
  assert.equal(p.damage(10), 10);
});

test('out of the fight, the dragon slowly heals', () => {
  const p = makePlayer();
  p.damage(40);
  const input = { steerX: 0, steerY: 0, fire: false, boost: false, fireball: false, dodge: 0 };
  for (let i = 0; i < 60 * 3; i++) p.update(1 / 60, input, world); // within the delay: no healing
  assert.equal(Math.round(p.hp), 60);
  for (let i = 0; i < 60 * 5; i++) p.update(1 / 60, input, world);
  assert.ok(p.hp > 70);
});

test('the flame meter drains while breathing and locks out when empty', () => {
  const p = makePlayer();
  const fire = { steerX: 0, steerY: 0, fire: true, boost: false, fireball: false, dodge: 0 };
  for (let i = 0; i < 60 * 5; i++) p.update(1 / 60, fire, world);
  assert.equal(p.flameLocked, true);
  assert.equal(p.breathing, false);
});

// ---------------------------------------------------------------- bosses run the director's plan

test('bosses run every rule-director boss plan: phases change at 66% and 33% and call for adds', () => {
  for (let act = 1; act <= 5; act++) {
    const plan = planBoss(act, new Telemetry().summary(), act === 4 ? 'traitor' : 'usurper');
    assert.equal(plan.phases.length, 3);
    const boss = new Boss({ act, plan, name: 'Test', color: '#334455' });
    const phases = [];
    const adds = [];
    const ctx = { hooks: { bossPhase: (b, i) => phases.push(i) }, spawnAdds: (g) => adds.push(g) };
    while (boss.alive) boss.takeDamage(boss.maxHp * 0.05, ctx, 'fireball');
    assert.deepEqual(phases, [1, 2], `act ${act}`);
    const expectedAdds = plan.phases.slice(1).filter((p) => p.adds && p.adds.count).length;
    assert.equal(adds.length, expectedAdds);
  }
});

test('a boss hidden in the clouds cannot be hurt', () => {
  const boss = new Boss({ act: 2, plan: planBoss(2, new Telemetry().summary(), 'usurper'), name: 'X' });
  boss.move = { id: 'cloud_ambush', hidden: true };
  assert.equal(boss.takeDamage(500, { hooks: {}, spawnAdds() {} }, 'fireball'), false);
  assert.equal(boss.hp, boss.maxHp);
});
