// 노을 하늘: 계산으로 그리는 하늘 돔 (해·노을빛·구름). 바다 반사·안개·조명도 같은 하늘 함수를 씀
import * as THREE from 'three';

// 해 방향: 앞(-z)에서 오른쪽으로 조금, 낮게 → 던지는 쪽 바다에 노을빛 반짝임이 깔림 (임시값)
export const SUN = { az: 24, el: 5.5 };
export const sunDir = (() => {
  const a = (SUN.az * Math.PI) / 180, e = (SUN.el * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
})();

// 하늘 색 함수 (선형 HDR). 쓰는 셰이더에 uniform vec3 uSun; uniform float uTime; 이 있어야 함
export const SKY_GLSL = /* glsl */ `
float sh12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sn(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(sh12(i), sh12(i + vec2(1, 0)), u.x), mix(sh12(i + vec2(0, 1)), sh12(i + vec2(1, 1)), u.x), u.y);
}
float sfbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * sn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
// 구름 없는 하늘빛
vec3 skyBase(vec3 d) {
  float y = max(d.y, 0.0);
  float s = max(dot(d, uSun), 0.0);
  float az = dot(normalize(d.xz + 1e-5), normalize(uSun.xz)) * 0.5 + 0.5; // 해 쪽 1, 반대쪽 0
  vec3 zenith = mix(vec3(0.012, 0.022, 0.07), vec3(0.03, 0.04, 0.11), az);
  vec3 mid = mix(vec3(0.09, 0.05, 0.13), vec3(0.42, 0.14, 0.09), pow(az, 2.0));
  vec3 hor = mix(vec3(0.3, 0.13, 0.17), vec3(0.95, 0.32, 0.08), pow(az, 1.6));
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.14, y));
  c = mix(c, zenith, smoothstep(0.08, 0.7, y));
  c += vec3(1.1, 0.42, 0.1) * pow(s, 10.0) * 0.8; // 해 둘레 빛무리
  c += vec3(2.2, 1.0, 0.35) * pow(s, 120.0);
  if (d.y < 0.0) c = mix(c, vec3(0.07, 0.04, 0.06), smoothstep(0.0, -0.25, d.y)); // 수평선 아래
  return c;
}
// 구름 (하늘 돔·가까운 반사용). 노을 쪽 구름 밑이 주황으로 빛남
vec4 clouds(vec3 d) {
  if (d.y <= 0.005) return vec4(0.0);
  vec2 p = d.xz / (d.y + 0.08) * 1.6 + vec2(uTime * 0.004, 0.0);
  float n = sfbm(p * 0.9) * 0.65 + sfbm(p * 3.1 + 4.0) * 0.35;
  float cov = smoothstep(0.5, 0.78, n) * smoothstep(0.0, 0.12, d.y);
  float s = max(dot(d, uSun), 0.0);
  float az = dot(normalize(d.xz + 1e-5), normalize(uSun.xz)) * 0.5 + 0.5;
  // 해 반대쪽 구름은 보랏빛 그늘, 해 쪽은 밑이 주황·분홍으로 불탐
  vec3 lit = mix(vec3(0.11, 0.06, 0.12), vec3(1.15, 0.36, 0.14), pow(az, 2.0)) * (0.5 + 0.7 * (1.0 - n));
  lit += vec3(1.8, 0.7, 0.2) * pow(s, 14.0) * 1.4;
  return vec4(lit, cov * 0.92);
}
vec3 skyColor(vec3 d) {
  vec3 c = skyBase(d);
  float s = max(dot(d, uSun), 0.0);
  vec4 cl = clouds(d);
  c = mix(c, cl.rgb, cl.a);
  c += vec3(40.0, 22.0, 9.0) * smoothstep(0.99975, 0.99988, s) * (1.0 - cl.a * 0.8); // 해 (번지게 밝게)
  return c;
}
`;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() { vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const DOME_FRAG = /* glsl */ `
uniform vec3 uSun; uniform float uTime;
varying vec3 vDir;
${SKY_GLSL}
void main() { gl_FragColor = vec4(skyColor(normalize(vDir)), 1.0); }`;

export function makeSky() {
  const uniforms = { uSun: { value: sunDir.clone() }, uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  dome.scale.setScalar(5000); dome.frustumCulled = false; dome.renderOrder = -10;
  return { dome, uniforms };
}

// 안개·물체 조명에 쓰는 수평선 색 (sky 함수의 수평선 평균쯤)
export const HORIZON = new THREE.Color(0.42, 0.17, 0.14);
