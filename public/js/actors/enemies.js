// Enemies: wyverns / spitters / elites (procedural dragons with steering AI), airships, ballista towers.
// Behaviours match the war director's vocabulary: aggressive, flank, kite, ambush, guard.
import * as THREE from 'three';
import { DRAGON_STYLES } from './dragon.js';
import { makeDragon } from './model-dragon.js';
import { assets } from '../world/assets.js';
import { ARENA } from '../game/rules.js';

export const ENEMY_STATS = {
  wyvern: { hp: 40, speed: 50, radius: 4, score: 100, bite: 6, turn: 1.85 },
  spitter: { hp: 34, speed: 44, radius: 4, score: 125, acid: 6, turn: 1.75 },
  elite: { hp: 140, speed: 54, radius: 5.5, score: 320, bite: 11, turn: 2.0 },
  airship: { hp: 440, speed: 14, radius: 15, score: 650, bolt: 11 },
  tower: { hp: 220, speed: 0, radius: 6, score: 380, bolt: 12 },
};

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const m4 = new THREE.Matrix4();

let nextId = 1;

class Enemy {
  constructor(kind, scaleHp = 1) {
    const st = ENEMY_STATS[kind];
    this.id = nextId++;
    this.kind = kind;
    this.maxHp = st.hp * scaleHp;
    this.hp = this.maxHp;
    this.radius = st.radius;
    this.score = st.score;
    this.alive = true;
    this.dying = 0;
    this.burn = 0;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.hitFlash = 0;
  }

  takeDamage(amount, ctx, source) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.hitFlash = 1;
    if (source === 'breath') this.burn = Math.max(this.burn, 2.2);
    if (this.hp <= 0) {
      this.alive = false;
      this.dying = 0;
      return true;
    }
    return false;
  }
}

// ------------------------------------------------------------------ flying beasts
export class Beast extends Enemy {
  constructor(kind, opts = {}) {
    super(kind, opts.hpScale || 1);
    const st = ENEMY_STATS[kind];
    this.speed = st.speed * (opts.speedScale || 1);
    this.turnRate = st.turn;
    this.behavior = opts.behavior || 'aggressive';
    this.dragon = makeDragon(DRAGON_STYLES[kind]);
    this.object = this.dragon.root;
    this.forward = new THREE.Vector3(0, 0, 1);
    this.biteCD = 1 + Math.random();
    this.shootCD = 1.5 + Math.random() * 1.5;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.ambushTimer = 9 + Math.random() * 6;
    this.anchor = opts.anchor || null;
    this.passTimer = 0;
    this.bank = 0;
  }

  place(pos, facing) {
    this.pos.copy(pos);
    this.forward.copy(facing).normalize();
    this.syncModel(0);
  }

  desiredDirection(ctx, out) {
    const p = ctx.player;
    const toP = tmp.subVectors(p.pos, this.pos);
    const dist = toP.length();
    let b = this.behavior;
    if (b === 'ambush') {
      this.ambushTimer -= ctx.dt;
      if (dist < 150 || this.ambushTimer <= 0 || this.hp < this.maxHp) this.behavior = b = 'aggressive';
      else { // lurk: slow circle
        out.set(Math.cos(ctx.time * 0.4 + this.id), 0.05, Math.sin(ctx.time * 0.4 + this.id));
        return dist;
      }
    }
    if (b === 'guard' && this.anchor && this.anchor.alive) {
      if (dist > 95) {
        const a = ctx.time * 0.6 + this.id;
        tmp2.set(Math.cos(a) * 32, 8, Math.sin(a) * 32).add(this.anchor.pos);
        out.subVectors(tmp2, this.pos).normalize();
        return dist;
      }
      b = 'aggressive';
    }
    if (b === 'kite') {
      // hold a ring around the player and strafe
      const ideal = 85;
      const radial = toP.clone().normalize();
      const tangent = tmp2.crossVectors(radial, UP).normalize().multiplyScalar(this.side);
      out.copy(tangent).addScaledVector(radial, (dist - ideal) / 30);
      out.y += (p.pos.y + 10 - this.pos.y) / 60;
      return dist;
    }
    if (b === 'flank') {
      if (dist > 60) {
        tmp2.copy(p.pos).addScaledVector(p.right, this.side * 45).addScaledVector(p.forward, -25);
        out.subVectors(tmp2, this.pos).normalize();
        return dist;
      }
    }
    // aggressive: attack runs with lead, then overshoot and swing back
    if (this.passTimer > 0) {
      this.passTimer -= ctx.dt;
      out.copy(this.forward).addScaledVector(UP, 0.15);
      return dist;
    }
    const lead = Math.min(1.2, dist / 120);
    tmp2.copy(p.pos).addScaledVector(p.vel, lead);
    out.subVectors(tmp2, this.pos).normalize();
    return dist;
  }

  update(ctx) {
    const dt = ctx.dt;
    if (!this.alive) return this.updateDeath(ctx);
    const want = new THREE.Vector3();
    const dist = this.desiredDirection(ctx, want);
    // separation from neighbours, and avoid flying into islands
    for (const o of ctx.enemies) {
      if (o === this || !o.alive || !(o instanceof Beast)) continue;
      const d = this.pos.distanceTo(o.pos);
      if (d < 14 && d > 0.01) want.addScaledVector(tmp.subVectors(this.pos, o.pos).normalize(), (14 - d) / 14);
    }
    tmp.copy(this.pos).addScaledVector(this.forward, 30);
    if (ctx.world.collide(tmp, 6).hit) want.y += 1.5;
    if (this.pos.y < ctx.world.ground(this.pos.x, this.pos.z) + 30) want.y += 1; // stay above the treetops
    // never lead the fight out of the battle: past the edge, steer back towards the middle
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > ARENA - 120) {
      const k = (r - (ARENA - 120)) / 60;
      want.x -= (this.pos.x / r) * k;
      want.z -= (this.pos.z / r) * k;
    }
    want.normalize();
    // turn toward the wanted direction at a limited rate
    const angle = this.forward.angleTo(want);
    if (angle > 1e-4) {
      const t = Math.min(1, (this.turnRate * dt) / angle);
      const before = this.forward.clone();
      this.forward.lerp(want, t).normalize();
      const cross = tmp.crossVectors(before, this.forward);
      this.bank += (THREE.MathUtils.clamp(-cross.y * 30, -1, 1) - this.bank) * (1 - Math.exp(-4 * dt));
    }
    let sp = this.behavior === 'kite' ? this.speed * 0.85 : this.speed;
    // committed attack runs: an aggressive beast closing on you surges in instead of circling your tail
    if (this.behavior === 'aggressive' && this.passTimer <= 0 && dist < 150) sp *= 1.35;
    this.vel.copy(this.forward).multiplyScalar(sp);
    this.pos.addScaledVector(this.vel, dt);

    // attacks
    this.biteCD -= dt;
    this.shootCD -= dt;
    const st = ENEMY_STATS[this.kind];
    // a bite needs the beast to be facing you: you can see it coming and roll out of the way
    if (st.bite && dist < 11 && this.biteCD <= 0 && this.forward.dot(tmp.subVectors(ctx.player.pos, this.pos).normalize()) > 0.5) {
      this.biteCD = 1.9;
      ctx.combat.enemyMelee(this, st.bite);
      this.passTimer = 2.2; // overshoot, then come round again
    }
    if (this.kind === 'spitter' && this.shootCD <= 0 && dist < 170) {
      this.shootCD = 2.1 + Math.random() * 0.8;
      ctx.combat.enemyShoot(this, 'acid', st.acid);
    }
    if (this.kind === 'elite' && this.shootCD <= 0 && dist < 140 && dist > 30) {
      this.shootCD = 3.2;
      ctx.combat.enemyShoot(this, 'bolt', 10);
    }
    if (this.burn > 0) {
      this.burn -= dt;
      ctx.combat.burnTick(this, 9 * dt);
      if (Math.random() < 0.5) ctx.effects.trail(this.pos, [1.9, 0.8, 0.22], 2.8);
    }
    this.syncModel(dt);
  }

  syncModel(dt) {
    const d = this.dragon;
    d.root.position.copy(this.pos);
    m4.lookAt(tmp.set(0, 0, 0), tmp2.copy(this.forward).negate(), UP);
    d.root.quaternion.setFromRotationMatrix(m4);
    d.root.rotateZ(this.bank * 0.9);
    d.turn = this.bank * 0.5;
    d.glide = this.behavior === 'kite' ? 0.3 : 0;
    d.flapRate = 2.1;
    if (this.hitFlash > 0) { d.hurt = Math.max(d.hurt, this.hitFlash); this.hitFlash = 0; }
    d.update(dt);
  }

  updateDeath(ctx) {
    this.dying += ctx.dt;
    this.dragon.dying = true; // the sculpted wyvern plays its own death clip
    this.vel.y -= 50 * ctx.dt;
    this.pos.addScaledVector(this.vel, ctx.dt);
    const g = ctx.world.ground(this.pos.x, this.pos.z);
    if (this.pos.y < g + 1) { // hits the ground: a burst of dust and it is gone
      this.pos.y = g + 1;
      ctx.effects.impact(this.pos, ctx.world.normal ? ctx.world.normal(this.pos.x, this.pos.z) : new THREE.Vector3(0, 1, 0), 35);
      return true;
    }
    this.dragon.root.position.copy(this.pos);
    this.dragon.root.rotateZ(ctx.dt * 5);
    this.dragon.glide = 1;
    this.dragon.update(ctx.dt);
    if (Math.random() < 0.6) ctx.effects.trail(this.pos, [1.7, 0.6, 0.15], 3.2);
    return this.dying > 2.2; // true = remove
  }

  dispose() { this.dragon.dispose(); }
}

// ------------------------------------------------------------------ airship
/**
 * The sculpted airship (CC-BY, see assets.js), painted in code: its texture is a baked grey clay render, so the
 * balloon takes the house colour with a stripe of the second colour, the gondola dark wood with brass where the
 * bake is brightest, and the bake's shading stays on top as detail.
 */
function sculptedAirship(colors) {
  const A = assets.airship;
  const g = new THREE.Group();
  const k = 30 / Math.max(A.size.x, A.size.z); // 30 units nose to tail
  // very dark house colours (some sagas use near-black) would turn the balloon into a silhouette: keep it readable
  const balloon = new THREE.Color(colors[0]);
  const hsl = {};
  balloon.getHSL(hsl);
  balloon.setHSL(hsl.h, Math.max(hsl.s, 0.35), Math.max(hsl.l, 0.3));
  const u = {
    uBalloon: { value: balloon }, uTrim: { value: new THREE.Color(colors[1]) },
    uWood: { value: new THREE.Color('#5a3d26') }, uH: { value: A.size.y },
  };
  const mat = new THREE.MeshStandardMaterial({ map: A.map, roughness: 0.78, metalness: 0.05 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAirY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAirY = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAirY;\nuniform vec3 uBalloon, uTrim, uWood;\nuniform float uH;')
      .replace('#include <map_fragment>', `
        float ao = texture2D(map, vMapUv).r;
        float t = vAirY / uH;
        vec3 hull = mix(uWood, uTrim * 0.9, smoothstep(0.78, 0.97, ao) * 0.65);   // brass fittings catch the light
        float band = 1.0 - smoothstep(0.012, 0.022, abs(t - 0.74));
        vec3 balloon = mix(uBalloon, uTrim, band);
        vec3 col = mix(hull, balloon, smoothstep(0.4, 0.46, t));
        diffuseColor.rgb *= col * (0.3 + 0.8 * ao);`);
  };
  mat.customProgramCacheKey = () => 'ember-airship';
  const mesh = new THREE.Mesh(A.geometry, mat);
  mesh.userData.shared = true; // geometry and texture belong to the asset cache; only the material is ours
  mesh.scale.setScalar(k);
  mesh.position.y = -A.size.y * k * 0.3; // hull near the enemy's position, balloon above (like the old model)
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  return { group: g, props: [], ballista: null };
}

function airshipModel(colors) {
  if (assets.airship) return sculptedAirship(colors);
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#5b3a24', flatShading: true, roughness: 0.85 });
  const trim = new THREE.MeshStandardMaterial({ color: '#b8923a', flatShading: true, metalness: 0.6, roughness: 0.35 });
  const cloth = new THREE.MeshStandardMaterial({ color: colors[0], flatShading: true, roughness: 0.7 });
  const cloth2 = new THREE.MeshStandardMaterial({ color: colors[1], flatShading: true, roughness: 0.7 });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 2.2, 22, 8, 1), wood);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1, 1, 0.6);
  g.add(hull);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(7, 0.6, 20), trim);
  deck.position.y = 2.6;
  g.add(deck);
  const bal = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), cloth);
  bal.scale.set(1, 0.75, 2.4);
  bal.position.y = 15;
  g.add(bal);
  for (let i = -1; i <= 1; i++) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(9.1, 0.5, 4, 14), cloth2);
    band.position.set(0, 15, i * 9);
    band.scale.set(1, 0.75, 1);
    g.add(band);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 9, 3), trim);
      rope.position.set(sx * 3, 7.5, sz * 7);
      g.add(rope);
    }
  }
  const props = [];
  for (const sx of [-1, 1]) {
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6, 0.6), trim);
    prop.position.set(sx * 5, 3, -11);
    g.add(prop);
    props.push(prop);
  }
  const sail = new THREE.Mesh(new THREE.PlaneGeometry(6, 5), new THREE.MeshStandardMaterial({ color: colors[1], side: THREE.DoubleSide }));
  sail.position.set(0, 6, -12);
  g.add(sail);
  const ballista = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 4), trim);
  ballista.position.set(0, 3.8, 6);
  g.add(ballista);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, props, ballista };
}

export class Airship extends Enemy {
  constructor(opts = {}) {
    super('airship', opts.hpScale || 1);
    const m = airshipModel(opts.colors || ['#6b1e22', '#c9a24a']);
    this.object = m.group;
    this.props = m.props;
    this.orbitR = 160 + Math.random() * 160;
    this.orbitA = Math.random() * Math.PI * 2;
    this.altitude = 40 + Math.random() * 80;
    this.shootCD = 2 + Math.random() * 2;
    this.dir = Math.random() < 0.5 ? -1 : 1;
    this.centre = new THREE.Vector3();
  }

  place(pos) {
    this.pos.copy(pos);
    this.centre.set(pos.x * 0.3, 0, pos.z * 0.3);
    this.altitude = pos.y;
    this.orbitA = Math.atan2(pos.z - this.centre.z, pos.x - this.centre.x);
    this.orbitR = Math.max(120, Math.hypot(pos.x - this.centre.x, pos.z - this.centre.z));
    this.object.position.copy(pos);
  }

  update(ctx) {
    const dt = ctx.dt;
    if (!this.alive) {
      this.dying += dt;
      this.pos.y -= (10 + this.dying * 25) * dt;
      const g = ctx.world.ground(this.pos.x, this.pos.z);
      if (this.pos.y < g + 4) { // the wreck smashes into the valley
        ctx.effects.explosion(tmp.copy(this.pos).setY(g + 6), 1.6);
        ctx.effects.impact(tmp, new THREE.Vector3(0, 1, 0), 60);
        return true;
      }
      this.object.position.copy(this.pos);
      this.object.rotation.z += dt * 0.4;
      if (Math.random() < 0.3) ctx.effects.explosion(tmp.copy(this.pos).add(new THREE.Vector3((Math.random() - 0.5) * 16, 8 + Math.random() * 10, (Math.random() - 0.5) * 20)), 0.35);
      return this.dying > 3;
    }
    this.orbitA += (ENEMY_STATS.airship.speed / this.orbitR) * dt * this.dir;
    const x = this.centre.x + Math.cos(this.orbitA) * this.orbitR;
    const z = this.centre.z + Math.sin(this.orbitA) * this.orbitR;
    const prev = this.pos.clone();
    // hold the cruising height, but always clear the ground below (orbits cross hills) and the castle's towers
    const clear = ctx.world.ground(x, z) + 60;
    const wantY = Math.max(this.altitude, clear) + Math.sin(ctx.time * 0.5 + this.id) * 3;
    const y = this.pos.y + (wantY - this.pos.y) * (1 - Math.exp(-1.5 * dt));
    this.pos.set(x, Math.max(y, clear - 20), z);
    if (ctx.world.collide(tmp.copy(this.pos), 18).hit) this.pos.y += 40 * dt;
    this.vel.subVectors(this.pos, prev).divideScalar(Math.max(dt, 1e-4));
    this.object.position.copy(this.pos);
    this.object.rotation.y = Math.atan2(this.vel.x, this.vel.z);
    for (const p of this.props) p.rotation.z += dt * 12;
    if (this.hp < this.maxHp * 0.5 && Math.random() < 0.3) ctx.effects.trail(tmp.copy(this.pos).add(new THREE.Vector3(0, 12, 0)), [1.8, 0.7, 0.18], 5);
    this.shootCD -= dt;
    if (this.shootCD <= 0 && this.pos.distanceTo(ctx.player.pos) < 280) {
      this.shootCD = 3.4;
      for (let i = -1; i <= 1; i++) ctx.combat.enemyShoot(this, 'bolt', ENEMY_STATS.airship.bolt, i * 0.08);
    }
    if (this.burn > 0) { this.burn -= dt; ctx.combat.burnTick(this, 9 * dt); }
    return false;
  }

  dispose() {
    this.object.traverse((o) => {
      if (o.material) o.material.dispose();
      if (o.geometry && !o.userData.shared) o.geometry.dispose();
    });
  }
}

// ------------------------------------------------------------------ ballista tower
export class Tower extends Enemy {
  constructor(opts = {}) {
    super('tower', opts.hpScale || 1);
    const g = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: '#6d6460', flatShading: true, roughness: 0.9 });
    const wood = new THREE.MeshStandardMaterial({ color: '#4a2f1d', flatShading: true });
    const banner = new THREE.MeshStandardMaterial({ color: opts.color || '#6b1e22', side: THREE.DoubleSide });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4, 5.2, 14, 7), stone);
    base.position.y = 7;
    g.add(base);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 4.2, 2, 7), stone);
    top.position.y = 14.5;
    g.add(top);
    this.turret = new THREE.Group();
    this.turret.position.y = 16;
    const bow = new THREE.Mesh(new THREE.BoxGeometry(7, 0.5, 0.5), wood);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 5), wood);
    stock.position.z = 1.5;
    this.turret.add(bow, stock);
    g.add(this.turret);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 4), banner);
    flag.position.set(0, 21, 0);
    g.add(flag);
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.object = g;
    this.shootCD = 1 + Math.random() * 2;
  }

  place(pos) {
    this.pos.copy(pos).add(new THREE.Vector3(0, 12, 0)); // aim point/hitbox centre
    this.object.position.copy(pos);
  }

  update(ctx) {
    if (!this.alive) {
      this.dying += ctx.dt;
      this.object.scale.y = Math.max(0.1, 1 - this.dying * 0.8);
      if (Math.random() < 0.5) ctx.effects.explosion(this.pos, 0.3);
      return this.dying > 1.2;
    }
    const p = ctx.player.pos;
    this.turret.rotation.y = Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
    this.shootCD -= ctx.dt;
    if (this.shootCD <= 0 && this.pos.distanceTo(p) < 290) {
      this.shootCD = 2.6;
      ctx.combat.enemyShoot(this, 'bolt', ENEMY_STATS.tower.bolt);
    }
    if (this.burn > 0) { this.burn -= ctx.dt; ctx.combat.burnTick(this, 9 * ctx.dt); }
    return false;
  }

  dispose() { this.object.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
}

export function createEnemy(type, opts) {
  if (type === 'airship') return new Airship(opts);
  if (type === 'tower') return new Tower(opts);
  return new Beast(type, opts);
}
