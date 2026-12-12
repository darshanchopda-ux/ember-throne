import test from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import {
  callJson, AiError, FALLBACK_BETA, DEFAULT_MODEL, modelNames, provider, aiEnabled, timeoutMs, directorTimeoutMs,
  reasoningEffort, refusalFallbackEnabled, sagaGenEnabled, _resetFallbackState,
} from '../server/llm.js';

const SCHEMA = { type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'integer' } } };
const reply = (text, extra = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }], usage: { input_tokens: 3, output_tokens: 4 }, ...extra });
const ENV = ['EMBER_PROVIDER', 'EMBER_BASE_URL', 'EMBER_MODEL', 'EMBER_STORY_MODEL', 'EMBER_FORCE_OFFLINE', 'EMBER_AI_TIMEOUT_MS', 'EMBER_DIRECTOR_TIMEOUT_MS', 'EMBER_REASONING_EFFORT', 'EMBER_REFUSAL_FALLBACK', 'EMBER_SAGA_GEN', 'ANTHROPIC_API_KEY'];

function withEnv(vars, fn) {
  const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, vars);
  try { return fn(); } finally {
    for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

function mockClient(responses, { beta = true } = {}) {
  const calls = [];
  const make = (path) => async (params, opts) => {
    calls.push({ path, params, opts });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(params, opts) : r;
  };
  const client = { messages: { create: make('messages') } };
  if (beta) client.beta = { messages: { create: make('beta') } };
  return { client, calls };
}

test('Opus 5.5 request shape: model, output_config {effort, json_schema}, no thinking/sampling params, fallbacks beta', async () => {
  _resetFallbackState();
  const { client, calls } = mockClient([reply('{"a":1}')]);
  const r = await callJson({ client, model: DEFAULT_MODEL, system: 'S', messages: [{ role: 'user', content: 'u' }], schema: SCHEMA, effort: 'low', timeout: 7000, fallbacks: true });
  assert.deepEqual(r.data, { a: 1 });
  const { path, params, opts } = calls[0];
  assert.equal(path, 'beta');
  assert.equal(params.model, 'claude-opus-5-5');
  assert.deepEqual(params.output_config, { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } });
  assert.deepEqual(params.betas, [FALLBACK_BETA]);
  assert.equal(FALLBACK_BETA, 'server-side-fallback-2026-07-01');
  assert.equal(params.fallbacks, 'default');
  for (const k of ['thinking', 'temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) assert.ok(!(k in params), `no ${k}`);
  assert.equal(opts.timeout, 7000);
  assert.equal(opts.maxRetries, 0);
});

test('without fallbacks (or without a beta namespace) the plain messages.create is used', async () => {
  const a = mockClient([reply('{"a":2}')]);
  await callJson({ client: a.client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 1000, fallbacks: false });
  assert.equal(a.calls[0].path, 'messages');
  assert.ok(!('betas' in a.calls[0].params) && !('fallbacks' in a.calls[0].params));
  const b = mockClient([reply('{"a":2}')], { beta: false });
  await callJson({ client: b.client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 1000, fallbacks: true });
  assert.equal(b.calls[0].path, 'messages');
});

test('if the API rejects the fallback beta (400) the call is retried once without it, and the beta is then skipped', async () => {
  _resetFallbackState();
  const { client, calls } = mockClient([Object.assign(new Error('bad'), { name: 'BadRequestError', status: 400 }), reply('{"a":3}'), reply('{"a":4}')]);
  const r = await callJson({ client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 5000, fallbacks: true });
  assert.deepEqual(r.data, { a: 3 });
  assert.deepEqual(calls.map((c) => c.path), ['beta', 'messages']);
  await callJson({ client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 5000, fallbacks: true });
  assert.equal(calls[2].path, 'messages');
  _resetFallbackState();
});

test('stop_reason is checked before content; text is read by block type', async () => {
  const run = (resp) => callJson({ client: mockClient([resp]).client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 1000 });
  await assert.rejects(run(reply('{"a":1}', { stop_reason: 'refusal' })), (e) => e instanceof AiError && e.kind === 'refusal');
  await assert.rejects(run(reply('{"a":1}', { stop_reason: 'max_tokens' })), (e) => e.kind === 'truncated');
  await assert.rejects(run(reply('not json')), (e) => e.kind === 'format');
  const fb = await run({ stop_reason: 'end_turn', content: [{ type: 'fallback', from: { model: 'x' }, to: { model: 'y' } }, { type: 'text', text: '{"a":5}' }], usage: { iterations: [{ type: 'fallback_message' }] } });
  assert.deepEqual(fb.data, { a: 5 });
  assert.equal(fb.fellBack, true);
});

test('timeouts: SDK timeout errors and clients that hang are both reported as kind "timeout"', async () => {
  const sdkTimeout = mockClient([Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' })]);
  await assert.rejects(callJson({ client: sdkTimeout.client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 1000 }), (e) => e.kind === 'timeout');
  const hang = mockClient([() => new Promise(() => {})]);
  const t0 = Date.now();
  await assert.rejects(callJson({ client: hang.client, model: 'm', system: 'S', messages: [], schema: SCHEMA, timeout: 300 }), (e) => e.kind === 'timeout');
  assert.ok(Date.now() - t0 < 1500);
});

test('the installed Anthropic SDK puts the fallback beta in the header and fallbacks in the body', async () => {
  _resetFallbackState();
  const seen = [];
  const client = new Anthropic({
    apiKey: 'sk-ant-test-0000000000',
    maxRetries: 0,
    fetch: async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({
        id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: '{"a":7}' }],
        usage: { input_tokens: 5, output_tokens: 6 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(typeof client.beta.messages.create, 'function');
  const r = await callJson({ client, model: DEFAULT_MODEL, system: 'S', messages: [{ role: 'user', content: 'u' }], schema: SCHEMA, effort: 'medium', timeout: 5000, fallbacks: true });
  assert.deepEqual(r.data, { a: 7 });
  const req = seen[0];
  assert.match(req.url, /\/v1\/messages/);
  assert.match(req.headers.get('anthropic-beta'), /server-side-fallback-2026-07-01/);
  assert.equal(req.body.fallbacks, 'default');
  assert.equal(req.body.model, 'claude-opus-5-5');
  assert.deepEqual(req.body.output_config, { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } });
  for (const k of ['betas', 'thinking', 'temperature', 'top_p', 'top_k']) assert.ok(!(k in req.body), `no ${k} in body`);
});

test('configuration from the environment', () => {
  withEnv({}, () => {
    assert.equal(provider(), 'anthropic');
    assert.deepEqual(modelNames(), { director: 'claude-opus-5-5', story: 'claude-opus-5-5' });
    assert.equal(aiEnabled(), false, 'no key, no AI');
    assert.equal(timeoutMs(), 30000);
    assert.equal(directorTimeoutMs(), 7000);
    assert.equal(reasoningEffort(), 'low');
    assert.equal(refusalFallbackEnabled(), true);
    assert.equal(sagaGenEnabled(), true);
  });
  withEnv({ ANTHROPIC_API_KEY: 'sk-ant-x-123456789', EMBER_MODEL: 'claude-opus-5-5-x', EMBER_STORY_MODEL: 'story-m', EMBER_DIRECTOR_TIMEOUT_MS: '5000', EMBER_AI_TIMEOUT_MS: '45000' }, () => {
    assert.equal(aiEnabled(), true);
    assert.deepEqual(modelNames(), { director: 'claude-opus-5-5-x', story: 'story-m' });
    assert.equal(directorTimeoutMs(), 5000);
    assert.equal(timeoutMs(), 45000);
  });
  withEnv({ ANTHROPIC_API_KEY: 'sk-ant-x-123456789', EMBER_FORCE_OFFLINE: '1' }, () => assert.equal(aiEnabled(), false));
  withEnv({ EMBER_BASE_URL: 'http://localhost:11434/v1', EMBER_MODEL: 'local', EMBER_REASONING_EFFORT: 'none', EMBER_SAGA_GEN: '0' }, () => {
    assert.equal(provider(), 'openai');
    assert.equal(aiEnabled(), true);
    assert.deepEqual(modelNames(), { director: 'local', story: 'local' });
    assert.equal(reasoningEffort(), 'none', "'none' is sent literally: some local models need it to stop thinking");
    assert.equal(refusalFallbackEnabled(), false, 'the fallback beta is Anthropic-only');
    assert.equal(sagaGenEnabled(), false);
  });
  withEnv({ EMBER_BASE_URL: 'http://x/v1', EMBER_MODEL: 'm', EMBER_REASONING_EFFORT: 'omit' }, () => assert.equal(reasoningEffort(), '', "'omit' leaves the parameter out"));
  withEnv({ EMBER_BASE_URL: 'http://x/v1' }, () => assert.equal(aiEnabled(), false, 'openai provider needs a model'));
  withEnv({ ANTHROPIC_API_KEY: 'sk-ant-x-123456789', EMBER_REFUSAL_FALLBACK: '0' }, () => assert.equal(refusalFallbackEnabled(), false));
});
