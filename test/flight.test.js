import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Player, PLAYER } from '../public/js/game/player.js';
import { Dragon, DRAGON_STYLES } from '../public/js/actors/dragon.js';

// flat ground at height 0, nothing else in the way
const world = {
  ground: () => 0,
  normal: (x, z, out = new THREE.Vector3()) => out.set(0, 1, 0),
  collide: (p, r) => (p.y - r < 0 ? { hit: true, push: new THREE.Vector3(0, 1, 0), floor: r } : { hit: false }),
  seaLevel: 0,
};
const stick = (o = {}) => ({ steerX: 0, steerY: 0, boost: false, fire: false, fireball: false, dodge: 0, ...o });

function flyer(height = 200, pitch = 0) {
  const p = new Player(new Dragon(DRAGON_STYLES.player));
  p.reset(new THREE.Vector3(0, height, 0), 0);
  p.pitch = pitch;
  p.updateBasis();
  p.invuln = 0;
  return p;
}
const fly = (p, seconds, input) => { for (let i = 0; i < seconds * 60; i++) p.update(1 / 60, input, world); };

test('level flight settles at cruise speed; boosting settles faster; diving builds speed', () => {
  const p = flyer();
  fly(p, 6, stick());
  assert.ok(Math.abs(p.speed - PLAYER.cruise) < 1.5, `cruise ${p.speed}`);
  p.boost = 1;
  fly(p, 3, stick({ boost: true }));
  assert.ok(p.speed > 60, `boost ${p.speed}`);
  const q = flyer(600);
  fly(q, 3, stick({ steerY: -1 }));
  assert.ok(q.speed > 58, `dive ${q.speed}`);
});

test('a sustained full climb stalls: speed falls below stall speed and the nose is forced down', () => {
  const p = flyer(150);
  let stalled = false, maxPitchWhileStalled = -9;
  for (let i = 0; i < 8 * 60; i++) {
    p.update(1 / 60, stick({ steerY: 1 }), world);
    if (p.stalling) { stalled = true; if (i > 6 * 60) maxPitchWhileStalled = Math.max(maxPitchWhileStalled, p.pitch); }
  }
  assert.ok(stalled, 'stalled');
  assert.ok(maxPitchWhileStalled < PLAYER.maxPitch - 0.2, `nose forced down (${maxPitchWhileStalled})`);
  assert.ok(p.speed >= PLAYER.minFlight, 'never below the minimum flight speed');
});

test('near the ground a stall cannot pin the dragon: it can always climb away', () => {
  const p = flyer(10, 0);
  p.speed = PLAYER.minFlight;
  let lowest = Infinity;
  for (let i = 0; i < 4 * 60; i++) { p.update(1 / 60, stick({ steerY: 1 }), world); lowest = Math.min(lowest, p.pos.y); }
  assert.ok(lowest > 4, `never forced into the ground (${lowest.toFixed(1)})`);
  assert.ok(p.pos.y > 12, `rose off the ground (${p.pos.y.toFixed(1)})`);
  fly(p, 3, stick());                  // level off to build speed...
  fly(p, 3, stick({ steerY: 0.6 }));   // ...then climb away
  assert.ok(p.pos.y > 40, `climbed out (${p.pos.y.toFixed(1)})`);
  assert.ok(Number.isFinite(p.pos.x + p.pos.y + p.pos.z));
});

test('hitting the ground bounces; a hard hit hurts, a graze does not', () => {
  const hard = flyer(8, -0.9);
  hard.speed = 70; hard.vel.copy(hard.forward).multiplyScalar(70);
  let hurt = 0, bounced = false;
  for (let i = 0; i < 60; i++) {
    const ev = hard.update(1 / 60, stick(), world);
    if (ev.hitIsland) hurt += ev.hitIsland;
    if (hard.vel.y > 0) bounced = true;
  }
  assert.ok(bounced, 'velocity reflected upward');
  assert.ok(hurt > 5, `hard impact hurts (${hurt})`);
  assert.ok(hard.pos.y >= 2.5, 'never below the ground');

  const graze = flyer(4, -0.05);
  graze.speed = 46; graze.vel.copy(graze.forward).multiplyScalar(46);
  let grazeHurt = 0;
  for (let i = 0; i < 60; i++) { const ev = graze.update(1 / 60, stick(), world); if (ev.hitIsland) grazeHurt += ev.hitIsland; }
  assert.equal(grazeHurt, 0, 'skimming the ground costs nothing');
});

test('a falling dead dragon stops at the ground and reports one crash', () => {
  const p = flyer(60);
  p.damage(999);
  let crashes = 0;
  for (let i = 0; i < 6 * 60; i++) { const ev = p.update(1 / 60, stick(), world); if (ev.crash) crashes++; }
  assert.equal(crashes, 1);
  assert.ok(p.pos.y >= 1.9 && p.pos.y < 3, `rests on the ground (${p.pos.y.toFixed(2)})`);
});
