import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planWave, planBoss, readHabits, normalizeTelemetry, planCost, clampWavePlan, clampBossPlan,
  WAVE_BUDGET, ENEMY_TYPES, FORMATIONS, APPROACHES, BEHAVIORS, BOSS_MOVES, ADD_TYPES, BOSS_HP, TEXT_LIMITS, maxAdds,
} from '../public/js/game/director-rules.js';

function assertValidWave(plan, act) {
  assert.ok(plan, 'plan exists');
  assert.ok(plan.groups.length >= 1 && plan.groups.length <= 4, `1-4 groups, got ${plan.groups.length}`);
  for (const g of plan.groups) {
    assert.ok(ENEMY_TYPES.includes(g.type), g.type);
    assert.ok(FORMATIONS.includes(g.formation), g.formation);
    assert.ok(APPROACHES.includes(g.approach), g.approach);
    assert.ok(BEHAVIORS.includes(g.behavior), g.behavior);
    assert.ok(Number.isInteger(g.count) && g.count >= 1 && g.count <= 12, `count ${g.count}`);
    assert.deepEqual(Object.keys(g).sort(), ['approach', 'behavior', 'count', 'formation', 'type']);
  }
  assert.ok(planCost(plan.groups) <= WAVE_BUDGET[act] + 1e-9, `cost ${planCost(plan.groups)} > budget ${WAVE_BUDGET[act]}`);
  assert.ok(planCost(plan.groups) >= WAVE_BUDGET[act] * 0.5 - 1e-9, `cost ${planCost(plan.groups)} under half the budget`);
  assert.ok(plan.groups.filter((g) => g.type === 'tower').reduce((s, g) => s + g.count, 0) <= 3, 'towers <= 3');
  assert.ok(plan.analysis && plan.analysis.length <= TEXT_LIMITS.analysis);
  assert.ok(plan.taunt && plan.taunt.length <= TEXT_LIMITS.taunt);
  assert.ok(plan.tactic && plan.tactic.length <= TEXT_LIMITS.tactic);
  assert.ok(!/\{\w+\}/.test(plan.analysis + plan.taunt), 'no unfilled template slots');
}

function assertValidBoss(plan, act) {
  assert.ok(plan);
  assert.equal(plan.phases.length, 3);
  assert.deepEqual(plan.phases.map((p) => p.hpBelow), BOSS_HP);
  for (const p of plan.phases) {
    assert.ok(p.moves.length >= 2 && p.moves.length <= 4, `moves ${p.moves}`);
    assert.ok(p.moves.every((m) => BOSS_MOVES.includes(m)));
    assert.equal(new Set(p.moves).size, p.moves.length, 'no duplicate moves');
    assert.ok(p.aggression >= 0 && p.aggression <= 1);
    assert.ok(ADD_TYPES.includes(p.adds.type));
    assert.ok(Number.isInteger(p.adds.count) && p.adds.count >= 0 && p.adds.count <= maxAdds(act, p.adds.type));
  }
  assert.ok(plan.analysis && plan.analysis.length <= TEXT_LIMITS.analysis);
  assert.ok(plan.taunt && plan.taunt.length <= TEXT_LIMITS.taunt);
}

const base = { breathShare: 0.5, avgDistance: 40, altitude: 'level', dodgesPerMin: 2, boostShare: 0.1, hpLostPct: 0.3, secondsInAct: 120, turnBias: 'none', deaths: 0 };
const T = (over) => ({ ...base, ...over });

const CASES = [
  ['closeBreath', 'Acid Screen', T({ breathShare: 0.85, avgDistance: 18 })],
  ['longRange', 'Knife Fight', T({ breathShare: 0.15, avgDistance: 90 })],
  ['highFlyer', 'Cloud Sea Ambush', T({ altitude: 'high' })],
  ['lowFlyer', 'Hammer From Above', T({ altitude: 'low' })],
  ['dodger', 'Closing Ring', T({ dodgesPerMin: 11 })],
  ['booster', 'Gauntlet Run', T({ boostShare: 0.75 })],
  ['turner', 'Blind Side', T({ turnBias: 'left' })],
  ['biteVictim', 'More Teeth', T({ damageTaken: { bite: 80, bolt: 5, spit: 5, breath: 0, collision: 0 } })],
  ['boltVictim', 'Ballista Wall', T({ damageTaken: { bite: 5, bolt: 60, spit: 5, breath: 0, collision: 0 } })],
  ['spitVictim', 'Acid Rain', T({ damageTaken: { bite: 5, bolt: 5, spit: 50, breath: 0, collision: 0 } })],
  ['dominant', 'Iron Wing', T({ hpLostPct: 0.05 })],
  ['preyFixation', 'Bait and Switch', T({ favouriteTarget: 'wyvern' })],
  ['struggling', 'Measured Pressure', T({ hpLostPct: 0.8, deaths: 2 })],
  ['probe', 'Probing Strike', {}],
];

for (const [habit, tactic, telemetry] of CASES) {
  test(`counter "${habit}" triggers and produces a valid "${tactic}" wave in every act`, () => {
    assert.equal(readHabits(telemetry)[0].id, habit);
    for (let act = 1; act <= 5; act++) {
      for (const wave of [1, 2]) {
        const plan = planWave(act, wave, telemetry, 'usurper');
        assertValidWave(plan, act);
        assert.equal(plan.tactic, tactic);
      }
      assertValidBoss(planBoss(act, telemetry, 'usurper'), act);
    }
  });
}

test('counters actually counter: spitters kite a close burner, ambushes come from below a high flyer, flank on the blind side', () => {
  const burner = planWave(3, 1, CASES[0][2]);
  assert.ok(burner.groups.some((g) => g.type === 'spitter' && g.behavior === 'kite'));
  assert.match(burner.analysis, /85%|18m/);
  const high = planWave(3, 1, T({ altitude: 'high' }));
  assert.ok(high.groups.some((g) => g.approach === 'clouds' || g.approach === 'below'));
  const left = planWave(3, 1, T({ turnBias: 'left' }));
  assert.ok(left.groups.some((g) => g.approach === 'right'));
  assert.ok(!left.groups.some((g) => g.approach === 'left'));
  const low = planWave(3, 1, T({ altitude: 'low' }));
  assert.ok(low.groups.every((g) => g.approach === 'above' || g.behavior === 'flank'));
  const dodge = planWave(3, 1, T({ dodgesPerMin: 11 }));
  assert.ok(dodge.groups.some((g) => g.formation === 'ring' || g.formation === 'scatter'));
  const dodgeBoss = planBoss(3, T({ dodgesPerMin: 11 }));
  assert.ok(dodgeBoss.phases[0].moves.includes('breath_sweep'));
  const highBoss = planBoss(3, T({ altitude: 'high' }));
  assert.ok(highBoss.phases[0].moves.includes('cloud_ambush'));
});

test('struggling players get a lighter wave than a comfortable one in the same act', () => {
  const hurt = planWave(4, 2, T({ altitude: 'high', hpLostPct: 0.9, deaths: 1 }));
  const fine = planWave(4, 2, T({ altitude: 'high' }));
  assert.ok(planCost(hurt.groups) < planCost(fine.groups));
  assert.match(hurt.analysis, /lighter|Losses/i);
});

test('traitor and usurper speak differently; text varies but is deterministic for the same input', () => {
  const t = T({ altitude: 'high' });
  assert.notEqual(planWave(4, 1, t, 'traitor').taunt, planWave(4, 1, t, 'usurper').taunt);
  assert.deepEqual(planWave(2, 1, t), planWave(2, 1, t));
  const analyses = new Set();
  const taunts = new Set();
  for (let s = 0; s < 400; s += 10) {
    const p = planWave(2, 1, { ...t, secondsInAct: s });
    analyses.add(p.analysis);
    taunts.add(p.taunt);
  }
  assert.ok(analyses.size >= 3, `analysis variants: ${analyses.size}`);
  assert.ok(taunts.size >= 3, `taunt variants: ${taunts.size}`);
});

test('fuzz: every plan for random telemetry, act, wave and speaker is valid and within budget', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pickOne = (a) => a[Math.floor(rnd() * a.length)];
  for (let i = 0; i < 600; i++) {
    const t = {
      accuracyBreath: rnd(), accuracyFireball: rnd(), breathShare: rnd(), avgDistance: rnd() * 120,
      altitude: pickOne(['high', 'low', 'level', 'sideways', undefined]), dodgesPerMin: rnd() * 15, boostShare: rnd(),
      damageTaken: { bite: rnd() * 60, bolt: rnd() * 60, spit: rnd() * 60, breath: rnd() * 20, collision: rnd() * 20 },
      killsBy: { breath: Math.floor(rnd() * 20), fireball: Math.floor(rnd() * 20) }, secondsInAct: rnd() * 400,
      hpLostPct: rnd(), turnBias: pickOne(['left', 'right', 'none', 'up']), deaths: Math.floor(rnd() * 3),
      favouriteTarget: pickOne([...ENEMY_TYPES, '', 'dragon']),
    };
    const act = 1 + (i % 5);
    const speaker = i % 2 ? 'traitor' : 'usurper';
    assertValidWave(planWave(act, 1 + (i % 2), t, speaker), act);
    assertValidBoss(planBoss(act, t, speaker), act);
  }
});

test('normalizeTelemetry survives garbage', () => {
  for (const junk of [null, undefined, 42, 'x', [], { breathShare: 'lots', altitude: '<script>', damageTaken: 'x', deaths: -4, avgDistance: 1e9 }]) {
    const t = normalizeTelemetry(junk);
    assert.equal(t.altitude === 'level' || t.altitude === 'high' || t.altitude === 'low', true);
    assert.ok(t.breathShare >= 0 && t.breathShare <= 1);
    assert.ok(t.deaths >= 0 && t.avgDistance <= 1000);
    assertValidWave(planWave(3, 1, junk), 3);
  }
  assert.equal(normalizeTelemetry({ favouriteTarget: 'dragon' }).favouriteTarget, '');
});

test('clampWavePlan: strips unknown vocabulary, caps groups/counts/towers, trims to budget, tops up timid waves', () => {
  const p = clampWavePlan({
    analysis: 'x'.repeat(500), tactic: 'T', taunt: 'Line\u0000with\ncontrol',
    groups: [
      { type: 'tower', count: 5, formation: 'line', approach: 'front', behavior: 'guard' },
      { type: 'dragon', count: 3 },
      { type: 'airship', count: 4, formation: 'blob', approach: 'sideways', behavior: 'sleep' },
      { type: 'wyvern', count: 40, formation: 'vee', approach: 'clouds', behavior: 'flank' },
      { type: 'spitter', count: 0 },
      { type: 'elite', count: 2 },
      { type: 'wyvern', count: 2 },
    ],
  }, 5);
  assertValidWave(p, 5);
  assert.equal(p.groups[0].count, 3, 'towers capped at 3');
  assert.equal(p.groups[1].formation, 'line', 'invalid formation -> default');
  assert.equal(p.groups[1].approach, 'front');
  assert.ok(p.analysis.length <= TEXT_LIMITS.analysis);
  assert.equal(p.taunt, 'Line with control');
  // trimmed from the back until within budget (16): elites and wyverns dropped, airships 4 -> 1: 3 towers (9) + 1 airship (5)
  assert.equal(planCost(p.groups), 14);
  assert.deepEqual(p.groups.map((g) => `${g.type}:${g.count}`), ['tower:3', 'airship:1']);

  const timid = clampWavePlan({ analysis: 'a', tactic: 't', taunt: 'b', groups: [{ type: 'wyvern', count: 1, formation: 'vee', approach: 'front', behavior: 'aggressive' }] }, 5);
  assert.ok(planCost(timid.groups) >= 8);
  assert.equal(clampWavePlan({ groups: [{ type: 'dragon', count: 3 }] }, 1), null);
  assert.equal(clampWavePlan(null, 1), null);
  assert.equal(clampWavePlan({ groups: 'many' }, 1), null);
});

test('clampBossPlan: exactly 3 phases at fixed thresholds, 2-4 known moves, clamped adds', () => {
  const p = clampBossPlan({
    analysis: 'A', taunt: 'B',
    phases: [
      { hpBelow: 0.9, moves: ['breath_sweep', 'moonbeam', 'breath_sweep'], aggression: 7, adds: { type: 'airship', count: 9 } },
      { hpBelow: 0.1, moves: ['dive_charge', 'tail_lash', 'wing_gust', 'enrage', 'summon_adds'], aggression: -1, adds: { type: 'elite', count: 99 } },
    ],
  }, 1);
  assertValidBoss(p, 1);
  assert.deepEqual(p.phases[0].moves, ['breath_sweep', 'dive_charge'], 'unknown and duplicate moves removed, topped up');
  assert.equal(p.phases[0].aggression, 1);
  assert.equal(p.phases[0].adds.type, 'wyvern');
  assert.equal(p.phases[1].moves.length, 4);
  assert.equal(p.phases[1].aggression, 0);
  assert.equal(p.phases[1].adds.count, maxAdds(1, 'elite'));
  assert.deepEqual(p.phases[2].moves, p.phases[1].moves, 'missing phase repeats the last one');
  assert.equal(clampBossPlan({ phases: [] }, 2), null);
  assert.equal(clampBossPlan({}, 2), null);
});
