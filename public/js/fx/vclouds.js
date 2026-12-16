// Volumetric clouds: a deck of 3D-noise clouds above the mountains, raymarched per pixel with light marched
// toward the sun (self-shadowing), forward scattering for bright silver edges, and powder darkening in the
// thick cores. Every peak is below the deck, so the deck is drawn as one big plane seen from underneath:
// anything in front of it (mountains, dragons) already occludes it through the depth test.
import * as THREE from 'three';

const N = 64; // noise volume resolution (tiles in all three axes)

/** Tileable Perlin-Worley-ish noise volume, built once. R = billowy shape. */
function noiseVolume() {
  const data = new Uint8Array(N * N * N);
  // tileable worley: feature points on a periodic grid
  const worley = (cells, seed) => {
    const pts = new Float32Array(cells * cells * cells * 3);
    let s = seed;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    return (x, y, z) => { // x,y,z in [0,1)
      const fx = x * cells, fy = y * cells, fz = z * cells;
      const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      let best = 9;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx, cy = iy + dy, cz = iz + dz;
        const wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells, wz = ((cz % cells) + cells) % cells;
        const k = ((wz * cells + wy) * cells + wx) * 3;
        const px = cx + pts[k], py = cy + pts[k + 1], pz = cz + pts[k + 2];
        const d = (px - fx) ** 2 + (py - fy) ** 2 + (pz - fz) ** 2;
        if (d < best) best = d;
      }
      return Math.sqrt(best);
    };
  };
  const w1 = worley(4, 11), w2 = worley(8, 23), w3 = worley(16, 37);
  let i = 0;
  for (let z = 0; z < N; z++) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N, v = y / N, w = z / N;
        const f = (1 - w1(u, v, w)) * 0.625 + (1 - w2(u, v, w)) * 0.25 + (1 - w3(u, v, w)) * 0.125; // billows
        data[i++] = Math.max(0, Math.min(255, Math.round(Math.pow(f, 1.4) * 255)));
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RedFormat;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

const VERT = /* glsl */`
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */`
precision highp sampler3D;
uniform sampler3D uNoise;
uniform float uTime, uBase, uTop, uCoverage, uDensity, uSteps;
uniform vec3 uSunDir, uSunColor, uAmbient, uHaze;
uniform vec2 uWind;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

float density(vec3 p) {
  float h = clamp((p.y - uBase) / (uTop - uBase), 0.0, 1.0);
  // flat bases, rounded tops
  float profile = smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.45, h);
  vec3 q = vec3(p.x + uWind.x * uTime, p.y, p.z + uWind.y * uTime);
  float big = texture(uNoise, q * vec3(1.0 / 3400.0, 1.0 / 1500.0, 1.0 / 3400.0)).r;   // cloud masses
  float shape = texture(uNoise, q * (1.0 / 1000.0)).r;                                    // billows
  float detail = texture(uNoise, q * (1.0 / 260.0) + uTime * 0.002).r;                   // wisps that erode edges
  // clouds only form where the large-scale field says so (no stray cloudlets); billows and wisps shape their edges
  float mass = smoothstep(1.0 - uCoverage - 0.04, 1.0 - uCoverage + 0.2, big);
  float d = mass * (0.5 + 0.5 * shape) * profile;
  d -= (1.0 - detail) * 0.28 * (1.0 - mass);
  return max(d, 0.0) * uDensity;
}

float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }

void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorld - ro);
  if (rd.y <= 0.002) discard;                       // only looking up into the deck
  float t0 = max(0.0, (uBase - ro.y) / rd.y);
  float t1 = (uTop - ro.y) / rd.y;
  float span = min(t1 - t0, 2600.0);                // grazing rays: cap the march length
  float steps = uSteps;
  float dt = span / steps;
  float t = t0 + dt * hash(gl_FragCoord.xy + fract(uTime) * 61.0); // jitter hides banding
  float cosA = dot(rd, uSunDir);
  float phase = mix(hg(cosA, 0.62), hg(cosA, -0.2), 0.25) * 4.0;   // silver lining + a little back-scatter
  vec3 scatter = vec3(0.0);
  float trans = 1.0;
  for (int i = 0; i < 64; i++) {
    if (float(i) >= steps || trans < 0.03) break;
    vec3 p = ro + rd * t;
    float d = density(p);
    if (d > 0.002) {
      // light march toward the sun: how much cloud the sunlight passes through to reach this point
      float od = 0.0;
      for (int j = 1; j <= 4; j++) od += density(p + uSunDir * (float(j) * float(j) * 26.0));
      float sunT = exp(-od * 26.0);
      float powder = 1.0 - exp(-d * 60.0);           // dark, dense cores; bright thin edges
      float hgt = clamp((p.y - uBase) / (uTop - uBase), 0.0, 1.0);
      vec3 light = uSunColor * sunT * phase * mix(0.6, 1.0, powder) + uAmbient * mix(0.55, 1.15, hgt);   // undersides are greyer, never black
      float a = 1.0 - exp(-d * dt * 0.1);
      scatter += trans * a * light;
      trans *= 1.0 - a;
    }
    t += dt;
  }
  float alpha = 1.0 - trans;
  // far clouds sink into the haze at the horizon
  float dist = t0 + span * 0.3;
  float fade = exp(-dist * 0.00018);
  vec3 col = mix(uHaze, scatter / max(alpha, 1e-3), fade);
  alpha *= smoothstep(0.002, 0.08, rd.y) * mix(0.55, 1.0, fade);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);          // premultiplied
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class VolumetricClouds {
  constructor(scene, quality) {
    this.steps = quality.ao === 'Medium' ? 40 : 24;
    this.uniforms = {
      uNoise: { value: noiseVolume() },
      uTime: { value: 0 }, uBase: { value: 900 }, uTop: { value: 1250 }, uCoverage: { value: 0.45 }, uDensity: { value: 1 },
      uSteps: { value: this.steps }, uWind: { value: new THREE.Vector2(9, 4) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
      uAmbient: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    this.mesh.rotation.x = Math.PI / 2;
    this.mesh.scale.set(30000, 30000, 1);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** look: { coverage, density, base, thickness, sun: [r,g,b] multiplier, ambient: hex } from the act's environment */
  apply(look, atmos) {
    const u = this.uniforms;
    this.mesh.visible = !!look;
    if (!look) return;
    u.uCoverage.value = look.coverage;
    u.uDensity.value = look.density ?? 1;
    u.uBase.value = look.base ?? 900;
    u.uTop.value = u.uBase.value + (look.thickness ?? 380);
    this.mesh.position.y = u.uBase.value;
    this.atmos = atmos;
    this.look = look;
  }

  update(dt, camera) {
    if (!this.mesh.visible) return;
    const u = this.uniforms;
    u.uTime.value += dt;
    this.mesh.position.x = camera.position.x;
    this.mesh.position.z = camera.position.z;
    const a = this.atmos;
    if (a) {
      u.uSunDir.value.copy(a.sunDir);
      u.uSunColor.value.copy(a.sun.color).multiplyScalar(a.sun.intensity * (this.look.sun ?? 1));
      u.uAmbient.value.copy(a.scene.fog ? a.scene.fog.color : a.hemi.color).multiplyScalar((this.look.ambient ?? 1) * (1 + a.flash * 2));
      u.uHaze.value.copy(a.scene.fog ? a.scene.fog.color : a.hemi.color);
    }
  }
}
