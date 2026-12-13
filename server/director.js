// AI role 2: the WAR DIRECTOR. Turns the player's telemetry into the next WavePlan / BossPlan that counters
// their habits, with a short analysis (shown in the AI panel) and an in-voice taunt. Must be fast: low effort,
// a hard deadline for the whole call (retry only if time is left), and the caller falls back to the rule director.
import { callJson, AiError, NO_RETRY } from './llm.js';
import { validateWavePlan, validateBossPlan, WAVE_JSON_SCHEMA, BOSS_JSON_SCHEMA } from './schema.js';
import { retrieveTactics, formatForPrompt, sourcesForClient } from './rag.js';
import {
  ENEMY_TYPES, ENEMY_COST, FORMATIONS, APPROACHES, BEHAVIORS, BOSS_MOVES, ADD_TYPES, WAVE_BUDGET, WAVE_LIMITS,
  normalizeTelemetry, readHabits, maxAdds, clampAct,
} from '../public/js/game/director-rules.js';

/** Who is talking, from the saga when we have one. */
export function speakerProfile(saga, speaker, traitorId) {
  if (speaker === 'traitor') {
    const m = saga && Array.isArray(saga.circle) ? saga.circle.find((x) => x.id === traitorId) : null;
    return m
      ? `${m.name}, the player's former ${m.id} (${m.role}), who just betrayed them at the feast. Voice: ${m.voice} Grievance: ${m.grievance}`
      : 'a member of the player\'s inner circle who just betrayed them: intimate, bitter, knows their habits.';
  }
  const u = saga && saga.usurper;
  return u ? `${u.name}, ${u.title}, the usurper. Voice: ${u.voice}` : 'the usurper: cold, courteous, certain of victory.';
}

export function directorSystemPrompt() {
  return `You are the WAR DIRECTOR of EMBER THRONE, an aerial dragon-rider combat game. You read the player's telemetry and design the next fight to counter their habits. You are an adaptive opponent, not a sadist: the fight must be beatable, but the player's favourite trick should stop working.

VOCABULARY (use nothing else)
- Enemy types and their cost: ${ENEMY_TYPES.map((t) => `${t} ${ENEMY_COST[t]}`).join(', ')}. wyvern = fast melee biter; spitter = ranged wyvern firing acid bolts; elite = armoured wyvern lieutenant; airship = slow gunship with ballista volleys and high HP; tower = static ballista on an island top.
- Formations: ${FORMATIONS.join(', ')}. Approaches: ${APPROACHES.join(', ')} (clouds = rising out of the forest and the valley mist below). Behaviours: ${BEHAVIORS.join(', ')}.
- Wave limits: ${WAVE_LIMITS.minGroups}-${WAVE_LIMITS.maxGroups} groups, count ${WAVE_LIMITS.minCount}-${WAVE_LIMITS.maxCount} per group, at most ${WAVE_LIMITS.maxTowers} towers per wave; total cost (sum of count x cost) within the act budget: ${Object.entries(WAVE_BUDGET).map(([a, b]) => `act ${a}: ${b}`).join(', ')}. Spend most of the budget.
- Boss moves: ${BOSS_MOVES.join(', ')}. A boss plan has exactly 3 phases with hpBelow 1.0, 0.66 and 0.33; each phase has 2-4 moves, an aggression from 0 to 1, and adds (type ${ADD_TYPES.join('/')}, count 0 for none).

WAR MANUAL
- Each request includes pages of the usurper's war manual, retrieved for this player's detected habits (RAG). Build the counter from those pages first; combine them, and invent only within the vocabulary above. Say which page you followed in the analysis.
- General rules: the fight must stay beatable; a struggling or dying player gets a little less pressure, a cruising one gets more.

OUTPUT
- "analysis": 1-2 sentences for a spectator panel: what the player habitually does (quote the real numbers) and how this plan answers it.
- "tactic" (waves only): a 2-4 word name for the plan.
- "taunt": ONE line, under 140 characters, in the speaker's voice, addressed to the player, referring to what they actually did. No stage directions.`;
}

export function directorUserPrompt({ kind, act, wave, telemetry, speaker, saga, traitorId, problems = null, manual = null }) {
  const a = clampAct(act);
  const t = normalizeTelemetry(telemetry);
  const detected = readHabits(t);
  const habits = detected.map((h) => `${h.id} (${h.weight})`).join(', ');
  const pages = manual || retrieveTactics(detected, t);
  const lines = [
    kind === 'boss'
      ? `Design the act ${a} BOSS fight (boss: ${speaker === 'traitor' ? 'the traitor on their dragon' : bossLabel(saga, a)}). Adds per phase at most ${maxAdds(a, 'wyvern')} wyverns / ${maxAdds(a, 'spitter')} spitters / ${maxAdds(a, 'elite')} elites.`
      : `Design act ${a}, wave ${wave} of 2. Budget: ${WAVE_BUDGET[a]} points.`,
    `Speaker of the taunt: ${speakerProfile(saga, speaker, traitorId)}`,
    `Telemetry for this act so far: ${JSON.stringify(t)}`,
    `Habit signals detected by code (strongest first): ${habits}.`,
    formatForPrompt('WAR MANUAL PAGES retrieved for these habits:', pages.docs),
  ];
  if (problems && problems.length) lines.push(`Your previous plan was rejected: ${problems.slice(0, 5).join('; ')}. Fix it.`);
  return lines.join('\n');
}

/** The war-manual pages for this telemetry (also returned to the browser when the rule director answers). */
export function directorManual(telemetry) {
  const t = normalizeTelemetry(telemetry);
  return retrieveTactics(readHabits(t), t);
}

function bossLabel(saga, act) {
  const a = saga && Array.isArray(saga.acts) ? saga.acts.find((x) => x.act === act) : null;
  return a && a.bossName ? `${a.bossName}, ${a.bossTitle}` : 'an enemy commander on a war-dragon';
}

/**
 * Ask the model for a plan. Returns { plan, attempts, ms }. The whole call (retry included) must finish within
 * deps.timeoutMs; a retry happens only on invalid output and only with at least 1.5s left.
 */
export async function directPlan({ kind, act, wave, telemetry, speaker, saga, traitorId, deps }) {
  const t0 = Date.now();
  const manual = directorManual(telemetry);
  const deadline = t0 + deps.timeoutMs;
  const isBoss = kind === 'boss';
  let problems = null;
  let lastErr = null;
  for (let attempts = 1; attempts <= 2; attempts++) {
    const left = deadline - Date.now();
    if (attempts > 1 && left < 1500) break;
    try {
      const res = await callJson({
        client: deps.client, model: deps.model, fallbacks: deps.fallbacks,
        system: directorSystemPrompt(),
        messages: [{ role: 'user', content: directorUserPrompt({ kind, act, wave, telemetry, speaker, saga, traitorId, problems, manual }) }],
        schema: isBoss ? BOSS_JSON_SCHEMA : WAVE_JSON_SCHEMA,
        effort: 'low', maxTokens: 4000, timeout: left,
      });
      const v = isBoss ? validateBossPlan(res.data, act) : validateWavePlan(res.data, act);
      if (v.ok) return { plan: v.plan, attempts, ms: Date.now() - t0, rag: sourcesForClient(manual) };
      problems = v.errors;
      lastErr = Object.assign(new AiError('invalid plan', 'invalid'), { problems });
    } catch (err) {
      lastErr = err;
      if (err && NO_RETRY.has(err.kind)) break;
    }
  }
  throw lastErr || new AiError('failed');
}
