// 물고기: 종류(임시 목록) · 어디서 무나 · 힘겨루기
// 종류는 회색 상자판용 임시 목록 — 사용자와 정하면 바꿈. 모델(트리포 GLB)은 models.js에서 종류 id로 찾음

export const SPECIES = [
  // where: 'open' 먼바다 · 'reef' 암초 근처 · 'any' / depth: 찌 밑 물 깊이(m) 범위 / str: 힘 0~1 / rare: 드묾(클수록 드묾)
  { id: 'mackerel', name: '고등어', where: 'any', depth: [5, 400], size: [25, 45], str: 0.4, rare: 1 },
  { id: 'jack', name: '전갱이', where: 'any', depth: [5, 200], size: [20, 40], str: 0.38, rare: 1 },
  { id: 'scorpion', name: '쏨뱅이', where: 'reef', depth: [2, 40], size: [18, 32], str: 0.45, rare: 1.2 },
  { id: 'grouper', name: '능성어', where: 'reef', depth: [5, 60], size: [40, 90], str: 0.75, rare: 2.2 },
  { id: 'barracuda', name: '꼬치고기', where: 'reef', depth: [8, 120], size: [60, 130], str: 0.7, rare: 2.4 },
  { id: 'mahi', name: '만새기', where: 'open', depth: [40, 9999], size: [60, 120], str: 0.7, rare: 2 },
  { id: 'skipjack', name: '가다랑어', where: 'open', depth: [60, 9999], size: [45, 80], str: 0.72, rare: 2 },
  { id: 'yellowfin', name: '황다랑어', where: 'open', depth: [100, 9999], size: [80, 170], str: 0.92, rare: 5 },
  { id: 'marlin', name: '청새치', where: 'open', depth: [150, 9999], size: [150, 300], str: 1, rare: 9 },
];
export const byId = (id) => SPECIES.find((s) => s.id === id);

// 찌 밑 깊이·자리에 맞는 종류 하나 고르기 (물고기 많은 곳이면 드문 종류가 덜 드묾)
export function pickSpecies(r, depthM, reef, rich) {
  const cands = SPECIES.filter((s) => depthM >= s.depth[0] && depthM <= s.depth[1] && (s.where === 'any' || (s.where === 'reef') === reef));
  const list = cands.length ? cands : [SPECIES[0]];
  const wts = list.map((s) => 1 / Math.pow(s.rare, rich > 1.2 ? 0.6 : 1));
  let x = r() * wts.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) { x -= wts[i]; if (x <= 0) return list[i]; }
  return list[list.length - 1];
}

export function rollFish(r, sp) {
  const t = Math.pow(r(), 1.6); // 작은 게 더 흔함
  const len = sp.size[0] + (sp.size[1] - sp.size[0]) * t;
  return { sp, len: Math.round(len), str: sp.str * (0.75 + 0.5 * t), stamina: 1 };
}

// 입질까지 기다리는 시간(초): 물고기 많은 곳일수록 짧음
export function biteWait(r, rich) { return (5 + r() * 12) / rich; }

export const FIGHT = {
  reel: 3.2, // 낚싯대를 끝까지 세웠을 때 끌어오는 속도 (m/s)
  pullLo: 20, pullHi: 75, // 낚싯대 세운 각도 → 당기는 힘 0~1
  snap: 1, snapHold: 0.6, // 줄 팽팽함이 1을 넘은 채 이 시간(초) → 끊김
  slack: 0.07, slackHold: 2.5, // 너무 느슨한 채 이 시간 → 바늘이 빠짐
  maxLine: 130, // 줄 길이 (m). 다 풀리면 끊김
  land: 2.5, // 이만큼 가까이 오면 건짐
};
export const pullOf = (pitch) => Math.min(1, Math.max(0, (pitch - FIGHT.pullLo) / (FIGHT.pullHi - FIGHT.pullLo)));

// 힘겨루기 한 판
export class Fight {
  constructor(r, fish, dist) {
    this.r = r; this.fish = fish; this.d = dist;
    this.mode = 'rest'; this.modeT = 0.8; this.force = 0.2; this.tension = 0; this.over = 0; this.loose = 0;
    this.result = null; // 'landed' · 'snap' · 'escape' · 'spool'
  }
  step(dt, pitch) {
    if (this.result) return;
    const f = this.fish, P = pullOf(pitch);
    this.modeT -= dt;
    if (this.modeT <= 0) { // 쉬기 ↔ 차고 나가기
      const run = this.mode === 'rest' && this.r() < 0.35 + 0.5 * f.stamina;
      this.mode = run ? 'run' : 'rest';
      this.modeT = run ? 0.8 + this.r() * 1.8 * f.stamina + f.str : 1 + this.r() * 2;
    }
    const target = this.mode === 'run' ? f.str * (0.55 + 0.45 * f.stamina) : 0.12 + 0.15 * f.str;
    this.force += (target - this.force) * Math.min(1, dt * 4);
    const F = this.force;
    this.tension = 0.55 * P + 0.6 * F * (0.3 + 0.7 * P);
    // 거리: 물고기가 차고 나가면 줄이 풀리고, 세게 들수록 끌려옴
    const out = this.mode === 'run' ? (1.5 + 3 * f.str) * (1 - 0.6 * P) : 0;
    this.d += (out - FIGHT.reel * P * (1 - 0.8 * F)) * dt;
    f.stamina = Math.max(0, f.stamina - dt * this.tension * 0.035 / (0.4 + f.str));
    this.over = this.tension > FIGHT.snap ? this.over + dt : Math.max(0, this.over - dt * 2);
    this.loose = this.tension < FIGHT.slack ? this.loose + dt : 0;
    if (this.over > FIGHT.snapHold) this.result = 'snap';
    else if (this.d > FIGHT.maxLine) this.result = 'spool';
    else if (this.loose > FIGHT.slackHold) this.result = 'escape';
    else if (this.d < FIGHT.land) this.result = 'landed';
  }
}
