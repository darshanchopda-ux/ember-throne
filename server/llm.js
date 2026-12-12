// Thin wrapper over the model provider: one structured-JSON call with a hard timeout.
// Two providers: Anthropic (default, official SDK, Claude Opus 5.5) or any OpenAI-compatible endpoint
// (free tiers, local models). Keys are read from the environment and never leave this process.
import Anthropic from '@anthropic-ai/sdk';
import { createOpenAICompatClient } from './providers.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
/** Server-side refusal fallback: on a policy decline the API re-runs the request on a fallback model. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** 'anthropic' unless EMBER_PROVIDER says otherwise, or EMBER_BASE_URL is set (then 'openai'). */
export function provider() {
  const p = String(process.env.EMBER_PROVIDER || '').toLowerCase();
  if (p === 'openai' || p === 'anthropic') return p;
  return process.env.EMBER_BASE_URL ? 'openai' : 'anthropic';
}

/** director: the War Director; story: the Storyteller (EMBER_STORY_MODEL, else the same model). */
export function modelNames() {
  const base = process.env.EMBER_MODEL || (provider() === 'openai' ? '' : DEFAULT_MODEL);
  return { director: base, story: process.env.EMBER_STORY_MODEL || base };
}

export function aiEnabled() {
  if (process.env.EMBER_FORCE_OFFLINE === '1') return false;
  if (provider() === 'openai') return !!process.env.EMBER_BASE_URL && !!process.env.EMBER_MODEL;
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Secrets the server must never print or return. */
export function secretValues() {
  return [process.env.ANTHROPIC_API_KEY, process.env.EMBER_API_KEY].filter((v) => v && v.length > 6);
}

/**
 * OpenAI-compatible reasoning effort: 'low' by default. EMBER_REASONING_EFFORT=omit (or off) leaves the parameter out
 * for providers that reject it; any other value, including the literal 'none' some local models need, is sent as is.
 */
export function reasoningEffort() {
  const v = process.env.EMBER_REASONING_EFFORT;
  if (v === undefined || v === '') return 'low';
  return /^(off|omit)$/i.test(v) ? '' : v;
}

/** EMBER_SAGA_GEN=0 skips AI saga generation (weak or local models): bundled sagas are served. */
export function sagaGenEnabled() {
  return process.env.EMBER_SAGA_GEN !== '0';
}

/** Server-side refusal fallback: on by default for Anthropic; EMBER_REFUSAL_FALLBACK=0 turns it off. */
export function refusalFallbackEnabled() {
  return provider() === 'anthropic' && process.env.EMBER_REFUSAL_FALLBACK !== '0';
}

const envMs = (name, def) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1000 ? n : def;
};
/** Storyteller per-attempt timeout (sagas are long; they are generated behind a loading screen). */
export const timeoutMs = () => envMs('EMBER_AI_TIMEOUT_MS', 30_000);
/** War Director timeout: plans are requested mid-wave, so this must stay short. */
export const directorTimeoutMs = () => envMs('EMBER_DIRECTOR_TIMEOUT_MS', 7_000);

let shared = null;
let sharedFor = '';
export function getClient() {
  if (!aiEnabled()) return null;
  const sig = `${provider()}|${process.env.EMBER_BASE_URL || ''}|${process.env.EMBER_JSON_MODE || ''}|${reasoningEffort()}`;
  if (!shared || sharedFor !== sig) {
    sharedFor = sig;
    shared = provider() === 'openai'
      ? createOpenAICompatClient({
        baseURL: process.env.EMBER_BASE_URL,
        apiKey: process.env.EMBER_API_KEY || '',
        jsonMode: process.env.EMBER_JSON_MODE || 'object',
        reasoningEffort: reasoningEffort(),
      })
      : new Anthropic({ maxRetries: 0 }); // we do our own bounded retry; the clock is tight
  }
  return shared;
}

export class AiError extends Error {
  constructor(message, kind = 'failed') {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
  }
}

// Set once the API has rejected the fallback beta and the plain request worked: stop sending it.
let fallbackRejected = false;
export function _resetFallbackState() { fallbackRejected = false; }

const isTimeout = (err) => !!err && (err.name === 'APIConnectionTimeoutError' || err.name === 'AbortError' || err.name === 'TimeoutError');
const toAiError = (err) => new AiError(
  `${err && err.name ? err.name : 'Error'}${err && err.status ? ` ${err.status}` : ''}`,
  isTimeout(err) ? 'timeout' : err && (err.status === 401 || err.status === 403) ? 'auth' : 'api',
);
/** Failures that a second attempt cannot fix. */
export const NO_RETRY = new Set(['timeout', 'refusal', 'auth']);

/**
 * Ask the model for JSON matching `schema`. Returns { data, ms, usage, fellBack }.
 * Opus 5.5 rules: no `thinking` param (it is always on), no sampling params, effort + format in output_config.
 * With `fallbacks` (Anthropic only) the request goes through client.beta.messages.create with the
 * server-side refusal-fallback beta. Throws AiError on timeout, refusal, truncation or unparseable output.
 * Never logs prompts or keys.
 */
export async function callJson({ client, model, system, messages, schema, effort = 'low', maxTokens = 4000, timeout, fallbacks = false }) {
  const t0 = Date.now();
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort, format: { type: 'json_schema', schema } },
  };
  const opts = { timeout, maxRetries: 0 };
  const useBeta = fallbacks && !fallbackRejected && client.beta && client.beta.messages && typeof client.beta.messages.create === 'function';
  const send = async () => {
    if (!useBeta) return client.messages.create(params, opts);
    try {
      return await client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' }, opts);
    } catch (err) {
      if (!(err && err.status === 400)) throw err;
      // Maybe this account/model does not take the beta: try once without it, and remember if that works.
      const left = timeout ? timeout - (Date.now() - t0) : undefined;
      if (left !== undefined && left < 1000) throw err;
      const plain = await client.messages.create(params, { ...opts, timeout: left });
      fallbackRejected = true;
      return plain;
    }
  };
  let resp;
  let timer = null;
  try {
    // Hard stop even if a client ignores its timeout option.
    const guard = timeout
      ? new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeout + 250); })
      : null;
    resp = await (guard ? Promise.race([send(), guard]) : send());
  } catch (err) {
    throw toAiError(err);
  } finally {
    if (timer) clearTimeout(timer);
  }
  // Always check stop_reason before reading content.
  if (!resp || typeof resp !== 'object') throw new AiError('empty response', 'format');
  if (resp.stop_reason === 'refusal') throw new AiError('refusal', 'refusal');
  if (resp.stop_reason === 'max_tokens') throw new AiError('max_tokens', 'truncated');
  // Replies start with thinking blocks (and may carry fallback blocks): read text blocks by type, never by position.
  const text = (resp.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AiError('unparseable', 'format');
  }
  const fellBack = Array.isArray(resp.usage && resp.usage.iterations) && resp.usage.iterations.some((it) => it && it.type === 'fallback_message');
  return { data, ms: Date.now() - t0, usage: resp.usage || null, fellBack };
}
