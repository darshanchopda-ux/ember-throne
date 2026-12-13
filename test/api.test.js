import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { createApi, redact } from '../server/api.js';
import { SAGA_JSON_SCHEMA, BETRAYAL_JSON_SCHEMA, WAVE_JSON_SCHEMA, BOSS_JSON_SCHEMA } from '../server/schema.js';
import { WAVE_BUDGET, planCost } from '../public/js/game/director-rules.js';

const rawSaga = JSON.parse(fs.readFileSync(new URL('../data/sagas/02-drowned-bells.json', import.meta.url), 'utf8'));
const aiSaga = () => { const s = JSON.parse(JSON.stringify(rawSaga)); delete s.id; delete s.betrayals; return s; };
const out = (obj, extra = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 1, output_tokens: 1 }, ...extra });
const BETRAYAL = {
  traitor: 'spymaster', motive: 'The Bank owns his family.', bossTitle: 'the Last Payment',
  lines: [
    { speaker: 'narrator', text: 'The counting-house falls silent.' }, { speaker: 'spymaster', text: 'Everything has a price, my dear.' },
    { speaker: 'heir', text: 'Orsolo, stop talking.' }, { speaker: 'narrator', text: 'Tallyman rises over the harbour.' },
  ],
  taunts: ['One.', 'Two.', 'Three.'],
};
const WAVE = { analysis: 'The rider breathes fire at 18m; spitters will kite.', tactic: 'Acid Screen', taunt: 'Burn what you cannot reach, child.', groups: [{ type: 'spitter', count: 30, formation: 'line', approach: 'front', behavior: 'kite' }, { type: 'dragon', count: 2 }] };
const BOSS = { analysis: 'High flyer; boss rises from the clouds.', taunt: 'Look down.', phases: [{ hpBelow: 1, moves: ['cloud_ambush', 'fireball_volley'], aggression: 0.5, adds: { type: 'wyvern', count: 2 } }, { hpBelow: 0.66, moves: ['cloud_ambush', 'dive_charge', 'tail_lash'], aggression: 0.7, adds: { type: 'spitter', count: 2 } }, { hpBelow: 0.33, moves: ['enrage', 'cloud_ambush', 'dive_charge', 'breath_sweep'], aggression: 0.9, adds: { type: 'elite', count: 1 } }] };

/** A mock client routing on the requested schema. handlers: { saga, betrayal, wave, boss } -> response | Error | fn */
function mock(handlers) {
  const calls = [];
  const create = async (params, opts) => {
    const s = params.output_config.format.schema;
    const kind = s === SAGA_JSON_SCHEMA ? 'saga' : s === BETRAYAL_JSON_SCHEMA ? 'betrayal' : s === WAVE_JSON_SCHEMA ? 'wave' : s === BOSS_JSON_SCHEMA ? 'boss' : '?';
    calls.push({ kind, params, opts });
    let h = handlers[kind];
    if (Array.isArray(h)) h = h[Math.min(calls.filter((c) => c.kind === kind).length - 1, h.length - 1)];
    if (h instanceof Error) throw h;
    return typeof h === 'function' ? h(params, opts) : h;
  };
  return { client: { messages: { create }, beta: { messages: { create } } }, calls };
}

async function withApp(client, fn) {
  const saved = { key: process.env.ANTHROPIC_API_KEY, off: process.env.EMBER_FORCE_OFFLINE, base: process.env.EMBER_BASE_URL };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.EMBER_FORCE_OFFLINE;
  delete process.env.EMBER_BASE_URL;
  const app = express();
  app.use(express.json({ limit: '48kb' }));
  createApi(client ? { client } : {}).mount(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const get = async (path) => { const r = await fetch(base + path); return { status: r.status, body: await r.json() }; };
  try { await fn({ post, get }); } finally {
    server.close();
    for (const [k, env] of [['key', 'ANTHROPIC_API_KEY'], ['off', 'EMBER_FORCE_OFFLINE'], ['base', 'EMBER_BASE_URL']]) if (saved[k] !== undefined) process.env[env] = saved[k];
  }
}

const tele = { breathShare: 0.85, avgDistance: 18, altitude: 'level', dodgesPerMin: 2, secondsInAct: 120, hpLostPct: 0.3 };

test('status reports the contract fields and the Opus model', async () => {
  await withApp(mock({}).client, async ({ get }) => {
    const { body } = await get('/api/status');
    assert.equal(body.ai, true);
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.storyModel, 'claude-opus-5-5');
    assert.equal(body.timeoutMs, 30000);
    assert.equal(body.directorTimeoutMs, 7000);
    assert.equal(body.refusalFallback, true);
    assert.equal(body.sagaGen, true);
    assert.equal(body.bundledSagas, 3);
  });
  await withApp(null, async ({ get }) => {
    const { body } = await get('/api/status');
    assert.equal(body.ai, false);
    assert.equal(body.model, null);
    assert.equal(body.directorTimeoutMs, 7000);
  });
});

test('GET /api/sagas/bundled returns the three hand-written sagas with betrayals', async () => {
  await withApp(null, async ({ get }) => {
    const { body } = await get('/api/sagas/bundled');
    assert.equal(body.length, 3);
    assert.ok(body.every((s) => s.betrayals && Object.keys(s.betrayals).length === 4));
  });
});

test('saga -> betrayal -> director: a generated saga is stored server-side and drives the later calls', async () => {
  const m = mock({ saga: out(aiSaga()), betrayal: out(BETRAYAL), wave: out(WAVE) });
  await withApp(m.client, async ({ post }) => {
    const s = await post('/api/saga', { gore: true });
    assert.equal(s.status, 200);
    assert.equal(s.body.source, 'ai');
    assert.match(s.body.saga.id, /^ai-[0-9a-f]{10}$/);
    assert.equal(s.body.saga.betrayals, undefined);
    const sagaCall = m.calls.find((c) => c.kind === 'saga');
    assert.equal(sagaCall.params.output_config.effort, 'medium');
    assert.equal(sagaCall.opts.timeout <= 30000, true);
    assert.match(sagaCall.params.system, /gore is ON/);

    const b = await post('/api/betrayal', { sagaId: s.body.saga.id, choices: [{ after: 1, option: 1 }, { after: 2, option: 1 }, { after: 3, option: 0 }], gore: false });
    assert.equal(b.body.source, 'ai');
    assert.equal(b.body.traitor, 'spymaster');
    assert.equal(b.body.bossName, 'Orsolo Fenn');
    assert.equal(b.body.taunts.length, 3);
    assert.ok(b.body.scene.lines.length >= 4);
    const bCall = m.calls.find((c) => c.kind === 'betrayal');
    assert.match(bCall.params.system, /gore is OFF/);
    assert.match(bCall.params.messages[0].content, /slighting Orsolo Fenn \(spymaster\)/);

    const d = await post('/api/director', { act: 4, wave: 1, kind: 'wave', telemetry: tele, speaker: 'traitor', sagaId: s.body.saga.id });
    assert.equal(d.body.source, 'ai');
    assert.ok(planCost(d.body.plan.groups) <= WAVE_BUDGET[4]);
    assert.ok(d.body.plan.groups.every((g) => g.type !== 'dragon'));
    const dCall = m.calls.find((c) => c.kind === 'wave');
    assert.equal(dCall.params.output_config.effort, 'low');
    assert.ok(dCall.opts.timeout <= 7000);
    assert.match(dCall.params.messages[0].content, /Orsolo Fenn/, 'the stored traitor voices the taunt');
    assert.match(dCall.params.messages[0].content, /closeBreath/);
  });
});

test('saga: invalid output is retried once with the problems listed, then a bundled saga is served', async () => {
  const bad = aiSaga();
  bad.circle.pop();
  const m = mock({ saga: out(bad) });
  await withApp(m.client, async ({ post }) => {
    const s = await post('/api/saga', { gore: false, exclude: ['ashen-crown', 'winter-rose'] });
    assert.equal(s.body.source, 'bundled');
    assert.equal(s.body.reason, 'ai_failed');
    assert.equal(s.body.saga.id, 'drowned-bells', 'honours exclude');
    assert.equal(m.calls.length, 2);
    assert.match(m.calls[1].params.messages[0].content, /FAILED VALIDATION[\s\S]*exactly 4 members/);
  });
});

test('saga: a timeout or a refusal falls back immediately without a retry', async () => {
  const t = mock({ saga: Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }) });
  await withApp(t.client, async ({ post }) => {
    const s = await post('/api/saga', {});
    assert.equal(s.body.source, 'bundled');
    assert.equal(s.body.reason, 'timeout');
    assert.equal(t.calls.length, 1);
  });
  const r = mock({ saga: out(aiSaga(), { stop_reason: 'refusal' }) });
  await withApp(r.client, async ({ post }) => {
    assert.equal((await post('/api/saga', {})).body.source, 'bundled');
    assert.equal(r.calls.length, 1);
  });
});

test('no AI: saga is bundled, betrayal is offline (most-slighted rule), director uses the rules', async () => {
  await withApp(null, async ({ post }) => {
    const s = await post('/api/saga', { exclude: 'ashen-crown' });
    assert.equal(s.body.source, 'bundled');
    assert.equal(s.body.reason, 'no_ai');
    assert.notEqual(s.body.saga.id, 'ashen-crown');
    const b = await post('/api/betrayal', { sagaId: 'ashen-crown', choices: [{ after: 1, option: 1 }, { after: 2, option: 0 }, { after: 3, option: 1 }] });
    assert.equal(b.body.source, 'offline');
    assert.equal(b.body.traitor, 'heir');
    assert.equal(b.body.bossName, 'Prince Aldric Vantrell');
    assert.equal(b.body.bossTitle, 'the Treaty Prince');
    const d = await post('/api/director', { act: 2, wave: 2, kind: 'wave', telemetry: { altitude: 'high' } });
    assert.equal(d.body.source, 'rules');
    assert.equal(d.body.plan.tactic, 'Treeline Ambush');
    assert.equal(d.body.rag.sources[0].id, 'tactic-treeline-ambush', 'the rule director still reports the war-manual page it matched');
    const boss = await post('/api/director', { act: 5, kind: 'boss', telemetry: tele });
    assert.equal(boss.body.plan.phases.length, 3);
  });
});

test('director: valid boss plans pass; invalid output retries then falls back to rules; timeouts fall back fast', async () => {
  const good = mock({ boss: out(BOSS) });
  await withApp(good.client, async ({ post }) => {
    const r = await post('/api/director', { act: 3, kind: 'boss', telemetry: { altitude: 'high' }, speaker: 'usurper', sagaId: 'ashen-crown' });
    assert.equal(r.body.source, 'ai');
    assert.deepEqual(r.body.plan.phases.map((p) => p.hpBelow), [1, 0.66, 0.33]);
    assert.match(good.calls[0].params.messages[0].content, /Ser Kael Malgrave/);
    assert.match(good.calls[0].params.messages[0].content, /Orrin Malgrave/);
  });
  const bad = mock({ wave: out({ analysis: '', tactic: '', taunt: '', groups: [{ type: 'dragon', count: 3 }] }) });
  await withApp(bad.client, async ({ post }) => {
    const r = await post('/api/director', { act: 1, wave: 1, kind: 'wave', telemetry: tele });
    assert.equal(r.body.source, 'rules');
    assert.equal(r.body.reason, 'ai_failed');
    assert.equal(bad.calls.length, 2);
    assert.match(bad.calls[1].params.messages[0].content, /previous plan was rejected/);
  });
  const slow = mock({ wave: () => new Promise(() => {}) });
  process.env.EMBER_DIRECTOR_TIMEOUT_MS = '1000';
  try {
    await withApp(slow.client, async ({ post }) => {
      const t0 = Date.now();
      const r = await post('/api/director', { act: 3, wave: 1, kind: 'wave', telemetry: tele });
      assert.equal(r.body.source, 'rules');
      assert.equal(r.body.reason, 'timeout');
      assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0}ms`);
      assert.equal(slow.calls.length, 1);
    });
  } finally { delete process.env.EMBER_DIRECTOR_TIMEOUT_MS; }
});

test('director input validation', async () => {
  await withApp(null, async ({ post }) => {
    assert.equal((await post('/api/director', { act: 9, kind: 'wave' })).status, 400);
    assert.equal((await post('/api/director', { act: 'x' })).status, 400);
    assert.equal((await post('/api/director', { act: 2, kind: 'raid' })).status, 400);
    const r = await post('/api/director', { act: 4, telemetry: 'garbage' });
    assert.equal(r.status, 200);
    assert.match(r.body.plan.taunt, /./);
  });
});

test('betrayal: unknown saga 404, bad inline saga 400, valid inline saga works, AI choosing a non-member falls back', async () => {
  const m = mock({ betrayal: out({ ...BETRAYAL, traitor: 'queen' }) });
  await withApp(m.client, async ({ post }) => {
    assert.equal((await post('/api/betrayal', { sagaId: 'nope', choices: [] })).status, 404);
    const bad = await post('/api/betrayal', { sagaId: 'ai-gone', saga: { realm: {} }, choices: [] });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_saga');
    const inline = { ...aiSaga(), id: 'ai-from-client' };
    const r = await post('/api/betrayal', { sagaId: 'ai-from-client', saga: inline, choices: [{ after: 1, option: 0 }, { after: 2, option: 0 }, { after: 3, option: 0 }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'offline');
    assert.equal(r.body.reason, 'ai_failed');
    assert.equal(r.body.traitor, 'heir');
    assert.equal(m.calls.length, 2, 'one retry');
  });
});

test('API keys never reach responses or logs, even when an error message carries one', async () => {
  const lines = [];
  const orig = { warn: console.warn, log: console.log, error: console.error };
  console.warn = console.log = console.error = (...a) => lines.push(a.join(' '));
  process.env.EMBER_API_KEY = 'ember-key-TOPSECRET42';
  const keyErr = () => Object.assign(new Error('401 invalid x-api-key: sk-ant-api03-TOPSECRET99 / ember-key-TOPSECRET42'), { name: 'AuthenticationError', status: 401 });
  const m = mock({ saga: keyErr(), betrayal: keyErr(), wave: keyErr() });
  const bodies = [];
  try {
    await withApp(m.client, async ({ post }) => {
      process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-TOPSECRET99';
      bodies.push(await post('/api/saga', {}));
      bodies.push(await post('/api/betrayal', { sagaId: 'winter-rose', choices: [] }));
      bodies.push(await post('/api/director', { act: 1, kind: 'wave', telemetry: tele }));
    });
  } finally {
    Object.assign(console, orig);
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.EMBER_API_KEY;
  }
  assert.ok(lines.length >= 3, 'failures are logged');
  for (const text of [...lines, ...bodies.map((b) => JSON.stringify(b.body))]) {
    assert.ok(!text.includes('TOPSECRET'), text);
  }
  assert.deepEqual(bodies.map((b) => b.body.source), ['bundled', 'offline', 'rules']);
  assert.equal(m.calls.length, 3, 'auth failures are not retried');
  assert.equal(redact('key sk-ant-abc_DEF-123 here'), 'key [redacted] here');
});

test('rate limits: saga generation is capped per minute; director allows a normal act', async () => {
  await withApp(null, async ({ post }) => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await post('/api/saga', {})).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 429]);
    for (let i = 0; i < 30; i++) assert.equal((await post('/api/director', { act: 1, kind: 'wave' })).status, 200);
    let last;
    for (let i = 0; i < 12; i++) last = await post('/api/director', { act: 1, kind: 'wave' });
    assert.equal(last.status, 429);
    assert.equal(last.body.error, 'rate_limited');
  });
});

const indexHtml = new URL('../public/index.html', import.meta.url);
test('server.js mounts the API (once the client has an index.html)', { skip: !fs.existsSync(indexHtml) && 'public/index.html not written yet' }, async () => {
  const { createApp } = await import('../server.js');
  const app = createApp({ client: mock({ wave: out(WAVE) }).client });
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const s = await (await fetch(`${base}/api/status`)).json();
    assert.equal(s.ai, true);
    const r = await fetch(`${base}/api/director`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ act: 1, kind: 'wave', telemetry: tele }) });
    assert.equal((await r.json()).source, 'ai');
  } finally { server.close(); }
});
