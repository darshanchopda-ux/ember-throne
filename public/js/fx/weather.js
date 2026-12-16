// Falling snow: a box of flakes that wraps around the camera, so it is always snowing wherever you fly.
import * as THREE from 'three';

const BOX = 360;

const VERT = /* glsl */`
uniform float uTime; uniform vec3 uCam; uniform float uPx; uniform vec3 uDrift;
attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position;
  p.y -= uTime * (9.0 + aSeed * 7.0);
  p.x += sin(uTime * 0.7 + aSeed * 40.0) * 6.0;
  p += uDrift * (0.8 + aSeed * 0.4);              // carried by the wind
  p.z += cos(uTime * 0.5 + aSeed * 23.0) * 5.0;
  p = mod(p - uCam + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)} + uCam;   // wrap around the camera
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  vA = smoothstep(${(BOX / 2).toFixed(1)}, ${(BOX / 3).toFixed(1)}, d) * smoothstep(1.5, 6.0, d);
  gl_PointSize = uPx * (0.6 + aSeed * 0.9) * 90.0 / max(d, 1.0);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.1, length(c)) * vA * 0.85;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(0.92, 0.95, 1.0) * a, a);
}`;

export class Snowfall {
  constructor(scene, count = 7000) {
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * BOX;
      pos[i * 3 + 1] = (Math.random() - 0.5) * BOX;
      pos[i * 3 + 2] = (Math.random() - 0.5) * BOX;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uPx: { value: Math.min(window.devicePixelRatio || 1, 2) }, uDrift: { value: new THREE.Vector3() } };
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 30;
    scene.add(this.points);
  }

  set on(v) { this.points.visible = v; }
  get on() { return this.points.visible; }

  update(dt, camera, wind) {
    if (!this.points.visible) return;
    this.uniforms.uTime.value += dt;
    if (wind) this.uniforms.uDrift.value.addScaledVector(wind, dt); // integrate the gusts, so flakes speed up and ease off with them
    this.uniforms.uCam.value.copy(camera.position);
  }
}
