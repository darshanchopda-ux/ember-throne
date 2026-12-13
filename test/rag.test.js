import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, buildIndex, retrieveTactics, retrieveLore, retrieveBetrayals, formatForPrompt, INDEX } from '../server/rag.js';
import { LORE } from '../server/lore.js';
import { directorUserPrompt } from '../server/director.js';
import { sagaUserPrompt, betrayalUserPrompt } from '../server/storyteller.js';
import { loadBundledSagas } from '../server/sagas.js';

test('tokenize lower-cases, drops stop words and folds simple suffixes together', () => {
  assert.deepEqual(tokenize('The rider DODGES, dodging!'), ['rid', 'dodg', 'dodg']);
  assert.deepEqual(tokenize('of the and'), []);
});

test('BM25 ranks the document that matches the rare query word first, and respects kind filters', () => {
  const idx = buildIndex([
    { id: 'a', kind: 'x', title: 'Common', text: 'dragon dragon dragon fire' },
    { id: 'b', kind: 'x', title: 'Rare', text: 'dragon basilisk' },
    { id: 'c', kind: 'y', title: 'Other', text: 'basilisk basilisk' },
  ]);
  assert.equal(idx.search('basilisk', { kinds: ['x'] })[0].id, 'b');
  assert.equal(idx.search('basilisk')[0].id, 'c');
  assert.deepEqual(idx.search('nothing matches this'), []);
});

test('every knowledge-base entry has a unique id, a known kind, a title and text', () => {
  const ids = new Set();
  for (const d of LORE) {
    assert.ok(!ids.has(d.id), `duplicate ${d.id}`);
    ids.add(d.id);
    assert.ok(['tactic', 'bestiary', 'lore', 'betrayal'].includes(d.kind), d.id);
    assert.ok(d.title && d.text.length > 60, d.id);
  }
  assert.equal(INDEX.size, LORE.length);
});

test('each detected habit retrieves its own war-manual page first', () => {
  const expect = {
    closeBreath: 'tactic-acid-screen', longRange: 'tactic-knife-fight', highFlyer: 'tactic-treeline-ambush',
    lowFlyer: 'tactic-hammer-above', dodger: 'tactic-closing-ring', booster: 'tactic-anvil-line',
    turner: 'tactic-weak-side', biteVictim: 'tactic-press-the-wound', dominant: 'tactic-dominant',
    struggling: 'tactic-ease-off', preyFixation: 'tactic-prey-swap', probe: 'tactic-probe',
  };
  for (const [habit, id] of Object.entries(expect)) {
    const r = retrieveTactics([{ id: habit, weight: 1 }]);
    assert.equal(r.docs[0].id, id, habit);
    assert.ok(r.docs.some((d) => d.kind === 'bestiary'), `${habit} also brings a bestiary page`);
  }
});

test('lore and betrayal retrieval return entries of their own kind', () => {
  assert.ok(retrieveLore('drowned kingdom bell towers castles banker debts').docs.every((d) => d.kind === 'lore'));
  const b = retrieveBetrayals('chose the gold for the guild; slighted the steward over unpaid debts');
  assert.equal(b.docs[0].id, 'betrayal-bought');
  assert.match(formatForPrompt('H:', b.docs), /^H:\n\[1\] The bought steward: /);
});

test('the retrieved pages are pasted into the director, saga and betrayal prompts', () => {
  const dp = directorUserPrompt({ kind: 'wave', act: 2, wave: 1, telemetry: { altitude: 'high' }, speaker: 'usurper' });
  assert.match(dp, /WAR MANUAL PAGES retrieved/);
  assert.match(dp, /Treeline ambush against the high flyer/);
  assert.match(sagaUserPrompt({ rng: () => 0.1 }), /REALM LORE retrieved/);
  const saga = loadBundledSagas()[0];
  assert.match(betrayalUserPrompt({ saga, choices: [] }), /BETRAYAL PRECEDENTS retrieved/);
});
