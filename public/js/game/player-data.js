// Who is playing and what they did: a name (and optional contact) entered once, then one record per run and an
// optional rating and comment at the end. Everything goes to /api/*; if the server cannot store it, the game ignores it.
const KEY = 'ember.player';
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null);

export const device = () => (window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 'phone/tablet' : 'desktop');

export class PlayerData {
  constructor() {
    try { this.player = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { this.player = null; }
    this.playId = null;
    this.startedAt = 0;
  }

  get signedIn() { return !!(this.player && this.player.id); }
  get name() { return this.player ? this.player.name : ''; }

  async signIn(name, contact) {
    const res = await post('/api/player', { id: this.player && this.player.id, name, contact, device: device() });
    if (!res || !res.id) return false;
    this.player = { id: res.id, name };
    try { localStorage.setItem(KEY, JSON.stringify(this.player)); } catch { /* private mode */ }
    return true;
  }

  signOut() { this.player = null; try { localStorage.removeItem(KEY); } catch { /* ignore */ } }

  async startPlay({ startAct, quality, ai }) {
    this.playId = null;
    this.startedAt = Date.now();
    if (!this.signedIn) return;
    const r = await post('/api/play/start', { playerId: this.player.id, startAct, quality, ai });
    this.playId = r && r.playId ? r.playId : null;
  }

  endPlay({ maxAct, score, won, deaths, kills }) {
    if (!this.playId) return;
    post('/api/play/end', this.summary({ maxAct, score, won, deaths, kills }));
  }

  summary({ maxAct, score, won, deaths, kills }) {
    return { playId: this.playId, maxAct, score, won: !!won, deaths, kills, seconds: Math.round((Date.now() - this.startedAt) / 1000) };
  }

  /** Progress so far, sent every few seconds and when the tab is closed, so runs that are abandoned still count. */
  save(stats, { beacon = false } = {}) {
    if (!this.playId) return;
    const body = JSON.stringify(this.summary(stats));
    if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/play/end', new Blob([body], { type: 'application/json' }));
    else post('/api/play/end', JSON.parse(body));
  }

  sendFeedback(rating, comment) {
    if (!this.signedIn) return Promise.resolve(null);
    return post('/api/feedback', { playerId: this.player.id, playId: this.playId, rating, comment });
  }
}
