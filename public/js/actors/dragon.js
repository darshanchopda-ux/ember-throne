// A procedural, fully animated dragon. Local frame: +Z forward, +Y up, X sideways.
// The body is a tube swept along an animated spine; wings are bone chains with a membrane rebuilt every
// frame from the joint angles, so flapping, folding and gliding all deform naturally.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const BACK = new THREE.Vector3(0, 0, -1);
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();

export const DRAGON_STYLES = {
  player: { body: '#7a130f', belly: '#e0982e', wing: '#3f0b0b', bone: '#1c0808', horn: '#efe0c0', eye: '#ffcf4a', glow: '#ff7a2a', rim: '#ff9a4a', scale: 1, length: 13, span: 1, rider: true },
  wyvern: { body: '#4b5a4a', belly: '#a59a6a', wing: '#2f3a33', bone: '#1d241f', horn: '#d6cdb0', eye: '#d4ff4a', glow: '#9aff4a', scale: 0.62, length: 11, span: 0.85, rider: false, wyvern: true },
  spitter: { body: '#4a3f5e', belly: '#9a8fb0', wing: '#2c2540', bone: '#17121f', horn: '#d8cfe6', eye: '#a6ff3a', glow: '#7aff3a', scale: 0.6, length: 11, span: 0.8, rider: false, wyvern: true },
  elite: { body: '#2b2b33', belly: '#8a7f73', wing: '#1c1c22', bone: '#0e0e12', horn: '#c9b27a', eye: '#ff3a2a', glow: '#ff3a2a', scale: 0.85, length: 12, span: 0.95, rider: true, wyvern: true },
  boss: { body: '#2b2b33', belly: '#c2a06a', wing: '#1a1a20', bone: '#0b0b0e', horn: '#e8d6a8', eye: '#ff5a2a', glow: '#ff5a2a', scale: 2.4, length: 14, span: 1.1, rider: true },
};

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.55, metalness: 0.12, ...extra });
}

/** Rim light: a fresnel glow along the silhouette so a dragon reads against any sky. */
export function addRim(material, color, strength = 0.9, power = 3.2) {
  const rim = { value: new THREE.Color(color).multiplyScalar(strength) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = rim;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), ${power.toFixed(1)});
        totalEmissiveRadiance += uRim * rimF;`);
  };
  material.customProgramCacheKey = () => `rim${power}`;
  return rim;
}

export class Dragon {
  constructor(style = DRAGON_STYLES.player, overrides = {}) {
    this.style = { ...style, ...overrides };
    const s = this.style;
    this.root = new THREE.Group(); // flight controller moves/rotates this
    this.model = new THREE.Group(); // scaled visual
    this.model.scale.setScalar(s.scale);
    this.root.add(this.model);

    this.L = s.length;
    this.rings = 24;
    this.sides = 8;
    this.time = Math.random() * 10;
    this.flap = Math.random() * Math.PI * 2;
    this.flapRate = 1.6;          // Hz
    this.glide = 0;               // 0 = flapping, 1 = wings held out
    this.jaw = 0;                 // 0 closed .. 1 open (breathing fire)
    this.turn = 0;                // -1..1 yaw-rate hint, bends the spine
    this.climb = 0;               // -1..1 pitch-rate hint
    this.hurt = 0;                // flashes the body when hit
    this.spine = Array.from({ length: this.rings }, () => new THREE.Vector3());

    this.buildBody();
    this.buildHead();
    this.buildWings();
    this.buildLegs();
    if (s.rider) this.buildRider();
    // every surface of the beast gets the same rim light, so the whole silhouette glows at the edges
    const rimColor = s.rim || s.glow;
    const seen = new Set();
    this.model.traverse((o) => {
      if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !seen.has(o.material)) {
        seen.add(o.material);
        addRim(o.material, rimColor, o.material === this.wingMat ? 0.3 : 0.45);
      }
    });
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.update(0);
  }

  // ---------------------------------------------------------------- body: an animated tube
  radiusAt(t) {
    // t: 0 = neck base behind the head, 1 = tail tip
    if (t < 0.22) return 0.38 + (t / 0.22) * 0.55;               // neck thickening into chest
    if (t < 0.5) return 0.93 + Math.sin(((t - 0.22) / 0.28) * Math.PI) * 0.22; // chest/belly
    return Math.max(0.04, 0.93 * Math.pow(1 - (t - 0.5) / 0.5, 1.4)); // tail taper
  }

  buildBody() {
    const s = this.style;
    const n = this.rings * this.sides;
    const pos = new Float32Array((n + 1) * 3);
    const col = new Float32Array((n + 1) * 3);
    const top = new THREE.Color(s.body);
    const belly = new THREE.Color(s.belly);
    const c = new THREE.Color();
    for (let i = 0; i < this.rings; i++) {
      for (let j = 0; j < this.sides; j++) {
        const a = (j / this.sides) * Math.PI * 2;
        const under = Math.max(0, -Math.sin(a));
        c.copy(top).lerp(belly, Math.pow(under, 1.5));
        if (j % 2 === 0) c.offsetHSL(0, 0, -0.03); // faint banding reads as scales
        col.set([c.r, c.g, c.b], (i * this.sides + j) * 3);
      }
    }
    col.set([top.r, top.g, top.b], n * 3);
    const idx = [];
    for (let i = 0; i < this.rings - 1; i++) {
      for (let j = 0; j < this.sides; j++) {
        const a = i * this.sides + j, b = i * this.sides + ((j + 1) % this.sides);
        const c2 = a + this.sides, d = b + this.sides;
        idx.push(a, b, c2, b, d, c2); // counter-clockwise seen from outside
      }
    }
    const lastRing = (this.rings - 1) * this.sides;
    for (let j = 0; j < this.sides; j++) idx.push(lastRing + j, lastRing + ((j + 1) % this.sides), n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    this.bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.5, metalness: 0.15, emissive: new THREE.Color(s.glow), emissiveIntensity: 0 });
    this.body = new THREE.Mesh(geo, this.bodyMat);
    this.model.add(this.body);

    // dorsal spikes ride along the spine
    const spikeGeo = new THREE.ConeGeometry(0.22, 0.9, 4);
    spikeGeo.translate(0, 0.45, 0);
    this.spikes = new THREE.InstancedMesh(spikeGeo, mat(s.horn, { roughness: 0.4 }), 12);
    this.model.add(this.spikes);
  }

  computeSpine() {
    const L = this.L;
    const tt = this.time;
    const beat = Math.sin(this.flap);
    for (let i = 0; i < this.rings; i++) {
      const t = i / (this.rings - 1);
      const z = L * (0.42 - t);
      let y = 0;
      if (t < 0.22) y += Math.pow(1 - t / 0.22, 2) * 1.6;         // neck lifted
      y += beat * 0.18 * (t < 0.3 ? 1 - t / 0.3 : 0);               // head bobs with the wingbeat
      y -= Math.max(0, t - 0.55) * 1.2;                             // tail trails a little low
      y += this.climb * Math.pow(Math.max(0, t - 0.5), 2) * -3.5;   // tail lags when climbing/diving
      y += Math.sin(tt * 2.1 - t * 6) * 0.22 * t * t;               // lazy tail wave
      let x = Math.sin(tt * 1.6 - t * 5.5) * 0.35 * t * t;          // tail sway
      x += this.turn * (Math.pow(t, 2) * 2.6 - Math.pow(Math.max(0, 0.25 - t), 2) * 8); // bend into turns
      this.spine[i].set(x, y, z);
    }
  }

  updateBody() {
    const pos = this.body.geometry.attributes.position;
    const arr = pos.array;
    const tangent = v1, normal = v2, binormal = v3;
    for (let i = 0; i < this.rings; i++) {
      const p = this.spine[i];
      const a = this.spine[Math.max(0, i - 1)], b = this.spine[Math.min(this.rings - 1, i + 1)];
      tangent.subVectors(a, b).normalize();          // points toward the head
      binormal.crossVectors(tangent, UP).normalize(); // sideways
      normal.crossVectors(binormal, tangent).normalize();
      const r = this.radiusAt(i / (this.rings - 1));
      for (let j = 0; j < this.sides; j++) {
        const ang = (j / this.sides) * Math.PI * 2;
        const cx = Math.cos(ang) * r, cy = Math.sin(ang) * r * 0.82;
        const k = (i * this.sides + j) * 3;
        arr[k] = p.x + binormal.x * cx + normal.x * cy;
        arr[k + 1] = p.y + binormal.y * cx + normal.y * cy;
        arr[k + 2] = p.z + binormal.z * cx + normal.z * cy;
      }
    }
    const tip = this.spine[this.rings - 1];
    const back = this.spine[this.rings - 2];
    const n = this.rings * this.sides;
    arr[n * 3] = tip.x + (tip.x - back.x) * 1.5;
    arr[n * 3 + 1] = tip.y + (tip.y - back.y) * 1.5;
    arr[n * 3 + 2] = tip.z + (tip.z - back.z) * 1.5;
    pos.needsUpdate = true;

    // spikes from the back of the neck to mid tail
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let k = 0; k < 12; k++) {
      const i = 2 + Math.floor(k * 1.45);
      const t = i / (this.rings - 1);
      const p = this.spine[i];
      const s = (1.2 - t) * (t < 0.2 ? t / 0.2 : 1);
      q.setFromUnitVectors(UP, v1.set(0, 1, -0.35).normalize());
      m.compose(v2.set(p.x, p.y + this.radiusAt(t) * 0.78, p.z), q, v3.setScalar(Math.max(0.15, s)));
      this.spikes.setMatrixAt(k, m);
    }
    this.spikes.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- head
  buildHead() {
    const s = this.style;
    const head = new THREE.Group();
    const skin = mat(s.body);
    const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 0), skin);
    skull.scale.set(0.95, 0.75, 1.25);
    head.add(skull);
    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.7, 6), skin);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, -0.05, 1.15);
    snout.scale.set(1, 1, 0.75);
    head.add(snout);
    // lower jaw on a hinge
    this.jawPivot = new THREE.Group();
    this.jawPivot.position.set(0, -0.32, 0.25);
    const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.6, 5), mat(s.belly));
    jaw.rotation.x = Math.PI / 2;
    jaw.position.set(0, -0.05, 0.85);
    jaw.scale.set(1, 0.6, 1);
    this.jawPivot.add(jaw);
    head.add(this.jawPivot);
    // horns swept back
    const hornMat = mat(s.horn, { roughness: 0.35 });
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.7, 5), hornMat);
      horn.position.set(side * 0.38, 0.45, -0.55);
      horn.rotation.set(-2.1, 0, side * 0.35);
      head.add(horn);
      const horn2 = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.9, 4), hornMat);
      horn2.position.set(side * 0.55, 0.1, -0.45);
      horn2.rotation.set(-1.9, 0, side * 0.9);
      head.add(horn2);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshStandardMaterial({ color: s.eye, emissive: s.eye, emissiveIntensity: 3 }));
      eye.position.set(side * 0.42, 0.18, 0.45);
      head.add(eye);
    }
    // a glow in the throat when breathing
    this.mouthGlow = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: s.glow, transparent: true, opacity: 0 }));
    this.mouthGlow.position.set(0, -0.25, 1.4);
    head.add(this.mouthGlow);
    this.mouth = new THREE.Object3D();
    this.mouth.position.set(0, -0.2, 2.0);
    head.add(this.mouth);
    this.head = head;
    this.model.add(head);
  }

  updateHead() {
    const p0 = this.spine[0], p1 = this.spine[1];
    v1.subVectors(p0, p1).normalize();
    this.head.position.copy(p0).addScaledVector(v1, 0.55);
    this.head.quaternion.setFromUnitVectors(v2.set(0, 0, 1), v1);
    this.head.rotateX(0.18); // head tips down slightly from the neck line
    this.jawPivot.rotation.x = 0.08 + this.jaw * 0.55;
    this.mouthGlow.material.opacity = this.jaw * 0.9;
  }

  // ---------------------------------------------------------------- wings
  buildWings() {
    const s = this.style;
    this.wings = [];
    const sp = s.span;
    const lengths = { hum: 2.3 * sp, fore: 2.9 * sp, fingers: [4.4, 5.2, 4.6, 3.5].map((x) => x * sp) };
    const boneMat = mat(s.bone, { roughness: 0.6 });
    const memMat = new THREE.MeshStandardMaterial({ color: s.wing, side: THREE.DoubleSide, flatShading: true, roughness: 0.65, metalness: 0, emissive: new THREE.Color(s.wing), emissiveIntensity: 0.35 });
    this.wingMat = memMat;
    for (const side of [-1, 1]) {
      const pts = 13; // fan centre (wrist) + 12 rim points
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts * 3), 3).setUsage(THREE.DynamicDrawUsage));
      const idx = [];
      for (let k = 1; k < pts - 1; k++) idx.push(0, k, k + 1);
      idx.push(0, pts - 1, 1);
      geo.setIndex(idx);
      const membrane = new THREE.Mesh(geo, memMat);
      this.model.add(membrane);
      const bones = [];
      for (let b = 0; b < 6; b++) {
        const g = new THREE.CylinderGeometry(b < 2 ? 0.16 : 0.07, b < 2 ? 0.2 : 0.1, 1, 5);
        g.translate(0, 0.5, 0);
        const bone = new THREE.Mesh(g, boneMat);
        this.model.add(bone);
        bones.push(bone);
      }
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.6, 4), mat(s.horn));
      this.model.add(claw);
      this.wings.push({ side, membrane, bones, claw, lengths });
    }
  }

  placeBone(bone, a, b) {
    v1.subVectors(b, a);
    const len = v1.length();
    bone.position.copy(a);
    bone.quaternion.setFromUnitVectors(UP, v1.normalize());
    bone.scale.set(1, len, 1);
  }

  updateWings() {
    const glide = this.glide;
    const ph = this.flap;
    const up = THREE.MathUtils.lerp(0.22 + 0.72 * Math.cos(ph), 0.16 + 0.05 * Math.sin(this.time * 1.3), glide);
    const spread = THREE.MathUtils.lerp(0.72 + 0.28 * Math.sin(ph), 1, glide);
    const shoulderI = 5, hipI = 11;
    for (const w of this.wings) {
      const sg = w.side;
      const sp = this.spine[shoulderI];
      const rr = this.radiusAt(shoulderI / (this.rings - 1));
      const S = new THREE.Vector3(sp.x + sg * rr * 0.75, sp.y + rr * 0.45, sp.z);
      const D = new THREE.Vector3(sg * Math.cos(up), Math.sin(up), 0);
      const hum = D.clone().addScaledVector(BACK, -0.1).normalize(); // slightly forward
      const E = S.clone().addScaledVector(hum, w.lengths.hum);
      const fold = 0.35 + (1 - spread) * 1.0;
      const fore = D.clone().multiplyScalar(Math.cos(fold)).addScaledVector(BACK, Math.sin(fold)).normalize();
      fore.y -= 0.12 * (1 - glide);
      const W = E.clone().addScaledVector(fore.normalize(), w.lengths.fore);
      const tips = [];
      for (let f = 0; f < 4; f++) {
        const ang = fold * 0.4 + (0.05 + f * 0.42) * (0.55 + 0.45 * spread);
        const dir = D.clone().multiplyScalar(Math.cos(ang)).addScaledVector(BACK, Math.sin(ang));
        dir.y -= 0.12 + f * 0.06;
        tips.push(W.clone().addScaledVector(dir.normalize(), w.lengths.fingers[f]));
      }
      const hp = this.spine[hipI];
      const H = new THREE.Vector3(hp.x + sg * this.radiusAt(hipI / (this.rings - 1)) * 0.6, hp.y + 0.2, hp.z);
      // rim: tip0, scallop, tip1, scallop, tip2, scallop, tip3, scallop-to-hip, hip, shoulder, elbow, (leading edge)
      const scallop = (a, b, k = 0.28) => a.clone().lerp(b, 0.5).lerp(W, k);
      const rim = [tips[0], scallop(tips[0], tips[1]), tips[1], scallop(tips[1], tips[2]), tips[2], scallop(tips[2], tips[3]), tips[3],
        scallop(tips[3], H, 0.2), H, S.clone().lerp(H, 0.5).setY(S.y * 0.7 + H.y * 0.3), S, E];
      const arr = w.membrane.geometry.attributes.position.array;
      arr[0] = W.x; arr[1] = W.y; arr[2] = W.z;
      rim.forEach((p, k) => { arr[(k + 1) * 3] = p.x; arr[(k + 1) * 3 + 1] = p.y; arr[(k + 1) * 3 + 2] = p.z; });
      w.membrane.geometry.attributes.position.needsUpdate = true;
      this.placeBone(w.bones[0], S, E);
      this.placeBone(w.bones[1], E, W);
      for (let f = 0; f < 4; f++) this.placeBone(w.bones[2 + f], W, tips[f]);
      w.claw.position.copy(W);
      w.claw.quaternion.setFromUnitVectors(UP, v1.copy(D).addScaledVector(UP, 0.6).normalize());
    }
  }

  // ---------------------------------------------------------------- legs and rider
  buildLegs() {
    const s = this.style;
    this.legs = [];
    const legMat = mat(s.body);
    const clawMat = mat(s.horn);
    const pairs = s.wyvern ? [11] : [6, 11];
    for (const i of pairs) {
      for (const side of [-1, 1]) {
        const leg = new THREE.Group();
        const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 1.3, 5), legMat);
        thigh.position.y = -0.55;
        thigh.rotation.x = 0.9;
        leg.add(thigh);
        const foot = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 4), clawMat);
        foot.position.set(0, -1.0, -0.65);
        foot.rotation.x = 2.2;
        leg.add(foot);
        this.model.add(leg);
        this.legs.push({ leg, i, side });
      }
    }
  }

  buildRider() {
    const rider = new THREE.Group();
    const armor = mat('#3a3a46', { metalness: 0.6, roughness: 0.35 });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.9, 6), armor);
    torso.position.y = 0.55;
    torso.rotation.x = 0.35;
    rider.add(torso);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), armor);
    helm.position.set(0, 1.12, 0.18);
    rider.add(helm);
    this.cape = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.4, 1, 3), new THREE.MeshStandardMaterial({ color: this.style.riderCape || '#7a1418', side: THREE.DoubleSide, roughness: 0.8 }));
    this.cape.position.set(0, 0.6, -0.45);
    this.cape.rotation.x = 1.15;
    rider.add(this.cape);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.25, 1.1), mat('#4a2a1a'));
    saddle.position.y = 0.05;
    rider.add(saddle);
    this.rider = rider;
    this.model.add(rider);
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    this.time += dt;
    const rate = THREE.MathUtils.lerp(this.flapRate, 0.2, this.glide);
    this.flap += dt * rate * Math.PI * 2;
    this.computeSpine();
    this.updateBody();
    this.updateHead();
    this.updateWings();
    for (const l of this.legs) {
      const p = this.spine[l.i];
      const r = this.radiusAt(l.i / (this.rings - 1));
      l.leg.position.set(p.x + l.side * r * 0.65, p.y - r * 0.55, p.z);
    }
    if (this.rider) {
      const p = this.spine[4];
      this.rider.position.set(p.x, p.y + this.radiusAt(4 / (this.rings - 1)) * 0.85, p.z);
      this.cape.rotation.x = 1.15 + Math.sin(this.time * 9) * 0.12;
    }
    if (this.hurt > 0) {
      this.hurt = Math.max(0, this.hurt - dt * 4);
    }
    this.bodyMat.emissiveIntensity = this.hurt * 1.5 + this.jaw * 0.25;
  }

  /** World position of the mouth and direction the head faces (for breath and fireballs). */
  mouthWorld(outPos, outDir) {
    this.mouth.getWorldPosition(outPos);
    if (outDir) {
      this.head.getWorldDirection(outDir);
    }
    return outPos;
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
  }
}
