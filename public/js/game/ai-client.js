// Talks to the AI layer with deadlines, and falls back to the same rules the server uses when it can't.
import { planWave, planBoss } from './director-rules.js';
import { offlineBetrayal } from './story-rules.js';

async function postJson(url, body, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export class AiClient {
  constructor() {
    this.status = { ai: false };
    this.forceOffline = false;
    try { this.forceOffline = localStorage.getItem('ember.offline') === '1'; } catch { /* ignore */ }
    this.bundled = null;
    this.lastDirector = null;
  }

  get live() { return this.status.ai && !this.forceOffline; }

  async loadStatus() {
    try {
      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), 4000);
      const r = await fetch('/api/status', { signal: ctl.signal, cache: 'no-store' });
      if (r.ok) this.status = await r.json();
    } catch { /* offline */ }
    return this.status;
  }

  async bundledSagas() {
    if (this.bundled) return this.bundled;
    try {
      const r = await fetch('/api/sagas/bundled');
      if (r.ok) this.bundled = await r.json();
    } catch { /* ignore */ }
    return this.bundled || [];
  }

  /** A whole saga for this run: AI-written when possible, else hand-written. */
  async saga({ gore, exclude }) {
    if (this.live && this.status.sagaGen !== false) {
      const res = await postJson('/api/saga', { gore, exclude }, (this.status.timeoutMs || 30000) * 2 + 5000);
      if (res && res.saga) return { saga: res.saga, source: res.source || 'ai', rag: res.rag || null };
    }
    const list = (await this.bundledSagas()) || [];
    if (!list.length) return { saga: null, source: 'none' };
    const pool = list.filter((s) => !exclude.includes(s.id));
    const pick = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))];
    return { saga: pick, source: 'bundled' };
  }

  async betrayal({ saga, choices, gore }) {
    if (this.live) {
      const res = await postJson('/api/betrayal', { sagaId: saga.id, saga, choices, gore }, (this.status.timeoutMs || 30000) + 5000);
      if (res && res.traitor) return res;
    }
    return { source: 'offline', ...offlineBetrayal(saga, choices) };
  }

  /** Next wave or boss plan from the war director. */
  async plan({ act, wave, kind, telemetry, speaker, sagaId, traitor }) {
    const t0 = performance.now();
    let out = null;
    if (this.live) {
      const res = await postJson('/api/director', { act, wave, kind, telemetry, speaker, sagaId, traitor }, (this.status.directorTimeoutMs || 7000) + 1500);
      if (res && res.plan) out = { source: res.source || 'ai', plan: res.plan, rag: res.rag || null };
    }
    if (!out) out = { source: 'rules', plan: kind === 'boss' ? planBoss(act, telemetry, speaker) : planWave(act, wave, telemetry, speaker) };
    out.ms = Math.round(performance.now() - t0);
    return out;
  }
}
