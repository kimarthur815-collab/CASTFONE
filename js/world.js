// 바다 만들기: 씨앗(숫자) 하나로 섬·암초·깊이·물고기 많은 곳을 정함 → 같은 씨앗이면 같은 바다, 판마다 새 씨앗
// 좌표: 미터. 보트는 (0,0), 앞(던지는 쪽)은 -z. height(x,z) > 0 이면 땅, < 0 이면 그만큼 깊은 물

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSeed() { return 1 + Math.floor(Math.random() * 99998); }

// 값 노이즈 (격자 꼭짓점마다 씨앗으로 정한 값, 부드럽게 이음)
function hash2(seed, x, y) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);
export function noise(seed, x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const a = hash2(seed, xi, yi), b = hash2(seed, xi + 1, yi), c = hash2(seed, xi, yi + 1), d = hash2(seed, xi + 1, yi + 1);
  const u = fade(xf), v = fade(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(seed, x, y, oct = 4) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * noise(seed + i * 101, x * f, y * f); norm += amp; amp *= 0.5; f *= 2; }
  return s / norm;
}

// 파도 (보트·찌·물 화면이 같이 씀): 방향(도, x-z 평면)·파장(m)·높이(m)·위상. 마루가 뾰족하고 골이 넓은 모양
// ocean.js 셰이더가 이 표로 똑같은 식을 만들어 씀 → 찌·배가 화면 속 물 높이에 정확히 뜸
export const WAVES = [
  [-62, 64, 0.3, 0], [-38, 39, 0.19, 1.7], [-88, 24, 0.12, 4.1],
  [-18, 15, 0.07, 2.3], [-104, 9.5, 0.045, 5.2], [-55, 5.8, 0.026, 0.9],
];
const WV = WAVES.map(([deg, wl, amp, ph]) => { const a = (deg * Math.PI) / 180, k = (2 * Math.PI) / wl; return [Math.cos(a) * k, Math.sin(a) * k, Math.sqrt(9.81 * k), amp, ph]; });
export function wave(x, z, t) {
  let h = 0;
  for (const [kx, kz, w, amp, ph] of WV) h += amp * (Math.exp(Math.sin(kx * x + kz * z - w * t + ph) - 1) - 0.466) * 2;
  return h;
}

export const WORLD = {
  boatMinDepth: 25, // 보트 밑 최소 깊이 (m)
  boatLandGap: 90, // 보트와 땅 사이 최소 거리 (m)
  spotNear: [28, 60], // 처음부터 던져 닿는 곳에 물고기 많은 곳 하나 (보트에서 거리 m)
};

export function makeWorld(seed) {
  const r = rng(seed);
  const islands = [], reefs = [], spots = [];
  const ang0 = r() * Math.PI * 2;
  // 섬 3~6개: 보트에서 250~1400m (멀리서 보이는 섬)
  const nIsl = 3 + Math.floor(r() * 4);
  for (let i = 0; i < nIsl; i++) {
    const a = ang0 + (i / nIsl) * Math.PI * 2 + (r() - 0.5) * 0.9, d = 250 + r() * 1150;
    islands.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 60 + r() * 200, h: 15 + r() * 70, n: Math.floor(r() * 1e6) });
  }
  // 암초 4~9개: 얕은 곳 (물 밑 1~6m), 일부는 보트 가까이
  const nReef = 4 + Math.floor(r() * 6);
  for (let i = 0; i < nReef; i++) {
    const near = i < 2, a = r() * Math.PI * 2, d = near ? 110 + r() * 200 : 150 + r() * 1000;
    reefs.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 25 + r() * 70, top: 1 + r() * 5, n: Math.floor(r() * 1e6) });
  }
  const w = { seed, islands, reefs, spots, deepBase: 120 + r() * 260, nSeed: Math.floor(r() * 1e6) };
  // 보트가 땅·암초 위에 있으면 섬을 조금씩 밀어냄
  for (let k = 0; k < 40 && !boatOk(w); k++) for (const s of [...islands, ...reefs]) { const d = Math.hypot(s.x, s.z) || 1; s.x *= 1 + 60 / d; s.z *= 1 + 60 / d; }
  // 물고기 많은 곳: 하나는 앞쪽 던져 닿는 거리에, 나머지는 암초 가장자리·섬 근처·먼바다
  const fa = (r() - 0.5) * 1.2; // 앞(-z)에서 좌우로 ±34°
  const fd = WORLD.spotNear[0] + r() * (WORLD.spotNear[1] - WORLD.spotNear[0]);
  spots.push({ x: Math.sin(fa) * fd, z: -Math.cos(fa) * fd, r: 14 + r() * 10, rich: 1.6 + r() * 0.8 });
  for (const rf of reefs) if (r() < 0.6) { const a = r() * Math.PI * 2; spots.push({ x: rf.x + Math.cos(a) * rf.r * 1.2, z: rf.z + Math.sin(a) * rf.r * 1.2, r: 15 + r() * 15, rich: 1.2 + r() }); }
  for (let i = 0; i < 3; i++) { const a = r() * Math.PI * 2, d = 120 + r() * 900; spots.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 18 + r() * 20, rich: 1.2 + r() }); }
  return w;
}

function bump(dx, dz, rad) { const q = 1 - (dx * dx + dz * dz) / (rad * rad); return q > 0 ? q * q : 0; }

// 땅 높이 / 물 깊이 (양수 = 땅 위 높이, 음수 = 물 깊이)
export function height(w, x, z) {
  // 먼바다 바닥: 깊이가 넓게 출렁임
  let h = -w.deepBase * (0.55 + 0.9 * fbm(w.nSeed, x / 700, z / 700, 3));
  for (const s of w.islands) {
    const n = fbm(s.n, x / 90, z / 90, 3), b = bump(x - s.x, z - s.z, s.r * (1.9 + 0.6 * n));
    if (b > 0) {
      const rough = (fbm(s.n + 7, x / 32, z / 32, 4) - 0.5) * s.h * 0.55 * b; // 능선·골짜기
      h = Math.max(h, -w.deepBase * (1 - b) * 0.9 + b * s.h * (0.6 + 0.8 * n) - 4 * (1 - b) + rough);
      if (b > 0.3) h = Math.max(h, -2.5 - 40 * Math.max(0, (0.55 - b) / 0.2) ** 2 + (n - 0.5) * 1.5); // 섬 둘레 얕은 옥빛 바다
    }
  }
  for (const s of w.reefs) {
    const n = fbm(s.n, x / 25, z / 25, 3), b = bump(x - s.x, z - s.z, s.r * (1.4 + 0.8 * n));
    if (b > 0) h = Math.max(h, -s.top - (1 - b) * 40 + (n - 0.5) * 3);
  }
  return h;
}
export const depth = (w, x, z) => Math.max(0, -height(w, x, z));

function boatOk(w) {
  if (height(w, 0, 0) > -WORLD.boatMinDepth) return false;
  for (let a = 0; a < 16; a++) { const c = Math.cos(a / 16 * Math.PI * 2), s = Math.sin(a / 16 * Math.PI * 2); for (let d = 20; d <= WORLD.boatLandGap; d += 20) if (height(w, c * d, s * d) > -2) return false; }
  return true;
}
export const worldOk = boatOk;

// 이 자리의 물고기 많음 (1 = 보통, 물고기 많은 곳 안쪽이면 최대 rich배)
export function richness(w, x, z) {
  let m = 1;
  for (const s of w.spots) { const d = Math.hypot(x - s.x, z - s.z); if (d < s.r * 1.6) m = Math.max(m, 1 + (s.rich - 1) * Math.min(1, (s.r * 1.6 - d) / (s.r * 0.6))); }
  return m;
}
export function inSpot(w, x, z) { return w.spots.some((s) => Math.hypot(x - s.x, z - s.z) < s.r); }
// 암초 근처(얕은 곳 30m 안)인지
export function nearReef(w, x, z) { return w.reefs.some((s) => Math.hypot(x - s.x, z - s.z) < s.r * 1.9 + 30); }
