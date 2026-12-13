// Power-ups dropped by fallen enemies: glowing orbs that hang in the air for 20 s. Fly through one to collect it.
import * as THREE from 'three';

const COLORS = { heal: '#5dff8a', flame: '#ff7a2a', shield: '#7ac8ff', life: '#ffd75a' };
const LIFE = 20;
const PICK_RADIUS = 14; // generous, so it is easy on a phone

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class PowerUps {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.coreGeo = new THREE.IcosahedronGeometry(1.6, 1);
    this.ringGeo = new THREE.TorusGeometry(2.6, 0.18, 6, 32);
    this.glow = glowTexture();
  }

  spawn(type, pos) {
    const color = new THREE.Color(COLORS[type]);
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.coreGeo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2, roughness: 0.3 }));
    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85 }));
    halo.scale.setScalar(11);
    group.add(core, ring, halo);
    group.position.copy(pos);
    this.scene.add(group);
    this.items.push({ type, group, core, ring, halo, base: pos.y, age: 0 });
  }

  /** Spins, bobs, blinks before vanishing; returns the types the player flew through this frame. */
  update(dt, playerPos) {
    const got = [];
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      it.core.rotation.y += dt * 1.6;
      it.ring.rotation.x += dt * 1.1;
      it.ring.rotation.y += dt * 0.7;
      it.group.position.y = it.base + Math.sin(it.age * 2.2) * 1.5;
      if (it.age > LIFE - 4) it.group.visible = Math.floor(it.age * 8) % 2 === 0;
      const picked = playerPos && it.group.position.distanceTo(playerPos) < PICK_RADIUS;
      if (picked) got.push({ type: it.type, pos: it.group.position.clone() });
      if (picked || it.age > LIFE) this.remove(i);
    }
    return got;
  }

  remove(i) {
    const it = this.items[i];
    this.scene.remove(it.group);
    it.core.material.dispose();
    it.ring.material.dispose();
    it.halo.material.dispose();
    this.items.splice(i, 1);
  }

  clear() { for (let i = this.items.length - 1; i >= 0; i--) this.remove(i); }
}
