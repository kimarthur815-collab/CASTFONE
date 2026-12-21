// 화면: 노을 지는 태평양, 보트 위 1인칭
//  하늘(sky.js) · 바다(ocean.js) · 물보라(spray.js) · 섬과 야자수 · 휘는 낚싯대 · 출렁이는 찌 · 뛰는 물고기
//  배·낚싯대·물고기 모양은 models.js 자리 (지금은 회색 상자, 트리포 GLB가 오면 바뀜)
import * as THREE from 'three';
import { EffectComposer } from '../vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/addons/postprocessing/OutputPass.js';
import { height, wave, rng, fbm } from './world.js';
import { makeBoat, makeRod, makeFish, preloadFish } from './models.js';
import { makeSky, sunDir, HORIZON } from './sky.js';
import { makeOcean } from './ocean.js';
import { makeSpray } from './spray.js';

const UP = new THREE.Vector3(0, 1, 0);
export const LOOK = {
  exposure: 0.95, bloom: [0.12, 0.35, 1.8], // 밝기 · 번짐(세기, 퍼짐, 기준 밝기)
  rodBend: 0.42, // 줄이 팽팽할 때 낚싯대가 휘는 정도
  rodWhip: 0.036, // 휘두를 때 낚싯대 끝이 늦게 따라오는 정도
};

export async function createScene(canvas, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = LOOK.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HORIZON.clone(), 0.00042);
  const camera = new THREE.PerspectiveCamera(66, 1, 0.05, 7000);
  scene.add(camera);

  // ---------- 하늘·빛 ----------
  const sky = makeSky(); scene.add(sky.dome);
  { // 물체에 비치는 하늘(반사·은은한 빛): 같은 하늘을 한 번 큐브로 찍음
    const s2 = new THREE.Scene(), small = makeSky(); small.dome.scale.setScalar(50); s2.add(small.dome);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(s2, 0, 0.1, 100).texture; scene.environmentIntensity = 0.55;
    pm.dispose();
  }
  const sun = new THREE.DirectionalLight(new THREE.Color(1.0, 0.62, 0.38), 3.2);
  sun.position.copy(sunDir).multiplyScalar(500); scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(new THREE.Color(0.42, 0.36, 0.62), new THREE.Color(0.05, 0.1, 0.12), 0.6));

  // ---------- 바다 ----------
  const ocean = makeOcean(world); scene.add(ocean.mesh);

  // ---------- 섬·바다 밑 (한 장의 땅) ----------
  scene.add(new THREE.Mesh(terrainGeometry(world), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })));
  addPalms(scene, world);
  preloadFish();

  // ---------- 물고기 많은 곳: 새 떼 ----------
  const birds = [];
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.6, 0.12, 0.05, 0, 0, 0, 0, 0, -0.15, 0.6, 0.12, 0.05, 0, 0, 0, 0, 0, -0.15], 3));
  const birdMat = new THREE.MeshBasicMaterial({ color: 0x1a1414, side: THREE.DoubleSide });
  for (const s of world.spots) for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(birdGeo, birdMat); b.scale.setScalar(1.3); scene.add(b);
    birds.push({ b, s, ph: i * 1.3 + s.x, h: 8 + i * 1.7, rr: s.r * (0.4 + 0.13 * i), sp: 0.4 + 0.1 * i });
  }

  // ---------- 보트·낚싯대 ----------
  const boat = new THREE.Group(); scene.add(boat);
  boat.add(await makeBoat());
  // 뱃머리 갑판에 서서 앞을 봄 (가운데 조종석·지붕이 시야를 안 가리게)
  // 배를 몰 때는 가운데 조종석 뒤에 서서 앞유리 너머로 봄
  const EYE = { fish: new THREE.Vector3(0.15, 2.25, -1.85), drive: new THREE.Vector3(0.0, 2.6, 1.7) }; // 보트 위 눈 자리
  const HAND = { fish: new THREE.Vector3(0.55, 1.35, -2.25), drive: new THREE.Vector3(0.6, 1.5, 1.95) }; // 낚싯대 쥔 손
  const eye = EYE.fish.clone();
  const hand = new THREE.Group(); hand.position.copy(HAND.fish); boat.add(hand);
  const rodPivot = new THREE.Group(); hand.add(rodPivot);
  const rodU = { uBend: { value: new THREE.Vector2() } };
  const rod = await makeRod(); rodPivot.add(rod);
  const ROD_LEN = rod.userData.tip, GRIP = rod.userData.grip; // 끝 높이 · 여기까지는 안 휨 (손 기준 m)
  rod.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); bendable(o.material, rodU, ROD_LEN, GRIP); o.frustumCulled = false; } });
  const bend = new THREE.Vector2(), bendV = new THREE.Vector2(), want = new THREE.Vector2(), prevDir = new THREE.Vector3(0, 1, 0);

  // ---------- 줄·찌 ----------
  const LN = 48, lineGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(LN * 3), 3));
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xfff4e8, transparent: true, opacity: 0.8 })); line.frustumCulled = false; scene.add(line);
  const bobber = new THREE.Group();
  const bobMat = (cc) => new THREE.MeshStandardMaterial({ color: cc, roughness: 0.35, emissive: cc, emissiveIntensity: 0.15 });
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), bobMat(0xff4a12));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), bobMat(0xf4f1ea));
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 6), bobMat(0xff4a12)); stick.position.y = 0.2;
  bobber.add(top, bot, stick); scene.add(bobber);
  const bob = { y: 0, vy: 0 };

  // ---------- 물결 고리·물보라 ----------
  const spray = makeSpray(); scene.add(spray.points);
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.85, 1, 48); ringGeo.rotateX(-Math.PI / 2);
  let T = 0;
  function ring(x, z, size = 1, life = 1.6) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 1.0, 0.9), transparent: true, opacity: 0.6, depthWrite: false }));
    m.position.set(x, 0, z); scene.add(m); rings.push({ m, t: 0, size, life });
  }
  function splash(x, z, power = 1) { const y = wave(x, z, T); spray.burst(x, y, z, power, Math.round(30 * power + 10)); ring(x, z, 0.4 * power); ring(x, z, 0.25 * power, 2.2); }
  function nibble(x, z) { ring(x, z, 0.15, 1.2); }

  // ---------- 힘겨루기 중 물고기 (가까워지거나 뛸 때 보임) ----------
  let fightFish = null, fightId = null, wasAir = false;
  async function hook(id, lenCm) {
    fightId = id;
    const f = await makeFish(id, lenCm / 100);
    if (fightId !== id) return;
    if (fightFish) scene.remove(fightFish);
    fightFish = new THREE.Group(); fightFish.add(f); fightFish.visible = false; fightFish.userData.len = lenCm / 100; scene.add(fightFish);
  }
  function dropFight() { if (fightFish) scene.remove(fightFish); fightFish = null; fightId = null; wasAir = false; }

  // 잡은 물고기 보여 주기
  let shown = null, shownT = 0;
  async function showFish(id, lenCm) {
    dropFight();
    if (shown) camera.remove(shown);
    shown = await makeFish(id, lenCm / 100);
    const k = Math.min(1, 0.55 / (lenCm / 100));
    shown.position.set(0, -0.15, -0.9 / k); shown.rotation.set(0, 0.3, 0.15);
    camera.add(shown); shownT = 0;
  }

  // ---------- 후처리: 번짐·노출 ----------
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), ...LOOK.bloom));
  composer.addPass(new OutputPass());

  // ---------- 매 프레임 ----------
  const tip = new THREE.Vector3(), tmp = new THREE.Vector3(), endP = new THREE.Vector3(), look = new THREE.Vector3();
  const wq = new THREE.Quaternion(), iq = new THREE.Quaternion(), wDir = new THREE.Vector3(), lag = new THREE.Vector3(), toBob = new THREE.Vector3(), side = new THREE.Vector2();
  let camYaw = 0, wakeT = 0, lastState = '', drv = 0;
  function update(dt, t, game, pose) {
    T = t;
    const B = game.boat, head = (B.head * Math.PI) / 180, st = game.state, gb = game.bob;
    // 보트: 자리·방향 + 파도에 흔들림 (달릴 때 앞이 살짝 들리고, 돌 때 기울어짐)
    const fx = Math.sin(head), fz = -Math.cos(head), rx = Math.cos(head), rz = Math.sin(head);
    const wx = (s, f) => wave(B.x + rx * s + fx * f, B.z + rz * s + fz * f, t); // s: 오른쪽, f: 앞 (m)
    boat.position.set(B.x, wx(0, 0) * 0.8, B.z);
    boat.rotation.set((wx(0, 3) - wx(0, -3)) * 0.05 + B.v * 0.006, -head, (wx(-1.2, 0) - wx(1.2, 0)) * 0.08 - game.drive.steer * Math.min(1, B.v / 6) * 0.06, 'YXZ');
    // 배를 모는 중이면 조종석으로 (1초쯤 걸려 옮겨 감)
    drv += ((game.drive.on || B.v > 1 ? 1 : 0) - drv) * Math.min(1, dt * 1.8);
    eye.lerpVectors(EYE.fish, EYE.drive, drv); hand.position.lerpVectors(HAND.fish, HAND.drive, drv);
    // 낚싯대: 폰과 같은 각도 (배 기준)
    const pr = (pose.pitch * Math.PI) / 180, yr = (pose.yaw * Math.PI) / 180;
    rodPivot.quaternion.setFromUnitVectors(UP, tmp.set(Math.sin(yr) * Math.cos(pr), Math.sin(pr), -Math.cos(yr) * Math.cos(pr)).normalize());
    boat.updateMatrixWorld(true);
    // 낚싯대 휨: 줄이 당기는 쪽(팽팽할수록 크게) + 휘두를 때 끝이 늦게 따라옴 → 용수철처럼 출렁
    rodPivot.getWorldQuaternion(wq); iq.copy(wq).invert();
    wDir.set(0, 1, 0).applyQuaternion(wq);
    lag.copy(wDir).sub(prevDir).multiplyScalar(-LOOK.rodWhip / Math.max(dt, 1 / 120)).applyQuaternion(iq); prevDir.copy(wDir);
    want.set(lag.x, lag.z);
    const pull = st === 'fight' ? game.fight.tension : st === 'bite' ? 0.35 : st === 'wait' ? 0.06 : st === 'reel' ? 0.2 : 0;
    if (st !== 'ready' && pull > 0) {
      tip.set(0, ROD_LEN, 0); rodPivot.localToWorld(tip);
      toBob.set(gb.x - tip.x, gb.y - tip.y, gb.z - tip.z).normalize().applyQuaternion(iq);
      side.set(toBob.x, toBob.z); const m = side.length();
      if (m > 1e-3) want.addScaledVector(side, (LOOK.rodBend * Math.min(1.2, pull) * Math.min(1, m * 2)) / m);
    }
    if (st === 'fight' && game.fight.mode === 'shake') want.multiplyScalar(1 + 0.15 * Math.sin(t * 40));
    bendV.x += (want.x - bend.x) * dt * 90; bendV.y += (want.y - bend.y) * dt * 90; bendV.multiplyScalar(Math.exp(-dt * 9));
    bend.x += bendV.x * dt; bend.y += bendV.y * dt; bend.clampLength(0, 0.7);
    rodU.uBend.value.copy(bend);
    tip.set(bend.x * ROD_LEN * 0.75, ROD_LEN - 0.3 * bend.lengthSq() * ROD_LEN, bend.y * ROD_LEN * 0.75); rodPivot.localToWorld(tip);
    game.tip = [tip.x, tip.y, tip.z];

    // 찌: 물에 뜨면 용수철처럼 출렁, 파도 기울기대로 기울어짐
    if (st === 'ready') { bobber.position.set(tip.x, tip.y - 0.7, tip.z); bob.y = bobber.position.y; bob.vy = 0; }
    else if (st === 'wait' || st === 'bite') {
      bob.vy += (gb.y + 0.03 - bob.y) * 120 * dt; bob.vy *= Math.exp(-dt * 7); bob.y += bob.vy * dt;
      bobber.position.set(gb.x, bob.y, gb.z);
    } else bobber.position.set(gb.x, gb.y, gb.z);
    const onW = st === 'wait' || st === 'bite' || st === 'reel';
    const sx = wave(gb.x + 0.5, gb.z, t) - wave(gb.x - 0.5, gb.z, t), sz = wave(gb.x, gb.z + 0.5, t) - wave(gb.x, gb.z - 0.5, t);
    bobber.rotation.set(onW ? sz * 0.9 : 0, 0, onW ? -sx * 0.9 : 0);
    bobber.visible = st !== 'fight' || game.fight.d > 6;
    // 줄: 느슨하면 처지고, 팽팽하면 곧게 (힘겨루기 땐 물고기 쪽으로, 살짝 떨림)
    const end = st === 'fight' ? endP.set(gb.x, gb.y - Math.min(3, game.fight.deep) * 0.5, gb.z) : bobber.position;
    const arr = lineGeo.attributes.position.array, d = tip.distanceTo(end);
    const ten = st === 'fight' ? game.fight.tension : st === 'fly' ? 0.6 : st === 'reel' ? 0.5 : 0.12;
    const sag = st === 'ready' ? 0 : Math.min(9, d * 0.13) * Math.max(0, 1 - ten * 1.1);
    const buzz = st === 'fight' ? Math.max(0, ten - 0.6) * 0.04 : 0;
    for (let i = 0; i < LN; i++) {
      const u = i / (LN - 1), z = Math.sin(u * Math.PI) * buzz * Math.sin(t * 70 + u * 9);
      arr[i * 3] = tip.x + (end.x - tip.x) * u + z; arr[i * 3 + 1] = tip.y + (end.y - tip.y) * u - sag * 4 * u * (1 - u) + z; arr[i * 3 + 2] = tip.z + (end.z - tip.z) * u;
    }
    lineGeo.attributes.position.needsUpdate = true;

    // 힘겨루기 물고기: 뛰면 물 위로 솟음, 가까우면 물밑에서 몸부림
    if (fightFish) {
      const f = st === 'fight' ? game.fight : null;
      if (!f) fightFish.visible = false;
      else {
        const jp = f.jumpPhase(), L = fightFish.userData.len, away = Math.atan2(gb.x - B.x, gb.z - B.z);
        const air = jp > 0.2 && jp < 0.75;
        if (jp >= 0) {
          const u = Math.min(1, Math.max(0, (jp - 0.2) / 0.55)), hgt = Math.sin(u * Math.PI) * (0.6 + L * 1.1);
          fightFish.position.set(gb.x, wave(gb.x, gb.z, t) + hgt - L * 0.3, gb.z);
          fightFish.rotation.set(0, away + Math.PI / 2, (0.5 - u) * 2.2 + Math.sin(t * 25) * 0.15, 'YXZ');
          fightFish.visible = jp > 0.12;
        } else {
          fightFish.position.set(gb.x, wave(gb.x, gb.z, t) + L * 0.04 - Math.max(0, f.d - 6) * 0.06, gb.z); // 가까우면 물 위에서 몸부림
          fightFish.rotation.set(0, away - Math.PI / 2 + Math.sin(t * (f.mode === 'shake' ? 22 : 8)) * 0.35, 0, 'YXZ');
          fightFish.visible = f.d < 9;
        }
        if (air !== wasAir) { splash(gb.x, gb.z, 0.6 + L * 0.8); wasAir = air; }
        if (f.mode === 'run' && Math.random() < dt * 10) spray.add(gb.x, wave(gb.x, gb.z, t), gb.z, Math.random() - 0.5, 1 + Math.random() * 1.5, Math.random() - 0.5, 0.7, 0.08);
      }
    }
    // 배가 달리면 뱃머리 물보라 + 뒤에 하얀 물자국
    if (B.v > 0.8) {
      wakeT += dt * B.v;
      while (wakeT > 0.6) {
        wakeT -= 0.6;
        for (const s of [-1, 1]) {
          const bx = B.x + fx * 3.4 + rx * s * 0.5, bz = B.z + fz * 3.4 + rz * s * 0.5;
          if (B.v > 3) spray.add(bx, wave(bx, bz, t) + 0.3, bz, rx * s * (1 + B.v * 0.25) + fx * B.v * 0.3, 1 + B.v * 0.25, rz * s * (1 + B.v * 0.25) + fz * B.v * 0.3, 0.8, 0.1);
          const ax = B.x - fx * 3 + rx * s * 1.1, az = B.z - fz * 3 + rz * s * 1.1;
          spray.add(ax, 0, az, rx * s * 0.6, 0, rz * s * 0.6, 7, 0.35, 0.35, true);
        }
        const mx = B.x - fx * 3.6, mz = B.z - fz * 3.6; // 모터 뒤
        spray.add(mx, 0, mz, (Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4, 9, 0.5, 0.25, true);
      }
    }
    spray.step(dt, t);
    for (const r of rings) {
      r.t += dt; const u = r.t / r.life;
      r.m.scale.setScalar(r.size + r.t * 1.6 * (0.6 + r.size));
      r.m.position.y = wave(r.m.position.x, r.m.position.z, t) + 0.02;
      r.m.material.opacity = 0.55 * (1 - u) * (1 - u);
    }
    while (rings.length && rings[0].t > rings[0].life) { const r = rings.shift(); scene.remove(r.m); r.m.material.dispose(); }
    for (const k of birds) {
      const a = t * k.sp + k.ph;
      k.b.position.set(k.s.x + Math.cos(a) * k.rr, k.h + Math.sin(t * 0.8 + k.ph) * 1.2, k.s.z + Math.sin(a) * k.rr);
      k.b.rotation.set(0, -a, Math.sin(t * 2 + k.ph) * 0.2);
      k.b.scale.y = 1.3 * (0.4 + 0.9 * Math.abs(Math.sin(t * 6 + k.ph)));
    }
    // 카메라: 배가 보는 쪽 + 낚싯대 방향을 반쯤 따라감. 찌가 물에 있으면 찌 쪽으로
    let want2 = head + pose.yaw * 0.5 * (Math.PI / 180);
    if (st !== 'ready' && st !== 'reel') want2 = Math.atan2(gb.x - B.x, -(gb.z - B.z));
    let dy = want2 - camYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    camYaw += dy * Math.min(1, dt * 2.5);
    camera.position.copy(eye).applyMatrix4(boat.matrixWorld);
    // 찌·물고기가 가까우면 그쪽을 내려다봄
    const far = st === 'ready' || st === 'reel' ? 40 : Math.max(7, game.dist());
    const down = st === 'ready' || st === 'reel' ? -far * 0.11 : Math.min(-far * 0.11, (gb.y - camera.position.y) * 0.85);
    look.set(Math.sin(camYaw) * far, down, -Math.cos(camYaw) * far);
    const e = boat.matrixWorld.elements; // 배가 기울면 화면도 살짝
    camera.up.set(e[4] * 0.5, 1, e[6] * 0.5).normalize();
    camera.lookAt(look.add(camera.position));
    if (shown) { shownT += dt; shown.rotation.y = 0.3 + Math.sin(shownT * 2) * 0.25; shown.rotation.z = 0.15 + Math.sin(shownT * 9) * 0.06; if (st !== 'landed') { camera.remove(shown); shown = null; } }
    if (st !== lastState) { if (lastState === 'fight' && st !== 'landed') dropFight(); lastState = st; }
    sky.dome.position.copy(camera.position); sky.uniforms.uTime.value = t;
    ocean.update(t, camera.position);
    composer.render(dt);
  }
  function project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2, front: v.z < 1 };
  }
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); spray.resize(h * renderer.getPixelRatio());
  }
  resize(); addEventListener('resize', resize);
  boat.updateMatrixWorld(true);
  return { update, showFish, splash, nibble, hook, project, bobber, get fightFish() { return fightFish; } };
}

// 섬·바다 밑 땅 모양과 색 (모래·풀·밀림·가파른 곳은 바위)
export function terrainGeometry(world, SIZE = 3200, N = 320) {
  const tg = new THREE.PlaneGeometry(SIZE, SIZE, N, N); tg.rotateX(-Math.PI / 2);
  const pos = tg.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, height(world, pos.getX(i), pos.getZ(i)));
  tg.computeVertexNormals();
  const nor = tg.attributes.normal, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  const SAND = new THREE.Color(0.86, 0.76, 0.56), WET = new THREE.Color(0.55, 0.47, 0.34), GRASS = new THREE.Color(0.36, 0.45, 0.2), JUNGLE = new THREE.Color(0.16, 0.3, 0.12), ROCK = new THREE.Color(0.42, 0.38, 0.33), BED = new THREE.Color(0.3, 0.36, 0.32);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), n = fbm(world.nSeed + 5, x / 18, z / 18, 3), steep = 1 - nor.getY(i);
    if (h > 2.2) c.copy(GRASS).lerp(JUNGLE, Math.min(1, (h - 2.2) / 14 + n * 0.5)).lerp(ROCK, Math.min(1, Math.max(0, (h - 45) / 30) + Math.max(0, steep - 0.25) * 3));
    else if (h > 0.4) c.copy(SAND).lerp(GRASS, Math.max(0, (h - 1.4) / 0.8));
    else if (h > -1.5) c.copy(WET).lerp(SAND, (h + 1.5) / 1.9);
    else c.copy(WET).lerp(BED, Math.min(1, (-h - 1.5) / 8));
    c.multiplyScalar(0.85 + n * 0.3).convertSRGBToLinear();
    col.set([c.r, c.g, c.b], i * 3);
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return tg;
}

// 낚싯대 휨: 손잡이(아래 grip m)는 그대로, 그 위는 끝으로 갈수록 제곱으로 휨 (어느 모델에든 붙일 수 있게 셰이더로)
function bendable(mat, U, L, grip) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBend = U.uBend;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform vec2 uBend;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float bs = clamp((transformed.y - ${grip.toFixed(3)}) / ${(L - grip).toFixed(3)}, 0.0, 1.0);
        float b2 = bs * bs;
        transformed.xz += uBend * ${(L * 0.75).toFixed(3)} * b2;
        transformed.y -= 0.3 * dot(uBend, uBend) * ${L.toFixed(3)} * b2;`);
  };
  mat.customProgramCacheKey = () => 'rodbend';
}

// 섬 위 야자수 (씨앗으로 자리 정함 — 같은 바다면 같은 자리)
function addPalms(scene, world) {
  const r = rng(world.seed * 13 + 5), spots = [];
  for (const s of world.islands) {
    const n = Math.round(s.r / 3);
    for (let i = 0; i < n * 4 && spots.length < 1400; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * s.r * 1.6, x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d, h = height(world, x, z);
      if (h > 1.4 && h < 22 && Math.abs(x) < 1580 && Math.abs(z) < 1580) spots.push([x, h, z, r(), r()]);
    }
  }
  if (!spots.length) return;
  // 줄기: 살짝 휜 원기둥 (높이 1로 만들고 키만큼 늘림, 꼭대기가 +x로 0.9m 휨)
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 1, 7, 6, true); trunk.translate(0, 0.5, 0);
  { const p = trunk.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + y * y * 0.9); } trunk.computeVertexNormals(); }
  // 잎: 늘어진 잎 7장
  const fr = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2, L = 3.2;
    const g = new THREE.PlaneGeometry(L, 0.7, 8, 1); g.translate(L / 2, 0, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), w = 1 - x / L; p.setY(i, p.getY(i) * w); p.setZ(i, -x * x * 0.12 + Math.abs(p.getY(i)) * 0.3); }
    g.rotateX(-Math.PI / 2); g.rotateY(a); fr.push(g);
  }
  const leaves = mergeGeos(fr);
  const tMat = new THREE.MeshStandardMaterial({ color: 0x5b4632, roughness: 1 }), lMat = new THREE.MeshStandardMaterial({ color: 0x2f5a1c, roughness: 0.8, side: THREE.DoubleSide });
  const tI = new THREE.InstancedMesh(trunk, tMat, spots.length), lI = new THREE.InstancedMesh(leaves, lMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  spots.forEach(([x, h, z, a, b], i) => {
    const H = 6 + a * 6, rot = b * Math.PI * 2;
    m.compose(p.set(x, h - 0.2, z), q.setFromEuler(e.set(0, rot, 0)), s.set(1, H, 1)); tI.setMatrixAt(i, m);
    m.compose(p.set(x + Math.cos(rot) * 0.9, h - 0.2 + H, z - Math.sin(rot) * 0.9), q.setFromEuler(e.set(0, rot * 3, 0)), s.setScalar(0.8 + a * 0.5)); lI.setMatrixAt(i, m);
  });
  scene.add(tI, lI);
}
function mergeGeos(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), I = []; let o = 0;
  for (const g of list) { g.computeVertexNormals(); P.set(g.attributes.position.array, o * 3); Nn.set(g.attributes.normal.array, o * 3); for (const k of g.index.array) I.push(k + o); o += g.attributes.position.count; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Nn, 3)); g.setIndex(I);
  return g;
}
