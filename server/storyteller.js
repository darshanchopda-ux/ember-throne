// AI role 1: the STORYTELLER. Writes a whole Saga, and later the act-4 betrayal scene that pays off the
// traitor's foreshadowing. Every output is validated; one retry with the problems listed, then the caller
// falls back (bundled saga / offline betrayal).
import crypto from 'node:crypto';
import { callJson, AiError, NO_RETRY } from './llm.js';
import { validateSaga, validateBetrayal, SAGA_JSON_SCHEMA, BETRAYAL_JSON_SCHEMA } from './schema.js';
import { CIRCLE_IDS, normalizeChoices, tallyChoices, chooseTraitor } from '../public/js/game/story-rules.js';
import { retrieveLore, retrieveBetrayals, formatForPrompt, sourcesForClient } from './rag.js';

export function goreRule(gore) {
  return gore
    ? 'VIOLENCE: gore is ON. Violence may be grim and bloody, at the level of a prestige fantasy drama: wounds, blood and death are named plainly when the story needs them. Never linger on gore for its own sake; no torture scenes, no sexual violence.'
    : 'VIOLENCE: gore is OFF. Keep violence intense but not graphic: death, fire and falls happen and carry weight, but describe consequence, dread and loss, not wounds or blood.';
}

const REALM_SEEDS = [
  'basalt gorges filled with boiling fog, their castles linked by chain bridges',
  'glacier peaks under a permanent aurora, where the eyries are carved into blue ice',
  'red sandstone canyons and mesas above a salt desert, with eyries cut into the canyon walls',
  'a flooded kingdom where only the high valleys and their bell-tower castles stand above the lakes',
  'volcanic island-peaks whose eyries are warmed by vents, ringed by ash clouds and obsidian quarries',
  'a jungle canopy so high it is its own sky, with temple-peaks rising out of it',
  'terraced vineyard mountains of an old merchant republic, all banks, guilds and debts',
  'a holy mountain range where a priesthood anoints the riders, and faith is a weapon',
  'storm-wrapped cliffs on the edge of the known world, with lighthouse fortresses',
  'white chalk peaks and copper-roofed citadels around a crescent-shaped valley',
];
const TWISTS = [
  'the usurper was the queen\'s own sworn shield',
  'the usurper is the queen\'s widower, and claims she died of fever',
  'the usurper is a high priest who says the gods condemned the queen',
  'the usurper is the queen\'s half-sister, legitimate by an older law',
  'the usurper is a banker-lord who bought the other houses one debt at a time',
  'the usurper is a celebrated war hero who believes the queen was losing the realm',
  'the usurper is the regent who raised the heir, and offers the heir a place at his side',
];
const pick = (list, rng) => list[Math.floor(rng() * list.length)];

export function sagaSystemPrompt(gore) {
  return `You are the STORYTELLER of EMBER THRONE, a dark aerial war epic: dragon riders duel over high mountain valleys: castles on crags, dark pine forests, rivers, snow-capped peaks and morning mist. The player is a sworn dragon rider of a murdered queen's house, fighting the usurper who took her throne. Write in the register of grim political fantasy: grey loyalties, debts, marriages, hostages, old wounds, people who are right for the wrong reasons. No modern slang, no winks, no comic relief that undercuts the stakes. Address the player as "you" in narration; the player has no name.

STRUCTURE (fixed by the game; every count is checked by code)
- 5 acts. Each act is fought over one named island: two waves of enemy riders and wyverns, then a boss. "intro" is 2-4 sentences read before the act. Acts 1-3 name a boss (an enemy commander on a dragon or war-wyvern) in bossName and bossTitle. Act 4: bossName and bossTitle are empty strings, because act 4's boss is the traitor, decided later. Act 5's boss is the usurper: use the usurper's name.
- Act 4 opens at a FEAST where one of the player's inner circle betrays them. The act-4 intro sets up the feast and the unease, without revealing who will betray.
- The inner circle: exactly 4 members with ids mentor, sibling, heir, spymaster. mentor = the veteran rider who trained the player; sibling = the player's brother or sister, also a rider; heir = the murdered queen's surviving child and the cause's figurehead; spymaster = the cause's master of whispers. Every one of them rides a dragon.
- Each member has a private "grievance": a concrete, specific reason they COULD betray the player (a hostage, a debt, a slight, a secret, a promise from the usurper). Make all four plausible: any of them may turn out to be the traitor.
- "foreshadow": exactly 3 short lines (under 200 characters), each a concrete, observable hint at that member's grievance: something they say, carry, do, or know that they should not. Hints, not confessions. Write them as narration or as quoted speech. A careful player should be able to work it out afterwards.
- "barks": exactly 3 short in-battle radio lines (under 100 characters) in that member's voice.
- 3 interludes, after acts 1, 2 and 3. Each has 2-6 dialogue "lines" (speaker is a circle id or "narrator") and one "choice" with exactly 2 options. Each option favors one circle member and slights a different one (favors != slights). Choices must be genuinely hard, political and personal, with both options defensible; the slighted member should have a reason to remember it. Across the 3 interludes, spread the slights so that any member could end up the most wronged.
- 4 or 5 great houses, each with an id (lowercase slug), name, sigil, two colors (#rrggbb) and a seat. The usurper and every circle member belong to one of these houses: refer to it by its house id.
- Dragons: a name and a color (#rrggbb). Make every dragon's color distinct and readable against a pale sky.
- "voice" describes how someone speaks (cadence, vocabulary, habits), used later to write their lines.
- "epilogues": "win" (the usurper falls; what it cost; what the betrayal leaves behind) and "lose" (the player falls; what the realm becomes). 3-5 sentences each.

QUALITY
- Concrete names for people, places, dragons and objects; no generic "dark lord". No two characters share a name or sound alike.
- Dialogue is sharp and in character; people talk around what they want.
- The usurper is intelligent and has a case. They frighten because they are reasonable.
- Lengths: realm description 2-3 sentences; grievance 1-2 sentences; act intros 2-4 sentences; dialogue lines under 300 characters.

${goreRule(gore)}`;
}

/** Pick the saga's seeds and retrieve the realm lore that fits them (RAG). */
export function sagaSeeds(rng = Math.random) {
  const realm = pick(REALM_SEEDS, rng);
  const twist = pick(TWISTS, rng);
  return { realm, twist, lore: retrieveLore(`${realm} ${twist} eyrie dragons houses castle`, 3) };
}

export function sagaUserPrompt({ exclude = [], rng = Math.random, problems = null, seeds = null } = {}) {
  const sd = seeds || sagaSeeds(rng);
  const lines = [
    `Write a new saga. Realm seed: ${sd.realm}. Political seed: ${sd.twist}.`,
    formatForPrompt('REALM LORE retrieved from the chronicle archive (weave at least two of these customs into the saga):', sd.lore.docs),
  ];
  const avoid = exclude.filter((x) => typeof x === 'string' && x).slice(0, 10);
  if (avoid.length) lines.push(`Do not reuse names or premises from these earlier sagas: ${avoid.join('; ')}.`);
  if (problems && problems.length) {
    lines.push('YOUR PREVIOUS ATTEMPT FAILED VALIDATION. Fix every one of these problems and write the whole saga again:');
    for (const p of problems.slice(0, 12)) lines.push(`- ${p}`);
  }
  return lines.join('\n');
}

/** Run attempt() up to twice; a timeout or a refusal is not retried (time is spent / the answer is no). */
async function twoTries(attempt) {
  let problems = null;
  let lastErr = null;
  for (let attempts = 1; attempts <= 2; attempts++) {
    try {
      return { ...(await attempt(problems)), attempts };
    } catch (err) {
      lastErr = err;
      problems = err && err.problems ? err.problems : null;
      if (err && NO_RETRY.has(err.kind)) break;
    }
  }
  throw lastErr || new AiError('failed');
}

const invalid = (problems) => Object.assign(new AiError('validation failed', 'invalid'), { problems });

/** Generate a validated Saga (no `betrayals`: the betrayal is written live). Returns { saga, attempts, ms }. */
export async function generateSaga({ gore = false, exclude = [], deps }) {
  const rng = deps.rng || Math.random;
  const t0 = Date.now();
  const seeds = sagaSeeds(rng);
  const out = await twoTries(async (problems) => {
    const res = await callJson({
      client: deps.client, model: deps.model, fallbacks: deps.fallbacks,
      system: sagaSystemPrompt(gore),
      messages: [{ role: 'user', content: sagaUserPrompt({ exclude, rng, problems, seeds }) }],
      schema: SAGA_JSON_SCHEMA, effort: 'medium', maxTokens: 16000, timeout: deps.timeoutMs,
    });
    const v = validateSaga(res.data, { keepBetrayals: false });
    if (!v.ok) throw invalid(v.errors);
    v.saga.id = `ai-${crypto.randomBytes(5).toString('hex')}`;
    return { saga: v.saga };
  });
  return { saga: out.saga, attempts: out.attempts, ms: Date.now() - t0, rag: sourcesForClient(seeds.lore) };
}

// ---------------------------------------------------------------------------------------------------------
// Betrayal

export function betrayalSystemPrompt(gore) {
  return `You are the STORYTELLER of EMBER THRONE, a dark aerial war epic. Act 4 opens at a feast where one member of the player's inner circle betrays them, then flees to the sky on their dragon to become act 4's boss. You decide who betrays and write that scene.

WHO
- Usually the member the player slighted most through their choices. Break ties by drama: who has the most to lose, whose foreshadowing is strongest. "traitor" must be one of: ${CIRCLE_IDS.join(', ')}.

THE SCENE ("lines", 6-10 lines)
- speaker is a circle id, "narrator", or "usurper" (only if the usurper is actually present, e.g. their forces arrive or a message is read).
- The traitor must speak, in their established voice. Other circle members may react.
- Pay off the traitor's foreshadowing explicitly: call back at least two of their foreshadow hints (the object, the words, the thing they knew), so the player feels "it was there all along".
- Name the player's choices that wounded them: which interlude decision, and what it cost them.
- End with the traitor taking to the air on their dragon, leaving the player to follow.
- Address the player as "you"; the player has no name and does not speak.
- Dialogue lines under 300 characters; narrator lines 1-2 sentences.

ALSO
- "motive": 1-2 sentences: the real reason, in plain words.
- "bossTitle": the epithet the traitor fights under (e.g. "the Lantern-Breaker"); do not repeat their name.
- "taunts": exactly 3 short in-battle lines (under 140 characters) in the traitor's voice, addressed to the player, each referring to something specific from the scene or their grievance.
- Grey, not cartoonish: the traitor believes they are right, and the player should half-agree.

${goreRule(gore)}`;
}

/** Only the saga facts the betrayal needs, plus the player's choices spelled out. */
/** Betrayal precedents that fit how the circle was treated (RAG). */
export function betrayalPrecedents(saga, choices) {
  const picked = normalizeChoices(saga, choices);
  const words = picked.map((c) => {
    const it = saga.interludes.find((i) => i.after === c.after);
    const opt = it && it.choice.options[c.option];
    const slighted = saga.circle.find((m) => m.id === c.slights);
    return `${opt ? opt.label : ''} slighted ${slighted ? `${slighted.role} ${slighted.grievance}` : ''}`;
  });
  return retrieveBetrayals(words.join(' ') || 'slighted honour', 3);
}

export function betrayalUserPrompt({ saga, choices, problems = null, precedents = null }) {
  const picked = normalizeChoices(saga, choices);
  const tally = tallyChoices(saga, choices);
  const suggested = chooseTraitor(saga, choices);
  const name = (id) => (saga.circle.find((m) => m.id === id) || {}).name || id;
  const facts = {
    realm: saga.realm.name,
    usurper: { name: saga.usurper.name, title: saga.usurper.title, voice: saga.usurper.voice },
    feastAct: saga.acts.find((a) => a.act === 4),
    circle: saga.circle.map((m) => ({
      id: m.id, name: m.name, role: m.role, house: m.house, personality: m.personality, voice: m.voice,
      dragon: m.dragon.name, grievance: m.grievance, foreshadow: m.foreshadow,
    })),
  };
  const choiceLines = picked.length
    ? picked.map((c) => {
      const it = saga.interludes.find((i) => i.after === c.after);
      const opt = it && it.choice.options[c.option];
      return `- After act ${c.after}: "${it ? it.choice.prompt : ''}" The player chose "${opt ? opt.label : '?'}", favouring ${name(c.favors)} (${c.favors}) and slighting ${name(c.slights)} (${c.slights}).`;
    })
    : ['- (The player made no recorded choices.)'];
  const lines = [
    'SAGA (JSON):',
    JSON.stringify(facts),
    '',
    'THE PLAYER\'S CHOICES:',
    ...choiceLines,
    '',
    `Slight tally: ${CIRCLE_IDS.map((id) => `${id} slighted ${tally[id].slights}x, favoured ${tally[id].favors}x`).join('; ')}.`,
    `By the numbers the traitor would be: ${suggested} (${name(suggested)}).`,
    '',
    formatForPrompt('BETRAYAL PRECEDENTS retrieved from the songs (use the one that fits the traitor\'s motive best):', (precedents || betrayalPrecedents(saga, choices)).docs),
  ];
  if (problems && problems.length) {
    lines.push('', 'YOUR PREVIOUS ATTEMPT FAILED VALIDATION. Fix every one of these problems:');
    for (const p of problems.slice(0, 10)) lines.push(`- ${p}`);
  }
  return lines.join('\n');
}

/** Write the betrayal with the AI. Returns { betrayal, attempts, ms }. */
export async function writeBetrayal({ saga, choices, gore = false, deps }) {
  const t0 = Date.now();
  const precedents = betrayalPrecedents(saga, choices);
  const out = await twoTries(async (problems) => {
    const res = await callJson({
      client: deps.client, model: deps.model, fallbacks: deps.fallbacks,
      system: betrayalSystemPrompt(gore),
      messages: [{ role: 'user', content: betrayalUserPrompt({ saga, choices, problems, precedents }) }],
      schema: BETRAYAL_JSON_SCHEMA, effort: 'medium', maxTokens: 8000, timeout: deps.timeoutMs,
    });
    const v = validateBetrayal(res.data, saga);
    if (!v.ok) throw invalid(v.errors);
    return { betrayal: v.betrayal };
  });
  return { betrayal: out.betrayal, attempts: out.attempts, ms: Date.now() - t0, rag: sourcesForClient(precedents) };
}
