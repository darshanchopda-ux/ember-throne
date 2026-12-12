// Validation + normalisation for everything the AI (or a client) hands the server: Saga, Betrayal, WavePlan,
// BossPlan. Also the JSON Schemas given to the model for structured output (every property required,
// additionalProperties false, no numeric/length constraints the API would reject: counts are checked here).
// The combat clamps come from the shared director rules so the browser and the server always agree.
import {
  ENEMY_TYPES, FORMATIONS, APPROACHES, BEHAVIORS, BOSS_MOVES, ADD_TYPES,
  clampWavePlan, clampBossPlan, cleanText, TEXT_LIMITS,
} from '../public/js/game/director-rules.js';
import { CIRCLE_IDS } from '../public/js/game/story-rules.js';

export const LIMITS = {
  id: 48, name: 48, title: 80, house: 40, role: 80, voice: 240, personality: 300,
  realmName: 60, realmDescription: 600, houseName: 60, sigil: 120, seat: 60,
  grievance: 400, foreshadow: 220, bark: 120,
  actTitle: 60, island: 60, intro: 700, line: 320, prompt: 240, label: 140, epilogue: 1000,
  motive: 400, sceneLine: 360, taunt: 160,
};
export const INTERLUDE_SPEAKERS = [...CIRCLE_IDS, 'narrator'];
export const SCENE_SPEAKERS = [...CIRCLE_IDS, 'narrator', 'usurper'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
export const slug = (v, max = LIMITS.id) => String(typeof v === 'string' ? v : '').toLowerCase().normalize('NFKD')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max);

/** '#abc' / 'ABCDEF' / '#aabbcc' -> '#aabbcc'; anything else -> null. */
export function normColor(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typeof v === 'string' ? v.trim() : '');
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

function makeCtx() {
  const errors = [];
  const warnings = [];
  const txt = (v, max, path, required = true) => {
    const raw = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    if (raw.length > max) warnings.push(`${path} clipped to ${max} chars`);
    const s = cleanText(raw, max);
    if (required && !s) errors.push(`${path} is required`);
    return s;
  };
  return { errors, warnings, txt, err: (m) => errors.push(m), warn: (m) => warnings.push(m) };
}

/** Exactly `n` strings (extra are dropped with a warning, fewer is an error). */
function strList(c, v, n, max, path) {
  const list = arr(v).filter((s) => typeof s === 'string' && s.trim());
  if (list.length < n) c.err(`${path} needs exactly ${n} lines, got ${list.length}`);
  if (list.length > n) c.warn(`${path}: kept the first ${n} of ${list.length}`);
  return list.slice(0, n).map((s, i) => c.txt(s, max, `${path}[${i}]`));
}

function dragon(c, d, path) {
  const o = isObj(d) ? d : {};
  const color = normColor(o.color);
  if (!color) c.err(`${path}.color must be #rrggbb`);
  return { name: c.txt(o.name, LIMITS.name, `${path}.name`), color: color || '#888888' };
}

function lineList(c, v, { min, max, speakers, textMax, path }) {
  const list = arr(v).filter(isObj);
  if (list.length < min) c.err(`${path} needs at least ${min} lines, got ${list.length}`);
  if (list.length > max) c.warn(`${path}: kept the first ${max} of ${list.length} lines`);
  return list.slice(0, max).map((l, i) => {
    const speaker = typeof l.speaker === 'string' ? l.speaker.trim().toLowerCase() : '';
    if (!speakers.includes(speaker)) c.err(`${path}[${i}].speaker "${cleanText(String(l.speaker), 30)}" must be one of ${speakers.join('|')}`);
    return { speaker, text: c.txt(l.text, textMax, `${path}[${i}].text`) };
  });
}

/**
 * Validate and normalise a Saga. Returns { ok, saga, errors, warnings }.
 * opts.requireBetrayals: bundled sagas must carry a betrayal for every circle member.
 * opts.keepBetrayals (default true): keep a valid `betrayals` map if present.
 */
export function validateSaga(raw, opts = {}) {
  const c = makeCtx();
  if (!isObj(raw)) return { ok: false, saga: null, errors: ['saga is not an object'], warnings: [] };
  const saga = {};
  saga.id = slug(raw.id) || 'saga';

  const realm = isObj(raw.realm) ? raw.realm : {};
  saga.realm = { name: c.txt(realm.name, LIMITS.realmName, 'realm.name'), description: c.txt(realm.description, LIMITS.realmDescription, 'realm.description') };

  // houses first: everyone else refers to them
  const housesRaw = arr(raw.houses).filter(isObj);
  if (housesRaw.length < 4 || housesRaw.length > 5) c.err(`need 4-5 houses, got ${housesRaw.length}`);
  const houseIds = new Set();
  saga.houses = housesRaw.slice(0, 5).map((h, i) => {
    const id = slug(h.id || h.name, 32);
    if (!id) c.err(`houses[${i}].id missing`);
    else if (houseIds.has(id)) c.err(`duplicate house id ${id}`);
    houseIds.add(id);
    const colors = arr(h.colors).map(normColor);
    if (colors.length < 2 || colors.slice(0, 2).some((x) => !x)) c.err(`houses[${i}].colors needs two #rrggbb colors`);
    return {
      id, name: c.txt(h.name, LIMITS.houseName, `houses[${i}].name`), sigil: c.txt(h.sigil, LIMITS.sigil, `houses[${i}].sigil`),
      colors: colors.slice(0, 2).map((x) => x || '#888888'), seat: c.txt(h.seat, LIMITS.seat, `houses[${i}].seat`),
    };
  });
  const houseRef = (v, path) => {
    const s = typeof v === 'string' ? v.trim() : '';
    const byId = saga.houses.find((h) => h.id === slug(s, 32));
    const byName = saga.houses.find((h) => h.name.toLowerCase() === s.toLowerCase() || h.name.toLowerCase() === `house ${s.toLowerCase()}`);
    const hit = byId || byName;
    if (!hit) c.err(`${path} "${cleanText(s, 40)}" is not one of the saga's houses`);
    return hit ? hit.id : '';
  };

  const u = isObj(raw.usurper) ? raw.usurper : {};
  saga.usurper = {
    name: c.txt(u.name, LIMITS.name, 'usurper.name'), title: c.txt(u.title, LIMITS.title, 'usurper.title'),
    house: houseRef(u.house, 'usurper.house'), dragon: dragon(c, u.dragon, 'usurper.dragon'), voice: c.txt(u.voice, LIMITS.voice, 'usurper.voice'),
  };

  const circleRaw = arr(raw.circle).filter(isObj);
  if (circleRaw.length !== 4) c.err(`circle needs exactly 4 members, got ${circleRaw.length}`);
  saga.circle = [];
  for (const id of CIRCLE_IDS) {
    const found = circleRaw.filter((m) => m.id === id);
    if (found.length !== 1) { c.err(`circle needs exactly one "${id}", got ${found.length}`); continue; }
    const m = found[0];
    const p = `circle.${id}`;
    saga.circle.push({
      id, name: c.txt(m.name, LIMITS.name, `${p}.name`), role: c.txt(m.role, LIMITS.role, `${p}.role`),
      house: houseRef(m.house, `${p}.house`), personality: c.txt(m.personality, LIMITS.personality, `${p}.personality`),
      voice: c.txt(m.voice, LIMITS.voice, `${p}.voice`), dragon: dragon(c, m.dragon, `${p}.dragon`),
      grievance: c.txt(m.grievance, LIMITS.grievance, `${p}.grievance`),
      foreshadow: strList(c, m.foreshadow, 3, LIMITS.foreshadow, `${p}.foreshadow`),
      barks: strList(c, m.barks, 3, LIMITS.bark, `${p}.barks`),
    });
  }
  const names = [saga.usurper.name, ...saga.circle.map((m) => m.name)].filter(Boolean).map((n) => n.toLowerCase());
  if (new Set(names).size !== names.length) c.err('the usurper and the circle members need distinct names');

  const actsRaw = arr(raw.acts).filter(isObj);
  if (actsRaw.length !== 5) c.err(`need exactly 5 acts, got ${actsRaw.length}`);
  saga.acts = [];
  for (let n = 1; n <= 5; n++) {
    const a = actsRaw.find((x) => Number(x.act) === n);
    if (!a) { c.err(`act ${n} missing`); continue; }
    const p = `acts[${n}]`;
    const act = {
      act: n, title: c.txt(a.title, LIMITS.actTitle, `${p}.title`), island: c.txt(a.island, LIMITS.island, `${p}.island`),
      intro: c.txt(a.intro, LIMITS.intro, `${p}.intro`), bossName: '', bossTitle: '',
    };
    if (n === 5) {
      act.bossName = saga.usurper.name;
      act.bossTitle = c.txt(a.bossTitle, LIMITS.title, `${p}.bossTitle`, false) || saga.usurper.title;
    } else if (n !== 4) {
      act.bossName = c.txt(a.bossName, LIMITS.name, `${p}.bossName`);
      act.bossTitle = c.txt(a.bossTitle, LIMITS.title, `${p}.bossTitle`);
    }
    saga.acts.push(act);
  }

  const intRaw = arr(raw.interludes).filter(isObj);
  if (intRaw.length !== 3) c.err(`need exactly 3 interludes, got ${intRaw.length}`);
  saga.interludes = [];
  for (const after of [1, 2, 3]) {
    const it = intRaw.find((x) => Number(x.after) === after);
    if (!it) { c.err(`interlude after act ${after} missing`); continue; }
    const p = `interludes[${after}]`;
    const ch = isObj(it.choice) ? it.choice : {};
    const optsRaw = arr(ch.options).filter(isObj);
    if (optsRaw.length < 2) c.err(`${p}.choice needs exactly 2 options, got ${optsRaw.length}`);
    if (optsRaw.length > 2) c.warn(`${p}.choice: kept the first 2 of ${optsRaw.length} options`);
    const options = optsRaw.slice(0, 2).map((o, i) => {
      const favors = String(o.favors || '').trim().toLowerCase();
      const slights = String(o.slights || '').trim().toLowerCase();
      if (!CIRCLE_IDS.includes(favors) || !CIRCLE_IDS.includes(slights)) c.err(`${p}.options[${i}] favors/slights must be circle ids`);
      else if (favors === slights) c.err(`${p}.options[${i}] favors and slights the same member`);
      return { label: c.txt(o.label, LIMITS.label, `${p}.options[${i}].label`), favors, slights };
    });
    if (options.length === 2 && options[0].label && options[0].label === options[1].label) c.err(`${p} options need different labels`);
    saga.interludes.push({
      after,
      lines: lineList(c, it.lines, { min: 1, max: 8, speakers: INTERLUDE_SPEAKERS, textMax: LIMITS.line, path: `${p}.lines` }),
      choice: { prompt: c.txt(ch.prompt, LIMITS.prompt, `${p}.choice.prompt`), options },
    });
  }

  const ep = isObj(raw.epilogues) ? raw.epilogues : {};
  saga.epilogues = { win: c.txt(ep.win, LIMITS.epilogue, 'epilogues.win'), lose: c.txt(ep.lose, LIMITS.epilogue, 'epilogues.lose') };

  if (opts.keepBetrayals !== false && isObj(raw.betrayals)) {
    const betrayals = {};
    for (const id of CIRCLE_IDS) {
      const b = raw.betrayals[id];
      if (!isObj(b)) continue;
      const p = `betrayals.${id}`;
      const lines = lineList(c, b.lines, { min: 3, max: 14, speakers: SCENE_SPEAKERS, textMax: LIMITS.sceneLine, path: `${p}.lines` });
      if (!lines.some((l) => l.speaker === id)) c.err(`${p} the traitor never speaks`);
      betrayals[id] = {
        motive: c.txt(b.motive, LIMITS.motive, `${p}.motive`),
        bossTitle: c.txt(b.bossTitle, LIMITS.title, `${p}.bossTitle`, false),
        lines,
        taunts: strList(c, b.taunts, 3, LIMITS.taunt, `${p}.taunts`),
      };
    }
    if (Object.keys(betrayals).length) saga.betrayals = betrayals;
  }
  if (opts.requireBetrayals) {
    for (const id of CIRCLE_IDS) if (!saga.betrayals || !saga.betrayals[id]) c.err(`betrayals.${id} missing`);
  }
  return { ok: c.errors.length === 0, saga, errors: c.errors, warnings: c.warnings };
}

/**
 * Validate an AI betrayal against its saga. Returns { ok, betrayal, errors }.
 * The boss is always the traitor in person, so bossName is the member's name whatever the model wrote.
 */
export function validateBetrayal(raw, saga) {
  const c = makeCtx();
  if (!isObj(raw)) return { ok: false, betrayal: null, errors: ['betrayal is not an object'] };
  const traitor = String(raw.traitor || '').trim().toLowerCase();
  const m = saga && Array.isArray(saga.circle) ? saga.circle.find((x) => x.id === traitor) : null;
  if (!CIRCLE_IDS.includes(traitor) || !m) return { ok: false, betrayal: null, errors: [`traitor "${cleanText(String(raw.traitor), 30)}" must be a circle id`] };
  const lines = lineList(c, raw.lines || (isObj(raw.scene) ? raw.scene.lines : null), { min: 4, max: 14, speakers: SCENE_SPEAKERS, textMax: LIMITS.sceneLine, path: 'lines' });
  if (!lines.some((l) => l.speaker === traitor)) c.err('the traitor never speaks in the scene');
  const betrayal = {
    traitor,
    motive: c.txt(raw.motive, LIMITS.motive, 'motive'),
    scene: { lines },
    bossName: m.name,
    bossTitle: c.txt(raw.bossTitle, LIMITS.title, 'bossTitle', false) || `Oathbreaker, Rider of ${m.dragon.name}`,
    taunts: strList(c, raw.taunts, 3, LIMITS.taunt, 'taunts'),
  };
  return { ok: c.errors.length === 0, betrayal, errors: c.errors };
}

/** Validate an AI WavePlan: clamped to the act (groups trimmed, never rejected for size); needs text. */
export function validateWavePlan(raw, act) {
  const plan = clampWavePlan(raw, act);
  if (!plan) return { ok: false, plan: null, errors: ['no usable enemy groups'] };
  const errors = [];
  if (!plan.analysis) errors.push('analysis is required');
  if (!plan.taunt) errors.push('taunt is required');
  if (!plan.tactic) plan.tactic = 'Counterstrike';
  return { ok: errors.length === 0, plan, errors };
}

/** Validate an AI BossPlan: exactly 3 phases at the fixed thresholds with 2-4 known moves each; needs text. */
export function validateBossPlan(raw, act) {
  const plan = clampBossPlan(raw, act);
  if (!plan) return { ok: false, plan: null, errors: ['no boss phases'] };
  const errors = [];
  if (!plan.analysis) errors.push('analysis is required');
  if (!plan.taunt) errors.push('taunt is required');
  return { ok: errors.length === 0, plan, errors };
}

// ---------------------------------------------------------------------------------------------------------
// JSON Schemas for structured output.

const S = { type: 'string' };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const list = (items) => ({ type: 'array', items });
const DRAGON = obj({ name: S, color: S });
const LINE = (speakers) => obj({ speaker: { type: 'string', enum: speakers }, text: S });

export const SAGA_JSON_SCHEMA = obj({
  realm: obj({ name: S, description: S }),
  usurper: obj({ name: S, title: S, house: S, dragon: DRAGON, voice: S }),
  houses: list(obj({ id: S, name: S, sigil: S, colors: list(S), seat: S })),
  circle: list(obj({
    id: { type: 'string', enum: CIRCLE_IDS }, name: S, role: S, house: S, personality: S, voice: S, dragon: DRAGON,
    grievance: S, foreshadow: list(S), barks: list(S),
  })),
  acts: list(obj({ act: { type: 'integer' }, title: S, island: S, intro: S, bossName: S, bossTitle: S })),
  interludes: list(obj({
    after: { type: 'integer' },
    lines: list(LINE(INTERLUDE_SPEAKERS)),
    choice: obj({ prompt: S, options: list(obj({ label: S, favors: { type: 'string', enum: CIRCLE_IDS }, slights: { type: 'string', enum: CIRCLE_IDS } })) }),
  })),
  epilogues: obj({ win: S, lose: S }),
});

export const BETRAYAL_JSON_SCHEMA = obj({
  traitor: { type: 'string', enum: CIRCLE_IDS },
  motive: S,
  bossTitle: S,
  lines: list(LINE(SCENE_SPEAKERS)),
  taunts: list(S),
});

export const WAVE_JSON_SCHEMA = obj({
  analysis: S,
  tactic: S,
  taunt: S,
  groups: list(obj({
    type: { type: 'string', enum: ENEMY_TYPES }, count: { type: 'integer' },
    formation: { type: 'string', enum: FORMATIONS }, approach: { type: 'string', enum: APPROACHES }, behavior: { type: 'string', enum: BEHAVIORS },
  })),
});

export const BOSS_JSON_SCHEMA = obj({
  analysis: S,
  taunt: S,
  phases: list(obj({
    hpBelow: { type: 'number' },
    moves: list({ type: 'string', enum: BOSS_MOVES }),
    aggression: { type: 'number' },
    adds: obj({ type: { type: 'string', enum: ADD_TYPES }, count: { type: 'integer' } }),
  })),
});

export { TEXT_LIMITS };
