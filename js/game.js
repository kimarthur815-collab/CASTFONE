// 낚시 한 판의 흐름 (그림 없이 숫자만 — 시험하기 쉽게)
//   ready(찌가 낚싯대 끝) → fly(날아감) → wait(물에 뜸, 입질 기다림) → bite(물었다! 챔질할 시간) → fight(힘겨루기) → landed/snap/escape … → ready
import { height, depth, richness, nearReef, wave } from './world.js';
import { pickSpecies, rollFish, biteWait, Fight, FIGHT } from './fish.js';

export const GAME = {
  vMin: 6, vMax: 30, // 던지는 힘 0 → 1 일 때 찌가 나가는 속도 (m/s)
  drag: 0.008, // 공기 저항
  g: 9.8,
  biteWindow: 1.1, // 찌가 쑥 들어간 뒤 챔질할 수 있는 시간 (초)
  retrievePitch: 70, // 물고기 없을 때 이 각도 넘게 세우면 줄을 감아 찌를 거둠
  retrieveSpeed: 6, // (m/s, 끝까지 세웠을 때)
  msgTime: 2.4, // 끊김·놓침 같은 알림을 띄우는 시간
};

export class Game {
  constructor(world, r, tip) {
    this.w = world; this.r = r;
    this.tip = tip || [0.6, 2.6, -1.4]; // 찌가 매달린 낚싯대 끝 (보트 기준 대략)
    this.state = 'ready'; this.t = 0; this.stT = 0;
    this.bob = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, sink: 0 };
    this.fight = null; this.catch = null; this.msg = ''; this.events = [];
    this.biteT = 0; this.nibbles = []; this.pitch = 30; this.yaw = 0;
  }
  emit(type, data = {}) { this.events.push({ type, ...data }); }
  set(st, msg = '') { this.state = st; this.stT = 0; this.msg = msg; this.emit('state', { state: st, msg }); }
  dist() { return Math.hypot(this.bob.x, this.bob.z); }

  cast(c) {
    if (this.state !== 'ready') return false;
    const v = GAME.vMin + (GAME.vMax - GAME.vMin) * c.power, a = (c.angle * Math.PI) / 180, yw = (c.yaw * Math.PI) / 180;
    const [x, y, z] = this.tip;
    Object.assign(this.bob, { x, y, z, vx: Math.sin(yw) * Math.cos(a) * v, vy: Math.sin(a) * v, vz: -Math.cos(yw) * Math.cos(a) * v, sink: 0 });
    this.castInfo = c;
    this.set('fly');
    return true;
  }
  jerk() {
    if (this.state === 'bite') {
      const b = this.bob, dep = depth(this.w, b.x, b.z), sp = pickSpecies(this.r, dep, nearReef(this.w, b.x, b.z), richness(this.w, b.x, b.z));
      this.fight = new Fight(this.r, rollFish(this.r, sp), this.dist());
      this.set('fight', '걸렸다!');
      this.emit('hooked', { species: sp.id });
    } else if (this.state === 'wait' && this.nibbleT > 0) { // 톡톡 건드릴 때 채면 물고기가 도망감
      this.newBite(1.5); this.emit('scared'); this.msg = '너무 일찍 챘어요';
    }
  }
  newBite(mult = 1) {
    const b = this.bob, rich = richness(this.w, b.x, b.z);
    this.biteT = biteWait(this.r, rich) * mult;
    const n = 1 + Math.floor(this.r() * 3);
    this.nibbles = Array.from({ length: n }, () => this.biteT * (0.25 + this.r() * 0.7)).sort((a, b2) => a - b2);
  }

  step(dt, pitch, yaw) {
    this.t += dt; this.stT += dt; this.pitch = pitch; this.yaw = yaw;
    const b = this.bob;
    if (this.state === 'ready') {
      const [x, y, z] = this.tip; Object.assign(b, { x, y, z });
    } else if (this.state === 'fly') {
      const sp = Math.hypot(b.vx, b.vy, b.vz), k = GAME.drag * sp;
      b.vx -= b.vx * k * dt; b.vz -= b.vz * k * dt; b.vy -= (GAME.g + b.vy * k) * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const ground = height(this.w, b.x, b.z), water = wave(b.x, b.z, this.t);
      if (ground > water && b.y <= ground) { this.set('reel', '땅에 떨어졌어요'); this.emit('land'); }
      else if (b.y <= water) {
        if (this.dist() < 3) { this.set('ready', '너무 가까이 떨어졌어요'); return; }
        b.y = water; this.set('wait'); this.newBite(); this.emit('splash', { dist: this.dist(), depth: depth(this.w, b.x, b.z) });
      }
    } else if (this.state === 'wait') {
      b.y = wave(b.x, b.z, this.t) - b.sink;
      b.sink *= Math.exp(-dt * 6);
      this.nibbleT = Math.max(0, (this.nibbleT || 0) - dt);
      if (pitch > GAME.retrievePitch) { this.retrieve(dt, pitch); return; }
      this.biteT -= dt;
      while (this.nibbles.length && this.biteT <= this.nibbles[this.nibbles.length - 1]) { // 톡톡 (찌가 살짝 잠김)
        this.nibbles.pop(); b.sink = 0.12; this.nibbleT = 0.45; this.emit('nibble');
      }
      if (this.biteT <= 0) { b.sink = 0.6; this.set('bite', '물었다! 채요!'); this.emit('bite'); }
    } else if (this.state === 'bite') {
      b.y = wave(b.x, b.z, this.t) - 0.6;
      if (this.stT > GAME.biteWindow) { this.set('wait', '놓쳤어요'); this.newBite(1.3); this.emit('missed'); }
    } else if (this.state === 'fight') {
      const f = this.fight;
      f.step(dt, pitch);
      // 찌(=물고기) 자리: 보트 쪽으로 오거나 멀어짐 + 좌우로 조금씩
      const d0 = this.dist() || 1, wob = Math.sin(this.t * 0.7) * 0.25 * (f.mode === 'run' ? 1 : 0.3) * dt;
      const nx = b.x / d0, nz = b.z / d0, ang = Math.atan2(nx, nz) + wob;
      b.x = Math.sin(ang) * f.d; b.z = Math.cos(ang) * f.d;
      b.y = wave(b.x, b.z, this.t) - 0.4;
      if (f.result === 'landed') {
        this.catch = { id: f.fish.sp.id, name: f.fish.sp.name, len: f.fish.len };
        this.set('landed', `${f.fish.sp.name} ${f.fish.len}cm!`); this.emit('caught', this.catch);
      } else if (f.result) {
        const why = { snap: '줄이 끊어졌어요', spool: '줄이 다 풀려서 끊어졌어요', escape: '줄이 느슨해서 빠졌어요' }[f.result];
        this.set('lost', why); this.emit('lost', { why: f.result });
      }
    } else if (this.state === 'reel') { // 땅에 떨어진 찌를 자동으로 감아 옴
      const d = this.dist(), nd = Math.max(0, d - 25 * dt), s = d ? nd / d : 0;
      b.x *= s; b.z *= s; b.y = Math.max(b.y, 1);
      if (nd < 2) this.set('ready');
    } else if (this.state === 'landed' || this.state === 'lost') {
      if (this.stT > GAME.msgTime) { this.fight = null; this.set('ready'); }
    }
  }
  retrieve(dt, pitch) {
    const b = this.bob, d = this.dist(), sp = GAME.retrieveSpeed * Math.min(1, (pitch - GAME.retrievePitch) / 25 + 0.3);
    const nd = d - sp * dt, s = d ? Math.max(0, nd) / d : 0;
    b.x *= s; b.z *= s;
    if (nd < FIGHT.land) this.set('ready');
  }
  take() { const e = this.events; this.events = []; return e; }
}
