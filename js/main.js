// 게임 화면 (컴퓨터): 바다를 만들고, QR로 폰을 받고, 낚시 한 판을 돌림
import qrcode from '../vendor/qrcode.js';
import { displayNet } from './net.js';
import { makeWorld, worldOk, newSeed, rng, depth, height, inSpot } from './world.js';
import { Game } from './game.js';
import { createScene } from './scene.js';
import { SPECIES } from './fish.js';
import { VERSION } from './version.js';

const $ = (id) => document.getElementById(id);
$('ver').textContent = `v${VERSION}`;

// ---------- 바다 ----------
const q = new URLSearchParams(location.search);
let seed = +q.get('seed') || newSeed(), world = makeWorld(seed);
for (let i = 0; i < 30 && !q.get('seed') && !worldOk(world); i++) world = makeWorld(seed = newSeed());
$('seed').textContent = `바다 #${seed}`;
const game = new Game(world, rng(seed * 31 + 7));

// ---------- 도감 ----------
const BOOK_KEY = 'castfone-book';
const book = (() => { try { return JSON.parse(localStorage.getItem(BOOK_KEY)) || {}; } catch (e) { return {}; } })();
function addToBook(c) {
  const e = book[c.id] || { n: 0, best: 0 };
  const first = !e.n; e.n++; e.best = Math.max(e.best, c.len); book[c.id] = e;
  try { localStorage.setItem(BOOK_KEY, JSON.stringify(book)); } catch (err) { /* */ }
  return first;
}
function drawBook() {
  const got = SPECIES.filter((s) => book[s.id]).length;
  $('bookCount').textContent = `${got} / ${SPECIES.length}`;
  $('bookList').innerHTML = SPECIES.map((s) => {
    const e = book[s.id];
    return e ? `<li><b>${s.name}</b><span>${e.n}마리 · 최고 ${e.best}cm</span></li>` : '<li class="no"><b>???</b><span>아직 못 잡음</span></li>';
  }).join('');
}
function toggleBook(on = $('book').hidden) { $('book').hidden = !on; if (on) drawBook(); }
addEventListener('keydown', (e) => { if (e.key === 'b' || e.key === 'B') toggleBook(); });

// ---------- 폰 연결 ----------
const net = displayNet();
let pose = { pitch: 30, yaw: 0 }, phoneOn = false, zeroed = false;
async function openRoom() {
  try {
    await net.open();
    const url = net.phoneUrl(0), qr = qrcode(0, 'M');
    qr.addData(url); qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    $('qrLink').href = url;
    $('qrMsg').textContent = '폰 카메라로 QR을 찍어 주세요';
    net.wait('qr', true);
  } catch (e) { $('qrMsg').textContent = '연결 서버에 닿지 않아요. 새로고침해 주세요'; }
}
net.on('phone', () => { phoneOn = true; net.wait('qr', false); showOverlay(); });
net.on('phone-lost', () => { phoneOn = false; zeroed = false; game.setDrive(false); net.wait('qr', true); showOverlay(); });
net.on('input', (slot, s) => { pose = { pitch: s.pitch, yaw: s.yaw }; game.setDrive(s.drive && s.zeroed, s.steer); if (s.zeroed !== zeroed) { zeroed = s.zeroed; showOverlay(); } });
function onPhoneEvent(slot, ev) {
  if (ev.k === 'cast') { if (game.cast(ev)) $('power').textContent = `힘 ${Math.round(ev.power * 100)}% · ${Math.round(ev.angle)}°`; }
  else if (ev.k === 'jerk') game.jerk();
  else if (ev.k === 'book') toggleBook();
}
net.on('event', onPhoneEvent);
function showOverlay() {
  $('connect').hidden = phoneOn && zeroed;
  $('qrBox').hidden = phoneOn;
  $('zeroBox').hidden = !phoneOn || zeroed;
}
if (!q.has('dev')) openRoom(); // (v0.002) 3D보다 먼저 — 3D가 늦거나 안 돼도 QR은 뜨게
const vib = (p) => net.send(0, { t: 'vib', p });
let view = null;
try { view = await createScene($('c'), world); } catch (e) { $('qrMsg').textContent = `3D 화면을 못 띄웠어요 (${e.message || e})`; console.error(e); }

// ---------- 한 판 ----------
let last = performance.now(), sendT = 0, t = 0, msgT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  if (!(window.CF && window.CF.paused)) game.step(dt, pose.pitch, pose.yaw); // (?dev) 장면을 찍을 때 잠깐 멈춤
  for (const e of game.take()) onEvent(e);
  view.update(dt, t, game, pose);
  hud(dt);
  sendT += dt;
  if (phoneOn && sendT > 0.1) {
    sendT = 0; const f = game.state === 'fight' ? game.fight : null;
    net.send(0, { t: 'st', s: game.state, m: game.msg, ten: f ? +f.tension.toFixed(2) : 0, mv: f ? f.mode : '', fo: f ? +f.force.toFixed(2) : 0, v: +game.boat.v.toFixed(1) });
  }
  requestAnimationFrame(frame);
}
function onEvent(e) {
  if (e.type === 'state') { if (e.msg) { $('msg').textContent = e.msg; msgT = 2.5; } }
  else if (e.type === 'splash') view.splash(game.bob.x, game.bob.z, 0.5 + (game.castInfo ? game.castInfo.power * 0.5 : 0));
  else if (e.type === 'nibble') { vib(25); view.nibble(game.bob.x, game.bob.z); }
  else if (e.type === 'move') { // 물고기 버릇마다 손맛(진동)이 다름
    const k = 0.6 + 0.6 * e.str;
    const P = { run: [140, 40, 160, 40, 180], dive: [500], shake: [25, 25, 25, 25, 25, 25, 25, 25, 25], jump: [60, 260, 300] }[e.move];
    if (P) vib(P.map((x, i) => (i % 2 ? x : Math.round(x * k))));
    if (e.move === 'jump') { $('msg').textContent = '뛴다! 낚싯대를 내려요'; msgT = 1.6; }
    else if (e.move === 'dive') { $('msg').textContent = '바닥으로 파고들어요'; msgT = 1.4; }
  }
  else if (e.type === 'bump') vib([90, 60, 90]);
  else if (e.type === 'scared') { $('msg').textContent = '너무 일찍 챘어요'; msgT = 2; }
  else if (e.type === 'bite') vib([180, 60, 180]);
  else if (e.type === 'hooked') { vib(80); view.hook(e.species, game.fight.fish.len); }
  else if (e.type === 'lost') vib([300]);
  else if (e.type === 'caught') {
    const first = addToBook(e); view.showFish(e.id, e.len); vib([60, 40, 60, 40, 120]);
    if (first) { $('msg').textContent = `새 물고기! ${e.name} ${e.len}cm`; msgT = 3; }
    if (!$('book').hidden) drawBook();
  }
}

// ---------- 화면 글씨 ----------
const STATE_HELP = {
  ready: '낚싯대를 뒤로 젖혔다가 앞으로 휘두르고, 날리고 싶은 각도에서 멈추세요',
  fly: '', wait: '찌를 보세요. 다시 던지려면 낚싯대를 높이 세워 감으세요', bite: '지금 폰을 위로 확 채세요!',
  fight: '낚싯대를 세우면 끌려와요. 게이지가 빨가면 내려 주세요', reel: '', landed: '', lost: '',
};
const DRIVE_HELP = '폰을 핸들처럼 좌우로 기울여 방향을 바꿔요. 버튼을 떼면 서서히 멈춰요';
function hud(dt) {
  msgT -= dt; $('msg').style.opacity = msgT > 0 ? 1 : 0;
  const B = game.boat, driving = game.drive.on || B.v > 0.3;
  $('help').textContent = game.drive.on && game.state === 'ready' ? DRIVE_HELP : STATE_HELP[game.state] || '';
  const b = game.bob, out = game.state !== 'ready';
  $('info').textContent = out ? `거리 ${game.dist().toFixed(0)}m · 깊이 ${depth(world, b.x, b.z).toFixed(0)}m${inSpot(world, b.x, b.z) ? ' · 물고기 많은 곳' : ''}`
    : driving ? `배 ${(B.v * 1.944).toFixed(0)}노트 · 밑 깊이 ${depth(world, B.x, B.z).toFixed(0)}m${inSpot(world, B.x, B.z) ? ' · 물고기 많은 곳' : ''}` : '';
  const f = game.state === 'fight' ? game.fight : null;
  $('gauge').hidden = !f;
  if (f) {
    const v = Math.min(1.2, f.tension) / 1.2;
    $('gaugeFill').style.height = `${v * 100}%`;
    $('gaugeFill').style.background = f.tension > 1 ? '#e5484d' : f.tension > 0.8 ? '#f5a524' : f.tension < 0.08 ? '#8b9bb0' : '#46a758';
    $('fishDist').textContent = `${f.d.toFixed(0)}m`;
  }
  // 찌 표시 (멀면 잘 안 보여서)
  const m = $('mark');
  if (out && game.state !== 'reel') {
    const p = view.project(b.x, b.y + 0.6, b.z);
    m.hidden = !p.front; m.style.left = `${p.x * 100}%`; m.style.top = `${p.y * 100}%`;
  } else m.hidden = true;
  drawMapDots();
}

// ---------- 작은 지도 (배 주변 400m, 위가 북쪽=처음 앞) ----------
const MAP_R = 400, mapBase = document.createElement('canvas'), mapC = { x: 0, z: 0 };
function drawMap(cx = 0, cz = 0) {
  const S = 160; mapBase.width = mapBase.height = S; mapC.x = cx; mapC.z = cz;
  const g = mapBase.getContext('2d'), img = g.createImageData(S, S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = cx + (i / S - 0.5) * 2 * MAP_R, z = cz + (j / S - 0.5) * 2 * MAP_R, h = height(world, x, z), k = (j * S + i) * 4;
    const c = h > 0 ? [127, 138, 118] : h > -8 ? [196, 185, 143] : h > -40 ? [70, 120, 140] : [34, 70, 92];
    img.data.set([...c, 255], k);
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = 'rgba(255,255,255,0.18)';
  for (const s of world.spots) { const p = toMap(s.x, s.z); g.beginPath(); g.arc(p[0], p[1], Math.max(2, s.r / MAP_R * 80), 0, 7); g.fill(); }
}
function toMap(x, z) { return [((x - mapC.x) / MAP_R / 2 + 0.5) * 160, ((z - mapC.z) / MAP_R / 2 + 0.5) * 160]; }
function drawMapDots() {
  const B = game.boat;
  if (Math.hypot(B.x - mapC.x, B.z - mapC.z) > 60) drawMap(B.x, B.z); // 배가 움직이면 지도도 따라감
  const g = $('map').getContext('2d');
  g.drawImage(mapBase, 0, 0);
  const p = toMap(B.x, B.z), h = (B.head * Math.PI) / 180;
  g.save(); g.translate(p[0], p[1]); g.rotate(h); g.fillStyle = '#fff';
  g.beginPath(); g.moveTo(0, -6); g.lineTo(4, 4); g.lineTo(-4, 4); g.closePath(); g.fill(); g.restore();
  if (game.state !== 'ready') { const q = toMap(game.bob.x, game.bob.z); g.fillStyle = '#ff5a1f'; g.beginPath(); g.arc(q[0], q[1], 2.5, 0, 7); g.fill(); }
}

// 화면 확인용 (?dev): 폰 없이 자동 시험에서 낚싯대 각도·던지기·배 몰기를 넣어 볼 수 있게. 연결 화면도 숨김
if (q.has('dev')) {
  window.CF = { game, view, setPose: (p) => { pose = { ...pose, ...p }; }, event: (ev) => onPhoneEvent(0, ev), drive: (on, steer) => game.setDrive(on, steer) };
  $('connect').hidden = true;
}
drawMap(); // (v0.002) 지도 그리기는 지도 변수들이 생긴 뒤에 — 전에는 여기서 멈춰서 QR이 안 떴음
if (view) requestAnimationFrame(frame);
