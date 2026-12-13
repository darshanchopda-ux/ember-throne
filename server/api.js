// Ember Throne AI routes: status, bundled sagas, saga generation (Storyteller), betrayal (Storyteller) and the
// War Director. Every AI path has an offline answer, so these routes only fail on bad input. Responses always
// say where the content came from (`source`). Keys never leave the process and never reach the logs.
import {
  aiEnabled, directorTimeoutMs, getClient, modelNames, provider, refusalFallbackEnabled, sagaGenEnabled, secretValues, timeoutMs,
} from './llm.js';
import { rateLimit } from './limits.js';
import { validateSaga } from './schema.js';
import { loadBundledSagas } from './sagas.js';
import { generateSaga, writeBetrayal } from './storyteller.js';
import { directPlan, directorManual } from './director.js';
import { sourcesForClient } from './rag.js';
import { planWave, planBoss, normalizeTelemetry, clampAct } from '../public/js/game/director-rules.js';
import { CIRCLE_IDS, normalizeChoices, offlineBetrayal } from '../public/js/game/story-rules.js';

const STORE_MAX = 200;
const STORE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CONCURRENT_SAGAS = 3;

export function redact(text) {
  let t = String(text);
  for (const key of secretValues()) t = t.split(key).join('[redacted]');
  return t.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]');
}

function logFail(what, err) {
  // Never log prompts, bodies, headers or keys: only the error class and a short, redacted message.
  const detail = err && err.message ? ` (${redact(String(err.message).slice(0, 80))})` : '';
  console.warn(`[ember] ${what} failed: ${err && err.name ? err.name : 'Error'}${detail}`);
  if (err && Array.isArray(err.problems) && err.problems.length) console.warn(`[ember]   problems: ${redact(err.problems.slice(0, 3).join(' | '))}`);
}

export function createApi({ client: injectedClient, bundled, now = () => Date.now() } = {}) {
  const sagas = bundled || loadBundledSagas();
  const bundledById = new Map(sagas.map((s) => [s.id, s]));
  const generated = new Map(); // id -> { saga, at, traitor }
  let running = 0;

  const enabled = () => (injectedClient ? process.env.EMBER_FORCE_OFFLINE !== '1' : aiEnabled());
  const client = () => injectedClient || getClient();
  const deps = (model, timeout) => ({ client: client(), model, timeoutMs: timeout, fallbacks: refusalFallbackEnabled() });

  function sweep() {
    const t = now();
    for (const [id, rec] of generated) if (t - rec.at > STORE_TTL_MS) generated.delete(id);
    while (generated.size > STORE_MAX) generated.delete(generated.keys().next().value);
  }
  function remember(saga) {
    sweep();
    generated.set(saga.id, { saga, at: now(), traitor: null });
  }
  function lookup(id) {
    if (typeof id !== 'string') return null;
    if (bundledById.has(id)) return { saga: bundledById.get(id), rec: null };
    const rec = generated.get(id);
    if (rec && now() - rec.at <= STORE_TTL_MS) return { saga: rec.saga, rec };
    return null;
  }

  const limits = {
    bundled: rateLimit({ windowMs: 60_000, max: 30, key: 'sagas' }),
    sagaMinute: rateLimit({ windowMs: 60_000, max: 4, key: 'saga-minute' }),
    sagaHour: rateLimit({ windowMs: 60 * 60_000, max: 20, key: 'saga-hour' }),
    betrayal: rateLimit({ windowMs: 60_000, max: 8, key: 'betrayal' }),
    director: rateLimit({ windowMs: 60_000, max: 40, key: 'director' }),
  };

  const api = {
    status() {
      const m = modelNames();
      const on = enabled();
      return {
        ai: on,
        provider: on ? (injectedClient ? 'custom' : provider()) : null,
        model: on ? m.director : null,
        storyModel: on ? m.story : null,
        timeoutMs: timeoutMs(),
        directorTimeoutMs: directorTimeoutMs(),
        sagaGen: on && sagaGenEnabled(),
        refusalFallback: on && refusalFallbackEnabled(),
        bundledSagas: sagas.length,
      };
    },

    bundledSagas(req, res) {
      res.json(sagas);
    },

    async saga(req, res) {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const gore = body.gore === true;
      const exclude = (Array.isArray(body.exclude) ? body.exclude : [body.exclude]).filter((x) => typeof x === 'string').slice(0, 20);
      const fallback = (reason) => {
        if (!sagas.length) return res.status(503).json({ error: 'no_sagas' });
        const fresh = sagas.filter((s) => !exclude.includes(s.id));
        const pool = fresh.length ? fresh : sagas;
        return res.json({ source: 'bundled', reason, saga: pool[Math.floor(Math.random() * pool.length)] });
      };
      if (!enabled()) return fallback('no_ai');
      if (!sagaGenEnabled()) return fallback('disabled');
      if (running >= MAX_CONCURRENT_SAGAS) return fallback('busy');
      running += 1;
      try {
        const avoid = sagas.map((s) => s.realm.name).concat(exclude.map((id) => (lookup(id) ? lookup(id).saga.realm.name : '')).filter(Boolean));
        const out = await generateSaga({ gore, exclude: [...new Set(avoid)], deps: deps(modelNames().story, timeoutMs()) });
        remember(out.saga);
        return res.json({ source: 'ai', saga: out.saga, attempts: out.attempts, ms: out.ms, rag: out.rag });
      } catch (err) {
        logFail('saga generation', err);
        return fallback(err && err.kind === 'timeout' ? 'timeout' : 'ai_failed');
      } finally {
        running -= 1;
      }
    },

    async betrayal(req, res) {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      let found = lookup(body.sagaId);
      if (!found && body.saga !== undefined) {
        const v = validateSaga(body.saga);
        if (!v.ok) return res.status(400).json({ error: 'invalid_saga', problems: v.errors.slice(0, 5) });
        found = { saga: v.saga, rec: null };
      }
      if (!found) return res.status(404).json({ error: 'unknown_saga' });
      const { saga, rec } = found;
      const choices = normalizeChoices(saga, body.choices);
      const gore = body.gore === true;
      const offline = (reason) => {
        const b = offlineBetrayal(saga, choices);
        if (rec) rec.traitor = b.traitor;
        return res.json({ source: 'offline', reason, ...b });
      };
      if (!enabled()) return offline('no_ai');
      try {
        const out = await writeBetrayal({ saga, choices, gore, deps: deps(modelNames().story, timeoutMs()) });
        if (rec) rec.traitor = out.betrayal.traitor;
        return res.json({ source: 'ai', ...out.betrayal, attempts: out.attempts, ms: out.ms, rag: out.rag });
      } catch (err) {
        logFail('betrayal', err);
        return offline(err && err.kind === 'timeout' ? 'timeout' : 'ai_failed');
      }
    },

    async director(req, res) {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const kind = body.kind === undefined ? 'wave' : body.kind;
      if (kind !== 'wave' && kind !== 'boss') return res.status(400).json({ error: 'kind' });
      const actN = Number(body.act);
      if (!Number.isInteger(actN) || actN < 1 || actN > 5) return res.status(400).json({ error: 'act' });
      const act = clampAct(actN);
      const wave = Number(body.wave) === 2 ? 2 : 1;
      const speaker = body.speaker === 'traitor' || body.speaker === 'usurper' ? body.speaker : act === 4 ? 'traitor' : 'usurper';
      const telemetry = normalizeTelemetry(body.telemetry);
      const found = lookup(body.sagaId);
      const traitorId = CIRCLE_IDS.includes(body.traitor) ? body.traitor : found && found.rec ? found.rec.traitor : null;
      const rules = (reason) => res.json({
        source: 'rules', reason, rag: sourcesForClient(directorManual(telemetry)),
        plan: kind === 'boss' ? planBoss(act, telemetry, speaker) : planWave(act, wave, telemetry, speaker),
      });
      if (!enabled()) return rules('no_ai');
      try {
        const out = await directPlan({
          kind, act, wave, telemetry, speaker, saga: found ? found.saga : null, traitorId,
          deps: deps(modelNames().director, directorTimeoutMs()),
        });
        return res.json({ source: 'ai', plan: out.plan, ms: out.ms, rag: out.rag });
      } catch (err) {
        logFail('director', err);
        return rules(err && err.kind === 'timeout' ? 'timeout' : 'ai_failed');
      }
    },

    mount(app) {
      app.get('/api/status', (req, res) => res.json(api.status()));
      app.get('/api/sagas/bundled', limits.bundled, (req, res) => api.bundledSagas(req, res));
      app.post('/api/saga', limits.sagaMinute, limits.sagaHour, (req, res) => api.saga(req, res));
      app.post('/api/betrayal', limits.betrayal, (req, res) => api.betrayal(req, res));
      app.post('/api/director', limits.director, (req, res) => api.director(req, res));
    },
  };
  return api;
}
