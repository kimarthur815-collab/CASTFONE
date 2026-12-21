// node tests/logic.test.mjs — 그림 없이 바다 만들기 · 낚싯대 각도 · 던지기 알아채기 · 힘겨루기 · 한 판 흐름을 확인
import assert from 'node:assert/strict';
import { makeWorld, worldOk, height, depth, richness, rng, WORLD } from '../js/world.js';
import { rodPose, SwingDetector } from '../js/rod.js';
import { SPECIES, rollFish, Fight, pullOf } from '../js/fish.js';
import { Game } from '../js/game.js';

let n = 0; const ok = (name) => { n++; console.log('ok', name); };

// 1. 바다: 씨앗마다 다르고, 같은 씨앗이면 같고, 보트 자리는 늘 안전
{
  let bad = 0, near = 0;
  const sig = new Set();
  for (let s = 1; s <= 300; s++) {
    const w = makeWorld(s);
    if (!worldOk(w)) bad++;
    const sp = w.spots[0], d = Math.hypot(sp.x, sp.z);
    if (d >= WORLD.spotNear[0] - 1 && d <= WORLD.spotNear[1] + 1 && depth(w, sp.x, sp.z) > 3) near++;
    sig.add(`${w.islands.length}:${Math.round(w.islands[0].x)}:${Math.round(height(w, 200, 300))}`);
  }
  assert.ok(bad <= 3, `보트 자리가 안 좋은 바다 ${bad}/300`);
  assert.ok(near >= 295, `가까운 물고기 자리 ${near}/300`);
  assert.ok(sig.size > 290, '씨앗마다 다른 바다');
  assert.equal(height(makeWorld(77), 123, -45), height(makeWorld(77), 123, -45));
  const w = makeWorld(42); let land = 0, shallow = 0;
  for (let x = -1500; x <= 1500; x += 25) for (let z = -1500; z <= 1500; z += 25) { const h = height(w, x, z); if (h > 0) land++; else if (h > -8) shallow++; }
  assert.ok(land > 10 && shallow > 10, `섬과 얕은 암초가 있음 (땅 ${land}, 얕은 곳 ${shallow})`);
  assert.ok(richness(w, w.spots[0].x, w.spots[0].z) > 1.5);
  ok('바다 만들기');
}

// 2. 낚싯대 각도: α0=0(북쪽이 앞)
{
  const near = (a, b, e = 0.6) => assert.ok(Math.abs(a - b) < e, `${a} ≈ ${b}`);
  near(rodPose(0, 0, 0).pitch, 0); near(rodPose(0, 45, 0).pitch, 45); near(rodPose(0, 90, 0).pitch, 90);
  near(rodPose(0, 130, 0).pitch, 130); // 어깨 뒤로
  near(rodPose(0, -20, 0).pitch, -20);
  near(rodPose(-30, 30, 0).yaw, 30); // 오른쪽으로 30°
  near(rodPose(30, 30, 0).yaw, -30);
  near(rodPose(100, 30, 100).yaw, 0); // 앞 방향을 맞춘 뒤
  ok('낚싯대 각도');
}

// 3. 던지기: 뒤로 젖혔다 앞으로 휘두르고 45°쯤에서 멈춤
function swing(det, { from = 110, to = 45, speed = 700, yaw = 5, hold = 0.3 } = {}) {
  let t = 0; const dt = 1 / 60;
  for (let i = 0; i < 30; i++) det.step(t += dt, 30 + (from - 30) * i / 30, yaw); // 천천히 뒤로
  for (let i = 0; i < 10; i++) det.step(t += dt, from, yaw);
  let p = from;
  while (p > to) { p = Math.max(to, p - speed * dt); det.step(t += dt, p, yaw); }
  for (let i = 0; i < hold * 60; i++) det.step(t += dt, to, yaw);
}
{
  const casts = []; let jerks = 0;
  const det = new SwingDetector((c) => casts.push(c), () => jerks++);
  swing(det); assert.equal(casts.length, 1); const c = casts[0];
  assert.ok(Math.abs(c.angle - 45) < 12, `날아가는 각도 ${c.angle}`); assert.ok(c.power > 0.4 && c.power < 0.75, `힘 ${c.power}`); assert.equal(c.yaw, 5);
  swing(det, { speed: 1300 }); assert.ok(casts[1].power > 0.95, '세게 휘두르면 힘 최대');
  swing(det, { speed: 150 }); assert.equal(casts.length, 2, '천천히 내리면 안 던짐');
  // 챔질: 빠르게 위로
  let t = 100; for (let i = 0; i < 12; i++) det.step(t += 1 / 60, 30 + i * 6, 0);
  assert.ok(jerks >= 1, '챔질');
  ok('던지기 · 챔질 알아채기');
}

// 4. 힘겨루기: 늘 끝까지 들면 큰 물고기는 끊기고, 늘 내리면 빠지고, 물고기가 차고 나갈 때 내려 주면 건짐
function fightWith(policy, sp, seed = 1) {
  const r = rng(seed), f = new Fight(r, rollFish(r, sp), 50);
  for (let t = 0; t < 400 && !f.result; t += 1 / 30) f.step(1 / 30, policy(f));
  return f.result;
}
{
  const marlin = SPECIES.find((s) => s.id === 'marlin'), mack = SPECIES.find((s) => s.id === 'mackerel');
  let snaps = 0, escapes = 0, smart = 0, smartBig = 0;
  for (let s = 1; s <= 40; s++) {
    if (fightWith(() => 90, marlin, s) === 'snap') snaps++;
    if (fightWith(() => 0, mack, s) === 'escape') escapes++;
    const wise = (f) => (f.tension > 0.85 ? 25 : f.tension > 0.7 ? 50 : 80); // 게이지 보며 조절
    if (fightWith(wise, mack, s) === 'landed') smart++;
    if (fightWith(wise, marlin, s) === 'landed') smartBig++;
  }
  assert.ok(snaps >= 35, `무작정 들면 청새치 줄 끊김 ${snaps}/40`);
  assert.ok(escapes >= 38, `줄을 안 당기면 빠짐 ${escapes}/40`);
  assert.ok(smart >= 38, `게이지 보며 하면 고등어 건짐 ${smart}/40`);
  assert.ok(smartBig >= 20, `게이지 보며 하면 청새치도 건질 수 있음 ${smartBig}/40`);
  assert.equal(pullOf(10), 0); assert.equal(pullOf(90), 1);
  ok('힘겨루기');
}

// 5. 한 판: 던지기 → 물에 뜸 → 입질 → 챔질 → 힘겨루기 → 건짐
{
  let landedRuns = 0, totalDist = 0;
  for (let s = 1; s <= 30; s++) {
    const w = makeWorld(s), g = new Game(w, rng(s * 7));
    const sp = w.spots[0], yaw = Math.atan2(sp.x, -sp.z) * 180 / Math.PI;
    assert.ok(g.cast({ power: 0.55, angle: 40, yaw }));
    let pitch = 35, caught = null, splashed = 0;
    for (let t = 0; t < 240 && !caught; t += 1 / 60) {
      if (g.state === 'bite') g.jerk();
      if (g.state === 'fight') pitch = g.fight.tension > 0.85 ? 25 : g.fight.tension > 0.7 ? 50 : 80; else pitch = 35;
      g.step(1 / 60, pitch, yaw);
      for (const e of g.take()) { if (e.type === 'caught') caught = e; if (e.type === 'splash') { splashed++; totalDist += e.dist; } }
      if (g.state === 'ready' && !caught) break;
    }
    assert.equal(splashed, 1);
    if (caught) landedRuns++;
  }
  assert.ok(landedRuns >= 27, `한 판 끝까지 ${landedRuns}/30`);
  const avg = totalDist / 30; assert.ok(avg > 25 && avg < 60, `힘 0.55로 던지면 ${avg.toFixed(1)}m`);
  // 최대 힘 45°면 꽤 멀리
  const g = new Game(makeWorld(5), rng(1)); g.cast({ power: 1, angle: 45, yaw: 0 });
  let d = 0; for (let i = 0; i < 600 && g.state === 'fly'; i++) g.step(1 / 60, 45, 0); for (const e of g.take()) if (e.type === 'splash') d = e.dist;
  assert.ok(d > 50 && d < 90, `최대 힘 ${d.toFixed(1)}m`);
  // 물고기 없을 때 세우면 감아 옴
  const g2 = new Game(makeWorld(9), rng(2)); g2.cast({ power: 0.5, angle: 40, yaw: 0 });
  for (let i = 0; i < 600 && g2.state !== 'wait'; i++) g2.step(1 / 60, 40, 0);
  for (let i = 0; i < 1200 && g2.state === 'wait'; i++) g2.step(1 / 60, 95, 0);
  assert.equal(g2.state, 'ready', '감아서 거둠');
  ok('한 판 흐름');
}
// 7. 배 몰기: 앞으로 가고, 핸들대로 돌고, 얕은 곳에서 멈추고, 줄이 나가 있으면 먼저 감음
{
  const w = makeWorld(3), g = new Game(w, rng(3));
  g.setDrive(true, 0);
  for (let i = 0; i < 600; i++) g.step(1 / 60, 40, 0);
  assert.ok(g.boat.z < -30 && Math.abs(g.boat.x) < 1, `앞으로 감 ${g.boat.z.toFixed(1)}`);
  g.setDrive(true, 1); const h0 = g.boat.head;
  for (let i = 0; i < 180; i++) g.step(1 / 60, 40, 0);
  assert.ok(g.boat.head - h0 > 40, `오른쪽으로 돎 ${(g.boat.head - h0).toFixed(0)}°`);
  assert.equal(g.cast({ power: 0.5, angle: 40, yaw: 0 }), false, '달리는 중엔 못 던짐');
  g.setDrive(false); for (let i = 0; i < 1200; i++) g.step(1 / 60, 40, 0);
  assert.ok(g.boat.v < 0.05, '버튼을 떼면 서서히 멈춤');
  // 던져서 기다리는 중에 배 몰기 → 줄을 감고 나서 움직임
  assert.ok(g.cast({ power: 0.5, angle: 40, yaw: 0 }));
  for (let i = 0; i < 600 && g.state !== 'wait'; i++) g.step(1 / 60, 40, 0);
  const d0 = g.dist(); assert.ok(d0 > 10);
  g.setDrive(true, 0); g.step(1 / 60, 40, 0); assert.equal(g.state, 'reel');
  for (let i = 0; i < 300 && g.state !== 'ready'; i++) g.step(1 / 60, 40, 0);
  assert.equal(g.state, 'ready', '감고 나면 던질 준비');
  // 섬 쪽으로 곧장 몰면 얕은 곳에서 멈춤 (땅에 안 올라감)
  const isl = w.islands[0], g2 = new Game(w, rng(4));
  g2.boat.head = Math.atan2(isl.x, -isl.z) * 180 / Math.PI; g2.setDrive(true, 0);
  let bumped = false;
  for (let i = 0; i < 60 * 400; i++) { g2.step(1 / 60, 40, 0); for (const e of g2.take()) if (e.type === 'bump') bumped = true; if (bumped) break; }
  assert.ok(bumped, '얕은 곳에서 멈춤');
  assert.ok(height(w, g2.boat.x, g2.boat.z) < -1.5, `멈춘 자리 깊이 ${height(w, g2.boat.x, g2.boat.z).toFixed(1)}`);
  // 배가 움직인 뒤에도 던진 거리는 배에서 잼
  const g3 = new Game(w, rng(5)); g3.boat = { x: 300, z: -200, head: 90, v: 0 }; g3.tip = [300.5, 2.6, -201];
  g3.cast({ power: 0.5, angle: 40, yaw: 0 });
  let sd = 0; for (let i = 0; i < 600 && g3.state === 'fly'; i++) g3.step(1 / 60, 40, 0); for (const e of g3.take()) if (e.type === 'splash') sd = e.dist;
  if (g3.state === 'wait') { assert.ok(sd > 20 && sd < 50, `배에서 ${sd.toFixed(1)}m`); assert.ok(g3.bob.x > 310, '배가 보는 쪽(동쪽)으로 날아감'); }
  console.log('ok 배 몰기');
}
console.log(`\n${n}개 다 통과`);

// 6. 폰 → 화면 묶음
{
  const { packState, unpackState } = await import('../js/net.js');
  const u = unpackState(packState(7, { pitch: 47.26, yaw: -12.34, zeroed: true, sensor: true, drive: true, steer: -0.456 }));
  assert.deepEqual(u, { seq: 7, pitch: 47.3, yaw: -12.3, zeroed: true, sensor: true, drive: true, steer: -0.46 });
  console.log('ok 폰 상태 묶음');
}
