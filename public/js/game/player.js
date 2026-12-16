// The player's dragon: flight physics, meters, dodge, damage. Weapons are fired by combat.js.
// Flight: wingbeats give thrust, air drag grows with speed squared, gravity pulls along the flight path (climbs cost
// speed, dives gain it), hard turns bleed speed, the body carries momentum through turns, and below stall speed the
// wings lose lift: the nose drops and the dragon sinks until it has speed again. Hitting terrain bounces off the slope.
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
  // physics (world units: ~1 unit = 1 m; gravity is game-scaled)
  gravity: 30, drag: 0.012,
  cruiseThrust: 0.012 * 46 * 46,  // level-flight equilibrium at cruise speed
  boostThrust: 0.012 * 82 * 82,   // ...and at boost speed
  turnDrag: 4, stallSpeed: 24, maxSpeed: 115, grip: 5.5,
  minFlight: 15, // a dragon can always beat its wings: it never drops below this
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
    this.sink = 0;
    this.stalling = false;
    this.crashed = false;
    this.impactCD = 0;
    this.updateBasis();
    this.vel.copy(this.forward).multiplyScalar(this.speed);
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
      if (!this.crashed) {
        this.vel.y -= 40 * dt;
        this.pos.addScaledVector(this.vel, dt);
        const g = world.ground ? world.ground(this.pos.x, this.pos.z) : -Infinity;
        if (this.pos.y < g + 2) { this.pos.y = g + 2; this.vel.set(0, 0, 0); this.crashed = true; ev.crash = this.pos.clone(); }
      }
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
    const thrust = this.boosting ? PLAYER.boostThrust : PLAYER.cruiseThrust;
    const accel = thrust
      - PLAYER.drag * this.speed * this.speed      // air resistance
      - PLAYER.gravity * Math.sin(this.pitch)       // climbing trades speed for height, diving the reverse
      - Math.abs(this.yawVel) * PLAYER.turnDrag;    // banking hard bleeds energy
    this.speed = THREE.MathUtils.clamp(this.speed + accel * dt, PLAYER.minFlight, PLAYER.maxSpeed);
    // stall: below stall speed the wings lose lift, the nose drops and the dragon sinks until it has speed again.
    // Near the ground (ground effect) it can always beat its way up instead, so a stall can never pin it down.
    const groundBelow = world.ground ? world.ground(this.pos.x, this.pos.z) : -Infinity;
    const airborne = this.pos.y - groundBelow > 16;
    const lift = airborne ? THREE.MathUtils.smoothstep(this.speed, PLAYER.stallSpeed * 0.65, PLAYER.stallSpeed) : 1;
    this.stalling = lift < 0.999;
    if (this.stalling) {
      // the stick cannot hold the nose up without lift: it falls through towards a shallow dive until speed returns
      const maxP = THREE.MathUtils.lerp(-0.5, PLAYER.maxPitch, lift * lift);
      if (this.pitch > maxP) this.pitch -= Math.min(this.pitch - maxP, 1.6 * dt);
    }
    this.sink = Math.max(0, (this.sink || 0) + ((1 - lift) * PLAYER.gravity - this.sink * 1.5) * dt);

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

    // momentum: the body's velocity swings towards where the wings point, so turns carry a little slide
    FWD.copy(this.forward).multiplyScalar(this.speed).add(this.side);
    FWD.y -= this.sink;
    if (world.wind) FWD.addScaledVector(world.wind, 0.5); // gusts push the dragon off its line a little
    if (this.vel.lengthSq() < 1) this.vel.copy(FWD);
    this.vel.lerp(FWD, 1 - Math.exp(-PLAYER.grip * dt));
    this.pos.addScaledVector(this.vel, dt);

    // world limits: ceiling, the storm below, the edge of the arena
    this.warn = '';
    const groundHere = world.ground ? world.ground(this.pos.x, this.pos.z) : world.seaLevel;
    const ceiling = Math.max(PLAYER.ceiling, groundHere + 90); // you can always clear the mountains
    if (this.pos.y > ceiling) { this.pos.y = ceiling; this.pitch = Math.min(this.pitch, 0); this.warn = 'The air is too thin up here.'; }
    if (this.stalling) this.warn = 'Stalling! Dive to regain speed.';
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
      const rate = 1.4 + Math.min(2.5, (horiz - PLAYER.arena) / 40); // the further out, the harder the turn
      this.yaw += Math.sign(diff) * Math.min(Math.abs(diff), rate * dt);
      if (horiz > PLAYER.arena + 120) { // a hard edge: you cannot be dragged out of the fight
        const k = (PLAYER.arena + 120) / horiz;
        this.pos.x *= k; this.pos.z *= k;
      }
    }
    // terrain and castle: bounce off the surface; damage scales with how hard you hit it, a graze costs nothing
    this.impactCD = Math.max(0, (this.impactCD || 0) - dt);
    const hit = world.collide(this.pos, 3.2);
    if (hit.hit) {
      const n = hit.floor !== undefined && world.normal ? world.normal(this.pos.x, this.pos.z, RIGHT) : RIGHT.copy(hit.push);
      if (hit.floor !== undefined) this.pos.y = Math.max(this.pos.y, hit.floor + 0.5);
      else this.pos.addScaledVector(n, 2.5);
      const into = -this.vel.dot(n);                 // speed straight into the surface
      if (into > 0) {
        this.vel.addScaledVector(n, into * 1.35);    // reflect, keeping a little bounce
        this.speed *= 1 - Math.min(0.5, into / 120);
        // point the nose along the bounce so the dragon does not plough straight back in
        const dir = FWD.copy(this.vel).normalize();
        this.pitch = THREE.MathUtils.clamp(Math.max(this.pitch, Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))), -PLAYER.maxPitch, PLAYER.maxPitch);
        if (hit.floor === undefined) this.yaw = Math.atan2(dir.x, dir.z);
        if (into > 9 && this.impactCD <= 0) {
          ev.hitIsland = Math.min(45, (into - 9) * 0.9 + 4);
          ev.impact = { pos: this.pos.clone(), normal: n.clone(), strength: into };
          this.impactCD = 0.4;
        }
      }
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

  /** `focus` (optional): a point the camera should turn to and frame with the player, weighted 0..1 (boss entrance). */
  update(dt, player, focus = null, focusWeight = 0) {
    const cam = this.camera;
    const boost = player.boosting ? 1 : 0;
    const w = focus ? focusWeight : 0;
    const dist = 20 + boost * 5 + w * 16;
    const height = 9.5 + w * 9; // high enough to look down the breath, so it reads as a cone of fire, not a glowing dot
    // follow position: behind along the flight path, lifted, eased (frame-rate independent)
    const desired = FWD.copy(player.forward).multiplyScalar(-dist).add(player.pos).addScaledVector(RIGHT.set(0, 1, 0), height);
    const lookAt = new THREE.Vector3().copy(player.pos).addScaledVector(player.forward, 30).addScaledVector(player.up, 0.5);
    if (w > 0) lookAt.lerp(focus, w * 0.5); // frame both: the boss ahead, your dragon at the bottom of the shot
    if (this.first) { this.pos.copy(desired); this.look.copy(lookAt); this.first = false; }
    this.pos.lerp(desired, 1 - Math.exp(-6.5 * dt));
    this.look.lerp(lookAt, 1 - Math.exp(-(w > 0 ? 4 : 11) * dt));
    cam.position.copy(this.pos);
    // trauma-squared shake: small hits barely register, big ones rattle
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    if (s > 0) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * 2.4 * s, (Math.random() - 0.5) * 2.4 * s, (Math.random() - 0.5) * 2.4 * s));
    cam.up.set(0, 1, 0).addScaledVector(player.right, -player.bank * 0.12).normalize();
    cam.lookAt(this.look);
    // the faster you really fly (dives included), the wider the view: speed you can feel
    const fov = (cam.userData.baseFov || this.baseFov) + THREE.MathUtils.clamp((player.speed - 46) * 0.32, -3, 14);
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * (1 - Math.exp(-4 * dt));
      cam.updateProjectionMatrix();
    }
  }
}
