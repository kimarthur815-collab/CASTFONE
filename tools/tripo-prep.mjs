// 트리포 GLB(삼각형 약 500만, 4K 텍스처 3장, 한 개 90~190MB)를 웹 게임용으로 가볍게
// 준비(한 번, 저장소 밖 폴더에서): npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer sharp
// 실행: node tools/tripo-prep.mjs 종류 원본.glb 결과.glb   (종류: boat · rod · fish)
// 하는 일: 점 합치기 → 삼각형 줄이기 → 투명 부피(KHR_materials_volume) 빼기 → 텍스처 webp로 줄이기 → 좌표 압축 + meshopt 압축
//          (게임은 GLTFLoader + MeshoptDecoder로 읽음)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, textureCompress, prune, dedup, quantize, meshopt } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const [,, KIND, IN, OUT] = process.argv;
// tris: 남길 삼각형 수 (대략) · tex: 색 텍스처 크기 · sub: 나머지 텍스처(거칠기·법선) 크기
const SET = { boat: { tris: 90000, tex: 2048, sub: 1024 }, rod: { tris: 24000, tex: 1024, sub: 1024 }, fish: { tris: 22000, tex: 1024, sub: 1024 } }[KIND];
if (!SET || !IN || !OUT) { console.log('node tools/tripo-prep.mjs boat|rod|fish in.glb out.glb'); process.exit(1); }
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(IN), root = doc.getRoot();
const tris = () => { let t = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3; return t; };
const t0 = tris();
for (const e of root.listExtensionsUsed()) if (e.extensionName === 'KHR_materials_volume' || e.extensionName === 'FB_ngon_encoding') e.dispose();
for (const m of root.listMaterials()) { const ct = m.getBaseColorTexture(); for (const tex of root.listTextures()) if (tex !== ct) tex.setName('sub'); if (ct) ct.setName('color'); }
await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: SET.tris / t0, error: 0.01, lockBorder: false }),
  (d) => { for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const a = p.getAttribute('TANGENT'); if (a) { p.setAttribute('TANGENT', null); a.dispose(); } } },
  dedup(), prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [SET.tex, SET.tex], quality: 84, pattern: /^color$/ }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [SET.sub, SET.sub], quality: 80, pattern: /^sub$/ }),
  quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
console.log(KIND, IN.split('/').pop(), '삼각형', t0, '→', tris());
await io.write(OUT, doc);
