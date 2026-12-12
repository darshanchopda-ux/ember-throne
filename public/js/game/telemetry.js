// Watches how the player fights and summarises it for the war director (docs/contracts.md "Telemetry").
// Pure: callers pass plain numbers.
export class Telemetry {
  constructor() { this.reset(); }

  reset() {
    this.breathTicks = 0;      // frames spent breathing
    this.breathHitTicks = 0;   // ...of which touched an enemy
    this.fireballs = 0;
    this.fireballHits = 0;
    this.damageDealt = { breath: 0, fireball: 0 };
    this.killsBy = { breath: 0, fireball: 0 };
    this.killsOf = {};
    this.damageTaken = { bite: 0, bolt: 0, spit: 0, breath: 0, collision: 0 };
    this.dodges = 0;
    this.seconds = 0;
    this.boostSeconds = 0;
    this.distSum = 0; this.distN = 0;
    this.altSum = 0; this.altN = 0;
    this.turnSum = 0;
    this.hpLost = 0;
    this.deaths = 0;
  }

  sample(dt, { boosting, nearestEnemyDist, altitudeVsEnemies, yawVel }) {
    this.seconds += dt;
    if (boosting) this.boostSeconds += dt;
    if (Number.isFinite(nearestEnemyDist) && nearestEnemyDist < 400) { this.distSum += nearestEnemyDist * dt; this.distN += dt; }
    if (Number.isFinite(altitudeVsEnemies)) { this.altSum += altitudeVsEnemies * dt; this.altN += dt; }
    this.turnSum += (yawVel || 0) * dt;
  }

  breath(hitSomething) { this.breathTicks += 1; if (hitSomething) this.breathHitTicks += 1; }
  fireball() { this.fireballs += 1; }
  fireballHit() { this.fireballHits += 1; }
  dealt(weapon, amount) { if (this.damageDealt[weapon] !== undefined) this.damageDealt[weapon] += amount; }
  kill(weapon, kind) {
    if (this.killsBy[weapon] !== undefined) this.killsBy[weapon] += 1;
    this.killsOf[kind] = (this.killsOf[kind] || 0) + 1;
  }
  hurt(source, amount) {
    const key = this.damageTaken[source] !== undefined ? source : 'collision';
    this.damageTaken[key] += amount;
    this.hpLost += amount;
  }
  dodge() { this.dodges += 1; }
  died() { this.deaths += 1; }

  summary(maxHp = 100) {
    const r = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
    const totalDealt = this.damageDealt.breath + this.damageDealt.fireball;
    const minutes = Math.max(this.seconds / 60, 0.25);
    const avgAlt = this.altN ? this.altSum / this.altN : 0;
    const fav = Object.entries(this.killsOf).sort((a, b) => b[1] - a[1])[0];
    const turn = this.seconds ? this.turnSum / this.seconds : 0;
    return {
      accuracyBreath: r(this.breathTicks ? this.breathHitTicks / this.breathTicks : 0),
      accuracyFireball: r(this.fireballs ? this.fireballHits / this.fireballs : 0),
      breathShare: r(totalDealt ? this.damageDealt.breath / totalDealt : 0.5),
      avgDistance: Math.round(this.distN ? this.distSum / this.distN : 80),
      altitude: avgAlt > 25 ? 'high' : avgAlt < -25 ? 'low' : 'level',
      dodgesPerMin: r(this.dodges / minutes, 1),
      boostShare: r(this.seconds ? this.boostSeconds / this.seconds : 0),
      damageTaken: Object.fromEntries(Object.entries(this.damageTaken).map(([k, v]) => [k, Math.round(v)])),
      killsBy: { ...this.killsBy },
      secondsInAct: Math.round(this.seconds),
      hpLostPct: r(this.hpLost / maxHp),
      turnBias: turn > 0.12 ? 'left' : turn < -0.12 ? 'right' : 'none',
      deaths: this.deaths,
      favouriteTarget: fav ? fav[0] : 'none', // no kills yet: claim no habit
    };
  }
}
