import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/js/game/rules.js';

const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('drops: wyverns rarely drop, airships and bosses always do; extra lives only from big kills', () => {
  const run = R.newRun();
  assert.equal(R.rollDrop('wyvern', run, seq(0.5)), null);
  assert.equal(R.rollDrop('wyvern', run, seq(0.05, 0.1)), 'heal');
  assert.equal(R.rollDrop('wyvern', run, seq(0.05, 0.01)), 'heal', 'a wyvern never drops a life');
  assert.equal(R.rollDrop('airship', run, seq(0.99, 0.1)), 'life');
  assert.equal(R.rollDrop('boss', run, seq(0.99, 0.5)), 'life');
  assert.equal(R.rollDrop('airship', run, seq(0.0, 0.9)), 'shield');
  run.lives = R.LIFE_CAP;
  assert.notEqual(R.rollDrop('boss', run, seq(0.0, 0.1)), 'life', 'no life drop at the cap');
});

test('collecting: heal caps at 100, flame refills and stops draining, shield grants invulnerability, life caps', () => {
  const run = R.newRun();
  const p = { hp: 80, flame: 0, flameLocked: true, invuln: 0 };
  assert.equal(R.collectPowerUp(run, p, 'heal'), 100);
  assert.equal(p.hp, 100);
  R.collectPowerUp(run, p, 'flame');
  assert.equal(p.flame, 1);
  assert.equal(p.flameLocked, false);
  assert.equal(p.endlessFlame, 8);
  R.collectPowerUp(run, p, 'shield');
  assert.equal(p.invuln, 8);
  run.lives = R.LIFE_CAP - 1;
  R.collectPowerUp(run, p, 'life');
  R.collectPowerUp(run, p, 'life');
  assert.equal(run.lives, R.LIFE_CAP);
  assert.equal(run.stats.powerups, 5);
  assert.equal(run.score, 100 + 100 + 150 + 300 + 300);
  assert.equal(R.collectPowerUp(run, p, 'nonsense'), 0);
});

test('the speed bonus counts down from 1,260 to nothing at 7:00', () => {
  assert.equal(R.speedBonus(0), 1260);
  assert.equal(R.speedBonus(210), 630);
  assert.equal(R.speedBonus(420), 0);
  assert.equal(R.speedBonus(9999), 0);
});
