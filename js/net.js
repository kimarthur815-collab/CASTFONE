// 연결: STEERFONE의 연결 방식을 그대로 가져옴 — PeerJS(WebRTC 직접 연결). 게임 화면이 방을 열고, 폰은 QR 주소로 접속
// 신호 중계(처음 연결할 때만)는 PeerJS 공개 서버. 직접 안 붙는 망이면 3초 뒤 공개 MQTT 서버로 잠근(AES-GCM) 내용을 전달
// 폰 → 화면: 순서 상관없는 빠른 채널로 낚싯대 상태를 통째로 계속 보냄 (하나 빠져도 다음 것이 덮음)
/* global peerjs */

export const PREFIX = 'castfone-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(n = 5) {
  let s = '';
  const a = crypto.getRandomValues(new Uint32Array(n));
  for (let i = 0; i < n; i++) s += ALPHA[a[i] % ALPHA.length];
  return s;
}

export function displayNet() { return new DisplayNet(); }

// (v0.168) PeerJS에 기본으로 들어 있던 공짜 전달 서버(eu-0·us-0.turn.peerjs.com)는 주소가 사라져서 뺌. 전달 서버가 생기면 TURN에 넣으면 됨:
//   { urls: ['turn:주소:포트'], username, credential }
const TURN = [];
export function peerOptions() {
  const q = new URLSearchParams(location.search).get('peer');
  if (!q) return { debug: 1, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, ...TURN] } };
  const [host, port] = q.split(':');
  return { host, port: +port || 9000, path: '/', secure: false, debug: 1, config: { iceServers: [] } };
}

// 폰 상태 묶음: ['c', 순번, 낚싯대 세운 각도(도), 플래그, 좌우 방향(도)]
//   세운 각도: 0 = 앞으로 수평, 90 = 똑바로 세움, 90 넘으면 어깨 뒤로 젖힘, 음수 = 물 쪽으로 숙임
export const F_ZEROED = 1, F_SENSOR = 2, F_DRIVE = 4;
// steer: 배 핸들 -1(왼쪽) ~ 1(오른쪽)
export function packState(seq, s) {
  const f = (s.zeroed ? F_ZEROED : 0) | (s.sensor ? F_SENSOR : 0) | (s.drive ? F_DRIVE : 0);
  return ['c', seq, Math.round(s.pitch * 10) / 10, f, Math.round(s.yaw * 10) / 10, Math.round((s.steer || 0) * 100) / 100];
}
export function unpackState(d) {
  const f = d[3] | 0;
  return { seq: d[1], pitch: +d[2] || 0, yaw: +d[4] || 0, zeroed: !!(f & F_ZEROED), sensor: !!(f & F_SENSOR), drive: !!(f & F_DRIVE), steer: +d[5] || 0 };
}

// 폰 → 화면 단발 이벤트 (복귀 버튼 등): 빠른 채널이라 혹시 빠질까 봐 3번 보내고, 화면은 id로 한 번만 처리
export function makeEventSender(send) {
  let id = 0;
  return (ev) => {
    const msg = { t: 'ev', id: ++id, ...ev };
    send(msg);
    setTimeout(() => send(msg), 60);
    setTimeout(() => send(msg), 160);
  };
}

class Emitter {
  constructor() { this._h = {}; }
  on(ev, fn) { (this._h[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this._h[ev] || []) fn(...a); }
}

// ---------- 중계 (v0.168) ----------
// 폰과 컴퓨터가 서로 바로 닿지 못하는 망(폰은 LTE·5G, 컴퓨터는 집 인터넷 등)이면 WebRTC는 가운데서 전달해 주는 서버(TURN)가 있어야 하는데,
// PeerJS에 들어 있던 공짜 서버가 2026년 가을에 없어져서 폰이 '연결 중…'에서 영영 멈췄음.
// → 3초 안에 직접 안 붙으면 누구나 쓰는 공개 MQTT 서버(가입·요금 없음)로 같은 내용을 전달. 한쪽 길이 0.25~0.3초라 조금 늦게 반응함 (같은 와이파이면 직접 붙어서 바로 반응).
// 내용은 QR에 든 열쇠로 잠가서(AES-GCM) 그 서버나 남이 못 읽고, 끼어들지도 못함.
const BROKERS = [['wss://broker.emqx.io:8084/mqtt'], ['wss://public.cloud.shiftr.io', 'public', 'public'], ['wss://broker.hivemq.com:8884/mqtt']];
const brokers = () => { const q = new URLSearchParams(location.search).get('relay'); return q ? q.split(',').map((u) => [u]) : BROKERS; };
export const RELAY = { wait: 3000, hello: 700, lost: 6000, state: 40, keep: 60000 }; // ms: 직접 연결을 기다리는 시간 · 부르는 간격 · 조용하면 끊긴 걸로 · 상태 보내는 간격 · 다 쓴 뒤 켜 두는 시간
const te = new TextEncoder(), td = new TextDecoder();

// MQTT 3.1.1에서 쓰는 만큼만 (QoS 0)
const lp = (s) => { const b = te.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
export function mqttPacket(head, body) {
  const len = [];
  let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = head; out.set(len, 1); out.set(body, 1 + len.length);
  return out;
}
export const mqttHello = (id, user, pass) => mqttPacket(0x10, [...lp('MQTT'), 4, 2 | (user ? 0xc0 : 0), 0, 40, ...lp(id), ...(user ? [...lp(user), ...lp(pass)] : [])]);
export const mqttSub = (topic) => mqttPacket(0x82, [0, 1, ...lp(topic), 0]);
export function mqttPub(topic, data) { const t = lp(topic), b = new Uint8Array(t.length + data.length); b.set(t); b.set(data, t.length); return mqttPacket(0x30, b); }
// 받은 조각 → 묶음들 (한 번에 여러 개 오거나 잘려서 올 수 있음)
export function mqttReader() {
  let buf = new Uint8Array(0);
  return (chunk) => {
    const b = new Uint8Array(buf.length + chunk.length), out = [];
    b.set(buf); b.set(chunk, buf.length);
    let i = 0;
    for (;;) {
      let len = 0, k = 1, j = i + 1, ok = false;
      for (; j < b.length && j < i + 5; j++) { len += (b[j] & 127) * k; k *= 128; if (!(b[j] & 128)) { ok = true; j++; break; } }
      if (!ok || j + len > b.length) break;
      const type = b[i] >> 4, body = b.subarray(j, j + len);
      if (type === 3) { const t = (body[0] << 8) | body[1]; out.push({ type, topic: td.decode(body.subarray(2, 2 + t)), data: body.slice(2 + t + (b[i] & 6 ? 2 : 0)) }); } else out.push({ type, code: body[1] });
      i = j + len;
    }
    buf = b.slice(i);
    return out;
  };
}

// 방 열쇠: 방 코드 + QR에 든 글자 → 주제 이름(남이 짐작 못 함)과 잠그는 열쇠
export async function roomSecret(code, key) {
  const h = (s) => crypto.subtle.digest('SHA-256', te.encode(`castfone ${s} ${code} ${key}`));
  const id = [...new Uint8Array(await h('topic'))].slice(0, 10).map((v) => v.toString(16).padStart(2, '0')).join('');
  return { id, key: await crypto.subtle.importKey('raw', await h('lock'), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}
export async function lock(key, msg) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(msg))));
  const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12);
  return out;
}
export async function unlock(key, b) { return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12)))); }

class Mqtt { // 서버 하나와의 연결 (끊기면 다시)
  constructor([url, user, pass], topic, hub) { Object.assign(this, { url, user, pass, topic, hub, ready: false, dead: false, fails: 0 }); this._open(); }
  _open() {
    if (this.dead) return;
    let ws;
    try { ws = new WebSocket(this.url, ['mqtt']); } catch (e) { return; }
    const read = mqttReader(), late = setTimeout(() => { if (!this.ready) ws.close(); }, 10000);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => ws.send(mqttHello(`cf${randomCode(12)}`, this.user, this.pass));
    ws.onmessage = (m) => {
      for (const p of read(new Uint8Array(m.data))) {
        if (p.type === 2) { if (p.code) ws.close(); else ws.send(mqttSub(this.topic)); }
        else if (p.type === 9 && !this.ready) { this.ready = true; this.fails = 0; this.beat = setInterval(() => ws.send(mqttPacket(0xc0, [])), 25000); this.hub.up(this); }
        else if (p.type === 3) this.hub.got(this, p.data);
      }
    };
    ws.onclose = () => {
      clearTimeout(late); clearInterval(this.beat);
      const was = this.ready; this.ready = false;
      if (was) this.hub.down(this);
      if (!this.dead) setTimeout(() => this._open(), Math.min(15000, 1000 * 2 ** this.fails++));
    };
  }
  pub(topic, data) { if (this.ready && this.ws.bufferedAmount < 65536) this.ws.send(mqttPub(topic, data)); }
  stop() { this.dead = true; try { this.ws.close(); } catch (e) { /* */ } }
}

export class Relay extends Emitter { // 방 하나의 중계. me: 받는 이름 (게임 화면 'd', 폰은 그 폰 번호)
  constructor(code, key, me) {
    super();
    this.me = me; this.links = []; this.dead = false;
    this.out = this.in = roomSecret(code, key).then((s) => { this.s = s; this.all(); });
  }
  all() { if (this.s && !this.dead) for (const b of brokers()) if (!this.links.some((l) => l.url === b[0])) this.links.push(new Mqtt(b, `castfone/${this.s.id}/${this.me}`, this)); }
  only(vias) { this.links = this.links.filter((l) => { const k = vias.has(l); if (!k) l.stop(); return k; }); }
  up(l) { this.emit('up', l); }
  down(l) { this.emit('down', l); }
  // 잠그기·풀기는 차례대로 (뒤바뀌면 옛 메뉴가 나중에 도착함). via가 없으면 열린 서버 모두로
  send(to, kind, body, via = null) {
    this.out = this.out.then(async () => {
      if (this.dead) return;
      const data = await lock(this.s.key, [this.me, kind, body]);
      for (const l of via ? [via] : this.links) l.pub(`castfone/${this.s.id}/${to}`, data);
    }).catch(() => {});
  }
  got(via, data) { this.in = this.in.then(async () => { const m = await unlock(this.s.key, data); if (!this.dead) this.emit('msg', m[0], m[1], m[2], via); }).catch(() => {}); } // (열쇠가 다르면 버림)
  stop() { this.dead = true; this._h = {}; for (const l of this.links) l.stop(); this.links = []; }
}

export class RelayConn extends Emitter { // PeerJS 연결과 같은 모양 (send · close · 'data' · 'close')
  constructor(relay, to, via, metadata = {}) { super(); Object.assign(this, { hub: relay, to, via, metadata, relay: true, open: false, last: performance.now(), sentT: 0, flag: -1, pend: null, timer: 0 }); }
  start() { this.open = true; this.last = performance.now(); this.emit('open'); }
  send(d) {
    if (!this.open) return;
    if (!Array.isArray(d)) { this.hub.send(this.to, 'm', d, this.via); return; } // (v0.184 k: 온라인은 빠른 채널을 's'로)
    // 폰 상태 묶음: 초당 25번까지만, 단추를 누르거나 뗀 순간은 바로
    this.pend = d;
    const left = RELAY.state - (performance.now() - this.sentT);
    if (left <= 0 || d[3] !== this.flag) this._flush(); else if (!this.timer) this.timer = setTimeout(() => this._flush(), left);
  }
  _flush() { clearTimeout(this.timer); this.timer = 0; if (!this.pend || !this.open) return; const d = this.pend; this.pend = null; this.flag = d[3]; this.sentT = performance.now(); this.hub.send(this.to, 'm', d, this.via); }
  got(d, via) { this.via = via; this.last = performance.now(); if (this.open) this.emit('data', d); }
  close(tell = true) { if (!this.open) return; if (tell) this.hub.send(this.to, 'x', 0, this.via); this.open = false; clearTimeout(this.timer); this.emit('close'); }
}

// ---------- 화면 기기 쪽 ----------
export class DisplayNet extends Emitter {
  constructor() {
    super();
    this.peer = null;
    this.code = null;
    this.key = randomCode(12); // (v0.168 중계 열쇠: QR에만 들어 있음)
    this.waits = new Set(); this.until = 0; this.rl = null; this.rc = new Map(); // 중계: 켜 둘 까닭 · 이때까지 켬 · 중계 · 폰 번호 → 연결
    this.phones = new Map(); // slot → link (2인용 대비: slot 0 = 1P, 1 = 2P)
    this.clock = () => performance.now(); // (link.last의 시계 — 쓰는 게임 페이지 것)
  }
  // prefer: 이 방 코드를 먼저 (그래픽을 바꿔 다시 불러왔을 때 핸들 폰이 같은 방으로 다시 붙게)
  //   tries: 그 코드로 몇 번까지 (폰이 기다리고 있으면 오래 — 코드가 바뀌면 QR을 다시 찍어야 함)
  //   key·used: 그 방의 중계 열쇠 · 폰이 붙어 있던 방인지 (v0.168)
  async open(prefer = null, tries = 3, key = null, used = false) {
    const n = prefer ? tries : 0;
    if (prefer && key) this.key = key;
    if (prefer && key && used) { this.code = prefer; this.until = performance.now() + RELAY.keep; this._relayTick(); } // (중계로 붙어 있던 폰이 바로 돌아오게)
    for (let i = 0; i < n + 6; i++) {
      const code = i < n ? prefer : randomCode();
      if (i > 0 && i < n) await new Promise((r) => setTimeout(r, 1200)); // 옛 방이 서버에서 풀릴 때까지
      try {
        await this._openPeer(PREFIX + code);
        this._setCode(code);
        return code;
      } catch (e) {
        if (e && e.type === 'unavailable-id') continue;
        // (v0.168) 연결 서버가 안 열려도 방은 만들고 중계로 폰을 받음. 서버는 뒤에서 계속 열어 봄
        this._setCode(code);
        this._again(code);
        return code;
      }
    }
    throw new Error('방 코드를 만들 수 없어요');
  }
  _setCode(code) { const was = this.code; this.code = code; if (this.rl && was !== code) { this.rl.stop(); this.rl = null; this.rc.clear(); clearInterval(this.rlT); this._relayTick(); } }
  _again(code, ms = 5000) { setTimeout(() => { if (this.peer || this.code !== code) return; this._openPeer(PREFIX + code).catch(() => this._again(code, Math.min(60000, ms * 1.6))); }, ms); }

  // ---------- 중계 (v0.168) ----------
  // QR을 띄워 둔 동안 · 폰을 기다리는 동안 · 직접 붙으려는데 안 열릴 때 · 중계로 붙어 있는 동안만 켬
  wait(why, on) { if (on) this.waits.add(why); else this.waits.delete(why); this._relayTick(); }
  _relayTick() {
    const now = performance.now();
    for (const c of [...this.rc.values()]) if (now - c.last > RELAY.lost) c.close(false); // 조용해진 폰
    const used = new Set([...this.rc.values()].filter((c) => c.open).map((c) => c.via)), wide = this.waits.size > 0 || now < this.until;
    if (!this.code || (!wide && !used.size)) { if (this.rl) { this.rl.stop(); this.rl = null; this.rc.clear(); clearInterval(this.rlT); } return; }
    if (!this.rl) { this._relayOn(); return; }
    if (wide) this.rl.all(); else this.rl.only(used);
  }
  _relayOn() {
    const rl = this.rl = new Relay(this.code, this.key, 'd');
    this.rlT = setInterval(() => this._relayTick(), 1000);
    rl.on('msg', (from, kind, body, via) => {
      let c = this.rc.get(from);
      if (kind === 'h') { // 폰이 부름 { slot, n: 이번 연결 번호 }
        if (!c || !c.open || c.n !== body.n) {
          if (c) c.close(false);
          c = new RelayConn(rl, from, via, { role: 'phone', slot: body.slot, was: body.was, id: from });
          c.n = body.n;
          this.rc.set(from, c);
          rl.send(from, 'H', body.n, via); // (답을 먼저 — 폰이 열린 다음에 메뉴 알림을 받게)
          this._addPhone(c, c.metadata);
          c.start();
        } else rl.send(from, 'H', body.n, via);
      } else if (c && kind === 'm') c.got(body, via);
      else if (c && kind === 'x') c.close(false);
    });
  }

  _openPeer(id) {
    return new Promise((resolve, reject) => {
      const p = new peerjs.Peer(id, peerOptions());
      let opened = false;
      p.on('open', () => { opened = true; this.peer = p; resolve(); });
      p.on('error', (e) => {
        if (!opened) { p.destroy(); reject(e); return; }
        this.emit('error', e);
      });
      p.on('disconnected', () => { setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1000); });
      p.on('connection', (conn) => {
        const m = conn.metadata || {};
        if (m.role === 'phone') this._addPhone(conn, m);
        else conn.close();
      });
    });
  }

  phoneUrl(slot = 0) {
    const q = new URLSearchParams(location.search).get('peer');
    const u = new URL('phone.html', location.href);
    if (q) u.searchParams.set('peer', q);
    const r = new URLSearchParams(location.search).get('relay');
    if (r) u.searchParams.set('relay', r);
    u.hash = `${PREFIX}${this.code}.${slot}.${this.key}`;
    return u.href;
  }

  // (v0.140) 같은 QR(1P)을 두 폰이 찍으면: 1P 자리에 다른 폰이 살아 있으면 새 폰은 2P로
  // (v0.168) 처음 화면의 QR 두 개 중 2P 것을 혼자 찍으면 게임이 1P를 기다리며 멈춰 있었음 → 처음 온 폰은 어느 QR이든 1P (was: 전에 붙어 있던 폰은 제자리)
  _slotFor(m) {
    const a = this.phones.get(0), live = (l) => l && l.open && this.clock() - l.last < 3000;
    if (m.slot === 1) return this.waits.has('qr') && !m.was && !live(a) ? 0 : 1;
    return live(a) && m.id && a.id && a.id !== m.id && !live(this.phones.get(1)) ? 1 : 0;
  }
  // 다시 불러오기 전에 (껍데기가 없을 때): 폰에 알리고 방을 바로 비움 → 같은 코드로 다시 열 수 있음
  bye() { for (const s of this.phones.keys()) this.send(s, { t: 'bye' }); const p = this.peer; setTimeout(() => { try { if (p) p.destroy(); } catch (e) { /* */ } }, 60); }

  _addPhone(conn, m) {
    let slot = m.slot === 1 ? 1 : 0;
    const link = { id: m.id || null, slot, conn, relay: !!conn.relay, state: null, seq: -1, rtt: 0, last: 0, open: false, evSeen: new Set() };
    if (!conn.relay) setTimeout(() => { if (!link.open) { this.until = performance.now() + RELAY.keep; this._relayTick(); } }, RELAY.wait - 500); // (v0.168 폰이 왔는데 직접은 안 열림 → 중계를 켜고 기다림)
    conn.on('open', () => {
      slot = link.slot = this._slotFor(m);
      const old = this.phones.get(slot);
      link.open = true;
      link.last = this.clock();
      this.phones.set(slot, link);
      if (old && old.conn !== conn) { clearInterval(old.timer); old.conn.close(); } // (새 것을 먼저 넣고 옛 것을 닫음 — '끊김' 알림이 안 뜨게)
      this.send(slot, { t: 'slot', slot });
      link.timer = setInterval(() => this.send(slot, { t: 'ping', t0: performance.now(), rtt: Math.round(link.rtt), slot }), 500);
      this.emit('phone', slot, link);
    });
    conn.on('data', (d) => {
      if (Array.isArray(d)) {
        if (d[0] !== 'c' || d[1] <= link.seq) return; // 늦게 도착한 옛 묶음은 버림
        link.seq = d[1];
        link.state = unpackState(d);
        link.last = this.clock();
        this.emit('input', slot, link.state);
        return;
      }
      if (d && d.t === 'pong') link.rtt = link.rtt ? link.rtt * 0.7 + (performance.now() - d.t0) * 0.3 : performance.now() - d.t0;
      else if (d && d.t === 'ev' && !link.evSeen.has(d.id)) {
        link.evSeen.add(d.id);
        this.emit('event', slot, d);
      }
    });
    const lost = () => {
      clearInterval(link.timer);
      if (this.phones.get(slot) === link) {
        this.phones.delete(slot);
        this.until = performance.now() + RELAY.keep; this._relayTick(); // (v0.168 폰이 다른 망으로 옮겨 갔을 수 있음 → 중계로도 기다림)
        this.emit('phone-lost', slot);
      }
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  send(slot, msg) {
    const l = this.phones.get(slot);
    if (l && l.open) try { l.conn.send(msg); } catch (e) { /* 끊김 */ }
  }
}

// ---------- 폰 쪽 ----------
// (v0.168 다시 씀) 직접 붙어 보고, 3초 안에 안 열리면 중계도 같이. 먼저 열린 쪽으로 쓰다가 직접이 열리면 직접으로 갈아탐. 안 되면 계속 다시
//   알림: 'open'(중계인지) · 'close' · 'status'(글) · 'slot' · 'ping' · 'msg'
export class PhoneNet extends Emitter {
  constructor(hostId, slot, id = null, key = null) {
    super();
    this.id = id; // 이 폰 (같은 QR을 찍은 다른 폰과 가리기)
    this.hostId = hostId;
    this.key = key; // 중계 열쇠 (QR에서)
    this.slot = slot;
    this.conn = null; // 지금 쓰는 연결
    this.dc = null; // 붙어 보는 중인 직접 연결
    this.peer = null;
    this.rl = null; // 중계
    this.open = false;
    this.since = 0; // 이때부터 못 붙고 있음
    this.more = 0; // 중계로 붙어 있는 동안 직접을 몇 번 더 해 볼지
    this.sameNet = null; // (v0.169) 폰과 화면이 같은 공유기에 있나 (모르면 null) — 같은데도 직접 안 붙으면 폰의 권한 문제
  }

  start() {
    setInterval(() => {
      const now = performance.now();
      if (this.open && now - this.lastPing > 5000) this._drop(); // (v0.140) 화면이 5초 넘게 조용하면 끊긴 걸로 보고 다시 붙음 (브라우저가 끊김을 늦게 알려 줄 때)
      if (!this.open && this.since && now - this.since > 15000) this.emit('status', '연결이 안 돼요. 게임 화면에서 QR을 다시 찍어 주세요');
    }, 1000);
    this._go();
  }

  _go() {
    if (this.open) return;
    if (!this.since) this.since = performance.now();
    this.emit('status', '연결 중…');
    clearTimeout(this.rT);
    this.rT = setTimeout(() => this._relay(), this.relayed ? 0 : RELAY.wait); // (지난번에 중계로 붙었으면 바로 같이)
    this._direct();
  }

  // ---------- 직접 ----------
  _peer() {
    const p = this.peer = new peerjs.Peer(peerOptions());
    p.on('open', () => { if (!this.open) this._direct(); }); // (연결 서버가 끊겼다 다시 붙은 것뿐이면 그대로)
    p.on('error', (e) => {
      const gone = e.type === 'peer-unavailable'; // 화면이 새로고침 중이거나 연결 서버에서 빠져 있음
      if (gone) { if (this.open && this.more-- <= 0) return; this._relay(); }
      this._direct(gone ? 2000 : 3000);
    });
    p.on('disconnected', () => this._direct(1000));
  }
  _direct(ms = 0) {
    if (ms) { clearTimeout(this.dT); this.dT = setTimeout(() => this._direct(), ms); return; }
    const p = this.peer;
    if (!p || p.destroyed) { this._peer(); return; } // ('open'이 다시 부름)
    if (p.disconnected) { p.reconnect(); return; }
    if (!p.open || (this.open && !this.conn.relay)) return;
    this._dcEnd();
    const c = p.connect(this.hostId, { reliable: false, serialization: 'json', metadata: { role: 'phone', slot: this.slot, id: this.id, was: !!this.lastOpen } });
    if (!c) return;
    this.dc = c;
    const fail = () => { if (this.dc !== c) return; this._dcEnd(); if (!this.open) this._direct(1500); else if (this.more-- > 0) this._direct(20000); };
    this.dcT = setTimeout(fail, 10000);
    c.on('open', () => { if (this.dc !== c) { c.close(); return; } clearTimeout(this.dcT); this.dc = null; this._use(c); });
    c.on('data', (d) => { if (this.conn === c) this._data(d); });
    c.on('close', () => { if (this.dc === c) fail(); else this._closed(c); });
  }
  _dcEnd() { const c = this.dc; this._peek(c); this.dc = null; clearTimeout(this.dcT); if (c) try { c.close(); } catch (e) { /* */ } }
  // (v0.169) 바깥에서 보이는 주소(srflx)가 같으면 같은 공유기
  _peek(c) {
    try {
      const pc = c.peerConnection, ip = (d) => new Set([...String((d && d.sdp) || '').matchAll(/ (\d+\.\d+\.\d+\.\d+) \d+ typ srflx/g)].map((m) => m[1])), a = ip(pc.localDescription), b = ip(pc.remoteDescription);
      if (a.size && b.size) this.sameNet = [...a].some((x) => b.has(x));
    } catch (e) { /* 아직 모름 */ }
  }

  // ---------- 중계 ----------
  _relay() {
    if (this.open || this.rl || !this.key) return;
    this._peek(this.dc);
    if (!this.relayed) this.emit('status', '바로 안 붙어서 다른 길로 연결하는 중…');
    const rl = this.rl = new Relay(this.hostId.slice(PREFIX.length), this.key, this.id), n = randomCode(6), c = new RelayConn(rl, 'd', null);
    const call = (via) => { if (!c.open) rl.send('d', 'h', { slot: this.slot, was: !!this.lastOpen, n }, via); };
    this.hT = setInterval(() => call(null), RELAY.hello);
    rl.on('up', (via) => call(via));
    rl.on('down', (via) => { if (c.open && c.via === via) c.close(false); });
    rl.on('msg', (from, kind, body, via) => {
      if (kind === 'H' && body === n && !c.open) { // 가장 먼저 답한 서버로
        clearInterval(this.hT);
        if (this.open) { this._relayOff(); return; }
        c.via = via; rl.only(new Set([via])); this._peek(this.dc);
        c.start(); this.more = 2; this._use(c);
      } else if (kind === 'm' && c.open) c.got(body, via);
      else if (kind === 'x') c.close(false);
    });
    c.on('data', (d) => { if (this.conn === c) this._data(d); });
    c.on('close', () => this._closed(c));
  }
  _relayOff() { clearInterval(this.hT); if (this.rl) this.rl.stop(); this.rl = null; }

  // ---------- 쓰는 연결 ----------
  _use(c) {
    const old = this.open ? this.conn : null;
    this.conn = c; this.open = true; this.since = 0; this.relayed = !!c.relay;
    this.lastOpen = this.lastPing = performance.now();
    clearTimeout(this.rT);
    if (old) setTimeout(() => { try { old.close(); } catch (e) { /* */ } }, 1500); // (중계 → 직접으로 갈아탐: 화면이 새 것을 받은 뒤에)
    if (!c.relay) { const rl = this.rl; this.rl = null; clearInterval(this.hT); if (rl) setTimeout(() => rl.stop(), old ? 2500 : 0); }
    this.emit('open', this.relayed);
  }
  _data(d) {
    if (d && d.t === 'bye') { this._drop(); return; }
    if (d && d.slot !== undefined && d.slot !== this.slot) { this.slot = d.slot; this.emit('slot', d.slot); } // (내 자리: 게임 화면이 정함)
    if (d && d.t === 'slot') return;
    if (d && d.t === 'ping') { this.lastPing = performance.now(); this.send({ t: 'pong', t0: d.t0 }); this.emit('ping', d); return; }
    this.emit('msg', d);
  }
  // (v0.170) 권한을 켜고 돌아와 '다시 연결'을 누름: 중계를 놓고 직접부터 다시
  retry() { this.relayed = false; this.more = 2; if (this.open) this._drop(); else { this._relayOff(); this._go(); } }
  _drop() { const c = this.conn; if (!c || !this.open) return; this._closed(c); try { c.close(); } catch (e) { /* */ } }
  _closed(c) {
    if (this.conn !== c || !this.open) return;
    this.open = false;
    this.lastOpen = performance.now();
    if (c.relay) this._relayOff();
    this.emit('close');
    setTimeout(() => this._go(), 600);
  }

  send(d) {
    if (this.open) try { this.conn.send(d); } catch (e) { /* 끊김 */ }
  }
}
