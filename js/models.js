// 3D 모델: 트리포로 만든 GLB (tools/tripo-prep.mjs로 줄인 것, assets/models/). 못 읽으면 회색 상자로
// 크기는 자동으로 맞춤 (len: 가장 긴 쪽 길이 m). rotY(도)로 방향, y(m)로 높이를 옮김
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/addons/libs/meshopt_decoder.module.js';

const M = 'assets/models/';
export const MODELS = {
  boat: { url: M + 'boat.glb', len: 6.5, rotY: 0, y: -0.35, metal: 0 }, // 앞이 -z. 용골이 0이라 물에 0.35m 잠기게
  rod: { url: M + 'rod.glb', len: 2.8, rotY: 0, y: -0.45, thin: 0.55 }, // 손잡이 끝이 아래, 끝이 +y. 릴 자리를 손에 오게 0.45m 내림 → 끝이 2.35m. 트리포 낚싯대는 릴·손잡이가 길이에 비해 굵어서 옆으로만 0.55배
  fish: { url: null, rotY: 180 }, // 종류 공통 모델 (머리가 +x 쪽을 보게)
  fishBy: Object.fromEntries(['mackerel', 'jack', 'scorpion', 'grouper', 'barracuda', 'mahi', 'skipjack', 'yellowfin', 'marlin'].map((id) => [id, { url: `${M}${id}.glb`, rotY: 180, metal: 0.35 }])), // 트리포 물고기는 머리가 -x라 돌림
};

const gray = (c = 0x9aa0a6) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, flatShading: true });
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map();

// center: 가운데를 원점으로 (물고기) / 아니면 바닥을 원점으로
function fit(obj, m, len = m.len, center = false) {
  // 트리포 재질은 금속도가 1로 나와서 배(유리섬유)는 플라스틱처럼, 물고기는 은빛이 조금만 돌게
  if (m.metal !== undefined) obj.traverse((o) => { if (o.isMesh && o.material) { o.material = o.material.clone(); o.material.metalness = m.metal; } });
  obj.rotation.y = ((m.rotY || 0) * Math.PI) / 180;
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = len / Math.max(size.x, size.y, size.z, 1e-6);
  const wrap = new THREE.Group(), inner = new THREE.Group();
  const k = m.thin || 1;
  inner.add(obj); inner.scale.set(s * k, s, s * k);
  inner.position.set(-c.x * s * k, center ? -c.y * s : -box.min.y * s + (m.y || 0), -c.z * s * k);
  wrap.add(inner);
  return wrap;
}
async function glb(url) {
  if (!cache.has(url)) cache.set(url, loader.loadAsync(url).then((g) => g.scene));
  return (await cache.get(url)).clone(true);
}
// 모양을 root 기준 좌표(m)로 굳힘: 낚싯대 휨 셰이더가 '손에서 몇 m'로 계산하게 (압축된 좌표도 보통 숫자로 풂)
function bake(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const out = new THREE.Group();
  for (const o of meshes) {
    const g = o.geometry.clone(), mtx = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    for (const k of ['position', 'normal']) {
      const a = g.attributes[k]; if (!a) continue;
      const f = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
      g.setAttribute(k, new THREE.BufferAttribute(f, 3));
    }
    g.applyMatrix4(mtx);
    out.add(new THREE.Mesh(g, o.material));
  }
  return out;
}
// 물고기 모델을 미리 받아 둠 (처음 걸렸을 때 멈칫하지 않게)
export function preloadFish() { for (const m of Object.values(MODELS.fishBy)) if (m.url) glb(m.url).catch(() => {}); }
async function tryGlb(m, make, fallback) {
  if (!m.url) return fallback();
  try { return make(await glb(m.url)); } catch (e) { console.warn('모델을 못 읽어서 회색 상자로', m.url, e); return fallback(); }
}

// ---------- 회색 상자 ----------
function grayBoat() {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 6.5), gray(0xb8bcc2)); hull.position.y = 0.15; g.add(hull);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.2, 1.6, 4, 1), gray(0xb8bcc2)); bow.rotation.set(-Math.PI / 2, Math.PI / 4, 0); bow.scale.set(1, 1, 0.55); bow.position.set(0, 0.15, -4.05); g.add(bow);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 6.2), gray(0x8a8f96)); deck.position.y = 0.62; g.add(deck);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 1.6), gray(0xd0d3d7)); cab.position.set(0, 1.35, 1.6); g.add(cab);
  for (const sx of [-1, 1]) { const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 5.6), gray(0x70757c)); rail.position.set(sx * 1.15, 1.25, -0.4); g.add(rail); }
  return g;
}
function grayRod() {
  const g = new THREE.Group();
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.38, 8), gray(0x3c3f44)); grip.position.y = 0.19; g.add(grip);
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 12), gray(0x5f646b)); reel.rotation.z = Math.PI / 2; reel.position.set(0.045, 0.3, 0); g.add(reel);
  const blank = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.012, 2.02, 6), gray(0xcfd2d6)); blank.position.y = 0.38 + 1.01; g.add(blank);
  return g;
}
function grayFish() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), gray(0xa7adb4)); body.scale.set(1, 0.32, 0.18); g.add(body);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.25, 4), gray(0x8d939a)); tail.rotation.z = Math.PI / 2; tail.position.x = -0.58; tail.scale.z = 0.3; g.add(tail);
  return g;
}

export async function makeBoat() { const m = MODELS.boat; return tryGlb(m, (o) => fit(o, m), grayBoat); }
// userData.tip: 낚싯대 끝 높이, grip: 여기까지는 안 휨 (손 기준 m)
export async function makeRod() {
  const m = MODELS.rod;
  return tryGlb(m, (o) => Object.assign(bake(fit(o, m)), { userData: { tip: m.len + m.y, grip: 0.3 } }), () => Object.assign(grayRod(), { userData: { tip: 2.4, grip: 0.38 } }));
}
// lenM: 잡은 물고기 길이 (m). 가운데가 원점, 머리가 +x
export async function makeFish(id, lenM) {
  const m = MODELS.fishBy[id] || MODELS.fish;
  const o = await tryGlb(m, (g) => fit(g, m, 1, true), grayFish);
  o.scale.multiplyScalar(lenM);
  return o;
}
