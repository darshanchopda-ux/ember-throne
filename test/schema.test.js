import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  validateSaga, validateBetrayal, validateWavePlan, validateBossPlan, normColor, slug,
  SAGA_JSON_SCHEMA, BETRAYAL_JSON_SCHEMA, WAVE_JSON_SCHEMA, BOSS_JSON_SCHEMA, LIMITS,
} from '../server/schema.js';

const raw = JSON.parse(fs.readFileSync(new URL('../data/sagas/01-ashen-crown.json', import.meta.url), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(raw));
const errorsOf = (mutate, opts) => { const s = clone(); mutate(s); return validateSaga(s, opts).errors.join(' | '); };

test('normColor and slug', () => {
  assert.equal(normColor('#ABC'), '#aabbcc');
  assert.equal(normColor('8c1c13'), '#8c1c13');
  assert.equal(normColor('red'), null);
  assert.equal(normColor('#12345'), null);
  assert.equal(slug('  The Ashen Crown! '), 'the-ashen-crown');
});

test('a bundled saga validates cleanly and keeps its betrayals', () => {
  const v = validateSaga(clone(), { requireBetrayals: true });
  assert.ok(v.ok, v.errors.join('; '));
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(Object.keys(v.saga.betrayals).sort(), ['heir', 'mentor', 'sibling', 'spymaster']);
  assert.deepEqual(v.saga.circle.map((m) => m.id), ['mentor', 'sibling', 'heir', 'spymaster']);
  const noB = validateSaga(clone(), { keepBetrayals: false });
  assert.equal(noB.saga.betrayals, undefined);
});

test('saga counts and ids are enforced', () => {
  assert.match(errorsOf((s) => s.circle.pop()), /exactly 4 members/);
  assert.match(errorsOf((s) => { s.circle[1].id = 'mentor'; }), /exactly one "mentor"/);
  assert.match(errorsOf((s) => s.acts.pop()), /exactly 5 acts/);
  assert.match(errorsOf((s) => s.interludes.pop()), /exactly 3 interludes/);
  assert.match(errorsOf((s) => { s.interludes[0].choice.options.pop(); }), /exactly 2 options/);
  assert.match(errorsOf((s) => { s.interludes[1].choice.options[0].slights = 'spymaster'; }), /favors and slights the same member/);
  assert.match(errorsOf((s) => { s.interludes[1].choice.options[0].favors = 'queen'; }), /must be circle ids/);
  assert.match(errorsOf((s) => { s.circle[0].foreshadow = ['only one']; }), /foreshadow needs exactly 3/);
  assert.match(errorsOf((s) => { s.circle[2].barks = []; }), /barks needs exactly 3/);
  assert.match(errorsOf((s) => { s.houses = s.houses.slice(0, 3); }), /4-5 houses/);
  assert.match(errorsOf((s) => { s.circle[0].dragon.color = 'olive'; }), /color must be #rrggbb/);
  assert.match(errorsOf((s) => { s.houses[0].colors = ['#000000']; }), /two #rrggbb/);
  assert.match(errorsOf((s) => { s.interludes[0].lines[0].speaker = 'usurper'; }), /speaker "usurper"/);
  assert.match(errorsOf((s) => { s.circle[3].house = 'house of nobody'; }), /not one of the saga's houses/);
  assert.match(errorsOf((s) => { s.circle[3].name = s.usurper.name; }), /distinct names/);
  assert.match(errorsOf((s) => { delete s.betrayals.heir; }, { requireBetrayals: true }), /betrayals.heir missing/);
  assert.match(errorsOf((s) => { s.betrayals.heir.lines = s.betrayals.heir.lines.filter((l) => l.speaker !== 'heir'); }), /traitor never speaks/);
  assert.match(errorsOf((s) => { s.epilogues.lose = '   '; }), /epilogues.lose is required/);
  assert.equal(validateSaga(null).ok, false);
});

test('saga normalisation: house names resolve to ids, act 4/5 bosses fixed, long text clipped with a warning, extras trimmed', () => {
  const s = clone();
  s.circle[0].house = 'House Dunmore';
  s.acts[3].bossName = 'Spoiler';
  s.acts[4].bossName = 'Somebody Else';
  s.circle[1].foreshadow.push('a fourth hint');
  s.realm.description = 'word '.repeat(300);
  s.acts.reverse();
  const v = validateSaga(s);
  assert.ok(v.ok, v.errors.join('; '));
  assert.equal(v.saga.circle[0].house, 'dunmore');
  assert.equal(v.saga.acts[3].bossName, '');
  assert.equal(v.saga.acts[4].bossName, 'Orrin Malgrave');
  assert.deepEqual(v.saga.acts.map((a) => a.act), [1, 2, 3, 4, 5]);
  assert.equal(v.saga.circle[1].foreshadow.length, 3);
  assert.ok(v.saga.realm.description.length <= LIMITS.realmDescription);
  assert.ok(v.warnings.some((w) => /realm.description clipped/.test(w)));
  assert.ok(v.warnings.some((w) => /foreshadow: kept the first 3/.test(w)));
});

test('validateBetrayal: traitor must be in the circle and speak; boss name is always the traitor', () => {
  const saga = validateSaga(clone()).saga;
  const good = {
    traitor: 'heir', motive: 'Because.', bossTitle: 'the Treaty Prince',
    lines: [
      { speaker: 'narrator', text: 'The hall is quiet.' }, { speaker: 'heir', text: 'I am sorry.' },
      { speaker: 'usurper', text: 'Well done, boy.' }, { speaker: 'mentor', text: 'Traitor!' },
    ],
    taunts: ['a', 'b', 'c', 'd'],
  };
  const v = validateBetrayal(good, saga);
  assert.ok(v.ok, v.errors.join('; '));
  assert.equal(v.betrayal.bossName, 'Prince Aldric Vantrell');
  assert.equal(v.betrayal.taunts.length, 3);
  assert.equal(validateBetrayal({ ...good, traitor: 'queen' }, saga).ok, false);
  assert.equal(validateBetrayal({ ...good, lines: good.lines.filter((l) => l.speaker !== 'heir') }, saga).ok, false);
  assert.equal(validateBetrayal({ ...good, taunts: ['one'] }, saga).ok, false);
  assert.equal(validateBetrayal({ ...good, lines: [{ speaker: 'god', text: 'x' }, ...good.lines] }, saga).ok, false);
  assert.match(validateBetrayal({ ...good, bossTitle: '' }, saga).betrayal.bossTitle, /Lanternfall/);
});

test('validateWavePlan / validateBossPlan clamp instead of rejecting, but need the text', () => {
  const w = validateWavePlan({ analysis: 'Reads.', tactic: '', taunt: 'Hah.', groups: [{ type: 'airship', count: 9, formation: 'line', approach: 'front', behavior: 'guard' }] }, 1);
  assert.ok(w.ok);
  assert.equal(w.plan.groups[0].count, 1, 'airships trimmed to fit act 1 budget');
  assert.equal(w.plan.tactic, 'Counterstrike');
  assert.equal(validateWavePlan({ analysis: '', taunt: 'x', groups: [{ type: 'wyvern', count: 3 }] }, 1).ok, false);
  assert.equal(validateWavePlan({ analysis: 'a', taunt: 'x', groups: [] }, 1).ok, false);
  const b = validateBossPlan({ analysis: 'a', taunt: 't', phases: [{ moves: ['enrage'] }] }, 2);
  assert.ok(b.ok);
  assert.equal(b.plan.phases.length, 3);
  assert.equal(validateBossPlan({ analysis: 'a', taunt: '', phases: [{ moves: ['enrage'] }] }, 2).ok, false);
});

function walk(schema, path, visit) {
  visit(schema, path);
  if (schema.type === 'object') for (const [k, v] of Object.entries(schema.properties)) walk(v, `${path}.${k}`, visit);
  if (schema.type === 'array') walk(schema.items, `${path}[]`, visit);
}

test('structured-output schemas: every object closed and fully required, no constraints the API rejects', () => {
  for (const [name, schema] of Object.entries({ SAGA_JSON_SCHEMA, BETRAYAL_JSON_SCHEMA, WAVE_JSON_SCHEMA, BOSS_JSON_SCHEMA })) {
    walk(schema, name, (s, path) => {
      for (const banned of ['minItems', 'maxItems', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'format']) assert.ok(!(banned in s), `${path} uses ${banned}`);
      if (s.type === 'object') {
        assert.equal(s.additionalProperties, false, `${path} additionalProperties`);
        assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), `${path} required`);
      }
    });
  }
  // the saga schema has no betrayals: those are written live by /api/betrayal
  assert.ok(!('betrayals' in SAGA_JSON_SCHEMA.properties));
  assert.ok(JSON.stringify(SAGA_JSON_SCHEMA).length < 6000);
});
