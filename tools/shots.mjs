// 실제 게임 화면 찍기 (WebGL이 되는 크롬 + 폰 입력 흉내). 올리기 전에 이걸로 화면을 보고 확인함
// 준비(한 번, 저장소 밖 폴더에서): npm i @sparticuz/chromium playwright-core   → 그 폴더에 이 파일을 복사해서 실행
// 실행: (저장소에서) http-server -p 8123 -c-1 &   그다음  node shots.mjs 저장할곳/이름   (JUMP=1 이면 뛰는 청새치로 바꿔 찍음)
// 게임 주소 ?dev 로 열면 연결 화면이 숨고 window.CF로 낚싯대 각도·던지기·챔질·배 몰기를 넣을 수 있음
import chromium from '@sparticuz/chromium';
import { chromium as pw } from 'playwright-core';
const OUT = process.argv[2] || '/home/claude/shot/out', URL0 = process.argv[3] || 'http://127.0.0.1:8123/index.html?seed=42&dev';
const only = process.argv[4] || 'all';
const b = await pw.launch({ executablePath: await chromium.executablePath(), headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const logs = []; p.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`)); p.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await p.goto(URL0);
await p.waitForFunction(() => window.CF && window.CF.view, null, { timeout: 120000 });
const st = () => p.evaluate(() => ({ s: CF.game.state, d: CF.game.dist(), t: CF.game.fight?.tension, mode: CF.game.fight?.mode, fd: CF.game.fight?.d, v: CF.game.boat.v }));
const shot = async (n) => { await p.screenshot({ path: `${OUT}-${n}.png` }); console.log('shot', n, JSON.stringify(await st())); };
const wait = (ms) => p.waitForTimeout(ms);
await p.evaluate(() => CF.setPose({ pitch: 30, yaw: 0 }));
await wait(4000); await shot('1-ready');
if (only === 'ready') { console.log(logs.slice(-15).join('\n')); await b.close(); process.exit(0); }
const sp = await p.evaluate(() => { const g = CF.game; return null; });
// 던지기: 물고기 많은 곳 쪽으로
await p.evaluate(() => CF.setPose({ pitch: 40, yaw: -25 }));
await wait(800);
await p.evaluate(() => CF.event({ k: 'cast', power: 0.6, angle: 40, yaw: -25 }));
await wait(500); await shot('2-fly');
await p.waitForFunction(() => CF.game.state !== 'fly', null, { timeout: 60000 });
await p.evaluate(() => CF.setPose({ pitch: 35, yaw: -20 }));
await wait(2500); await shot('3-wait');
// 입질·뛰기 순간은 짧아서, 페이지 안에서 알아채면 게임을 잠깐 멈추고 찍음
await p.evaluate(() => { window.__mark = {}; setInterval(() => { const g = CF.game, f = g.fight;
  if (g.state === 'bite' && !__mark.bite) { __mark.bite = 1; CF.paused = true; }
  if (g.state === 'fight' && f && f.jumpPhase() > 0.42 && !__mark.jump) { __mark.jump = 1; CF.paused = true; }
  if (g.state === 'fight' && f && f.d < 6 && !__mark.close) { __mark.close = 1; CF.paused = true; }
  if (g.state === 'fight' && f) CF.setPose({ pitch: f.tension > 0.85 ? 25 : f.tension > 0.7 ? 50 : 80, yaw: -15 });
}, 20); });
await p.waitForFunction(() => __mark.bite, null, { timeout: 400000 });
await wait(300); await shot('4-bite');
await p.evaluate(() => { CF.event({ k: 'jerk' }); CF.paused = false; });
if (process.env.JUMP) { await wait(400); await p.evaluate(() => { const f = CF.game.fight; f.fish.sp = { ...f.fish.sp, id: 'marlin', name: '청새치', moves: { jump: 4, run: 1 } }; f.fish.len = 210; f.fish.str = 0.6; CF.view.hook('marlin', 210); }); } // 화면 시험용: 뛰는 청새치로
await wait(1500); await shot('5-fight');
for (let i = 0; i < 2000; i++) {
  const m = await p.evaluate(() => ({ ...__mark, paused: CF.paused, s: CF.game.state }));
  if (m.s !== 'fight') break;
  if (m.paused) { await wait(300); await shot(m.close && !m.closeShot ? '7-close' : '6-jump'); await p.evaluate(() => { if (__mark.close) __mark.closeShot = 1; CF.paused = false; }); }
  await wait(150);
}
await p.waitForFunction(() => CF.game.state !== 'fight', null, { timeout: 240000 });
await wait(600); await shot('8-' + (await st()).s);
await p.waitForFunction(() => CF.game.state === 'ready', null, { timeout: 60000 });
// 배 몰기
await p.evaluate(() => { CF.setPose({ pitch: 30, yaw: 0 }); CF.drive(true, 0.35); });
await wait(9000); await shot('9-drive');
await p.evaluate(() => CF.drive(true, -0.6)); await wait(5000); await shot('10-turn');
console.log(logs.filter((l) => !/peer|mqtt|WebSocket|ERR_|net::/i.test(l)).slice(-20).join('\n'));
await b.close();
