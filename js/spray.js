// 물보라·거품 알갱이: 찌가 떨어질 때, 물고기가 뛸 때, 배가 달릴 때 (뱃머리 물보라 + 뒤에 남는 하얀 물자국)
import * as THREE from 'three';
import { wave } from './world.js';

const MAX = 2400;
const VERT = /* glsl */ `
attribute float aSize; attribute float aAlpha;
varying float vA;
uniform float uScale;
void main() {
  vA = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(uColor, vA * (1.0 - d) * (1.0 - d));
}`;

export function makeSpray(color = new THREE.Color(1.6, 1.25, 1.05)) {
  const pos = new Float32Array(MAX * 3), size = new Float32Array(MAX), alpha = new Float32Array(MAX);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  const uniforms = { uColor: { value: color }, uScale: { value: 600 } };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false });
  const points = new THREE.Points(g, mat); points.frustumCulled = false;
  // p: { x,y,z, vx,vy,vz, life, age, size, grow, float(물 위에 떠 있는 거품) }
  const parts = [];
  function add(x, y, z, vx, vy, vz, life, sz, grow = 0, float = false) {
    if (parts.length >= MAX) parts.shift();
    parts.push({ x, y, z, vx, vy, vz, life, age: 0, sz, grow, float });
  }
  // 물이 튐: 위로 퍼지는 물방울 + 둘레에 남는 거품
  function burst(x, y, z, power = 1, n = 40) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = (0.5 + Math.random()) * 2.2 * power;
      add(x, y, z, Math.cos(a) * s * 0.6, (2 + Math.random() * 4) * power, Math.sin(a) * s * 0.6, 0.7 + Math.random() * 0.6, 0.06 + Math.random() * 0.09 * power);
    }
    for (let i = 0; i < n / 2; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.8 * power;
      add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4, 2 + Math.random() * 2, 0.25 * power, 0.3, true);
    }
  }
  function step(dt, t) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.age += dt;
      if (p.age > p.life) { parts.splice(i, 1); continue; }
      if (p.float) { p.x += p.vx * dt; p.z += p.vz * dt; p.vx *= 1 - dt * 0.8; p.vz *= 1 - dt * 0.8; p.y = wave(p.x, p.z, t) + 0.03; }
      else { p.vy -= 9.8 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < wave(p.x, p.z, t) - 0.1) p.age = p.life; }
    }
    const n = parts.length;
    for (let i = 0; i < n; i++) {
      const p = parts[i], u = p.age / p.life;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      size[i] = (p.sz + p.grow * p.age) * 2;
      alpha[i] = (p.float ? 0.55 : 0.9) * (1 - u) * Math.min(1, p.age * 12);
    }
    g.setDrawRange(0, n);
    for (const k of ['position', 'aSize', 'aAlpha']) g.attributes[k].needsUpdate = true;
  }
  function resize(h) { uniforms.uScale.value = h * 0.9; }
  return { points, add, burst, step, resize };
}
