// 실사풍 바다: 카메라를 따라다니는 둥근 격자 + 셰이더
//  - 높이: world.js의 wave()와 똑같은 식 (찌·보트가 뜨는 높이와 맞음)
//  - 빛: 픽셀마다 잔물결 기울기, 하늘(노을·구름) 반사(프레넬), 해 반짝임, 파도 속 비치는 빛
//  - 색: 바다 밑 깊이표로 얕은 곳은 옥빛·모래빛, 깊은 곳은 짙은 남색 / 물가·파도 마루에 거품
//  - 물고기 많은 곳은 물이 살짝 끓어오르듯 잔물결이 많음
import * as THREE from 'three';
import { height, WAVES } from './world.js';
import { SKY_GLSL, sunDir } from './sky.js';

export const OCEAN = {
  radius: 3200, rings: 170, segs: 200, // 격자 크기·촘촘함
  mapSize: 3200, mapRes: 512, // 깊이표가 덮는 넓이(m)·해상도
  maxSpots: 16,
};

// world.js wave()와 같은 식 (표도 같은 것) + x,z 기울기
const WAVE_GLSL = /* glsl */ `
uniform float uTime;
float waveH(vec2 p, out vec2 g) {
  float h = 0.0; g = vec2(0.0);
${WAVES.map(([deg, wl, amp, ph]) => {
    const a = (deg * Math.PI) / 180, k = (2 * Math.PI) / wl, f = (x) => x.toFixed(6);
    return `  { vec2 kd = vec2(${f(Math.cos(a) * k)}, ${f(Math.sin(a) * k)}); float s = dot(kd, p) - ${f(Math.sqrt(9.81 * k))} * uTime + ${f(ph)}; float e = exp(sin(s) - 1.0); h += ${f(amp)} * (e - 0.466) * 2.0; g += kd * (${f(2 * amp)} * e * cos(s)); }`;
  }).join('\n')}
  return h;
}
`;

const VERT = /* glsl */ `
${WAVE_GLSL}
uniform vec2 uCenter;
varying vec3 vWorld;
varying float vH;
void main() {
  vec2 xz = uCenter + position.xz;
  vec2 g;
  float h = waveH(xz, g);
  float far = length(position.xz);
  h *= 1.0 - smoothstep(1400.0, 3000.0, far);
  vH = h;
  vWorld = vec3(xz.x, h, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uSun;
uniform sampler2D uDepth;
uniform float uMapSize;
uniform vec4 uSpots[${OCEAN.maxSpots}];
uniform float uFogK;
${WAVE_GLSL}
${SKY_GLSL}
varying vec3 vWorld;
varying float vH;

// 잔물결: 방향이 다른 짧은 파도 여러 개의 기울기 합 (멀리 갈수록 줄여서 반짝임만 남김)
vec2 ripples(vec2 p, float fade, float boil) {
  vec2 s = vec2(0.0);
  float t = uTime;
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float ang = -1.08 + sin(fi * 2.39996) * 1.1; // 바람 방향 둘레로 퍼짐
    vec2 d = vec2(cos(ang), sin(ang));
    float wl = 4.0 * pow(0.79, fi); // 4m → 0.2m
    float k = 6.2831853 / wl;
    float amp = wl * 0.0065 * (1.0 + boil * 2.5);
    float ph = dot(d, p) * k - sqrt(9.81 * k) * t + fi * 1.7;
    float vis = 1.0 - smoothstep(0.12, 0.45, fade / wl);
    s += d * (amp * k * cos(ph)) * vis;
  }
  return s;
}
float depthAt(vec2 xz) {
  vec2 uv = xz / uMapSize + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 400.0;
  float v = texture2D(uDepth, uv).r; // 0 = 60m 이상 깊음, 1 = 땅 20m
  return -(v * 80.0 - 60.0);
}
float vn(vec2 p) { return sn(p); }

void main() {
  vec2 xz = vWorld.xz;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 g;
  float h = waveH(xz, g);
  float D = depthAt(xz);
  // 물고기 많은 곳: 잔물결이 많아짐
  float boil = 0.0;
  for (int i = 0; i < ${OCEAN.maxSpots}; i++) {
    vec4 s = uSpots[i];
    if (s.z <= 0.0) continue;
    float d = length(xz - s.xy);
    boil = max(boil, 1.0 - smoothstep(s.z * 0.6, s.z * 1.1, d));
  }
  float fade = dist * 0.0021 / max(V.y, 0.03); // 픽셀 하나가 물 위에서 덮는 길이 (m)
  vec2 slope = g * (1.0 - smoothstep(1400.0, 3000.0, dist)) + ripples(xz, fade, boil);
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  // 멀리는 잔물결이 평균돼서 매끈해짐 → 법선을 위로
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(600.0, 3000.0, dist) * 0.6));
  float NV = max(dot(N, V), 0.001);
  float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyColor(normalize(R));
  // 물 몸통 색: 깊이 따라
  float shallow = 1.0 - smoothstep(0.5, 14.0, D);
  vec3 deep = vec3(0.004, 0.022, 0.04);
  vec3 body = mix(deep, vec3(0.03, 0.2, 0.2), shallow);
  body = mix(body, vec3(0.32, 0.27, 0.17), 1.0 - smoothstep(0.2, 2.4, D)); // 아주 얕으면 모래 비침
  // 햇빛이 파도 속을 지나며 비치는 빛 (해 쪽을 향한 파도 마루가 초록빛으로)
  float sss = pow(max(dot(V, -vec3(uSun.x, 0.0, uSun.z)), 0.0), 3.0) * max(h + 0.4, 0.0);
  body += vec3(0.05, 0.16, 0.12) * sss * 0.8;
  vec3 sunCol = vec3(3.2, 1.6, 0.75);
  body += sunCol * 0.012 * max(dot(N, uSun), 0.0);
  vec3 col = mix(body, refl, F);
  // 해 반짝임 (넓게 깔리는 노을 길 + 날카로운 반짝임)
  float RS = max(dot(R, uSun), 0.0);
  col += sunCol * (pow(RS, 900.0) * 60.0 + pow(RS, 120.0) * 2.2) * (0.3 + 0.7 * F * 10.0) * 0.5;
  // 거품: 물가·암초 위 얕은 곳, 높은 파도 마루, 물고기 많은 곳
  float lace = vn(xz * 0.7 + uTime * 0.3) * 0.6 + vn(xz * 2.3 - uTime * 0.2) * 0.4;
  float foam = (1.0 - smoothstep(0.3, 2.2, D)) * smoothstep(0.35, 0.7, lace + 0.25 * sin(uTime * 1.3 + D * 2.0));
  foam += smoothstep(0.62, 0.78, h) * smoothstep(0.45, 0.8, lace) * 0.7;
  foam += boil * smoothstep(0.62, 0.85, vn(xz * 1.7 + vec2(uTime * 0.8, 0.0))) * 0.5;
  foam *= 1.0 - smoothstep(120.0, 600.0, dist);
  vec3 foamCol = vec3(1.0, 0.82, 0.72) * (0.35 + 0.6 * max(dot(N, uSun), 0.2)) + skyBase(vec3(0, 1, 0)) * 0.6;
  col = mix(col, foamCol, clamp(foam, 0.0, 0.9));
  // 안개: 수평선 하늘빛으로
  float fog = 1.0 - exp(-dist * uFogK);
  vec3 dir = normalize(vec3(-V.x, max(-V.y, 0.0) * 0.2, -V.z));
  col = mix(col, skyBase(dir), fog);
  gl_FragColor = vec4(col, 1.0);
}`;

// 둥근 격자: 가까울수록 촘촘
function polarGrid(R, rings, segs) {
  const pos = [], idx = [];
  pos.push(0, 0, 0);
  for (let i = 1; i <= rings; i++) {
    const r = R * Math.pow(i / rings, 2.2);
    for (let j = 0; j < segs; j++) { const a = (j / segs) * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
  for (let i = 1; i < rings; i++) {
    const a0 = 1 + (i - 1) * segs, b0 = 1 + i * segs;
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// 바다 밑 깊이표 (8비트: 깊이 60m 이상 = 0, 땅 20m = 1)
function depthTexture(world) {
  const N = OCEAN.mapRes, S = OCEAN.mapSize, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N - 0.5) * S, z = ((j + 0.5) / N - 0.5) * S;
    const v = Math.max(0, Math.min(1, (height(world, x, z) + 60) / 80));
    const k = (j * N + i) * 4; data[k] = Math.round(v * 255); data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}

export function makeOcean(world) {
  const spots = Array.from({ length: OCEAN.maxSpots }, (_, i) => { const s = world.spots[i]; return s ? new THREE.Vector4(s.x, s.z, s.r, 0) : new THREE.Vector4(0, 0, 0, 0); });
  const uniforms = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uSun: { value: sunDir.clone() },
    uDepth: { value: depthTexture(world) }, uMapSize: { value: OCEAN.mapSize }, uSpots: { value: spots }, uFogK: { value: 0.00042 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const mesh = new THREE.Mesh(polarGrid(OCEAN.radius, OCEAN.rings, OCEAN.segs), mat);
  mesh.frustumCulled = false;
  function update(t, cam) {
    uniforms.uTime.value = t;
    uniforms.uCenter.value.set(Math.round(cam.x / 2) * 2, Math.round(cam.z / 2) * 2); // 2m 단위로 따라가서 격자가 덜 일렁임
  }
  return { mesh, uniforms, update };
}
