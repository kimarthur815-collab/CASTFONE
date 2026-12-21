// 폰 = 낚싯대: 세운 각도·좌우 방향을 계속 보내고, 던지기·챔질은 폰에서 알아채서 바로 보냄
import { PhoneNet, packState, makeEventSender } from './net.js';
import { rodPose, SwingDetector } from './rod.js';
import { VERSION } from './version.js';

const $ = (id) => document.getElementById(id);
$('ver').textContent = `v${VERSION}`;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const [hostId, , netKey] = decodeURIComponent(location.hash.slice(1)).split('.');
const phoneId = (() => { try { let v = localStorage.getItem('castfone.phone'); if (!v) { v = Math.random().toString(36).slice(2, 10); localStorage.setItem('castfone.phone', v); } return v; } catch (e) { return Math.random().toString(36).slice(2, 10); } })();

const S = { pitch: 30, yaw: 0, zeroed: false, sensor: false };
let alpha0 = null, raw = null, net = null, seq = 0, wakeLock = null, tension = 0, gState = 'ready';
const sendEvent = makeEventSender((m) => { if (net && net.open) net.send(m); });
const det = new SwingDetector(
  (c) => { if (S.zeroed) { sendEvent({ k: 'cast', ...c }); flash(`던짐! 힘 ${Math.round(c.power * 100)}%`); } },
  (rate) => { if (S.zeroed) sendEvent({ k: 'jerk', rate: Math.round(rate) }); },
);

function onOrient(e) {
  if (e.alpha == null || e.beta == null) return;
  raw = { a: e.alpha, b: e.beta };
  S.sensor = true;
  if (alpha0 === null) return;
  const p = rodPose(e.alpha, e.beta, alpha0);
  S.pitch = p.pitch; S.yaw = p.yaw;
  det.step((e.timeStamp || performance.now()) / 1000, p.pitch, p.yaw);
  send();
  $('angle').textContent = `${Math.round(p.pitch)}°`;
  $('rodLine').style.transform = `rotate(${90 - p.pitch}deg)`;
}
function send() { if (net && net.open) net.send(packState(++seq, S)); }
setInterval(send, 50);

async function askPermission() {
  const asks = [];
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) asks.push(DeviceOrientationEvent.requestPermission());
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) asks.push(DeviceMotionEvent.requestPermission());
  const res = await Promise.all(asks.map((p) => p.catch(() => 'denied')));
  return res.every((r) => r === 'granted');
}
async function keepAwake() { try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && net) keepAwake(); });

if (!hostId) { $('go').disabled = true; $('startHint').textContent = '컴퓨터 게임 화면에 뜬 QR을 폰 카메라로 찍어서 들어와 주세요'; }
else if (IOS) $('startHint').textContent = '모션 센서 권한을 물어보면 허용해 주세요';

$('go').onclick = async () => {
  if (!hostId) return;
  const ok = await askPermission();
  window.addEventListener('deviceorientation', onOrient);
  if (!ok && IOS) $('zeroHint').textContent = '모션 센서 권한이 없어요. 페이지를 새로고침하고 허용해 주세요';
  keepAwake();
  $('start').hidden = true; $('main').hidden = false;
  net = new PhoneNet(hostId, 0, phoneId, netKey);
  net.on('status', (t) => { $('status').textContent = t; });
  net.on('open', (relayed) => { $('status').textContent = relayed ? '연결됨 (다른 길로 — 조금 늦을 수 있어요)' : '연결됨'; send(); });
  net.on('close', () => { $('status').textContent = '연결이 끊겼어요. 다시 연결하는 중이에요'; });
  net.on('msg', (d) => {
    if (d.t === 'vib' && navigator.vibrate) navigator.vibrate(d.p);
    else if (d.t === 'st') { gState = d.s; tension = d.ten || 0; drawGame(d); }
  });
  net.start();
  setTimeout(() => { if (!S.sensor) $('zeroHint').textContent = '센서 값이 안 와요. 이 폰 브라우저가 모션 센서를 막았는지 확인해 주세요'; }, 2500);
};

$('zero').onclick = () => {
  if (!raw) { $('zeroHint').textContent = '센서 값이 아직 안 왔어요. 폰을 조금 움직여 보세요'; return; }
  alpha0 = raw.a; S.zeroed = true; send();
  $('zero').textContent = '가운데 다시 맞추기';
  $('zeroHint').textContent = '';
  if (navigator.vibrate) navigator.vibrate(40);
};
$('bookBtn').onclick = () => sendEvent({ k: 'book' });

const STATE = { ready: '던질 준비', fly: '날아가는 중', wait: '입질 기다리는 중', bite: '물었다! 위로 채요!', fight: '힘겨루기', landed: '잡았다!', lost: '놓쳤어요', reel: '감는 중' };
function drawGame(d) {
  $('state').textContent = d.m && (d.s === 'landed' || d.s === 'lost') ? d.m : STATE[d.s] || '';
  $('state').classList.toggle('hot', d.s === 'bite');
  $('ten').hidden = d.s !== 'fight';
  $('tenFill').style.width = `${Math.min(1, tension / 1.2) * 100}%`;
  $('tenFill').style.background = tension > 1 ? '#e5484d' : tension > 0.8 ? '#f5a524' : '#46a758';
}
// 힘겨루기 중 줄이 팽팽하면 진동이 점점 세짐 (안드로이드만 — 아이폰 브라우저는 진동을 못 씀)
setInterval(() => { if (gState === 'fight' && tension > 0.75 && navigator.vibrate) navigator.vibrate(Math.round(30 + (tension - 0.75) * 300)); }, 300);
let flashT = 0;
function flash(t) { $('flash').textContent = t; clearTimeout(flashT); flashT = setTimeout(() => { $('flash').textContent = ''; }, 1500); }
