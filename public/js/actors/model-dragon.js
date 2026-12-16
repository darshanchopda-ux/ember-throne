// The sculpted dragon ("Dragon flying" by NORBERTO-3D, CC-BY-4.0), wrapped in the same interface as the
// procedural Dragon so the player, bosses and enemies can use either. Its wingbeat is a baked morph-target
// clip, so flapping vs gliding is played by changing the clip's speed; turns and climbs lean the whole body.
import * as THREE from 'three';
import { Dragon } from './dragon.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { assets } from '../world/assets.js';

const BASE_SPAN = 20;      // wingspan in world units at style.scale 1
const NATURAL_RATE = 1.5;  // wingbeats/s at which the baked clip plays at its own speed

export class ModelDragon {
  constructor(style, overrides = {}) {
    this.style = { ...style, ...overrides };
    const s = this.style;
    const src = assets.dragon;
    this.root = new THREE.Group();   // the flight controller moves/rotates this
    this.model = new THREE.Group();  // leans with turns and climbs
    this.root.add(this.model);

    const inst = src.scene.clone(true); // no skeleton, so a plain clone is independent; geometry is shared
    const k = (BASE_SPAN * (s.span || 1) * (s.scale || 1)) / src.span;
    inst.scale.setScalar(k);
    inst.position.copy(src.center).multiplyScalar(-k);
    this.model.add(inst);

    // per-instance materials, so each dragon can be tinted and flash when hit
    this.mats = [];
    const tint = s.modelTint ? new THREE.Color(s.modelTint) : null;
    const glow = new THREE.Color(s.glow || '#ff6a2a');
    inst.traverse((o) => {
      if (!o.isMesh) return;
      if (!s.rider && src.riderNames.includes(o.name)) { o.visible = false; return; }
      o.material = o.material.clone();
      if (tint && o.name.startsWith('yh_rd_long001')) o.material.color.copy(tint);
      o.material.emissive = glow.clone();
      o.material.emissiveIntensity = 0;
      o.material.roughness = Math.max(o.material.roughness, 0.55);
      o.material.metalness = Math.min(o.material.metalness, 0.15);
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false; // morphing moves vertices outside the base bounds
      this.mats.push(o.material);
    });

    this.mixer = new THREE.AnimationMixer(inst);
    this.action = this.mixer.clipAction(src.clip);
    this.action.play();
    this.action.time = Math.random() * src.clip.duration; // dragons in a flock do not beat in step
    this.speed = 1;

    // mouth: an anchor in the model's own space, facing +Z (forward)
    this.mouth = new THREE.Object3D();
    this.mouth.position.copy(src.mouth);
    inst.add(this.mouth);
    this.head = this.mouth;

    // same knobs the procedural dragon exposes
    this.glide = 0;
    this.flapRate = NATURAL_RATE;
    this.jaw = 0;
    this.turn = 0;
    this.climb = 0;
    this.hurt = 0;
    const self = this;
    this._glow = 0;
    // bosses set bodyMat.emissiveIntensity directly (enrage); route it to every material
    this.bodyMat = {
      get emissiveIntensity() { return self._glow; },
      set emissiveIntensity(v) { self._glow = v; for (const m of self.mats) m.emissiveIntensity = v; },
    };
  }

  update(dt) {
    // gliding = a slow, held wingbeat; flapping hard = the clip sped up
    const rate = THREE.MathUtils.lerp(this.flapRate, 0.25, this.glide);
    const want = rate / NATURAL_RATE;
    this.speed += (want - this.speed) * (1 - Math.exp(-4 * dt));
    this.mixer.update(dt * this.speed);
    // lean into turns and climbs (the baked animation cannot bend its spine on demand)
    const k = 1 - Math.exp(-6 * dt);
    this.model.rotation.z += (-this.turn * 0.35 - this.model.rotation.z) * k;
    this.model.rotation.x += (-this.climb * 0.18 - this.model.rotation.x) * k;
    if (this.hurt > 0) this.hurt = Math.max(0, this.hurt - dt * 4);
    this.bodyMat.emissiveIntensity = this.hurt * 1.2 + this.jaw * 0.08;
  }

  /** World position of the mouth and the direction the dragon faces (for breath and fireballs). */
  mouthWorld(outPos, outDir) {
    this.mouth.getWorldPosition(outPos);
    if (outDir) this.mouth.getWorldDirection(outDir);
    return outPos;
  }

  dispose() {
    this.action.stop();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    for (const m of this.mats) m.dispose(); // geometry and textures stay in the shared asset
  }
}

/**
 * The skinned "Mega Wyvern" (CC-BY-NC-SA-4.0) for the riderless enemies: its hovering "Idle" clip is the wingbeat,
 * tilted nose-down so it reads as forward flight; it plays its own "Death" clip when shot down.
 */
export class WyvernModel {
  constructor(style, overrides = {}) {
    this.style = { ...style, ...overrides };
    const s = this.style;
    const src = assets.wyvern;
    this.root = new THREE.Group();
    this.model = new THREE.Group();
    this.root.add(this.model);
    const inst = cloneSkinned(src.scene); // each wyvern needs its own skeleton
    const k = (BASE_SPAN * 1.3 * (s.span || 1) * (s.scale || 1)) / src.span;
    inst.scale.setScalar(k);
    inst.position.copy(src.center).multiplyScalar(-k);
    this.tilt = new THREE.Group();
    this.tilt.rotation.x = 0.35; // the hover pose is ~25 degrees nose-up: level it out for flight
    this.tilt.add(inst);
    this.model.add(this.tilt);
    this.mats = [];
    const tint = s.modelTint ? new THREE.Color(s.modelTint) : null;
    const glow = new THREE.Color(s.glow || '#9aff4a');
    inst.traverse((o) => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      // the export marks the hide fully metallic, which renders it nearly black outdoors: treat it as scaled skin
      o.material.metalness = 0.15;
      o.material.roughness = 0.7;
      if (tint) o.material.color.copy(new THREE.Color(1, 1, 1).lerp(tint, 0.5)); // a hint of the style's hue
      o.material.emissive = glow.clone();
      o.material.emissiveIntensity = 0;
      o.castShadow = true;
      o.frustumCulled = false; // skinning moves vertices outside the bind-pose bounds
      this.mats.push(o.material);
    });
    this.head = src.headName ? inst.getObjectByName(src.headName) : null;
    this.mixer = new THREE.AnimationMixer(inst);
    this.action = this.mixer.clipAction(src.idle);
    this.action.play();
    this.action.time = Math.random() * src.idle.duration;
    this.deathClip = src.death;
    this.speed = 1;
    this.glide = 0; this.flapRate = NATURAL_RATE; this.jaw = 0; this.turn = 0; this.climb = 0; this.hurt = 0;
    this.dying = false;
    const self = this;
    this._glow = 0;
    this.bodyMat = {
      get emissiveIntensity() { return self._glow; },
      set emissiveIntensity(v) { self._glow = v; for (const m of self.mats) m.emissiveIntensity = v; },
    };
  }

  update(dt) {
    if (this.dying && this.deathClip && !this.deathAction) {
      this.deathAction = this.mixer.clipAction(this.deathClip);
      this.deathAction.setLoop(THREE.LoopOnce, 1);
      this.deathAction.clampWhenFinished = true;
      this.deathAction.reset().play();
      this.action.crossFadeTo(this.deathAction, 0.2, false);
    }
    const rate = THREE.MathUtils.lerp(this.flapRate, 0.6, this.glide);
    this.speed += (rate / NATURAL_RATE - this.speed) * (1 - Math.exp(-4 * dt));
    this.mixer.update(dt * (this.dying ? 1 : this.speed));
    const k = 1 - Math.exp(-6 * dt);
    this.model.rotation.z += (-this.turn * 0.35 - this.model.rotation.z) * k;
    this.model.rotation.x += (-this.climb * 0.18 - this.model.rotation.x) * k;
    if (this.hurt > 0) this.hurt = Math.max(0, this.hurt - dt * 4);
    this.bodyMat.emissiveIntensity = this.hurt * 1.2;
  }

  /** Mouth: just in front of the head bone, along the direction the wyvern faces. */
  mouthWorld(outPos, outDir) {
    const dir = outDir || new THREE.Vector3();
    this.root.getWorldDirection(dir);
    if (this.head) this.head.getWorldPosition(outPos).addScaledVector(dir, 1.5);
    else this.root.getWorldPosition(outPos).addScaledVector(dir, 6);
    return outPos;
  }

  dispose() {
    const root = this.mixer.getRoot();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(root);
    root.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); }); // frees the bone texture
    for (const m of this.mats) m.dispose();
  }
}

/** The sculpted models when they loaded (the wyvern for riderless wyverns and spitters), otherwise the procedural dragon. */
export function makeDragon(style, overrides = {}) {
  const s = { ...style, ...overrides };
  if (s.wyvern && !s.rider && assets.wyvern) return new WyvernModel(style, overrides);
  if (assets.dragon) return new ModelDragon(style, overrides);
  return new Dragon(style, overrides);
}
