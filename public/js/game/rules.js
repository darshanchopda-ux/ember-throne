// Ember Throne rules: lives, score, combos, act structure, ranks. Pure: no DOM, no three.js.
export const MAX_LIVES = 3;
/** Radius of the battle: the player is turned back past it and enemies never leave it. */
export const ARENA = 950;
export const LIFE_CAP = 5; // extra-life power-ups can lift you above the starting three, up to this
export const TOTAL_ACTS = 5;
export const WAVES_PER_ACT = 2;
export const COMBO_WINDOW = 4; // seconds between kills to keep a chain
export const MAX_COMBO = 5;

export const KILL_SCORE = { wyvern: 100, spitter: 125, elite: 320, airship: 650, tower: 380, boss: 3000 };
export const ACT_CLEAR_BONUS = 1000; // x act number
export const FLAWLESS_BONUS = 1500;  // act cleared without falling
export const CONTRADICTION_FREE = 0;

export const RANKS = [
  { name: 'Legend of the Ember Throne', min: 45000, needsWin: true },
  { name: 'Wyrmlord', min: 28000, needsWin: true },
  { name: 'Dragonrider', min: 12000, needsWin: false },
  { name: 'Squire', min: 0, needsWin: false },
];

export function newRun() {
  return {
    lives: MAX_LIVES,
    score: 0,
    act: 1,
    stage: 'wave', // 'wave' | 'boss'
    wave: 1,
    combo: { count: 0, mult: 1, timer: 0 },
    over: false,
    won: false,
    deathsThisAct: 0,
    actStart: 0,
    choices: [],
    stats: { kills: 0, deaths: 0, bosses: 0, damageTaken: 0, bestCombo: 1, byKind: {} },
  };
}

/** A kill: returns points awarded (base x combo multiplier). */
export function addKill(run, kind) {
  const base = KILL_SCORE[kind] ?? 100;
  const c = run.combo;
  c.count = c.timer > 0 ? c.count + 1 : 1;
  c.mult = Math.min(MAX_COMBO, 1 + Math.floor((c.count - 1) / 2)); // x2 at 3 kills, x3 at 5, ...
  c.timer = COMBO_WINDOW;
  const points = base * c.mult;
  run.score += points;
  run.stats.kills += 1;
  run.stats.byKind[kind] = (run.stats.byKind[kind] || 0) + 1;
  run.stats.bestCombo = Math.max(run.stats.bestCombo, c.mult);
  if (kind === 'boss') run.stats.bosses += 1;
  return points;
}

export function tickCombo(run, dt) {
  const c = run.combo;
  if (c.timer > 0) {
    c.timer = Math.max(0, c.timer - dt);
    if (c.timer === 0) { c.count = 0; c.mult = 1; }
  }
}

/** The dragon fell. Returns 'respawn' or 'gameover'. Breaks the combo. */
export function loseLife(run) {
  if (run.over) return 'gameover';
  run.lives -= 1;
  run.deathsThisAct += 1;
  run.stats.deaths += 1;
  run.combo = { count: 0, mult: 1, timer: 0 };
  if (run.lives <= 0) {
    run.lives = 0;
    run.over = true;
    run.won = false;
    return 'gameover';
  }
  return 'respawn';
}

/** A wave was cleared: advance to the next wave or the boss. */
export function waveCleared(run) {
  if (run.stage !== 'wave') return run.stage;
  if (run.wave < WAVES_PER_ACT) run.wave += 1;
  else run.stage = 'boss';
  return run.stage;
}

/** The act's boss fell. Returns { bonus, flawless, next: 'act'|'victory' }. */
/** Speed bonus for clearing an act in `seconds`: counts down from 1,260 to nothing at 7:00. */
export const PAR_SECONDS = 420;
export function speedBonus(seconds) {
  return Math.max(0, Math.round((PAR_SECONDS - Math.min(seconds, PAR_SECONDS)) * 3));
}

export function actCleared(run, seconds) {
  const flawless = run.deathsThisAct === 0;
  const speed = speedBonus(seconds); // up to 1,260 for a fast act
  const bonus = ACT_CLEAR_BONUS * run.act + (flawless ? FLAWLESS_BONUS : 0) + speed;
  run.score += bonus;
  if (run.act >= TOTAL_ACTS) {
    run.over = true;
    run.won = true;
    return { bonus, flawless, speed, next: 'victory' };
  }
  run.act += 1;
  run.stage = 'wave';
  run.wave = 1;
  run.deathsThisAct = 0;
  return { bonus, flawless, speed, next: 'act' };
}

export function rankFor(score, won) {
  for (const r of RANKS) if (score >= r.min && (!r.needsWin || won)) return r.name;
  return 'Squire';
}

export function speakerForAct(act) {
  return act === 4 ? 'traitor' : 'usurper';
}

// ------------------------------------------------------------------ power-ups (rewards)
/** What each power-up does; `life` is rare and only from big kills. */
export const POWERUPS = {
  heal: { label: 'Healing ember', points: 100 },     // +40 health
  flame: { label: 'Dragonfire', points: 100 },       // full flame and no drain for 8 s
  shield: { label: 'Wardstone', points: 150 },       // cannot be hurt for 8 s
  life: { label: 'Phoenix feather', points: 300 },   // +1 life (up to LIFE_CAP)
};
const DROP_CHANCE = { wyvern: 0.12, spitter: 0.15, elite: 0.45, airship: 1, tower: 0.35, boss: 1 };

/** Roll a drop for a kill: returns a power-up type or null. `rand` in [0,1). */
export function rollDrop(kind, run, rand = Math.random) {
  if (rand() >= (DROP_CHANCE[kind] ?? 0.1)) return null;
  const big = kind === 'airship' || kind === 'elite' || kind === 'boss';
  const r = rand();
  if (big && run.lives < LIFE_CAP && r < (kind === 'boss' ? 0.6 : 0.18)) return 'life';
  if (r < 0.5) return 'heal';
  if (r < 0.8) return 'flame';
  return 'shield';
}

/** Apply a collected power-up to the run and the player. Returns the points it scored. */
export function collectPowerUp(run, player, type) {
  const def = POWERUPS[type];
  if (!def) return 0;
  if (type === 'heal') player.hp = Math.min(100, player.hp + 40);
  if (type === 'flame') { player.flame = 1; player.flameLocked = false; player.endlessFlame = 8; }
  if (type === 'shield') player.invuln = Math.max(player.invuln, 8);
  if (type === 'life') run.lives = Math.min(LIFE_CAP, run.lives + 1);
  run.score += def.points;
  run.stats.powerups = (run.stats.powerups || 0) + 1;
  return def.points;
}
