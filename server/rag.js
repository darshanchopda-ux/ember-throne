// Retrieval for the AI (the "R" in RAG). A BM25 keyword index over the knowledge base in lore.js, built once at
// start-up. The director asks it for the war-manual pages that fit the player's habits; the storyteller asks it for
// realm lore and betrayal precedents. What it returns is pasted into the prompt, and the ids go back to the browser
// so the AI panel can show what the AI consulted.
//
// Why BM25 and not embeddings: the corpus is small and written in the game's own vocabulary, the queries are built
// from that same vocabulary, it runs in microseconds with no extra API call, and its ranking is explainable in a viva.
import { LORE } from './lore.js';

const STOP = new Set('a an and are as at be but by for from has have he her his in into is it its of on or she so than that the their them they this to was were when which who will with not no do does did can may own one any every after before while'.split(' '));

/** lower-case words, light suffix stripping so "dodges", "dodging" and "dodge" meet */
export function tokenize(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9_\s-]/g, ' ').split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => w.replace(/(ing|ers|er|ed|es|s)$/, '') || w);
}

export function buildIndex(docs, { k1 = 1.4, b = 0.75 } = {}) {
  const tf = docs.map((d) => {
    const m = new Map();
    for (const t of tokenize(`${d.title} ${d.title} ${d.text}`)) m.set(t, (m.get(t) || 0) + 1); // title counts double
    return m;
  });
  const len = tf.map((m) => [...m.values()].reduce((s, v) => s + v, 0));
  const avg = len.reduce((s, v) => s + v, 0) / Math.max(1, len.length);
  const df = new Map();
  for (const m of tf) for (const t of m.keys()) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length;
  const idf = (t) => Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));

  /** top-k documents for the query, optionally only from some kinds; each with its BM25 score */
  function search(query, { k = 3, kinds = null } = {}) {
    const q = tokenize(query);
    const scored = [];
    docs.forEach((d, i) => {
      if (kinds && !kinds.includes(d.kind)) return;
      let s = 0;
      for (const t of q) {
        const f = tf[i].get(t);
        if (!f) continue;
        s += idf(t) * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * len[i]) / avg));
      }
      if (s > 0) scored.push({ doc: d, score: s });
    });
    scored.sort((a, b2) => b2.score - a.score || a.doc.id.localeCompare(b2.doc.id));
    return scored.slice(0, k).map(({ doc, score }) => ({ id: doc.id, kind: doc.kind, title: doc.title, text: doc.text, score: Math.round(score * 100) / 100 }));
  }
  return { search, size: N };
}

export const INDEX = buildIndex(LORE);

// ---------------------------------------------------------------------------------------------------------------
// Query builders: turn structured game state into words the war manual uses.
const HABIT_WORDS = {
  closeBreath: 'close range breath burner distance',
  longRange: 'long range fireball sniper far',
  highFlyer: 'high altitude above belly below ambush',
  lowFlyer: 'low altitude treetops ground skim',
  dodger: 'dodge roll evasive barrel',
  booster: 'boost speed fast chase',
  biteVictim: 'damage taken bite victim jaws',
  boltVictim: 'damage taken bolt ballista victim',
  spitVictim: 'damage taken spit acid victim',
  dominant: 'dominant cruising unhurt easy',
  turner: 'turn bias side flank',
  preyFixation: 'favourite target prey fixation',
  struggling: 'struggling dying deaths health lost',
  probe: 'probe unknown balanced scouting',
};

/** War-manual pages for the director, from the habits code detected in the telemetry (strongest first). */
export function retrieveTactics(habits, telemetry = {}, k = 3) {
  const words = habits.slice(0, 3).flatMap((h, i) => Array(3 - i).fill(HABIT_WORDS[h.id] || h.id)); // stronger habits weigh more
  if (telemetry.favouriteTarget) words.push(telemetry.favouriteTarget);
  const query = words.join(' ');
  const tactics = INDEX.search(query, { k, kinds: ['tactic'] });
  const beasts = INDEX.search(`${query} ${tactics.map((t) => t.text).join(' ')}`, { k: 2, kinds: ['bestiary'] });
  return { query, docs: [...tactics, ...beasts] };
}

/** Realm lore for the storyteller, from the seeds it was given. */
export function retrieveLore(seedText, k = 3) {
  return { query: seedText, docs: INDEX.search(seedText, { k, kinds: ['lore'] }) };
}

/** Betrayal precedents for the storyteller, from how each companion was favoured or slighted. */
export function retrieveBetrayals(choiceText, k = 3) {
  return { query: choiceText, docs: INDEX.search(choiceText, { k, kinds: ['betrayal'] }) };
}

/** The block pasted into a prompt. */
export function formatForPrompt(heading, docs) {
  if (!docs.length) return '';
  return `${heading}\n${docs.map((d, i) => `[${i + 1}] ${d.title}: ${d.text.replace(/\s+[a-z ]+$/, '')}`).join('\n')}`;
}

/** What the browser gets: ids and titles only, plus the query, for the AI panel. */
export function sourcesForClient(r) {
  return { query: r.query, sources: r.docs.map((d) => ({ id: d.id, title: d.title, kind: d.kind, score: d.score })) };
}
