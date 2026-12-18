// Player sign-ins, play sessions and feedback, stored in Neon Postgres (DATABASE_URL). Without DATABASE_URL the
// routes still answer (the game never breaks) but nothing is stored. No passwords, no payment data: just a name,
// an optional contact the player chose to give, device type, and what they did in the game.
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { rateLimit } from './limits.js';

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let sqlClient = null;
const sql = () => {
  if (!process.env.DATABASE_URL) return null;
  return (sqlClient ||= neon(process.env.DATABASE_URL));
};

export function mountAnalytics(app) {
  const limit = rateLimit({ windowMs: 60_000, max: 60, key: 'analytics' });
  const off = (res) => res.json({ stored: false });

  app.post('/api/player', limit, async (req, res) => {
    const b = req.body || {};
    const name = clip(b.name, 40);
    if (!name) return res.status(400).json({ error: 'name' });
    const id = /^[a-f0-9]{24}$/.test(b.id || '') ? b.id : crypto.randomBytes(12).toString('hex');
    const db = sql();
    if (!db) return res.json({ id, stored: false });
    try {
      await db`INSERT INTO players (id, name, contact, device) VALUES (${id}, ${name}, ${clip(b.contact, 80) || null}, ${clip(b.device, 20) || null})
               ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, contact = COALESCE(EXCLUDED.contact, players.contact), last_seen = now()`;
      res.json({ id, stored: true });
    } catch (err) { console.warn('[ember] analytics player failed:', err.name); res.json({ id, stored: false }); }
  });

  app.post('/api/play/start', limit, async (req, res) => {
    const b = req.body || {};
    const db = sql();
    if (!db || !/^[a-f0-9]{24}$/.test(b.playerId || '')) return off(res);
    try {
      const r = await db`INSERT INTO plays (player_id, start_act, quality, ai_mode) VALUES (${b.playerId}, ${int(b.startAct, 1, 5)}, ${clip(b.quality, 10)}, ${clip(b.ai, 10)}) RETURNING id`;
      res.json({ playId: Number(r[0].id), stored: true });
    } catch (err) { console.warn('[ember] analytics start failed:', err.name); off(res); }
  });

  app.post('/api/play/end', limit, async (req, res) => {
    const b = req.body || {};
    const db = sql();
    const playId = int(b.playId, 1, 2 ** 52);
    if (!db || !playId) return off(res);
    try {
      await db`UPDATE plays SET ended_at = now(), max_act = ${int(b.maxAct, 1, 5)}, score = ${int(b.score, 0, 10_000_000)}, won = ${!!b.won},
               deaths = ${int(b.deaths, 0, 999)}, kills = ${int(b.kills, 0, 9999)}, seconds = ${int(b.seconds, 0, 86_400)} WHERE id = ${playId}`;
      res.json({ stored: true });
    } catch (err) { console.warn('[ember] analytics end failed:', err.name); off(res); }
  });

  app.post('/api/feedback', limit, async (req, res) => {
    const b = req.body || {};
    const rating = int(b.rating, 1, 5);
    if (!rating) return res.status(400).json({ error: 'rating' });
    const db = sql();
    if (!db || !/^[a-f0-9]{24}$/.test(b.playerId || '')) return off(res);
    try {
      await db`INSERT INTO feedback (player_id, play_id, rating, comment) VALUES (${b.playerId}, ${int(b.playId, 1, 2 ** 52)}, ${rating}, ${clip(b.comment, 600)})`;
      res.json({ stored: true });
    } catch (err) { console.warn('[ember] analytics feedback failed:', err.name); off(res); }
  });

  // A read-only dashboard for the milestone proof. Protected by ADMIN_KEY (set it in .env and in Vercel).
  app.get('/admin', rateLimit({ windowMs: 60_000, max: 20, key: 'admin' }), async (req, res) => {
    const key = process.env.ADMIN_KEY;
    const given = String(req.query.key || '');
    const ok = key && given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
    res.set('Cache-Control', 'no-store').type('html');
    if (!ok) return res.status(401).send('<p style="font:16px sans-serif">Add <code>?key=YOUR_ADMIN_KEY</code> to the address.</p>');
    const db = sql();
    if (!db) return res.send('<p style="font:16px sans-serif">DATABASE_URL is not set, so nothing is being stored.</p>');
    const [players, plays, feedback, totals] = await Promise.all([
      db`SELECT p.name, p.contact, p.device, p.created_at, count(pl.id) AS sessions, coalesce(max(pl.score),0) AS best, coalesce(max(pl.max_act),0) AS act
         FROM players p LEFT JOIN plays pl ON pl.player_id = p.id GROUP BY p.id ORDER BY p.created_at DESC LIMIT 200`,
      db`SELECT p.name, pl.started_at, pl.start_act, pl.max_act, pl.score, pl.won, pl.deaths, pl.seconds, pl.quality FROM plays pl JOIN players p ON p.id = pl.player_id ORDER BY pl.started_at DESC LIMIT 100`,
      db`SELECT p.name, f.rating, f.comment, f.created_at FROM feedback f JOIN players p ON p.id = f.player_id ORDER BY f.created_at DESC LIMIT 100`,
      db`SELECT (SELECT count(*) FROM players) AS players, (SELECT count(*) FROM plays) AS plays, (SELECT round(avg(rating),2) FROM feedback) AS avg_rating, (SELECT count(*) FROM feedback) AS feedback`,
    ]);
    const table = (rows, cols) => `<table><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c] instanceof Date ? r[c].toISOString().slice(0, 16).replace('T', ' ') : r[c])}</td>`).join('')}</tr>`).join('')}</table>`;
    const t = totals[0];
    res.send(`<!doctype html><meta charset="utf-8"><title>Ember Throne: players</title><meta name="viewport" content="width=device-width">
<style>body{font:14px system-ui;margin:24px;background:#10080c;color:#f1e6d3}h1,h2{font-family:Georgia,serif}table{border-collapse:collapse;margin:8px 0 24px;width:100%}th,td{border:1px solid #4a3a2c;padding:5px 8px;text-align:left}th{background:#2a1a14}.k{display:inline-block;margin:0 22px 12px 0}.k b{font-size:28px;display:block;color:#e8b04a}</style>
<h1>Ember Throne: player data</h1>
<div class="k"><b>${esc(t.players)}</b>players</div><div class="k"><b>${esc(t.plays)}</b>play sessions</div><div class="k"><b>${esc(t.feedback)}</b>feedback entries</div><div class="k"><b>${esc(t.avg_rating ?? '-')}</b>average rating (of 5)</div>
<h2>Players who signed in</h2>${table(players, ['name', 'contact', 'device', 'created_at', 'sessions', 'best', 'act'])}
<h2>Play sessions</h2>${table(plays, ['name', 'started_at', 'start_act', 'max_act', 'score', 'won', 'deaths', 'seconds', 'quality'])}
<h2>Feedback</h2>${table(feedback, ['name', 'rating', 'comment', 'created_at'])}`);
  });
}
