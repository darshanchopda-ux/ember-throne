// Final colour grade: contrast, saturation, split toning (cool shadows / warm highlights), vignette, fine grain.
// Runs after OutputPass, on display-referred colour.
import * as THREE from 'three';

export const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.12 },
    uSaturation: { value: 1.15 },
    uVignette: { value: 0.4 },
    uGrain: { value: 0.025 },
    uTime: { value: 0 },
    uShadowTint: { value: new THREE.Vector3(-0.01, 0.0, 0.025) },
    uHighTint: { value: new THREE.Vector3(0.025, 0.012, -0.012) },
    uLift: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uContrast; uniform float uSaturation; uniform float uVignette;
    uniform float uGrain; uniform float uTime; uniform vec3 uShadowTint; uniform vec3 uHighTint; uniform float uLift;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5 + uLift;
      col += uShadowTint * (1.0 - smoothstep(0.0, 0.55, l)) + uHighTint * smoothstep(0.45, 1.0, l);
      vec2 d = vUv - 0.5;
      col *= 1.0 - uVignette * dot(d, d) * 2.2;
      float n = fract(sin(dot(vUv * vec2(1931.7, 1087.3) + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }`,
};

/** Per-act grading: [contrast, saturation, vignette, shadow tint, highlight tint, lift] */
export const GRADES = {
  1: { contrast: 1.14, saturation: 1.2, vignette: 0.38, shadow: [-0.015, -0.005, 0.03], high: [0.03, 0.014, -0.015], lift: -0.01 },
  2: { contrast: 1.12, saturation: 1.22, vignette: 0.34, shadow: [-0.01, 0.005, 0.03], high: [0.018, 0.012, -0.005], lift: -0.015 },
  3: { contrast: 1.16, saturation: 1.18, vignette: 0.42, shadow: [-0.005, -0.01, 0.035], high: [0.035, 0.01, -0.02], lift: -0.01 },
  4: { contrast: 1.18, saturation: 0.95, vignette: 0.55, shadow: [-0.01, 0.0, 0.04], high: [0.01, 0.0, 0.02], lift: -0.01 },
  5: { contrast: 1.2, saturation: 1.12, vignette: 0.58, shadow: [0.01, -0.012, 0.02], high: [0.04, 0.0, -0.02], lift: -0.012 },
};
