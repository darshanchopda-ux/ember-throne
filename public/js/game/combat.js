// Weapons, projectiles and damage. The player's breath is a cone; fireballs home a little (aim assist matters
// on phones); enemies shoot bolts and acid; bosses call into this for their own attacks.
import * as THREE from 'three';
import { makeFireballVisual } from '../fx/fire.js';

export const WEAPONS = {
  breathRange: 56, breathCos: Math.cos(0.32), breathDps: 92,
  fireballSpeed: 175, fireballDamage: 72, fireballSplash: 30, splashRadius: 15, fireballLife: 2.6, homing: 1.6,
  assistAngle: 0.24, assistRange: 420,
};

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const mouth = new THREE.Vector3();
const UPV = new THREE.Vector3(0, 1, 0);

function hdr(r, g, b) { return new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: true }); }

export class Combat {
  constructor(scene, effects, hooks) {
    this.scene = scene;
    this.effects = effects;
    this.hooks = hooks; // { onKill(enemy, weapon), onPlayerHurt(amount, source), onHit(enemy, weapon), sound(name) }
    this.projectiles = [];
    this.pools = { fireball: [], bolt: [], acid: [], bossfire: [] };
    this.geo = {
      fireball: new THREE.SphereGeometry(1.5, 10, 8),
      bossfire: new THREE.SphereGeometry(3, 10, 8),
      acid: new THREE.SphereGeometry(1.1, 8, 6),
      bolt: new THREE.CylinderGeometry(0.18, 0.18, 5, 5).rotateX(Math.PI / 2),
    };
    this.mat = {
      fireball: hdr(5, 2.4, 0.7), bossfire: hdr(5, 0.9, 0.4), acid: hdr(0.8, 3.6, 0.5),
      bolt: new THREE.MeshStandardMaterial({ color: '#d9c2a0', emissive: '#ff6a2a', emissiveIntensity: 0.6, roughness: 0.6 }),
    };
    this.ctx = null;
    this.target = null; // current aim-assist target (the HUD draws a lock bracket on it)
  }

  setContext(ctx) { this.ctx = ctx; }

  mesh(type) {
    const pool = this.pools[type];
    let m = pool.pop();
    if (!m) {
      if (type === 'fireball') m = makeFireballVisual(1.5, 'fire');
      else if (type === 'bossfire') m = makeFireballVisual(3.2, 'fire');
      else if (type === 'acid') m = makeFireballVisual(1.1, 'acid');
      else m = new THREE.Mesh(this.geo[type], this.mat[type]);
    }
    m.visible = true;
    this.scene.add(m);
    return m;
  }

  release(p) {
    p.mesh.visible = false;
    this.scene.remove(p.mesh);
    this.pools[p.type].push(p.mesh);
  }

  /** Best aim-assist target near the crosshair. */
  pickTarget(player) {
    let best = null, bestScore = Infinity;
    for (const e of this.ctx.enemies) {
      if (!e.alive) continue;
      tmp.subVectors(e.pos, player.pos);
      const d = tmp.length();
      if (d > WEAPONS.assistRange) continue;
      const ang = tmp.normalize().angleTo(player.forward);
      if (ang > WEAPONS.assistAngle * (e.kind === 'boss' ? 1.6 : 1)) continue;
      const score = ang * 300 + d * 0.15;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  update(dt, time, input) {
    const c = this.ctx;
    const p = c.player;
    this.target = p.alive ? this.pickTarget(p) : null;

    // ---- player breath
    if (p.alive && p.breathing) {
      p.dragon.mouthWorld(mouth);
      this.effects.breath(mouth, p.forward, p.vel, 1);
      let hitAny = false;
      for (const e of c.enemies) {
        if (!e.alive) continue;
        tmp.subVectors(e.pos, mouth);
        const d = tmp.length();
        if (d > WEAPONS.breathRange + e.radius) continue;
        const cos = tmp.normalize().dot(p.forward);
        const near = d < e.radius + 6;
        if (cos < WEAPONS.breathCos && !near) continue;
        const falloff = 1 - 0.4 * Math.min(1, d / WEAPONS.breathRange);
        const dmg = WEAPONS.breathDps * falloff * dt;
        hitAny = true;
        this.damageEnemy(e, dmg, 'breath');
      }
      c.telemetry.breath(hitAny);
      if (Math.random() < 0.08) this.hooks.sound('breath');
    }

    // ---- player fireball
    if (p.alive && input.fireball && p.fireballCD <= 0) {
      p.fireballCD = 0.6;
      p.dragon.mouthWorld(mouth);
      const dir = p.forward.clone();
      const tgt = this.target;
      if (tgt) {
        const lead = tmp.copy(tgt.pos).addScaledVector(tgt.vel, mouth.distanceTo(tgt.pos) / WEAPONS.fireballSpeed);
        dir.subVectors(lead, mouth).normalize();
      }
      this.spawn('fireball', mouth, dir.multiplyScalar(WEAPONS.fireballSpeed).addScaledVector(p.vel, 0.6), { damage: WEAPONS.fireballDamage, owner: 'player', target: tgt, life: WEAPONS.fireballLife });
      c.telemetry.fireball();
      this.hooks.sound('fireball');
    }

    // ---- projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.target && pr.target.alive) {
        const want = tmp.subVectors(pr.target.pos, pr.pos).normalize();
        const speed = pr.vel.length();
        const cur = tmp2.copy(pr.vel).normalize();
        const ang = cur.angleTo(want);
        if (ang > 1e-3) cur.lerp(want, Math.min(1, (WEAPONS.homing * dt) / ang)).normalize();
        pr.vel.copy(cur).multiplyScalar(speed);
      }
      // gravity: ballista bolts and acid arc; a fireball with no target to steer at drops slowly
      const grav = pr.type === 'bolt' ? 26 : pr.type === 'acid' ? 34 : pr.type === 'bossfire' ? 10 : (pr.target && pr.target.alive ? 0 : 9);
      pr.vel.y -= grav * dt;
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);
      if (pr.type === 'bolt') pr.mesh.quaternion.setFromUnitVectors(tmp.set(0, 0, 1), tmp2.copy(pr.vel).normalize());
      if (pr.mesh.userData.tick) pr.mesh.userData.tick(dt);
      if (pr.type === 'fireball') this.effects.trail(pr.pos, [1.9, 0.85, 0.25], 3.4);
      else if (pr.type === 'bossfire') this.effects.trail(pr.pos, [2.0, 0.6, 0.15], 6.5);
      else if (pr.type === 'acid') this.effects.trail(pr.pos, [0.5, 1.8, 0.25], 2.4);
      let dead = pr.life <= 0;
      if (!dead && pr.owner === 'player') {
        for (const e of c.enemies) {
          if (!e.alive) continue;
          if (pr.pos.distanceTo(e.pos) < e.radius + 2.2) {
            this.explodeFireball(pr, e);
            dead = true;
            break;
          }
        }
      } else if (!dead && p.alive) {
        if (pr.pos.distanceTo(p.pos) < 3.6 + (pr.type === 'bossfire' ? 2.5 : 0)) {
          const dealt = p.damage(pr.damage);
          if (dealt > 0) {
            this.hooks.onPlayerHurt(dealt, pr.type === 'acid' ? 'spit' : pr.type === 'bossfire' ? 'breath' : 'bolt');
            this.effects.wound(p.pos, 1);
          } else if (p.dodging) this.hooks.sound('whoosh');
          if (pr.type === 'bossfire') this.effects.explosion(pr.pos, 0.8);
          dead = true;
        }
      }
      if (!dead && c.world.collide(pr.pos, 0.5).hit) {
        if (pr.owner === 'player') this.explodeFireball(pr, null);
        else this.effects.sparks.emit(8, { pos: pr.pos, speed: [5, 20], life: [0.2, 0.5], size: [0.6, 0.2], c0: [3, 2, 1], c1: [1, 0.3, 0.1] });
        dead = true;
      }
      if (dead) { this.release(pr); this.projectiles.splice(i, 1); }
    }

    // ---- ramming: flying into a beast hurts you both
    if (p.alive && !p.dodging) {
      for (const e of c.enemies) {
        if (!e.alive || e.kind === 'tower') continue;
        if (e.pos.distanceTo(p.pos) < e.radius + 3 && !(e.ramT > c.time)) {
          e.ramT = c.time + 0.8; // one knock per contact, the same at any frame rate
          const big = e.kind === 'airship' || e.kind === 'boss';
          const dealt = p.damage(big ? 14 : 10);
          if (dealt) this.hooks.onPlayerHurt(dealt, 'collision');
          this.damageEnemy(e, big ? 20 : 30, 'collision');
        }
      }
    }
  }

  spawn(type, pos, vel, o) {
    const pr = { type, pos: pos.clone(), vel: vel.clone(), life: o.life || 3, damage: o.damage, owner: o.owner, target: o.target || null, mesh: this.mesh(type) };
    pr.mesh.position.copy(pr.pos);
    this.projectiles.push(pr);
    return pr;
  }

  explodeFireball(pr, direct) {
    this.effects.explosion(pr.pos, 0.55);
    this.hooks.sound('explode');
    if (direct) {
      this.damageEnemy(direct, pr.damage, 'fireball');
      this.ctx.telemetry.fireballHit();
    }
    for (const e of this.ctx.enemies) {
      if (!e.alive || e === direct) continue;
      if (e.pos.distanceTo(pr.pos) < WEAPONS.splashRadius + e.radius) this.damageEnemy(e, WEAPONS.fireballSplash, 'fireball');
    }
  }

  damageEnemy(e, amount, weapon) {
    if (!e.alive) return;
    this.ctx.telemetry.dealt(weapon, amount);
    const killed = e.takeDamage(amount, this.ctx, weapon);
    if (weapon === 'fireball' || Math.random() < 0.15) this.effects.wound(e.pos, weapon === 'fireball' ? 1.2 : 0.5);
    this.hooks.onHit(e, weapon);
    if (killed) {
      this.ctx.telemetry.kill(weapon, e.kind);
      this.effects.explosion(e.pos, e.kind === 'airship' ? 1.6 : e.kind === 'boss' ? 2.5 : 0.8, e.kind === 'tower' || e.kind === 'airship' ? 'fire' : 'flesh');
      this.hooks.onKill(e, weapon);
    }
  }

  burnTick(e, amount) { this.damageEnemy(e, amount, 'breath'); }

  /** A boss attack that connects (breath cone, charge, tail, gust). */
  bossHit(amount, source) {
    const p = this.ctx.player;
    const dealt = p.damage(amount);
    if (dealt > 0) {
      this.hooks.onPlayerHurt(dealt, source);
      if (source !== 'breath' || Math.random() < 0.2) this.effects.wound(p.pos, source === 'breath' ? 0.6 : 1.5);
    } else if (p.dodging) this.hooks.sound('whoosh');
  }

  enemyMelee(e, dmg) {
    const p = this.ctx.player;
    if (!p.alive || e.pos.distanceTo(p.pos) > 12) return;
    const dealt = p.damage(dmg);
    if (dealt > 0) {
      this.hooks.onPlayerHurt(dealt, 'bite');
      this.effects.wound(p.pos, 1.3, tmp.subVectors(p.pos, e.pos).normalize());
      this.hooks.sound('bite');
    } else if (p.dodging) this.hooks.sound('whoosh');
  }

  enemyShoot(e, type, dmg, spread = 0) {
    const p = this.ctx.player;
    const from = e.kind === 'airship' || e.kind === 'tower' ? tmp.copy(e.pos) : e.dragon.mouthWorld(tmp);
    const speed = type === 'bolt' ? 165 : type === 'bossfire' ? 125 : 95;
    const lead = tmp2.copy(p.pos).addScaledVector(p.vel, from.distanceTo(p.pos) / speed * 0.85);
    const flight = from.distanceTo(lead) / speed;
    const grav = type === 'bolt' ? 26 : type === 'acid' ? 34 : type === 'bossfire' ? 10 : 0;
    lead.y += 0.5 * grav * flight * flight; // aim high enough that the arc drops onto the target
    const dir = lead.sub(from).normalize();
    if (spread) dir.applyAxisAngle(UPV, spread);
    dir.x += (Math.random() - 0.5) * 0.03; dir.y += (Math.random() - 0.5) * 0.03;
    this.spawn(type, from, dir.normalize().multiplyScalar(speed), { damage: dmg, owner: 'enemy', life: 3.2 });
    this.hooks.sound(type === 'bolt' ? 'bolt' : 'spit');
  }

  clear() {
    for (const pr of this.projectiles) this.release(pr);
    this.projectiles = [];
  }
}
