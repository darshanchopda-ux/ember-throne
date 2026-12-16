// Art-directed sky dome + the light rig derived from it (hemisphere fill, sun with shadows, IBL from the sky).
import * as THREE from 'three';
import { assets } from './assets.js';

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}`;

const SKY_FRAG = /* glsl */`
uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunColor;
uniform vec3 sunDir; uniform float sunSize; uniform float glow; uniform float stars; uniform float moon; uniform float flash;
varying vec3 vDir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.5)) : mix(horizon, ground, pow(clamp(-h, 0.0, 1.0), 0.35));
  float sd = max(dot(d, normalize(sunDir)), 0.0);
  // disc + two-layer glow
  col += sunColor * (smoothstep(1.0 - 0.0009 * sunSize, 1.0 - 0.0006 * sunSize, sd) * 4.0 * (1.0 - moon) + pow(sd, 12.0) * glow * 0.35 + pow(sd, 3.0) * glow * 0.12);
  // blood moon
  if (moon > 0.5) {
    float m = smoothstep(0.99895, 0.9992, sd);
    vec3 mc = sunColor * (0.9 + 0.25 * hash(floor(d * 900.0)));
    col = mix(col, mc * 2.2, m);
    col += sunColor * (pow(sd, 400.0) * 1.2 + pow(sd, 40.0) * 0.35);
  }
  if (stars > 0.0) {
    vec3 cell = floor(d * 380.0);
    float s = hash(cell);
    col += vec3(step(0.9975, s) * stars * smoothstep(0.02, 0.35, h) * (0.6 + 0.4 * hash(cell + 3.1)));
  }
  col += vec3(0.75, 0.8, 1.0) * flash;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// The photo sky, drawn by hand instead of scene.background: real HDR photos hold the sun at thousands of times the sky's
// brightness, which blows the whole frame white through bloom. Here highlights roll off smoothly above a knee, so the sun
// stays a bright disc with a soft glow while clouds and blue sky keep their detail. (Lighting still uses the raw HDR.)
const PHOTO_FRAG = /* glsl */`
uniform sampler2D tSky; uniform float uIntensity; uniform float uKnee; uniform float uRoll; uniform float uSat; uniform float uFlash;
uniform vec3 uTint;
varying vec3 vDir;
#include <common>
void main() {
  vec3 d = normalize(vDir);
  vec3 col = texture2D(tSky, equirectUv(d)).rgb * uIntensity * uTint;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (l > uKnee) col *= (uKnee + uRoll * (1.0 - exp(-(l - uKnee) / uRoll))) / l;  // soft highlight roll-off
  float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(vec3(0.0), mix(vec3(l2), col, uSat));                                 // a touch more colour in the sky
  col += vec3(0.75, 0.8, 1.0) * uFlash;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Atmosphere {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.uniforms = {
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunSize: { value: 1 },
      glow: { value: 1 }, stars: { value: 0 }, moon: { value: 0 }, flash: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);
    this.photoUniforms = {
      tSky: { value: null }, uIntensity: { value: 1 }, uKnee: { value: 0.7 }, uRoll: { value: 0.45 }, uSat: { value: 1.15 },
      uFlash: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
    };
    this.photoDome = new THREE.Mesh(new THREE.SphereGeometry(4000, 64, 32), new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: PHOTO_FRAG, uniforms: this.photoUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    }));
    this.photoDome.frustumCulled = false;
    this.photoDome.renderOrder = -10;
    this.photoDome.visible = false;
    scene.add(this.photoDome);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    const c = this.sun.shadow.camera;
    c.left = -130; c.right = 130; c.top = 130; c.bottom = -130; c.near = 10; c.far = 900;
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envCache = new Map(); // act -> PMREM of its HDR photo
    this.flash = 0;
    this.bgBase = 1;
  }

  apply(env, quality) {
    const u = this.uniforms;
    u.zenith.value.set(env.sky.zenith);
    u.horizon.value.set(env.sky.horizon);
    u.ground.value.set(env.sky.ground);
    u.sunColor.value.set(env.sky.sun);
    u.sunSize.value = env.sky.sunSize;
    u.glow.value = env.sky.glow;
    u.stars.value = env.sky.stars;
    u.moon.value = env.sky.moon ? 1 : 0;
    this.sunDir.set(...env.sunDir).normalize();
    u.sunDir.value.copy(this.sunDir);

    this.hemi.color.set(env.hemi[0]);
    this.hemi.groundColor.set(env.hemi[1]);
    this.hemi.intensity = env.hemi[2];
    this.hemiBase = env.hemi[2];
    this.sun.color.set(env.sunLight[0]);
    this.sun.intensity = env.sunLight[1];
    this.sun.castShadow = quality.shadows;
    if (quality.shadows) this.sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }

    this.scene.fog = new THREE.FogExp2(new THREE.Color(env.fog[0]), env.fog[1]);
    this.fogBase = env.fog[1];
    this.renderer.toneMappingExposure = env.exposure;

    const photo = env.hdr && assets.sky[env.hdr];
    if (photo) {
      // a real sky: the HDR photo is the background, lights the world (IBL) and sets the sun and the haze colour
      this.dome.visible = false;
      this.scene.background = null;
      this.photoDome.visible = true;
      this.bgBase = env.skyIntensity || 1;
      const pu = this.photoUniforms;
      pu.tSky.value = photo.texture;
      pu.uIntensity.value = this.bgBase;
      pu.uKnee.value = env.skyKnee ?? 0.7;
      pu.uSat.value = env.skySat ?? 1.15;
      pu.uTint.value.set(...(env.skyTint || [1, 1, 1]));
      if (!this.envCache.has(env.hdr)) this.envCache.set(env.hdr, this.pmrem.fromEquirectangular(photo.texture));
      this.scene.environment = this.envCache.get(env.hdr).texture;
      this.scene.environmentIntensity = env.envIntensity * (env.skyIntensity || 1);
      if (photo.sunLum > 4 && photo.sunDir.y > 0.02) {
        this.sunDir.copy(photo.sunDir);
        this.sunDir.y = Math.max(this.sunDir.y, 0.14); // keep shadows from stretching to infinity at dawn and dusk
        this.sunDir.normalize();
      }
      // haze takes the photo's horizon colour (capped, so a low sun cannot white out the valley),
      // unless the act asks for its own darker, art-directed haze
      if (env.fogFromSky !== false) {
        const hz = photo.horizon.clone().multiplyScalar(this.bgBase);
        const lum = hz.r * 0.2126 + hz.g * 0.7152 + hz.b * 0.0722;
        if (lum > 0.55) hz.multiplyScalar(0.55 / lum);
        this.scene.fog.color.copy(hz);
      }
    } else {
      this.dome.visible = true;
      this.photoDome.visible = false;
      this.scene.background = null;
      // Image-based lighting from the hand-made sky, so every PBR surface agrees with its colour.
      const envScene = new THREE.Scene();
      envScene.add(new THREE.Mesh(this.dome.geometry, this.dome.material));
      if (this.envRT) this.envRT.dispose();
      this.envRT = this.pmrem.fromScene(envScene, 0, 1, 4000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = env.envIntensity;
    }
  }

  lightning(strength = 1) {
    this.flash = Math.max(this.flash, strength);
  }

  update(dt, focus) {
    this.dome.position.copy(focus);
    // keep the shadow frustum centred on the action
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 400);
    this.sun.target.position.copy(focus);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.5);
    this.uniforms.flash.value = this.flash * 0.6;
    this.hemi.intensity = this.hemiBase + this.flash * 2.5; // lightning lights the whole scene, not just the sky
    this.photoDome.position.copy(focus);
    this.photoUniforms.uFlash.value = this.flash * 0.5;
  }
}
