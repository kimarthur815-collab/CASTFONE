// 화면: 그래픽은 일부러 간단하게 (모델은 트리포 GLB로 바꿀 예정 — models.js)
// 보트 위 1인칭. 바다·섬·암초는 world.js가 정한 대로 그림
import * as THREE from 'three';
import { height, wave } from './world.js';
import { makeBoat, makeRod, makeFish } from './models.js';

const UP = new THREE.Vector3(0, 1, 0);

export async function createScene(canvas, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const sky = new THREE.Color(0x9fc9e6);
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 300, 2600);
  const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 6000);
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x35566a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(300, 500, 200); scene.add(sun);

  // ---------- 바다 밑·섬 (한 장의 땅) ----------
  const SIZE = 3200, N = 260;
  const tg = new THREE.PlaneGeometry(SIZE, SIZE, N, N); tg.rotateX(-Math.PI / 2);
  const pos = tg.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = height(world, x, z);
    pos.setY(i, h);
    if (h > 3) c.setHex(0x7f8a76); else if (h > -0.5) c.setHex(0xd8ccaa); else if (h > -10) c.setHex(0xc4b98f).lerp(new THREE.Color(0x3f6b73), (-h) / 10); else c.setHex(0x2c4a55);
    col.set([c.r, c.g, c.b], i * 3);
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.computeVertexNormals();
  scene.add(new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true })));

  // ---------- 물 (가까운 곳은 파도, 먼 곳은 평평) ----------
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x2c6f8c, roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.8 });
  const near = new THREE.PlaneGeometry(260, 260, 90, 90); near.rotateX(-Math.PI / 2);
  const nearM = new THREE.Mesh(near, waterMat); scene.add(nearM);
  const ring = new THREE.RingGeometry(129, 6000, 64, 1); ring.rotateX(-Math.PI / 2);
  scene.add(new THREE.Mesh(ring, waterMat));

  // ---------- 물고기 많은 곳: 물빛이 진하고 새가 돎 ----------
  const birds = [];
  const birdGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, 0.15, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.5, 0.15, 0)]);
  for (const s of world.spots) {
    const patch = new THREE.Mesh(new THREE.CircleGeometry(s.r, 24), new THREE.MeshBasicMaterial({ color: 0x173f52, transparent: true, opacity: 0.35, depthWrite: false }));
    patch.rotation.x = -Math.PI / 2; patch.position.set(s.x, 0.4, s.z); scene.add(patch);
    for (let i = 0; i < 4; i++) { const b = new THREE.Line(birdGeo, new THREE.LineBasicMaterial({ color: 0x333333 })); b.scale.setScalar(1.4); scene.add(b); birds.push({ b, s, ph: i * 1.6 + s.x, h: 9 + i * 1.5, rr: s.r * (0.4 + 0.15 * i) }); }
  }

  // ---------- 보트·낚싯대·줄·찌 ----------
  const boat = new THREE.Group(); scene.add(boat);
  boat.add(await makeBoat());
  const eye = new THREE.Vector3(0.25, 2.3, 0.6); // 보트 위 눈 높이
  const hand = new THREE.Group(); hand.position.set(0.42, 1.55, -0.05); boat.add(hand); // 낚싯대 쥔 손
  const rodPivot = new THREE.Group(); hand.add(rodPivot);
  rodPivot.add(await makeRod());
  const ROD_LEN = 2.4;
  const LN = 40, lineGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(LN * 3), 3));
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })); line.frustumCulled = false; scene.add(line);
  const bobber = new THREE.Group();
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.5 }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }));
  bobber.add(top, bot); scene.add(bobber);
  const splashes = [];

  // 잡은 물고기 보여 주기
  let shown = null, shownT = 0;
  async function showFish(id, lenCm) {
    if (shown) camera.remove(shown);
    shown = await makeFish(id, lenCm / 100);
    const k = Math.min(1, 0.55 / (lenCm / 100)); // 큰 물고기는 화면에 들어오게 조금 멀리
    shown.position.set(0, -0.15, -0.9 / k); shown.rotation.set(0, 0.3, 0.15);
    camera.add(shown); shownT = 0;
  }
  scene.add(camera);
  function splash(x, z) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.35, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, wave(x, z, 0) + 0.05, z); scene.add(m); splashes.push({ m, t: 0 });
  }

  // ---------- 매 프레임 ----------
  const tip = new THREE.Vector3(), tmp = new THREE.Vector3(), look = new THREE.Vector3();
  let camYaw = 0;
  function update(dt, t, game, pose) {
    // 파도
    const p = near.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, wave(p.getX(i), p.getZ(i), t));
    p.needsUpdate = true; near.computeVertexNormals();
    // 보트 흔들림
    boat.position.y = wave(0, 0, t) * 0.8;
    boat.rotation.x = (wave(0, -3, t) - wave(0, 3, t)) * 0.05;
    boat.rotation.z = (wave(-1.2, 0, t) - wave(1.2, 0, t)) * 0.08;
    // 낚싯대: 폰과 같은 각도
    const pr = (pose.pitch * Math.PI) / 180, yr = (pose.yaw * Math.PI) / 180;
    const dir = tmp.set(Math.sin(yr) * Math.cos(pr), Math.sin(pr), -Math.cos(yr) * Math.cos(pr));
    rodPivot.quaternion.setFromUnitVectors(UP, dir.normalize());
    boat.updateMatrixWorld(true);
    tip.set(0, ROD_LEN, 0); rodPivot.localToWorld(tip);
    game.tip = [tip.x, tip.y, tip.z];
    // 찌
    const b = game.bob;
    if (game.state === 'ready') bobber.position.set(tip.x, tip.y - 0.7, tip.z); else bobber.position.set(b.x, b.y, b.z);
    bobber.visible = game.state !== 'fight' || game.fight.d > 6;
    // 줄: 느슨하면 처짐
    const end = bobber.position, arr = lineGeo.attributes.position.array, d = tip.distanceTo(end);
    const tension = game.state === 'fight' ? game.fight.tension : game.state === 'fly' ? 0.6 : 0.15;
    const sag = game.state === 'ready' ? 0 : Math.min(8, d * 0.12) * Math.max(0, 1 - tension * 1.1);
    for (let i = 0; i < LN; i++) {
      const u = i / (LN - 1);
      arr[i * 3] = tip.x + (end.x - tip.x) * u; arr[i * 3 + 1] = tip.y + (end.y - tip.y) * u - sag * 4 * u * (1 - u); arr[i * 3 + 2] = tip.z + (end.z - tip.z) * u;
    }
    lineGeo.attributes.position.needsUpdate = true;
    // 새
    for (const k of birds) { const a = t * 0.5 + k.ph; k.b.position.set(k.s.x + Math.cos(a) * k.rr, k.h + Math.sin(t * 2 + k.ph) * 0.5, k.s.z + Math.sin(a) * k.rr); k.b.rotation.y = -a; k.b.scale.y = 1.4 * (1 + 0.6 * Math.sin(t * 9 + k.ph)); }
    for (const s of splashes) { s.t += dt; s.m.scale.setScalar(1 + s.t * 6); s.m.material.opacity = Math.max(0, 0.9 - s.t * 0.9); }
    while (splashes.length && splashes[0].t > 1) scene.remove(splashes.shift().m);
    // 카메라: 낚싯대 방향을 반쯤 따라가고, 찌가 물에 있으면 찌 쪽으로
    let want = pose.yaw * 0.5 * (Math.PI / 180);
    if (game.state !== 'ready' && game.state !== 'reel') want = Math.atan2(b.x, -b.z) * 0.8;
    camYaw += (want - camYaw) * Math.min(1, dt * 2.5);
    camera.position.copy(eye).applyMatrix4(boat.matrixWorld);
    const far = game.state === 'ready' ? 40 : Math.max(20, Math.hypot(b.x, b.z));
    look.set(Math.sin(camYaw) * far, -far * 0.12, -Math.cos(camYaw) * far);
    camera.lookAt(look.add(camera.position));
    if (shown) { shownT += dt; shown.rotation.y = 0.3 + Math.sin(shownT * 2) * 0.25; if (game.state !== 'landed') { camera.remove(shown); shown = null; } }
    renderer.render(scene, camera);
  }
  function project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2, front: v.z < 1 };
  }
  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  resize(); addEventListener('resize', resize);
  boat.updateMatrixWorld(true);
  return { update, showFish, splash, project, bobber };
}
