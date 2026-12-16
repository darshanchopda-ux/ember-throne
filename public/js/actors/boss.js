// A boss dragon that executes a BossPlan: three phases, each a set of moves chosen by the war director.
// Every attack is telegraphed (a callout + a wind-up) so a skilled player can read and dodge it.
import * as THREE from 'three';
import { DRAGON_STYLES } from './dragon.js';
import { makeDragon } from './model-dragon.js';

const BOSS_HP = { 1: 950, 2: 1350, 3: 1750, 4: 2300, 5: 3100 };
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const m4 = new THREE.Matrix4();

const CALLOUTS = {
  breath_sweep: 'draws a deep breath',
  fireball_volley: 'gathers fire in its throat',
  dive_charge: 'climbs high to dive',
  tail_lash: 'coils its tail',
  summon_adds: 'roars for reinforcements',
  cloud_ambush: 'plunges into the clouds',
  wing_gust: 'spreads its wings wide',
  enrage: 'is enraged',
};

export class Boss {
  constructor({ act, plan, name, title, color, eye }) {
    this.kind = 'boss';
    this.id = 'boss';
    this.act = act;
    this.name = name || 'The Usurper';
    this.title = title || '';
    this.maxHp = BOSS_HP[act] || 1500;
    this.hp = this.maxHp;
    this.radius = 9;
    this.score = 3000;
    this.alive = true;
    this.dying = 0;
    this.burn = 0;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.plan = plan;
    this.phaseIndex = 0;
    this.move = null;
    this.moveT = 0;
    this.cooldown = 3;
    this.enraged = false;
    this.speed = 58;
    this.bank = 0;
    this.hitFlash = 0;
    const style = { ...DRAGON_STYLES.boss };
    if (color) {
      style.body = color; style.wing = new THREE.Color(color).multiplyScalar(0.45).getStyle();
      // the sculpted model's red hide is multiplied by this: a light version of the house colour
      style.modelTint = new THREE.Color('#ffffff').lerp(new THREE.Color(color), 0.55).getStyle();
    }
    if (eye) style.eye = eye;
    this.dragon = makeDragon(style);
    this.object = this.dragon.root;
    this.moveCount = 0;
    this.flame = null;      // a FlameStream, attached by the game (it needs the scene)
    this.breathing = false;
    this.breathDir = new THREE.Vector3(0, 0, 1);
  }

  /**
   * Entrance: the boss appears far off over the mountains and flies in to meet the player, untouchable, then roars.
   * `target(out)` gives the arrival point each frame (it moves with the player).
   */
  beginEntrance(target, seconds = 4.2) {
    this.entrance = { t: 0, dur: seconds, target };
  }

  updateEntrance(ctx) {
    const e = this.entrance;
    const dt = ctx.dt;
    e.t += dt;
    const goal = e.target(tmp.set(0, 0, 0));
    const to = tmp2.subVectors(goal, this.pos);
    const dist = to.length();
    const left = Math.max(0.35, e.dur - e.t);
    const speed = Math.max(70, dist / left);           // arrive on cue, however far the player has flown
    const want = to.normalize();
    const before = this.forward.clone();
    this.forward.lerp(want, 1 - Math.exp(-2.5 * dt)).normalize();
    this.bank += (THREE.MathUtils.clamp(-tmp.crossVectors(before, this.forward).y * 25, -1, 1) - this.bank) * (1 - Math.exp(-3 * dt));
    this.vel.copy(this.forward).multiplyScalar(speed);
    this.pos.addScaledVector(this.vel, dt);
    const ground = ctx.world.ground(this.pos.x, this.pos.z);
    if (this.pos.y < ground + 40) this.pos.y = ground + 40;
    this.dragon.flapRate = 2.4;
    this.dragon.glide = e.t > e.dur - 1 ? 0.6 : 0;      // big wingbeats in, a glide as it arrives
    this.sync(dt);
    if (this.flame) this.flame.update(dt, false, this.pos, this.forward);
    if (e.t >= e.dur || dist < 30) {
      this.entrance = null;
      this.cooldown = 1.6;
      ctx.hooks.bossArrived(this);
    }
    return false;
  }

  place(pos, facing) {
    this.pos.copy(pos);
    this.forward.copy(facing).normalize();
    this.sync(0);
  }

  get phase() { return this.plan.phases[this.phaseIndex]; }

  takeDamage(amount, ctx, source) {
    if (!this.alive) return false;
    if (this.entrance) return false; // still flying in
    if (this.move && this.move.id === 'cloud_ambush' && this.move.hidden) return false; // under the clouds
    this.hp -= amount;
    this.hitFlash = 1;
    if (source === 'breath') this.burn = Math.max(this.burn, 1.5);
    const frac = this.hp / this.maxHp;
    // phase changes at 66% and 33%
    const next = this.plan.phases.findIndex((p, i) => i > this.phaseIndex && frac <= p.hpBelow);
    if (next > this.phaseIndex) {
      this.phaseIndex = next;
      this.cooldown = 1.2;
      ctx.hooks.bossPhase(this, next);
      const adds = this.phase.adds;
      if (adds && adds.count) ctx.spawnAdds({ type: adds.type, count: adds.count, formation: 'swarm', approach: 'above', behavior: 'aggressive' });
    }
    if (this.hp <= 0) { this.alive = false; this.dying = 0; return true; }
    return false;
  }

  startMove(ctx) {
    const moves = this.phase.moves;
    let id = moves[this.moveCount % moves.length];
    if (moves.length > 1 && Math.random() < 0.45) id = moves[Math.floor(Math.random() * moves.length)];
    if (id === 'enrage' && this.enraged) id = moves.find((m) => m !== 'enrage') || 'breath_sweep';
    this.moveCount += 1;
    this.move = { id, t: 0, windup: id === 'enrage' ? 0.6 : 0.9, done: false, shots: 0 };
    ctx.hooks.bossCallout(this, `${this.name} ${CALLOUTS[id]}!`);
  }

  update(ctx) {
    const dt = ctx.dt;
    const d = this.dragon;
    if (!this.alive) {
      if (this.flame) this.flame.update(dt, false, this.pos, this.forward);
      this.dying += dt;
      if (!this.crashed) {
        this.vel.y -= 30 * dt;
        this.pos.addScaledVector(this.vel, dt);
        const g = ctx.world.ground(this.pos.x, this.pos.z);
        if (this.pos.y < g + 6) {
          this.pos.y = g + 6;
          this.vel.set(0, 0, 0);
          this.crashed = true;
          ctx.effects.explosion(this.pos, 2.2);
          ctx.effects.impact(this.pos, new THREE.Vector3(0, 1, 0), 80);
          ctx.hooks.shake(1);
        }
      }
      this.object.position.copy(this.pos);
      this.object.rotateZ(dt * 1.2);
      d.glide = 1;
      d.update(dt);
      if (Math.random() < 0.22) ctx.effects.explosion(tmp.copy(this.pos).add(new THREE.Vector3((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 20)), 0.6, 'flesh');
      return this.dying > 4;
    }
    if (this.entrance) return this.updateEntrance(ctx);
    this.breathing = false;
    const p = ctx.player;
    const aggression = this.phase.aggression ?? 0.6;
    const pace = this.enraged ? 1.35 : 1;
    const toP = tmp.subVectors(p.pos, this.pos);
    const dist = toP.length();
    let want = new THREE.Vector3();
    let speed = this.speed * pace;
    d.jaw *= Math.exp(-6 * dt);

    if (!this.move) {
      // circle the player at a menacing distance
      const ideal = 95;
      const radial = toP.clone().normalize();
      const tangent = tmp2.crossVectors(radial, UP).normalize();
      want.copy(tangent).addScaledVector(radial, (dist - ideal) / 40);
      want.y += (p.pos.y + 15 - this.pos.y) / 50;
      this.cooldown -= dt;
      if (this.cooldown <= 0 && p.alive) this.startMove(ctx);
    } else {
      const m = this.move;
      m.t += dt;
      const active = m.t > m.windup;
      switch (m.id) {
        case 'breath_sweep': {
          want.copy(toP).normalize();
          if (dist < 45) want.addScaledVector(tmp2.crossVectors(want, UP), 1.2);
          if (active) {
            d.jaw = 1;
            const mouth = d.mouthWorld(new THREE.Vector3());
            const dir = tmp2.subVectors(p.pos, mouth).normalize().lerp(this.forward, 0.5).normalize();
            this.breathing = true;
            this.breathDir.copy(dir);
            ctx.effects.breath(mouth, dir, this.vel, 1.3);
            const cos = tmp.subVectors(p.pos, mouth).normalize().dot(dir);
            if (mouth.distanceTo(p.pos) < 85 && cos > Math.cos(0.32)) ctx.combat.bossHit(26 * dt * pace, 'breath');
          }
          if (m.t > m.windup + 2.4) m.done = true;
          break;
        }
        case 'fireball_volley': {
          want.copy(toP).normalize().multiplyScalar(dist < 110 ? -1 : 1);
          speed *= 0.6;
          if (active && m.t > m.windup + m.shots * 0.35 && m.shots < 3 + Math.round(aggression * 3)) {
            d.jaw = 1;
            ctx.combat.enemyShoot(this, 'bossfire', 16 * pace, (m.shots - 2) * 0.06);
            m.shots += 1;
          }
          if (m.shots >= 3 + Math.round(aggression * 3) && m.t > m.windup + 2.2) m.done = true;
          break;
        }
        case 'dive_charge': {
          if (m.t < m.windup + 1.2) { // climb above the player
            want.set(toP.x, 0, toP.z).normalize().multiplyScalar(-0.3).add(new THREE.Vector3(0, 1.2, 0));
            speed *= 0.8;
          } else {
            want.copy(toP).normalize();
            speed = 140 * pace;
            if (dist < 14 && !m.hit) { m.hit = true; ctx.combat.bossHit(24 * pace, 'collision'); ctx.hooks.shake(0.7); }
            if (m.t > m.windup + 3.6 || (m.hit && m.t > m.windup + 2)) m.done = true;
          }
          break;
        }
        case 'tail_lash': {
          want.copy(toP).normalize();
          speed *= dist < 30 ? 0.5 : 1.3;
          if (active && dist < 32 && !m.hit) { m.hit = true; ctx.combat.bossHit(18 * pace, 'bite'); ctx.hooks.shake(0.5); }
          if (m.t > m.windup + 2.2) m.done = true;
          break;
        }
        case 'summon_adds': {
          want.copy(toP).normalize().multiplyScalar(-1);
          if (active && !m.spawned) {
            m.spawned = true;
            ctx.spawnAdds({ type: Math.random() < 0.5 ? 'wyvern' : 'spitter', count: 2 + Math.round(aggression * 3), formation: 'swarm', approach: 'behind', behavior: 'flank' });
          }
          if (m.t > m.windup + 1.5) m.done = true;
          break;
        }
        case 'cloud_ambush': {
          if (!m.hidden && !m.rising && m.t < m.windup + 3) {
            want.set(0, -1, 0).add(this.forward.clone().multiplyScalar(0.4));
            speed = 110;
            if (this.pos.y < ctx.world.ground(this.pos.x, this.pos.z) + 16) { m.hidden = true; m.hideT = 0; this.object.visible = false; } // gone into the forest
          } else if (m.hidden) {
            m.hideT += dt;
            if (m.hideT > 2.2) {
              // erupt from the clouds right under the player
              const ex = p.pos.x + (Math.random() - 0.5) * 30, ez = p.pos.z + (Math.random() - 0.5) * 30;
              this.pos.set(ex, ctx.world.ground(ex, ez) + 6, ez);
              this.forward.set(0, 1, 0);
              this.object.visible = true;
              m.hidden = false;
              m.rising = true;
              ctx.hooks.bossCallout(this, `${this.name} erupts from below!`);
            }
            want.copy(this.forward);
          } else {
            want.copy(toP).normalize();
            speed = 120;
            if (dist < 16 && !m.hit) { m.hit = true; ctx.combat.bossHit(22 * pace, 'bite'); ctx.hooks.shake(0.7); }
            if (m.rising && (m.hit || this.pos.y > p.pos.y + 20)) m.done = true;
          }
          if (m.t > 12) { this.object.visible = true; m.hidden = false; m.done = true; }
          break;
        }
        case 'wing_gust': {
          want.copy(toP).normalize();
          speed *= 0.4;
          d.glide = 1;
          if (active && !m.hit && dist < 120) {
            m.hit = true;
            ctx.combat.bossHit(8 * pace, 'collision');
            p.pos.addScaledVector(toP.clone().normalize(), 26);
            p.yaw += (Math.random() - 0.5) * 1.2;
            ctx.hooks.shake(0.6);
          }
          if (m.t > m.windup + 1.2) m.done = true;
          break;
        }
        case 'enrage':
        default: {
          if (!this.enraged && m.t > m.windup) { this.enraged = true; ctx.hooks.shake(0.4); }
          want.copy(toP).normalize();
          if (m.t > m.windup + 0.6) m.done = true;
        }
      }
      if (m.done) {
        this.move = null;
        this.cooldown = THREE.MathUtils.lerp(3.2, 1.3, aggression) / pace;
      }
    }

    // separation from islands and the sea
    tmp2.copy(this.pos).addScaledVector(this.forward, 40);
    if (ctx.world.collide(tmp2, 12).hit) want.y += 1.5;
    if (!(this.move && this.move.id === 'cloud_ambush') && this.pos.y < ctx.world.ground(this.pos.x, this.pos.z) + 40) want.y += 1;
    want.normalize();
    const ang = this.forward.angleTo(want);
    if (ang > 1e-4) {
      const before = this.forward.clone();
      this.forward.lerp(want, Math.min(1, (1.8 * pace * dt) / ang)).normalize();
      this.bank += (THREE.MathUtils.clamp(-tmp.crossVectors(before, this.forward).y * 25, -1, 1) - this.bank) * (1 - Math.exp(-3 * dt));
    }
    this.vel.copy(this.forward).multiplyScalar(speed);
    this.pos.addScaledVector(this.vel, dt);
    if (this.burn > 0) { this.burn -= dt; ctx.combat.burnTick(this, 9 * dt); }
    this.sync(dt);
    if (this.flame) this.flame.update(dt, this.breathing, this.dragon.mouthWorld(new THREE.Vector3()), this.breathDir);
    return false;
  }

  sync(dt) {
    const d = this.dragon;
    d.root.position.copy(this.pos);
    m4.lookAt(tmp.set(0, 0, 0), tmp2.copy(this.forward).negate(), UP);
    d.root.quaternion.setFromRotationMatrix(m4);
    d.root.rotateZ(this.bank * 0.7);
    d.turn = this.bank * 0.5;
    d.flapRate = this.enraged ? 1.9 : 1.3;
    if (this.hitFlash > 0) { d.hurt = Math.max(d.hurt, this.hitFlash * 0.6); this.hitFlash = 0; }
    if (this.enraged) d.bodyMat.emissiveIntensity = Math.max(d.bodyMat.emissiveIntensity, 0.35);
    d.update(dt);
  }

  dispose() { this.dragon.dispose(); if (this.flame) this.flame.dispose(); }
}
