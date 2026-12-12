import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadBundledSagas, SAGA_DIR } from '../server/sagas.js';
import { validateSaga } from '../server/schema.js';
import { CIRCLE_IDS } from '../public/js/game/story-rules.js';

const files = fs.readdirSync(SAGA_DIR).filter((f) => f.endsWith('.json'));

test('three bundled sagas, all valid with nothing clipped, all loaded', () => {
  assert.equal(files.length, 3);
  for (const f of files) {
    const v = validateSaga(JSON.parse(fs.readFileSync(`${SAGA_DIR}/${f}`, 'utf8')), { requireBetrayals: true });
    assert.ok(v.ok, `${f}: ${v.errors.join('; ')}`);
    assert.deepEqual(v.warnings, [], `${f}: ${v.warnings.join('; ')}`);
  }
  assert.equal(loadBundledSagas().length, 3);
});

test('bundled sagas are distinct: ids, realms, casts, dragons and colours', () => {
  const sagas = loadBundledSagas();
  assert.equal(new Set(sagas.map((s) => s.id)).size, 3);
  assert.equal(new Set(sagas.map((s) => s.realm.name)).size, 3);
  const names = sagas.flatMap((s) => [s.usurper.name, ...s.circle.map((m) => m.name)]);
  assert.equal(new Set(names).size, names.length, 'no character reused across sagas');
  for (const s of sagas) {
    const dragons = [s.usurper.dragon, ...s.circle.map((m) => m.dragon)];
    assert.equal(new Set(dragons.map((d) => d.name)).size, 5, `${s.id}: dragon names`);
    assert.equal(new Set(dragons.map((d) => d.color)).size, 5, `${s.id}: dragon colours`);
    assert.equal(s.acts[4].bossName, s.usurper.name);
    assert.equal(s.acts[3].bossName, '');
    for (const id of CIRCLE_IDS) assert.ok(s.betrayals[id], `${s.id}: betrayal for ${id}`);
    // every member is slighted by at least one option, so every member is a suspect
    const slighted = new Set(s.interludes.flatMap((i) => i.choice.options.map((o) => o.slights)));
    assert.deepEqual([...slighted].sort(), [...CIRCLE_IDS].sort(), `${s.id}: slighted members`);
  }
});

test('a bundled saga fits in the 48kb JSON request limit (clients may send one inline)', () => {
  for (const s of loadBundledSagas()) assert.ok(JSON.stringify({ saga: s }).length < 40_000, s.id);
});
