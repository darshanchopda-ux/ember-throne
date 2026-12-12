// Turns a WavePlan (docs/contracts.md) into enemies in the sky around the player.
import * as THREE from 'three';
import { createEnemy } from '../actors/enemies.js';

const HP_SCALE = { 1: 1, 2: 1.15, 3: 1.3, 4: 1.45, 5: 1.6 };

function approachPoint(approach, player, ground, rand) {
  const p = player.pos.clone();
  const f = new THREE.Vector3(player.forward.x, 0, player.forward.z).normalize();
  const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  const d = 300 + rand() * 60;
  switch (approach) {
    case 'behind': return p.addScaledVector(f, -d).setY(p.y + 10);
    case 'left': return p.addScaledVector(r, -d).addScaledVector(f, 60).setY(p.y + 15);
    case 'right': return p.addScaledVector(r, d).addScaledVector(f, 60).setY(p.y + 15);
    case 'above': return p.addScaledVector(f, d * 0.6).setY(Math.min(400, p.y + 150));
    case 'below': return p.addScaledVector(f, d * 0.6).setY(Math.max(ground(p.x, p.z) + 50, p.y - 120));
    case 'clouds': return p.addScaledVector(f, d * 0.4).setY(ground(p.x, p.z) + 28); // up out of the mist and the trees
    case 'front':
    default: return p.addScaledVector(f, d).setY(p.y + 20);
  }
}

function formationOffset(formation, i, n, rand) {
  switch (formation) {
    case 'vee': { const k = Math.ceil(i / 2); const side = i % 2 ? 1 : -1; return new THREE.Vector3(side * k * 11, (rand() - 0.5) * 4, -k * 9); }
    case 'line': return new THREE.Vector3((i - (n - 1) / 2) * 13, (rand() - 0.5) * 4, 0);
    case 'ring': { const a = (i / n) * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * 32, Math.sin(a * 2) * 6, Math.sin(a) * 32); }
    case 'scatter': return new THREE.Vector3((rand() - 0.5) * 220, (rand() - 0.5) * 70, (rand() - 0.5) * 220);
    case 'swarm':
    default: return new THREE.Vector3((rand() - 0.5) * 50, (rand() - 0.5) * 24, (rand() - 0.5) * 50);
  }
}

/** Spawns every group of the plan. Returns the new enemies (already added to the scene). */
export function spawnWave(plan, { act, player, world, scene, islands, colors, rand = Math.random }) {
  const out = [];
  const usedSpots = new Set();
  const hpScale = HP_SCALE[act] || 1;
  for (const g of plan.groups || []) {
    const anchorPoint = approachPoint(g.approach, player, world.ground, rand);
    const facing = new THREE.Vector3().subVectors(player.pos, anchorPoint).normalize();
    for (let i = 0; i < g.count; i++) {
      let spot = null;
      if (g.type === 'tower') {
        // stand on an island near the player's path
        const spots = islands.flatMap((isl) => isl.towerSpots).filter((s) => !usedSpots.has(s));
        spots.sort((a, b) => a.distanceTo(player.pos) - b.distanceTo(player.pos));
        spot = spots[Math.min(spots.length - 1, Math.floor(rand() * Math.min(5, spots.length)))];
        if (!spot) continue; // no room: skip it before building anything
      }
      const e = createEnemy(g.type, { behavior: g.behavior, hpScale, colors, color: colors && colors[0] });
      if (g.type === 'tower') {
        usedSpots.add(spot);
        e.place(spot);
      } else if (g.type === 'airship') {
        const pos = anchorPoint.clone().add(new THREE.Vector3((i - (g.count - 1) / 2) * 70, 0, i * 30));
        const gy = world.ground(pos.x, pos.z);
        pos.y = THREE.MathUtils.clamp(pos.y, gy + 70, gy + 240);
        e.place(pos);
      } else {
        const pos = anchorPoint.clone().add(formationOffset(g.formation, i, g.count, rand));
        pos.y = Math.max(pos.y, world.ground(pos.x, pos.z) + 25);
        e.place(pos, facing);
      }
      scene.add(e.object);
      out.push(e);
    }
  }
  // guards protect the first airship of the wave if there is one
  const ship = out.find((e) => e.kind === 'airship');
  for (const e of out) if (e.behavior === 'guard') e.anchor = ship || null;
  return out;
}
