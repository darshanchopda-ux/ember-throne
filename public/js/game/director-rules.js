// Ember Throne: the offline "war director". Pure ES module (no DOM, no Node imports), shared by the browser
// and the server. It owns the combat vocabulary, the per-act budgets and the clamps every plan goes through
// (AI plans included), plus a readable rule-based director used whenever the AI is off, slow or wrong.

export const ENEMY_TYPES = ['wyvern', 'spitter', 'elite', 'airship', 'tower'];
export const ENEMY_COST = { wyvern: 1, spitter: 1.5, elite: 3, airship: 5, tower: 3 };
export const FORMATIONS = ['swarm', 'vee', 'ring', 'line', 'scatter'];
export const APPROACHES = ['front', 'behind', 'left', 'right', 'above', 'below', 'clouds'];
export const BEHAVIORS = ['aggressive', 'kite', 'flank', 'ambush', 'guard'];
export const BOSS_MOVES = ['breath_sweep', 'fireball_volley', 'dive_charge', 'tail_lash', 'summon_adds', 'cloud_ambush', 'wing_gust', 'enrage'];
export const ADD_TYPES = ['wyvern', 'spitter', 'elite'];
export const WAVE_BUDGET = { 1: 6, 2: 9, 3: 12, 4: 14, 5: 16 };
export const WAVE_LIMITS = { minGroups: 1, maxGroups: 4, minCount: 1, maxCount: 12, maxTowers: 3 };
export const BOSS_HP = [1.0, 0.66, 0.33];
export const SPEAKERS = ['usurper', 'traitor'];
export const TEXT_LIMITS = { analysis: 280, tactic: 40, taunt: 160 };

const DEFAULT_FORMATION = { wyvern: 'swarm', spitter: 'line', elite: 'vee', airship: 'line', tower: 'scatter' };
const DEFAULT_BEHAVIOR = { wyvern: 'aggressive', spitter: 'kite', elite: 'flank', airship: 'guard', tower: 'guard' };
const DEFAULT_PHASE_MOVES = [
  ['breath_sweep', 'dive_charge', 'fireball_volley'],
  ['fireball_volley', 'tail_lash', 'summon_adds'],
  ['enrage', 'dive_charge', 'breath_sweep'],
];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clampNum = (v, lo, hi, d) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
export const clampAct = (act) => Math.round(clampNum(act, 1, 5, 1));

/** Plain one-line text: control characters removed, whitespace collapsed, clipped at a word boundary. */
export function cleanText(value, max = 200) {
  if (typeof value !== 'string') return '';
  let s = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  s = s.slice(0, max - 1);
  const cut = s.lastIndexOf(' ');
  if (cut > max * 0.6) s = s.slice(0, cut);
  return `${s.replace(/[\s,;:]+$/, '')}…`;
}

export function planCost(groups) {
  return (groups || []).reduce((sum, g) => sum + (ENEMY_COST[g.type] || 0) * (g.count || 0), 0);
}

/**
 * Force any WavePlan-shaped object into the contract: known vocabulary only, 1-4 groups, counts 1-12,
 * at most 3 towers, total cost within the act budget (trimmed from the last group backwards) and at
 * least half the budget (weak waves are topped up). Returns null only if no usable group survives.
 */
export function clampWavePlan(plan, act) {
  if (!isObj(plan) || !Array.isArray(plan.groups)) return null;
  const a = clampAct(act);
  const budget = WAVE_BUDGET[a];
  const groups = [];
  for (const g of plan.groups) {
    if (groups.length >= WAVE_LIMITS.maxGroups) break;
    if (!isObj(g) || !ENEMY_TYPES.includes(g.type)) continue;
    const count = Math.floor(clampNum(g.count, 0, WAVE_LIMITS.maxCount, 0));
    if (count < WAVE_LIMITS.minCount) continue;
    groups.push({
      type: g.type,
      count,
      formation: FORMATIONS.includes(g.formation) ? g.formation : DEFAULT_FORMATION[g.type],
      approach: APPROACHES.includes(g.approach) ? g.approach : 'front',
      behavior: BEHAVIORS.includes(g.behavior) ? g.behavior : DEFAULT_BEHAVIOR[g.type],
    });
  }
  let towers = 0;
  for (const g of groups) {
    if (g.type !== 'tower') continue;
    g.count = Math.min(g.count, WAVE_LIMITS.maxTowers - towers);
    towers += g.count;
  }
  let kept = groups.filter((g) => g.count > 0);
  while (kept.length && planCost(kept) > budget + 1e-9) {
    const last = kept[kept.length - 1];
    last.count -= 1;
    if (last.count <= 0) kept.pop();
  }
  if (!kept.length) return null;
  // Top up a timid plan so every wave is a real fight for its act.
  for (let grew = true; grew && planCost(kept) < budget * 0.5;) {
    grew = false;
    for (const g of kept) {
      if (planCost(kept) >= budget * 0.5) break;
      const towerFull = g.type === 'tower' && kept.filter((x) => x.type === 'tower').reduce((s, x) => s + x.count, 0) >= WAVE_LIMITS.maxTowers;
      if (g.count < WAVE_LIMITS.maxCount && !towerFull && planCost(kept) + ENEMY_COST[g.type] <= budget + 1e-9) {
        g.count += 1;
        grew = true;
      }
    }
  }
  return {
    analysis: cleanText(plan.analysis, TEXT_LIMITS.analysis),
    tactic: cleanText(plan.tactic, TEXT_LIMITS.tactic),
    taunt: cleanText(plan.taunt, TEXT_LIMITS.taunt),
    groups: kept,
  };
}

/** Most adds a boss phase may summon at once in this act (half the wave budget, never more than 6). */
export function maxAdds(act, type) {
  return Math.max(0, Math.min(6, Math.floor((WAVE_BUDGET[clampAct(act)] * 0.5) / (ENEMY_COST[type] || 1))));
}

/**
 * Force any BossPlan-shaped object into the contract: exactly 3 phases at hpBelow 1.0 / 0.66 / 0.33, 2-4 known
 * moves each (unknown moves stripped, short lists topped up), aggression 0-1, adds of a known type within
 * the act's limit. Missing phases repeat the last given one. Returns null when there is no phase at all.
 */
export function clampBossPlan(plan, act) {
  if (!isObj(plan) || !Array.isArray(plan.phases)) return null;
  const given = plan.phases.filter(isObj);
  if (!given.length) return null;
  const a = clampAct(act);
  const phases = BOSS_HP.map((hpBelow, i) => {
    const src = given[Math.min(i, given.length - 1)];
    const moves = [];
    for (const m of Array.isArray(src.moves) ? src.moves : []) {
      if (BOSS_MOVES.includes(m) && !moves.includes(m) && moves.length < 4) moves.push(m);
    }
    for (const m of DEFAULT_PHASE_MOVES[i]) if (moves.length < 2 && !moves.includes(m)) moves.push(m);
    const adds = isObj(src.adds) ? src.adds : {};
    const type = ADD_TYPES.includes(adds.type) ? adds.type : 'wyvern';
    return {
      hpBelow,
      moves,
      aggression: Math.round(clampNum(src.aggression, 0, 1, 0.4 + 0.2 * i) * 100) / 100,
      adds: { type, count: Math.floor(clampNum(adds.count, 0, maxAdds(a, type), 0)) },
    };
  });
  return {
    analysis: cleanText(plan.analysis, TEXT_LIMITS.analysis),
    taunt: cleanText(plan.taunt, TEXT_LIMITS.taunt),
    phases,
  };
}

/** Telemetry from an untrusted client, reduced to clamped numbers and known enums. */
export function normalizeTelemetry(t) {
  const src = isObj(t) ? t : {};
  const dmg = isObj(src.damageTaken) ? src.damageTaken : {};
  const kills = isObj(src.killsBy) ? src.killsBy : {};
  return {
    accuracyBreath: clampNum(src.accuracyBreath, 0, 1, 0),
    accuracyFireball: clampNum(src.accuracyFireball, 0, 1, 0),
    breathShare: clampNum(src.breathShare, 0, 1, 0.5),
    avgDistance: clampNum(src.avgDistance, 0, 1000, 40),
    altitude: ['high', 'low', 'level'].includes(src.altitude) ? src.altitude : 'level',
    dodgesPerMin: clampNum(src.dodgesPerMin, 0, 120, 0),
    boostShare: clampNum(src.boostShare, 0, 1, 0),
    damageTaken: {
      bite: clampNum(dmg.bite, 0, 1e6, 0), bolt: clampNum(dmg.bolt, 0, 1e6, 0), spit: clampNum(dmg.spit, 0, 1e6, 0),
      breath: clampNum(dmg.breath, 0, 1e6, 0), collision: clampNum(dmg.collision, 0, 1e6, 0),
    },
    killsBy: { breath: Math.floor(clampNum(kills.breath, 0, 1e5, 0)), fireball: Math.floor(clampNum(kills.fireball, 0, 1e5, 0)) },
    secondsInAct: clampNum(src.secondsInAct, 0, 36000, 0),
    hpLostPct: clampNum(src.hpLostPct, 0, 10, 0),
    turnBias: ['left', 'right', 'none'].includes(src.turnBias) ? src.turnBias : 'none',
    deaths: Math.floor(clampNum(src.deaths, 0, 99, 0)),
    favouriteTarget: ENEMY_TYPES.includes(src.favouriteTarget) ? src.favouriteTarget : '',
  };
}

// ---------------------------------------------------------------------------------------------------------
// Habits: each one is a readable rule (when it fires, how strongly) plus the counter it calls for.

const damageShare = (t, key) => {
  const d = t.damageTaken;
  const total = d.bite + d.bolt + d.spit + d.breath + d.collision;
  return total >= 15 ? d[key] / total : 0;
};

const HABIT_RULES = [
  { id: 'closeBreath', weight: (t) => { const w = (t.breathShare - 0.5) * 2 + (t.avgDistance < 30 ? (30 - t.avgDistance) / 30 : 0); return w >= 0.2 ? w : 0; } },
  { id: 'longRange', weight: (t) => (t.breathShare <= 0.35 && t.avgDistance >= 50 ? (0.5 - t.breathShare) * 2 + Math.min(1, (t.avgDistance - 50) / 50) : 0) },
  { id: 'highFlyer', weight: (t) => (t.altitude === 'high' ? 0.8 : 0) },
  { id: 'lowFlyer', weight: (t) => (t.altitude === 'low' ? 0.7 : 0) },
  { id: 'dodger', weight: (t) => (t.dodgesPerMin >= 6 ? Math.min(1.5, 0.5 + (t.dodgesPerMin - 6) / 6) : 0) },
  { id: 'booster', weight: (t) => (t.boostShare >= 0.4 ? 0.4 + (t.boostShare - 0.4) * 2 : 0) },
  { id: 'biteVictim', weight: (t) => { const s = damageShare(t, 'bite'); return s >= 0.5 ? s * 0.9 : 0; } },
  { id: 'boltVictim', weight: (t) => { const s = damageShare(t, 'bolt'); return s >= 0.4 ? s : 0; } },
  { id: 'spitVictim', weight: (t) => { const s = damageShare(t, 'spit'); return s >= 0.4 ? s * 0.9 : 0; } },
  { id: 'dominant', weight: (t) => (t.hpLostPct <= 0.15 && t.deaths === 0 && t.secondsInAct >= 30 ? 0.5 : 0) },
  { id: 'turner', weight: (t) => (t.turnBias === 'left' || t.turnBias === 'right' ? 0.45 : 0) },
  { id: 'preyFixation', weight: (t) => (t.favouriteTarget ? 0.35 : 0) },
  { id: 'struggling', weight: (t) => (t.hpLostPct >= 0.6 || t.deaths > 0 ? 0.3 : 0) },
];
export const HABIT_IDS = [...HABIT_RULES.map((h) => h.id), 'probe'];

/** The player's habits this act, strongest first. Always non-empty: 'probe' when nothing stands out. */
export function readHabits(telemetry) {
  const t = normalizeTelemetry(telemetry);
  const out = HABIT_RULES.map((h, i) => ({ id: h.id, weight: h.weight(t), i }))
    .filter((h) => h.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.i - b.i)
    .map(({ id, weight }) => ({ id, weight: Math.round(weight * 100) / 100 }));
  return out.length ? out : [{ id: 'probe', weight: 0 }];
}

const PREY_SWAP = { wyvern: 'elite', spitter: 'wyvern', elite: 'spitter', airship: 'wyvern', tower: 'spitter' };
const n = (points, type) => Math.max(1, Math.min(12, Math.floor(points / ENEMY_COST[type])));
const G = (type, points, formation, approach, behavior) => ({ type, count: n(points, type), formation, approach, behavior });

/** Each counter: tactic name, how it spends `p` points, and the boss moves / adds it prefers. */
const COUNTERS = {
  closeBreath: {
    tactic: 'Acid Screen',
    build: (p, c) => [G('spitter', p * 0.65, 'line', 'front', 'kite'), G('spitter', p * 0.35, 'scatter', c.other, 'kite')],
    moves: ['wing_gust', 'fireball_volley'], adds: 'spitter',
  },
  longRange: {
    tactic: 'Knife Fight',
    build: (p, c) => [G('wyvern', p * 0.6, 'swarm', 'behind', 'aggressive'), ...(p >= 6 ? [G('elite', 3, 'vee', c.other, 'flank')] : [G('wyvern', p * 0.4, 'vee', c.other, 'flank')])],
    moves: ['dive_charge', 'summon_adds'], adds: 'wyvern',
  },
  highFlyer: {
    tactic: 'Cloud Sea Ambush',
    build: (p) => [G('wyvern', p * 0.6, 'scatter', 'clouds', 'ambush'), G('spitter', p * 0.4, 'line', 'below', 'kite')],
    moves: ['cloud_ambush', 'fireball_volley'], adds: 'wyvern',
  },
  lowFlyer: {
    tactic: 'Hammer From Above',
    build: (p) => [G('wyvern', p * 0.6, 'vee', 'above', 'aggressive'), ...(p >= 7 ? [G('elite', 3, 'vee', 'above', 'flank')] : [G('spitter', p * 0.4, 'line', 'above', 'kite')])],
    moves: ['dive_charge', 'breath_sweep'], adds: 'wyvern',
  },
  dodger: {
    tactic: 'Closing Ring',
    build: (p) => [G('wyvern', p * 0.6, 'ring', 'front', 'flank'), G('spitter', p * 0.4, 'scatter', 'behind', 'kite')],
    moves: ['breath_sweep', 'fireball_volley'], adds: 'wyvern',
  },
  booster: {
    tactic: 'Gauntlet Run',
    build: (p) => [G('tower', Math.min(p * 0.5, 6), 'line', 'front', 'guard'), G('spitter', p * 0.5, 'scatter', 'front', 'ambush')],
    moves: ['tail_lash', 'wing_gust'], adds: 'spitter',
  },
  turner: {
    tactic: 'Blind Side',
    build: (p, c) => [G('wyvern', p * 0.6, 'vee', c.other, 'flank'), G('spitter', p * 0.4, 'line', c.other, 'kite')],
    moves: ['tail_lash', 'dive_charge'], adds: 'wyvern',
  },
  biteVictim: {
    tactic: 'More Teeth',
    build: (p) => [G('wyvern', p * 0.7, 'swarm', 'front', 'aggressive'), ...(p >= 7 ? [G('elite', 3, 'vee', 'front', 'aggressive')] : [])],
    moves: ['summon_adds', 'dive_charge'], adds: 'wyvern',
  },
  boltVictim: {
    tactic: 'Ballista Wall',
    build: (p) => (p >= 8
      ? [G('airship', 5, 'line', 'front', 'guard'), G('wyvern', p - 5, 'vee', 'front', 'guard')]
      : [G('tower', 3, 'line', 'front', 'guard'), G('wyvern', p - 3, 'swarm', 'front', 'guard')]),
    moves: ['fireball_volley', 'summon_adds'], adds: 'wyvern',
  },
  spitVictim: {
    tactic: 'Acid Rain',
    build: (p) => [G('spitter', p * 0.75, 'scatter', 'above', 'kite'), G('wyvern', p * 0.25, 'swarm', 'front', 'aggressive')],
    moves: ['summon_adds', 'fireball_volley'], adds: 'spitter',
  },
  dominant: {
    tactic: 'Iron Wing',
    build: (p) => (p >= 10
      ? [G('airship', 5, 'line', 'front', 'guard'), G('elite', Math.min(6, p - 5), 'vee', 'behind', 'flank')]
      : [G('elite', 3, 'vee', 'front', 'aggressive'), G('wyvern', p - 3, 'swarm', 'behind', 'flank')]),
    moves: ['enrage', 'dive_charge'], adds: 'elite',
  },
  preyFixation: {
    tactic: 'Bait and Switch',
    build: (p, c) => [G(PREY_SWAP[c.fav] || 'spitter', p * 0.7, 'scatter', 'front', 'flank')],
    moves: ['summon_adds', 'cloud_ambush'], adds: 'wyvern',
  },
  struggling: {
    tactic: 'Measured Pressure',
    build: (p) => [G('wyvern', p * 0.6, 'vee', 'front', 'aggressive'), G('spitter', p * 0.4, 'line', 'front', 'kite')],
    moves: ['breath_sweep', 'tail_lash'], adds: 'wyvern',
  },
  probe: {
    tactic: 'Probing Strike',
    build: (p) => [G('wyvern', p * 0.6, 'vee', 'front', 'aggressive'), G('spitter', p * 0.4, 'line', 'left', 'kite')],
    moves: ['breath_sweep', 'dive_charge'], adds: 'wyvern',
  },
};

// Text: several analyses and taunts per counter, chosen deterministically so plans are reproducible.
const TEXT = {
  closeBreath: {
    analysis: [
      '{breathPct}% of the rider\'s fire is breath, delivered from about {dist}m. Spitters will hold just past flame range and make them chase into acid.',
      'This rider wins by crowding in and burning (breath share {breathPct}%, average range {dist}m). The answer is a kiting acid screen that never lets them close.',
      'Close-range flame habit at {dist}m on average. The wave stays out of breath reach and punishes every lunge with spit.',
    ],
    usurper: [
      'You fight like a torch-bearer at a riot. Let us see you burn what you cannot reach.',
      'All that fire, and all of it spent at arm\'s length. My spitters will keep a polite distance.',
      '{breathPct} parts in a hundred of your fire is breath. Predictable. Thrones are not won by the predictable.',
    ],
    traitor: [
      'I watched you learn to fight with your face in the fire. I know exactly how far your breath reaches.',
      'Still closing in to burn? I always told you that would get you killed.',
      'Keep chasing. Every length you close is another length of acid.',
    ],
  },
  longRange: {
    analysis: [
      'The rider snipes with fireballs from {dist}m and avoids close quarters. Fast biters from behind will force a knife fight.',
      'Only {breathPct}% breath use and a long average range of {dist}m: they hate being crowded. Wyverns rush the flanks.',
      'A careful marksman. Speed and numbers close the gap before the fireballs can land.',
    ],
    usurper: [
      'You hide behind distance like a clerk behind his ledgers. Distance is a privilege. I am revoking it.',
      'Long shots and cautious wings. Your queen was cautious too.',
      'Let us see how your aim holds with teeth at your heels.',
    ],
    traitor: [
      'You always did keep everyone at a distance. Even me.',
      'Fireballs from afar. Safe. Clean. Let me make it messy.',
      'I will come close enough for you to see my face. Can you still shoot then?',
    ],
  },
  highFlyer: {
    analysis: [
      'The rider spends the fight high above the cloud sea. Wyverns wait in the clouds and strike from below, where a high flyer never looks.',
      'Altitude habit: high. The counter comes from beneath, out of the cloud sea, into their blind belly.',
      'They trust height to keep them safe. This wave rises out of the clouds underneath them.',
    ],
    usurper: [
      'You fly high, as your queen sat high. It was the fall that finished her too.',
      'Look down, rider. No? Then you will not see them coming.',
      'The sky is wide. The clouds, however, are mine.',
    ],
    traitor: [
      'You always climbed when you were frightened. I remember. So do they.',
      'Up there you think nobody can touch you. Look under your stirrups.',
      'Climb all you like. I know where you go to hide.',
    ],
  },
  lowFlyer: {
    analysis: [
      'The rider hugs the cloud tops and the island walls. This wave drops from above in a steep diving vee.',
      'Altitude habit: low. Pinned against the cloud sea, they have nowhere to go when the dive comes from overhead.',
      'Skimming low for cover leaves the sky above them empty. This wave fills it.',
    ],
    usurper: [
      'Crawling along the clouds like a beetle. Allow me to step on you.',
      'You fly like a peasant walks: head down. Look up.',
      'The low road is for those who already expect to lose.',
    ],
    traitor: [
      'You never look up. I used to tease you about it.',
      'Hugging the clouds again. I am right above you, as always.',
      'Head down, wings low. You have not changed at all.',
    ],
  },
  dodger: {
    analysis: [
      '{dodges} dodges a minute: the rider slips single attackers with ease. A wide ring closes from every side so there is nowhere left to roll.',
      'Evasive habit ({dodges} per minute). A wide swarm makes every dodge land in someone else\'s teeth.',
      'Dodging beats one attacker, not twelve. This wave spreads out and closes like a net.',
    ],
    usurper: [
      'You twist like an eel on a hook. Let us add more hooks.',
      'Dodge, then. Dodge until there is no air left that is not mine.',
      'Clever wings. Clever wings tire.',
    ],
    traitor: [
      'You still roll before you think. Did you imagine I would forget?',
      'All that dodging. You were always so good at slipping away from things.',
      'Roll all you like. I taught you every one of those moves.',
    ],
  },
  booster: {
    analysis: [
      'The rider boosts through {boostPct}% of the fight. Ballista towers and hidden spitters wait on the line they race down.',
      'Speed-reliant, boosting {boostPct}% of the time. The wave sets an ambush ahead instead of chasing.',
      'They run hot and straight. Towers and waiting spitters turn that straight line into a firing lane.',
    ],
    usurper: [
      'Running already? Then run into this.',
      'Haste is a confession of fear. I accept your confession.',
      'Fly faster, rider. The ballistae are patient.',
    ],
    traitor: [
      'You always flew too fast to see what was in front of you.',
      'Go on, sprint. I built this gauntlet with you in mind.',
      'Faster and faster. You never once looked where you were going.',
    ],
  },
  turner: {
    analysis: [
      'The rider almost always breaks {turn}. The wave comes in on the {other}, inside the turn they never make.',
      'Turn bias: {turn}. Flankers stack on the {other}, where the rider\'s eyes rarely go.',
      'Habitual {turn} turns leave the {other} flank bare. That is where this wave lives.',
    ],
    usurper: [
      'Always to the {turn}. How very loyal of you.',
      'Break {turn} again, rider. I dare you.',
      'A rider with one good side has one side too few.',
    ],
    traitor: [
      'You break {turn}. You always break {turn}. I never taught you the other way, did I?',
      'Your {other} side was always mine to guard. Not anymore.',
      'Every turn to the {turn}, and I am waiting on your {other}.',
    ],
  },
  biteVictim: {
    analysis: [
      'Bites account for {bitePct}% of the damage the rider has taken. Melee pressure works, so this wave doubles it.',
      'Most of the rider\'s wounds come from teeth ({bitePct}%). More biters, from the front, in a swarm.',
      'They cannot shake close attackers. A biting swarm with an armoured lieutenant at its head.',
    ],
    usurper: [
      'My wyverns have acquired a taste for you.',
      'Teeth worked. Why would I change what works?',
      'You do bleed so easily. It is almost courteous.',
    ],
    traitor: [
      'They have had a taste of you now. So have I.',
      'You never could shake off something that wanted you dead.',
      'Bitten again? You always did let things get too close.',
    ],
  },
  boltVictim: {
    analysis: [
      'Ballista bolts did {boltPct}% of the rider\'s damage. An iron gunline with escorts follows.',
      'The rider struggles against heavy volleys. More ballistae, guarded by wyverns.',
      'Bolt damage dominates ({boltPct}%). The wave is built around heavy, fixed firepower.',
    ],
    usurper: [
      'Iron bolts and patience: the two things your rebellion lacks.',
      'My engineers asked for a target. I gave them yours.',
      'Every bolt you take was paid for by your own lords\' taxes.',
    ],
    traitor: [
      'You always hated the big guns. I remembered.',
      'Bolts again. You never learned to watch for the glint.',
      'I told them where you flinch. They aimed there.',
    ],
  },
  spitVictim: {
    analysis: [
      'Acid has done {spitPct}% of the damage taken. Spitters scatter wide overhead and keep spitting.',
      'The rider does not evade ranged spit well. A loose cloud of spitters kiting at range.',
      'Spit is landing ({spitPct}% of damage). More of it, from more angles.',
    ],
    usurper: [
      'Acid is cheaper than steel, and you take it so well.',
      'A little spit, a little patience. That is all a rebel is worth.',
      'You smell of acid, rider. It suits you.',
    ],
    traitor: [
      'You never could dodge what you did not see coming. Spit it is.',
      'Small stings, all day long. That is how you break a rider. I would know.',
      'Still flying into the spit? Some lessons you just never took.',
    ],
  },
  dominant: {
    analysis: [
      'The rider is cruising, with only {hpPct}% health lost. Time for armoured elites and heavier iron.',
      'A near-flawless act so far ({hpPct}% health lost). The wave trades numbers for armour.',
      'Easy fights breed overconfidence. Elites are sent to test it.',
    ],
    usurper: [
      'You have been winning. That is how I like my enemies: comfortable.',
      'Enjoy that pride. It is the last thing your queen\'s house still owns.',
      'Bring out the iron. The rider thinks this is a game.',
    ],
    traitor: [
      'You are flying well. Let us see how well, against people who truly want you dead.',
      'Proud of yourself? You always were, right before the fall.',
      'Good. I want you at your best when I take everything from you.',
    ],
  },
  preyFixation: {
    analysis: [
      'The rider always hunts {fav}s first. This wave brings {alt}s instead, so the habit buys nothing.',
      'Target fixation on {fav}s. The wave leans on {alt}s, which the rider tends to ignore.',
      'Every act, the {fav}s die first. This time there are hardly any {fav}s to kill.',
    ],
    usurper: [
      'You do love killing {fav}s. Let us try something with more spine.',
      'Predictable appetites. Here is a different meal.',
      'Hunting {fav}s again? I have brought you something else.',
    ],
    traitor: [
      'You always go for the {fav}s first. So I barely brought any.',
      'Same prey, every time. Some things about you never change.',
      'I know what you hunt. I know what you ignore.',
    ],
  },
  struggling: {
    analysis: [
      'The rider is hurting ({hpPct}% health lost{deathNote}). The director eases off slightly but keeps pressing the same weakness.',
      'Heavy losses this act{deathNote}. A lighter wave, aimed at the same gap in their defence.',
      'The rider is on the ropes. Fewer enemies, but no mercy in where they strike.',
    ],
    usurper: [
      'Bleeding already? I will be gentle. For now.',
      'Rest, if you can. You will not be allowed to do it twice.',
      'Kneel, rider. It is so much less tiring.',
    ],
    traitor: [
      'You look tired. You always got careless when you were tired.',
      'Slow down. I want you to last long enough to see my face.',
      'Hurts, does it? Now you know.',
    ],
  },
  probe: {
    analysis: [
      'No clear pattern yet. A mixed probing wave to learn how the rider fights.',
      'Nothing worth exploiting stands out. A balanced wave of biters and spitters to read the rider.',
      'Too little to go on. A probing strike, front and flank, to draw the rider\'s habits out.',
    ],
    usurper: [
      'Show me how you fight, rider. I take notes.',
      'Let us begin with something simple.',
      'Every rebel has a habit. I will find yours.',
    ],
    traitor: [
      'Show me what you have learned since I stopped teaching you.',
      'Let us begin. Slowly. I want this to last.',
      'You never knew me at all. Let us see if I still know you.',
    ],
  },
};

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const pick = (list, seed) => list[seed % list.length];
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : ''));

function textVars(t) {
  const total = Object.values(t.damageTaken).reduce((a, b) => a + b, 0) || 1;
  const turn = t.turnBias === 'right' ? 'right' : 'left';
  return {
    breathPct: Math.round(t.breathShare * 100), dist: Math.round(t.avgDistance), dodges: Math.round(t.dodgesPerMin * 10) / 10,
    boostPct: Math.round(t.boostShare * 100), hpPct: Math.round(Math.min(1, t.hpLostPct) * 100),
    bitePct: Math.round((t.damageTaken.bite / total) * 100), boltPct: Math.round((t.damageTaken.bolt / total) * 100),
    spitPct: Math.round((t.damageTaken.spit / total) * 100),
    turn, other: turn === 'left' ? 'right' : 'left',
    fav: t.favouriteTarget || 'wyvern', alt: PREY_SWAP[t.favouriteTarget] || 'spitter',
    deathNote: t.deaths ? `, ${t.deaths} fall${t.deaths > 1 ? 's' : ''}` : '',
  };
}

function lines(habitId, speaker, seed, vars) {
  const tx = TEXT[habitId] || TEXT.probe;
  const who = speaker === 'traitor' ? 'traitor' : 'usurper';
  return {
    analysis: fill(pick(tx.analysis, seed), vars),
    taunt: fill(pick(tx[who], seed >>> 3), vars),
  };
}

function seedFor(kind, act, wave, t, habitId) {
  return hashStr(`${kind}|${act}|${wave}|${habitId}|${Math.round(t.secondsInAct / 10)}|${t.deaths}|${Math.round(t.hpLostPct * 10)}`);
}

/** The rule director's wave: counters the strongest habit, spends what is left on the runner-up, then fills. */
export function planWave(act, wave, telemetry, speaker = 'usurper') {
  const a = clampAct(act);
  const w = Math.round(clampNum(wave, 1, 2, 1));
  const t = normalizeTelemetry(telemetry);
  const habits = readHabits(t);
  const struggling = habits.some((h) => h.id === 'struggling');
  // 'struggling' only softens the wave; it leads only when nothing else stands out.
  const ranked = habits.filter((h) => h.id !== 'struggling');
  const primary = ranked[0] ? ranked[0].id : struggling ? 'struggling' : 'probe';
  const secondary = ranked[1] ? ranked[1].id : null;

  const budget = WAVE_BUDGET[a] * (w === 1 ? 0.85 : 1) * (struggling ? 0.8 : 1);
  const vars = textVars(t);
  const ctx = { other: t.turnBias === 'left' ? 'right' : t.turnBias === 'right' ? 'left' : 'right', fav: t.favouriteTarget };

  let groups = COUNTERS[primary].build(secondary ? budget * 0.7 : budget, ctx);
  if (secondary) groups.push(COUNTERS[secondary].build(budget * 0.3, ctx)[0]);
  groups = topUp(mergeGroups(groups), budget);

  const seed = seedFor('wave', a, w, t, primary);
  const { analysis, taunt } = lines(primary, speaker, seed, vars);
  const extra = struggling && primary !== 'struggling' ? ' Losses are heavy, so the wave is lighter than usual.' : '';
  return clampWavePlan({ analysis: (analysis + extra).length <= TEXT_LIMITS.analysis ? analysis + extra : analysis, tactic: COUNTERS[primary].tactic, taunt, groups }, a);
}

/** Spend leftover points: grow the cheap groups first-come, then add a flanking filler group if there is room. */
function topUp(groups, budget) {
  const out = groups.map((g) => ({ ...g }));
  for (let grew = true; grew;) {
    grew = false;
    for (const g of out) {
      if ((g.type === 'wyvern' || g.type === 'spitter') && g.count < WAVE_LIMITS.maxCount && planCost(out) + ENEMY_COST[g.type] <= budget + 1e-9) {
        g.count += 1;
        grew = true;
      }
    }
  }
  const left = budget - planCost(out);
  if (left >= 1 && out.length < WAVE_LIMITS.maxGroups) out.push(G('wyvern', left, 'scatter', 'behind', 'flank'));
  return out;
}

function mergeGroups(groups) {
  const out = [];
  for (const g of groups) {
    const same = out.find((o) => o.type === g.type && o.formation === g.formation && o.approach === g.approach && o.behavior === g.behavior);
    if (same) same.count = Math.min(WAVE_LIMITS.maxCount, same.count + g.count);
    else out.push({ ...g });
  }
  return out.slice(0, WAVE_LIMITS.maxGroups);
}

/** The rule director's boss: three escalating phases whose moves answer the player's two strongest habits. */
export function planBoss(act, telemetry, speaker = 'usurper') {
  const a = clampAct(act);
  const t = normalizeTelemetry(telemetry);
  const habits = readHabits(t);
  const struggling = habits.some((h) => h.id === 'struggling');
  const ranked = habits.filter((h) => h.id !== 'struggling');
  const primary = ranked[0] ? ranked[0].id : struggling ? 'struggling' : 'probe';
  const secondary = ranked[1] ? ranked[1].id : 'probe';
  const P = COUNTERS[primary];
  const S = COUNTERS[secondary];

  const pool = [...P.moves, ...S.moves, ...DEFAULT_PHASE_MOVES[2]];
  const uniq = (list) => list.filter((m, i) => list.indexOf(m) === i);
  const phase3 = uniq([...(a >= 3 || primary === 'dominant' ? ['enrage'] : []), ...pool]).slice(0, 4);
  const moveSets = [uniq(P.moves).slice(0, 2), uniq([...P.moves, ...S.moves, 'tail_lash']).slice(0, 3), phase3];

  const base = 0.35 + 0.08 * a - (struggling ? 0.1 : 0);
  const addType = (i) => (i === 2 && a >= 4 && primary === 'dominant' ? 'elite' : P.adds);
  const phases = moveSets.map((moves, i) => {
    const type = addType(i);
    const count = Math.min(maxAdds(a, type), Math.round(((WAVE_BUDGET[a] * [0.15, 0.25, 0.35][i]) / ENEMY_COST[type]) * (struggling ? 0.7 : 1)));
    return { hpBelow: BOSS_HP[i], moves, aggression: Math.min(1, Math.max(0.1, base + 0.15 * i)), adds: { type, count } };
  });

  const vars = textVars(t);
  const seed = seedFor('boss', a, 0, t, primary);
  const { analysis, taunt } = lines(primary, speaker, seed, vars);
  const plan = `Phase plan: ${moveSets[0].join(' + ')}, then ${moveSets[1].join(' + ')}, then ${moveSets[2].join(' + ')}.`;
  const full = `${analysis} ${plan}`;
  return clampBossPlan({ analysis: full.length <= TEXT_LIMITS.analysis ? full : analysis, taunt, phases }, a);
}
