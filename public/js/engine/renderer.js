// Renderer, post-processing and quality tiers.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GradeShader, GRADES } from '../fx/grade.js';

export const QUALITY = {
  low: { terrainSegs: 160, pixelRatio: 1, shadows: false, shadowSize: 0, bloom: false, msaa: 0, clouds: 50, trees: 0.4, particles: 0.5 },
  medium: { terrainSegs: 320, pixelRatio: 1.25, shadows: true, shadowSize: 1024, bloom: true, msaa: 2, clouds: 90, trees: 0.7, particles: 0.75 },
  high: { terrainSegs: 480, pixelRatio: 1.5, shadows: true, shadowSize: 2048, bloom: true, msaa: 4, clouds: 140, trees: 1, particles: 1 },
};

export function detectQuality() {
  try {
    const saved = localStorage.getItem('ember.quality');
    if (saved && QUALITY[saved]) return saved;
  } catch { /* ignore */ }
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  return coarse || small ? 'medium' : 'high';
}

export class View {
  constructor(canvas, quality) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // soft since r182
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.5, 9000);
    this.composer = null;
    this.bloom = null;
    this.setQuality(quality);
    window.addEventListener('resize', () => this.resize());
  }

  setQuality(name) {
    this.qualityName = QUALITY[name] ? name : 'high';
    this.q = QUALITY[this.qualityName];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatio));
    this.renderer.shadowMap.enabled = this.q.shadows;
    if (this.composer) { this.composer.dispose(); this.composer = null; }
    if (this.q.bloom) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: this.q.msaa });
      this.composer = new EffectComposer(this.renderer, rt);
      this.renderPass = new RenderPass(null, this.camera);
      this.composer.addPass(this.renderPass);
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.82);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass()); // tone mapping + sRGB happen here when post-processing
      this.grade = new ShaderPass(GradeShader);
      this.composer.addPass(this.grade);       // final look: contrast, saturation, split toning, vignette, grain
    } else this.grade = null;
    this.resize();
  }

  setGrade(act) {
    if (!this.grade) return;
    const g = GRADES[act] || GRADES[1];
    const u = this.grade.uniforms;
    u.uContrast.value = g.contrast;
    u.uSaturation.value = g.saturation;
    u.uVignette.value = g.vignette;
    u.uShadowTint.value.set(...g.shadow);
    u.uHighTint.value.set(...g.high);
    u.uLift.value = g.lift;
  }

  setBloom(strength, threshold) {
    if (!this.bloom) return;
    this.bloom.strength = strength;
    if (threshold !== undefined) this.bloom.threshold = threshold;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    // keep the horizontal field of view sensible in portrait on phones
    this.camera.fov = w < h ? 78 : 62;
    this.camera.userData.baseFov = this.camera.fov;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  render(scene) {
    if (this.composer) {
      this.renderPass.scene = scene;
      if (this.grade) this.grade.uniforms.uTime.value = performance.now() / 1000;
      this.composer.render();
    } else {
      this.renderer.render(scene, this.camera);
    }
  }
}
