import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBundledSagas } from '../server/sagas.js';
import { validateBetrayal } from '../server/schema.js';
import { CIRCLE_IDS, chooseTraitor, normalizeChoices, tallyChoices, offlineBetrayal, betrayalFor } from '../public/js/game/story-rules.js';

const sagas = loadBundledSagas();
const saga = sagas.find((s) => s.id === 'ashen-crown');
const ch = (after, favors, slights, option = 0) => ({ after, option, favors, slights });
const paths = () => Array.from({ length: 8 }, (_, p) => [1, 2, 3].map((after, i) => ({ after, option: (p >> (2 - i)) & 1 })));

test('chooseTraitor: the most slighted member betrays (no saga: choices taken at face value)', () => {
  assert.equal(chooseTraitor(null, [ch(1, 'mentor', 'heir'), ch(2, 'sibling', 'heir'), ch(3, 'heir', 'spymaster')]), 'heir');
  assert.equal(chooseTraitor(null, [ch(1, 'heir', 'mentor'), ch(2, 'heir', 'mentor'), ch(3, 'mentor', 'sibling')]), 'mentor');
});

test('chooseTraitor tie-breaks: fewer favours, then the freshest wound, then the fixed dramatic order', () => {
  // mentor and spymaster slighted once each; mentor was also favoured once -> spymaster
  assert.equal(chooseTraitor(null, [ch(1, 'mentor', 'spymaster'), ch(2, 'sibling', 'mentor')]), 'spymaster');
  // heir and spymaster slighted once, neither favoured -> the most recent slight (after 3) wins
  assert.equal(chooseTraitor(null, [ch(1, 'mentor', 'spymaster'), ch(3, 'sibling', 'heir')]), 'heir');
  // nothing to go on -> first of TIE_ORDER
  assert.equal(chooseTraitor(null, []), 'sibling');
  assert.equal(chooseTraitor(null, undefined), 'sibling');
});

test('normalizeChoices trusts the saga over the client and ignores junk', () => {
  // the client claims option 0 of interlude 1 slighted the heir; the saga says it slights the sibling
  const n = normalizeChoices(saga, [{ after: 1, option: 0, favors: 'spymaster', slights: 'heir' }, { after: 9, option: 0 }, null, 'x', { after: 2, option: 5, favors: 'x', slights: 'y' }]);
  assert.deepEqual(n, [{ after: 1, option: 0, favors: 'mentor', slights: 'sibling' }]);
  // the last choice for an interlude wins
  assert.equal(normalizeChoices(saga, [{ after: 1, option: 0 }, { after: 1, option: 1 }])[0].option, 1);
  const t = tallyChoices(saga, [{ after: 1, option: 0 }]);
  assert.equal(t.sibling.slights, 1);
  assert.equal(t.mentor.favors, 1);
});

test('every member of every bundled saga can be the traitor through some choice path', () => {
  assert.equal(sagas.length, 3);
  for (const s of sagas) {
    const reached = new Set(paths().map((p) => chooseTraitor(s, p)));
    assert.deepEqual([...reached].sort(), [...CIRCLE_IDS].sort(), `${s.id}: reachable ${[...reached]}`);
  }
});

test('offline betrayal works for every member of every bundled saga and passes validation', () => {
  for (const s of sagas) {
    for (const id of CIRCLE_IDS) {
      const b = betrayalFor(s, id);
      const member = s.circle.find((m) => m.id === id);
      assert.equal(b.traitor, id);
      assert.equal(b.bossName, member.name);
      assert.ok(b.bossTitle && b.motive);
      assert.equal(b.taunts.length, 3);
      assert.ok(b.scene.lines.length >= 4);
      assert.ok(b.scene.lines.some((l) => l.speaker === id), `${s.id}/${id}: traitor speaks`);
      assert.deepEqual(b.scene.lines, s.betrayals[id].lines, 'uses the hand-written scene');
      const v = validateBetrayal({ ...b, lines: b.scene.lines }, s);
      assert.ok(v.ok, `${s.id}/${id}: ${v.errors.join('; ')}`);
    }
    for (const p of paths()) assert.equal(offlineBetrayal(s, p).traitor, chooseTraitor(s, p));
  }
});

test('a saga without betrayals (AI-written) still gets a valid templated betrayal that uses the foreshadowing', () => {
  const bare = JSON.parse(JSON.stringify(saga));
  delete bare.betrayals;
  for (const id of CIRCLE_IDS) {
    const b = betrayalFor(bare, id);
    const m = bare.circle.find((x) => x.id === id);
    assert.equal(b.bossName, m.name);
    assert.match(b.bossTitle, new RegExp(m.dragon.name));
    assert.ok(b.scene.lines.some((l) => l.text.includes(m.foreshadow[2].slice(0, 20))), 'pays off a foreshadow line');
    const v = validateBetrayal({ ...b, lines: b.scene.lines }, bare);
    assert.ok(v.ok, v.errors.join('; '));
  }
  assert.equal(offlineBetrayal(bare, [{ after: 1, option: 0 }, { after: 2, option: 0 }, { after: 3, option: 0 }]).traitor, 'mentor');
});
