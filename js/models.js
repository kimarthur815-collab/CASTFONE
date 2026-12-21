// 3D 모델 자리: 지금은 회색 상자. 트리포 GLB 파일이 오면 assets/models/에 넣고 아래 url만 채우면 바뀜
// 크기는 자동으로 맞춤 (len: 가장 긴 쪽 길이 m). 모델이 엉뚱한 쪽을 보면 rotY(도)로 돌림
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';

export const MODELS = {
  boat: { url: null, len: 6.5, rotY: 0 }, // 앞이 -z 쪽을 보게
  rod: { url: null, len: 2.4, rotY: 0 }, // 손잡이가 아래(0,0,0), 끝이 +y
  fish: { url: null, rotY: 0 }, // 종류 공통 모델 (머리가 +x)
  fishBy: {}, // 종류별 모델: { mackerel: { url: 'assets/models/mackerel.glb' }, ... }
};

const gray = (c = 0x9aa0a6) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, flatShading: true });
const loader = new GLTFLoader();
const cache = new Map();

function fit(obj, len, rotY) {
  obj.rotation.y = (rotY * Math.PI) / 180;
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const s = len / Math.max(size.x, size.y, size.z, 1e-6);
  const wrap = new THREE.Group(); obj.scale.multiplyScalar(s); wrap.add(obj);
  return wrap;
}
async function glb(url) {
  if (!cache.has(url)) cache.set(url, loader.loadAsync(url).then((g) => g.scene));
  return (await cache.get(url)).clone(true);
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

export async function makeBoat() { const m = MODELS.boat; return m.url ? fit(await glb(m.url), m.len, m.rotY) : grayBoat(); }
export async function makeRod() { const m = MODELS.rod; return m.url ? fit(await glb(m.url), m.len, m.rotY) : grayRod(); }
// lenM: 잡은 물고기 길이 (m)
export async function makeFish(id, lenM) {
  const m = MODELS.fishBy[id] || MODELS.fish;
  const o = m.url ? fit(await glb(m.url), 1, m.rotY || 0) : grayFish();
  o.scale.multiplyScalar(lenM);
  return o;
}
