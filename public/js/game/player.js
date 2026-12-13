// The player's dragon: arcade flight, meters, dodge, damage. Weapons are fired by combat.js.
import * as THREE from 'three';

export const PLAYER = {
  maxHp: 100,
  cruise: 46, boostSpeed: 82, minSpeed: 30,
  yawRate: 2.0, pitchRate: 1.35, maxPitch: 1.15,
  regenDelay: 4, regenRate: 4,
  boostDrain: 0.3, boostRegen: 0.16,
  flameDrain: 0.26, flameRegen: 0.2,
  fireballCooldown: 0.6,
  dodgeTime: 0.55, dodgeCooldown: 1.1, dodgeImpulse: 34,
  ceiling: 380, arena: 950,
};

const FWD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();

export class Player {
  constructor(dragon) {
    this.dragon = dragon;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3(-1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);
    this.reset(new THREE.Vector3(0, 80, 260), Math.PI);
  }

  reset(pos, yaw) {
    this.pos.copy(pos);
    this.yaw = yaw;
    this.pitch = 0;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.bank = 0;
    this.speed = PLAYER.cruise;
    this.side = new THREE.Vector3();
    this.hp = PLAYER.maxHp;
    this.flame = 1;
    this.flameLocked = false;
    this.boost = 1;
    this.fireballCD = 0;
    this.dodgeT = 0;
    this.dodgeDir = 0;
    this.dodgeCD = 0;
    this.invuln = 1.5;
    this.sinceHit = 99;
    this.alive = true;
    this.falling = 0;
    this.boosting = false;
    this.breathing = false;
    this.warn = '';
    this.updateBasis();
    this.applyToModel();
  }

  updateBasis() {
    const cp = Math.cos(this.pitch);
    this.forward.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    this.right.crossVectors(this.forward, this.up.set(0, 1, 0)).normalize();
    this.up.crossVectors(this.right, this.forward).normalize();
  }

  get dodging() { return this.dodgeT > 0; }

  /** Returns events: { dodged, hitIsland, fell } */
  update(dt, input, world) {
    const ev = {};
    const d = this.dragon;
    if (!this.alive) {
      // tumble out of the sky
      this.falling += dt;
      this.vel.y -= 40 * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.bank += dt * 3;
      this.pitch = Math.max(-1.3, this.pitch - dt * 0.8);
      d.glide = 0.6;
      d.flapRate = 3.5;
      this.updateBasis();
      this.applyToModel();
      d.update(dt);
      return ev;
    }
    const steerX = input.steerX, steerY = input.steerY;
    // rates ease toward the stick: responsive but with weight
    const k = 1 - Math.exp(-7 * dt);
    this.yawVel += (-steerX * PLAYER.yawRate - this.yawVel) * k;
    let targetPitchVel = steerY * PLAYER.pitchRate;
    if (Math.abs(steerY) < 0.05) targetPitchVel = -this.pitch * 0.6; // drift back to level flight
    this.pitchVel += (targetPitchVel - this.pitchVel) * k;
    this.yaw += this.yawVel * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + this.pitchVel * dt, -PLAYER.maxPitch, PLAYER.maxPitch);

    // boost and speed
    this.boosting = input.boost && this.boost > 0.02;
    if (this.boosting) this.boost = Math.max(0, this.boost - PLAYER.boostDrain * dt);
    else this.boost = Math.min(1, this.boost + PLAYER.boostRegen * dt);
    let target = this.boosting ? PLAYER.boostSpeed : PLAYER.cruise;
    target += -Math.sin(this.pitch) * 16; // dives are fast, climbs are slow
    target -= Math.abs(steerX) * 14;      // hard turns bleed speed, which tightens the turning circle
    this.speed += (Math.max(PLAYER.minSpeed, target) - this.speed) * (1 - Math.exp(-2.2 * dt));

    // dodge roll
    this.dodgeCD = Math.max(0, this.dodgeCD - dt);
    if (input.dodge && this.dodgeCD <= 0) {
      this.dodgeT = PLAYER.dodgeTime;
      this.dodgeDir = input.dodge;
      this.dodgeCD = PLAYER.dodgeCooldown;
      ev.dodged = true;
    }
    this.updateBasis();
    this.side.multiplyScalar(Math.exp(-3 * dt));
    if (this.dodgeT > 0) {
      this.dodgeT = Math.max(0, this.dodgeT - dt);
      this.side.copy(this.right).multiplyScalar(this.dodgeDir * PLAYER.dodgeImpulse * (this.dodgeT / PLAYER.dodgeTime + 0.3));
    }

    this.vel.copy(this.forward).multiplyScalar(this.speed).add(this.side);
    this.pos.addScaledVector(this.vel, dt);

    // world limits: ceiling, the storm below, the edge of the arena
    this.warn = '';
    const groundHere = world.ground ? world.ground(this.pos.x, this.pos.z) : world.seaLevel;
    const ceiling = Math.max(PLAYER.ceiling, groundHere + 90); // you can always clear the mountains
    if (this.pos.y > ceiling) { this.pos.y = ceiling; this.pitch = Math.min(this.pitch, 0); this.warn = 'The air is too thin up here.'; }
    if (this.pos.y < groundHere + 12) {
      this.warn = 'Pull up!';
      this.pitch = Math.min(PLAYER.maxPitch, this.pitch + dt * 1.6);
    }
    const horiz = Math.hypot(this.pos.x, this.pos.z);
    if (horiz > PLAYER.arena) {
      this.warn = 'You are leaving the battle. Turning back.';
      const toCentre = Math.atan2(-this.pos.x, -this.pos.z);
      let diff = toCentre - this.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.yaw += Math.sign(diff) * Math.min(Math.abs(diff), 1.4 * dt);
    }
    // island collisions
    const hit = world.collide(this.pos, 3.2);
    if (hit.hit) {
      if (hit.floor !== undefined) {
        this.pos.y = hit.floor + 0.5;
        this.pitch = Math.max(this.pitch, 0.25);
      } else {
        this.pos.addScaledVector(hit.push, 6);
        this.yaw += Math.PI * 0.35 * (Math.random() < 0.5 ? -1 : 1);
      }
      ev.hitIsland = Math.max(4, this.speed * 0.22);
    }

    this.fireballCD = Math.max(0, this.fireballCD - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    // out of the fight for a few seconds, the dragon's wounds close slowly
    this.sinceHit += dt;
    if (this.sinceHit > PLAYER.regenDelay) this.hp = Math.min(PLAYER.maxHp, this.hp + PLAYER.regenRate * dt);
    // flame meter: empty -> locked until it refills a quarter
    if (this.flame <= 0.001) this.flameLocked = true;
    if (this.flameLocked && this.flame > 0.25) this.flameLocked = false;
    this.breathing = input.fire && !this.flameLocked && this.flame > 0;
    this.endlessFlame = Math.max(0, (this.endlessFlame || 0) - dt);
    if (this.breathing && this.endlessFlame <= 0) this.flame = Math.max(0, this.flame - PLAYER.flameDrain * dt);
    else this.flame = Math.min(1, this.flame + PLAYER.flameRegen * dt);

    // visuals
    const targetBank = -this.yawVel / PLAYER.yawRate * 0.85;
    this.bank += (targetBank - this.bank) * (1 - Math.exp(-5 * dt));
    d.turn = THREE.MathUtils.clamp(this.yawVel / PLAYER.yawRate, -1, 1) * 0.6;
    d.climb = THREE.MathUtils.clamp(this.pitchVel / PLAYER.pitchRate, -1, 1);
    d.glide = this.boosting ? 0 : (this.pitch < -0.25 ? 0.9 : Math.max(0, 0.35 - Math.abs(steerY) * 0.4));
    d.flapRate = this.boosting ? 2.6 : this.pitch > 0.2 ? 2.1 : 1.5;
    d.jaw += ((this.breathing ? 1 : 0) - d.jaw) * (1 - Math.exp(-12 * dt));
    this.applyToModel();
    d.update(dt);
    return ev;
  }

  applyToModel() {
    const r = this.dragon.root;
    r.position.copy(this.pos);
    const roll = this.bank + (this.dodgeT > 0 ? this.dodgeDir * (1 - this.dodgeT / PLAYER.dodgeTime) * Math.PI * 2 : 0);
    r.rotation.set(-this.pitch, this.yaw, roll, 'YXZ');
  }

  damage(amount) {
    if (!this.alive || this.invuln > 0 || this.dodging) return 0;
    this.hp = Math.max(0, this.hp - amount);
    this.sinceHit = 0;
    this.dragon.hurt = 1;
    if (this.hp <= 0) {
      this.alive = false;
      this.breathing = false;
      this.boosting = false;
      this.falling = 0;
      this.vel.copy(this.forward).multiplyScalar(this.speed * 0.5);
    }
    return amount;
  }
}

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.trauma = 0;
    this.baseFov = camera.fov;
    this.first = true;
  }

  shake(amount) { this.trauma = Math.min(1, this.trauma + amount); }

  update(dt, player) {
    const cam = this.camera;
    const boost = player.boosting ? 1 : 0;
    const dist = 20 + boost * 5;
    const height = 9.5; // high enough to look down the breath, so it reads as a cone of fire, not a glowing dot
    // follow position: behind along the flight path, lifted, eased (frame-rate independent)
    const desired = FWD.copy(player.forward).multiplyScalar(-dist).add(player.pos).addScaledVector(RIGHT.set(0, 1, 0), height);
    const lookAt = new THREE.Vector3().copy(player.pos).addScaledVector(player.forward, 30).addScaledVector(player.up, 0.5);
    if (this.first) { this.pos.copy(desired); this.look.copy(lookAt); this.first = false; }
    this.pos.lerp(desired, 1 - Math.exp(-6.5 * dt));
    this.look.lerp(lookAt, 1 - Math.exp(-11 * dt));
    cam.position.copy(this.pos);
    // trauma-squared shake: small hits barely register, big ones rattle
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    if (s > 0) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * 2.4 * s, (Math.random() - 0.5) * 2.4 * s, (Math.random() - 0.5) * 2.4 * s));
    cam.up.set(0, 1, 0).addScaledVector(player.right, -player.bank * 0.12).normalize();
    cam.lookAt(this.look);
    const fov = (cam.userData.baseFov || this.baseFov) + boost * 9;
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * (1 - Math.exp(-4 * dt));
      cam.updateProjectionMatrix();
    }
  }
}
