// 짐스테이션 운동 가이드: 3D 모션 (three.js)
// 공통 무대(조명·카메라·사람 모델·관절 계산) + 기구별 "리그"(기구 모양·자세 계산)로 나뉩니다.
// 단위: 미터 · x = 사용자가 바라보는 앞쪽, y = 위, z = 좌우
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// 사람 모델: MakeHuman(CC0)으로 만든 근육형 남성 + 게임엔진용 뼈대
// 몸은 찰흙 질감, 정점마다 근육 번호(_MUSCLE)와 경계 가중치(_MW)가 들어 있어 운동별로 쓰는 근육만 색칠합니다.
const HUMAN_URL = 'assets/gymstation/guide/anatomy_male.glb';
const DRACO_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/';
// 근육 번호 (Blender 스크립트와 동일)
export const MUSCLE = { pec: 1, dfront: 2, dside: 3, drear: 4, biceps: 5, triceps: 6, forearm: 7, lats: 8, traps: 9, midback: 10, abs: 11, oblique: 12, erector: 13, glute: 14, quad: 15, ham: 16, calf: 17 };
// 근육 결 방향(결에 수직인 방향, 모델 좌표: x 바깥, y 위, z 앞)
const FIBER = { 8: [0.83, -0.55, 0], 10: [0.6, 0.8, 0], 4: [0.95, 0.3, 0], 5: [0.75, 0.67, 0], 1: [0, 1, 0], 6: [0.75, 0.67, 0], 9: [0.5, 0.86, 0] };

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);

// 찰흙 몸 + 근육 결이 보이는 근육 강조 재질
function anatomyMaterial() {
  const act = new Float32Array(18), fib = [];
  for (let i = 0; i < 18; i++) fib.push(new THREE.Vector3(...(FIBER[i] || [0, 1, 0])));
  const uniforms = { uAct: { value: act }, uFib: { value: fib }, uWork: { value: 0 } };
  const m = new THREE.MeshStandardMaterial({ color: 0xcfbfac, roughness: 0.86, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'attribute float _muscle;\nattribute float _mw;\nuniform float uAct[18];\nuniform vec3 uFib[18];\nvarying float vAct;\nvarying float vFib;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      int mid = int(_muscle + 0.5);
      vAct = uAct[mid] * _mw;
      vFib = dot(vec3(abs(position.x), position.y, position.z), uFib[mid]);`);
    sh.fragmentShader = 'uniform float uWork;\nvarying float vAct;\nvarying float vFib;\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float a = smoothstep(0.03, 0.55, vAct);
      float f1 = 0.5 + 0.5 * sin(vFib * 430.0);
      float f2 = 0.5 + 0.5 * sin(vFib * 1250.0 + sin(vFib * 70.0) * 3.0);
      vec3 deep = vec3(0.50, 0.09, 0.06), lite = vec3(0.86, 0.25, 0.15);
      vec3 mus = mix(deep, lite, f1 * 0.65 + f2 * 0.35);
      mus = mix(mus, vec3(1.0, 0.45, 0.16), uWork * 0.4 * smoothstep(0.7, 1.0, vAct));
      diffuseColor.rgb = mix(diffuseColor.rgb, mus, a);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.9, 0.28, 0.06) * uWork * 0.28 * smoothstep(0.35, 1.0, vAct);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.5, smoothstep(0.03, 0.55, vAct));`);
  };
  m.customProgramCacheKey = () => 'anatomy-v1';
  return { material: m, uniforms };
}

function mats() {
  return {
    frame: new THREE.MeshStandardMaterial({ color: 0x24282a, roughness: 0.38, metalness: 0.55 }),
    frameEdge: new THREE.MeshStandardMaterial({ color: 0x3a3f41, roughness: 0.3, metalness: 0.7 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xb9bfc2, roughness: 0.22, metalness: 1 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x101111, roughness: 0.75, metalness: 0.05 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141515, roughness: 0.85, metalness: 0.05 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x161717, roughness: 0.7, metalness: 0.15 }),
    floor: new THREE.MeshStandardMaterial({ color: 0x2a2e2d, roughness: 0.92, metalness: 0 }),
    path: new THREE.LineDashedMaterial({ color: 0xfe6201, dashSize: 0.035, gapSize: 0.035, transparent: true, opacity: 0.7 })
  };
}

// 사각 파이프 (두 점 사이)
function tube(a, b, s, mat, parent) {
  const d = b.clone().sub(a), len = d.length();
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, s, s), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(V(1, 0, 0), d.normalize());
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
// 여러 점을 잇는 꺾인 파이프 (이음매는 정육면체로 메움)
function bent(pts, s, mat, parent) {
  for (let i = 0; i < pts.length - 1; i++) tube(pts[i], pts[i + 1], s, mat, parent);
  for (let i = 1; i < pts.length - 1; i++) { const c = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), mat); c.position.copy(pts[i]); c.castShadow = true; parent.add(c); }
}
function cyl(r, h, mat, axis = 'z') {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), mat);
  if (axis === 'z') m.rotation.x = Math.PI / 2; else if (axis === 'x') m.rotation.z = Math.PI / 2;
  m.castShadow = m.receiveShadow = true;
  return m;
}
function box(w, h, d, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}
// 원판 (z축 방향)
function plates(parent, M, pos, s, count = 2) {
  for (let i = 0; i < count; i++) {
    const pl = cyl(i ? 0.19 : 0.225, 0.04, M.plate, 'z'); pl.position.copy(pos).add(V(0, 0, (0.07 + i * 0.045) * s)); parent.add(pl);
    const hub = cyl(0.045, 0.045, M.frameEdge, 'z'); hub.position.copy(pl.position); parent.add(hub);
  }
}

// 두 관절 계산: 어깨 S, 손 H, 팔꿈치가 향할 방향 pole
function ik(S, H, a, b, pole) {
  const d = H.clone().sub(S); let len = d.length();
  len = Math.min(len, a + b - 0.001);
  const dir = d.normalize();
  const x = (a * a - b * b + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const perp = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
  return S.clone().add(dir.multiplyScalar(x)).add(perp.multiplyScalar(h));
}

// ============================================================
// 공통 무대
// ============================================================
// ============================================================
// 운동화 (발목 기준 좌표: x = 발끝 방향, y = 위, z = 옆) — A = 발목 높이(바닥 → 발목)
//  - 밑창: 발 모양 윤곽(뒤꿈치 둥글게, 앞쪽 넓게, 발끝 둥글게)을 두께로 뽑고 앞코를 살짝 들어 올림
//  - 갑피: 길이 방향(u) × 둘레(v) 곡면 — 뒤꿈치는 높고 발끝으로 갈수록 낮아짐, 위치별로 색을 칠함
// ============================================================
function makeSneaker(A) {
  const g = new THREE.Group(), G0 = -A;
  const XH = -0.078, XT = 0.196, LEN = XT - XH;
  // 발 윤곽 반폭 (t: 뒤꿈치 0 → 발끝 1)
  const halfW = (t) => {
    const base = 0.031 + 0.017 * Math.pow(Math.sin(Math.PI * Math.min(1, t / 0.78) * 0.5), 1.6) - (t > 0.78 ? 0.006 * ((t - 0.78) / 0.22) : 0) - (t > 0.3 && t < 0.55 ? 0.0035 * Math.sin(Math.PI * (t - 0.3) / 0.25) : 0);
    const capH = t < 0.11 ? Math.sqrt(Math.max(0, 1 - Math.pow(1 - t / 0.11, 2))) : 1;
    const capT = t > 0.8 ? Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.8) / 0.2, 2))) : 1;
    return base * capH * capT;
  };
  const toeSpring = (x) => (x > 0.12 ? 0.022 * Math.pow((x - 0.12) / (XT - 0.12), 2) : 0) + (x < -0.05 ? 0.006 * Math.pow((-0.05 - x) / 0.028, 2) : 0);
  const outline = (grow) => { const sh = new THREE.Shape(), N = 64; for (let i = 0; i <= N; i++) { const t = i / N; const x = XH + t * LEN, w = halfW(t) + grow; if (i === 0) sh.moveTo(x, -w); else sh.lineTo(x, -w); } for (let i = N; i >= 0; i--) { const t = i / N; sh.lineTo(XH + t * LEN, halfW(t) + grow); } return sh; };
  const soleLayer = (grow, h, y0, color, rough) => {
    const geo = new THREE.ExtrudeGeometry(outline(grow), { depth: h, bevelEnabled: true, bevelThickness: Math.min(0.004, h / 3), bevelSize: 0.003, bevelSegments: 2, curveSegments: 8 });
    geo.rotateX(-Math.PI / 2); geo.translate(0, y0, 0);
    const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + toeSpring(p.getX(i)));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 })); m.castShadow = true; g.add(m); return m;
  };
  soleLayer(0.002, 0.007, G0 + 0.002, 0x2a2c2f, 0.85);          // 밑창 (고무)
  soleLayer(0.004, 0.022, G0 + 0.011, 0xf6f5f1, 0.6);           // 중창 (흰 폼)
  // 갑피 높이 (밑창 위에서) — 뒤꿈치·발목 쪽이 높고 앞으로 낮아짐
  const upH = (t) => {
    const h = t < 0.3 ? 0.072 - 0.006 * Math.pow((0.3 - t) / 0.3, 2) : t < 0.62 ? 0.072 - 0.024 * Math.pow((t - 0.3) / 0.32, 1.3) : 0.048 - 0.022 * Math.pow((t - 0.62) / 0.38, 1.4);
    return h;
  };
  const Y0 = G0 + 0.03, segU = 140, segV = 72;
  const pos = [], col = [], idx = [];
  const C = { white: [0.93, 0.93, 0.92], gray: [0.78, 0.79, 0.8], orange: [0.996, 0.384, 0.004], dark: [0.12, 0.12, 0.13] };
  for (let i = 0; i <= segU; i++) {
    const t = i / segU, x = XH + 0.004 + t * (LEN - 0.01), w = halfW(t) * 0.97, h = upH(t), ts = toeSpring(x);
    for (let j = 0; j <= segV; j++) {
      const th = Math.PI * j / segV, sz = Math.cos(th), sy = Math.sin(th);
      // 단면: 옆은 거의 세워지고 위는 둥글게 (지수 < 1)
      const yy = Math.pow(sy, 0.55) * h, zz = Math.sign(sz) * Math.pow(Math.abs(sz), 0.8) * w;
      pos.push(x, Y0 + yy + ts, zz);
      // 색: 혀(발등 가운데)·앞코·뒤꿈치 덧댐은 연회색, 옆 주황 줄
      const side = Math.abs(sz), up = yy / Math.max(0.001, h);
      const sst = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
      const mix = (c1, c2, f) => c1.map((v, k) => v + (c2[k] - v) * f);
      let c = C.white;
      c = mix(c, C.gray, sst(0.84, 0.88, t) * (1 - sst(0.7, 0.78, up)));                 // 앞코
      c = mix(c, C.gray, (1 - sst(0.15, 0.19, t)) * (1 - sst(0.75, 0.83, up)));          // 뒤꿈치 덧댐
      c = mix(c, C.gray, sst(0.3, 0.34, t) * (1 - sst(0.62, 0.66, t)) * (1 - sst(0.32, 0.4, side)) * sst(0.86, 0.92, up)); // 혀
      const band = 0.62 - (t - 0.25) * 0.9;           // 옆 줄: 뒤에서 앞으로 비스듬히 내려감
      c = mix(c, C.orange, sst(0.22, 0.27, t) * (1 - sst(0.67, 0.72, t)) * sst(0.45, 0.58, side) * (1 - sst(0.09, 0.13, Math.abs(up - band))));
      col.push(...c);
    }
  }
  for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) { const a = i * (segV + 1) + j, b = a + segV + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const ug = new THREE.BufferGeometry(); ug.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ug.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); ug.setIndex(idx); ug.computeVertexNormals();
  const upper = new THREE.Mesh(ug, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide })); upper.castShadow = true; g.add(upper);
  // 발목 입구 (짙은 안감 + 테두리) — 다리가 들어가는 자리
  const tC = 0.2, xC = XH + tC * LEN, hC = upH(tC);
  const lining = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32), new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.8 }));
  lining.scale.set(0.047, 0.006, 0.036); lining.position.set(xC + 0.004, Y0 + hC - 0.001, 0); lining.rotation.z = -0.12; g.add(lining);
  // 뒤꿈치 고리
  const tab = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.028, 0.02, 2, 0.004), new THREE.MeshStandardMaterial({ color: 0xfe6201, roughness: 0.5 }));
  tab.position.set(XH + 0.003, Y0 + upH(0.02) + 0.006, 0); g.add(tab);
  // 신발끈: 발등 위로 교차
  const laceM = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.7 });
  for (let k = 0; k < 5; k++) {
    const t = 0.36 + k * 0.055, x = XH + t * LEN, y = Y0 + upH(t) + toeSpring(x) + 0.003;
    for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.004, 0.034), laceM); l.position.set(x, y, 0); l.rotation.y = 0.35 * s; l.rotation.z = -0.35; l.castShadow = true; g.add(l); }
  }
  return g;
}

function createStage(container, makeRig) {
  const M = mats();
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 50);

  scene.add(new THREE.HemisphereLight(0xf4f6f5, 0x1a1c1b, 0.45));
  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(2.6, 4.6, 3.2); key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 3, bottom: -1, near: 0.5, far: 12 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; scene.add(key);
  const rim = new THREE.DirectionalLight(0xff8a3d, 0.7); rim.position.set(-3, 2.4, -2.5); scene.add(rim);
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.35); fill.position.set(-1, 1.5, 4); scene.add(fill);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.6, 64), M.floor);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const gr = g.createRadialGradient(128, 128, 10, 128, 128, 128); gr.addColorStop(0, 'rgba(255,255,255,.10)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(c); })();
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2; glow.position.set(-0.25, 0.002, 0); scene.add(glow);

  // 바닥 로고: 짐스테이션 로고를 고무 매트에 인쇄한 것처럼 (그림자도 받음)
  const LOGO_URL = 'assets/gymstation/logo-orange.png';
  const logoMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.9, roughness: 0.85, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2 * 230 / 600), logoMat);
  logo.rotation.x = -Math.PI / 2; logo.receiveShadow = true; logo.renderOrder = 1; logo.visible = false; scene.add(logo);
  new THREE.TextureLoader().load(LOGO_URL, (tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); logoMat.map = tex; logoMat.needsUpdate = true; logo.visible = true; render(); });

  // 손잡이가 지나가는 길 (점선)
  const path = new THREE.Line(new THREE.BufferGeometry(), M.path); scene.add(path);
  const setPath = (pts) => { path.geometry.setFromPoints(pts); path.computeLineDistances(); };

  // ---------------- 사람 ----------------
  const human = { ready: false };
  const anat = anatomyMaterial();
  const clayMat = new THREE.MeshStandardMaterial({ color: 0xcfbfac, roughness: 0.86, metalness: 0 });
  const wpos = (o) => o.getWorldPosition(new THREE.Vector3());
  const tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion();
  // 뼈를 돌려서 자식 뼈(child)가 목표 지점을 향하게 함
  function aim(bone, child, target) {
    bone.updateWorldMatrix(true, true);
    const b = wpos(bone), c = wpos(child);
    const cur = c.sub(b).normalize(), des = target.clone().sub(b).normalize();
    if (cur.lengthSq() < 1e-8 || des.lengthSq() < 1e-8) return;
    const dq = tmpQ.setFromUnitVectors(cur, des);
    const bw = bone.getWorldQuaternion(new THREE.Quaternion());
    const pw = bone.parent.getWorldQuaternion(tmpQ2);
    bone.quaternion.copy(pw.invert().multiply(dq.multiply(bw)));
    bone.updateWorldMatrix(false, true);
  }
  // 기본 자세로 되돌리고 골반을 지정 위치에
  function resetBody(pelvisAt) {
    const { root, B, rest } = human;
    rest.forEach((q, b) => b.quaternion.copy(q));
    root.position.set(0, 0, 0); root.updateWorldMatrix(true, true);
    const pel = wpos(B.pelvis);
    root.position.set(pelvisAt.x - pel.x, pelvisAt.y - pel.y, -pel.z);
    root.updateWorldMatrix(true, true);
  }
  function moveBody(t) { human.root.position.add(t); human.root.updateWorldMatrix(true, true); }
  // 다리: 엉덩이 → 무릎 → 발목 (무릎은 pole 방향으로), 발은 바닥과 평행
  function leg(side, ankleTarget, pole, footDir = V(1, 0, 0)) {
    const { B, len } = human, x = side < 0 ? '_l' : '_r';
    const T = wpos(B['thigh' + x]);
    const K = ik(T, ankleTarget, len.thigh, len.shin, pole);
    aim(B['thigh' + x], B['calf' + x], K);
    aim(B['calf' + x], B['foot' + x], ankleTarget);
    const Af = wpos(B['foot' + x]);
    aim(B['foot' + x], B['ball' + x], Af.clone().add(footDir.clone().multiplyScalar(len.foot)).setY(Math.max(Af.y - len.foot * 0.55, ankleTarget.y - len.ankleH + 0.02)));
  }
  // 뼈의 월드 방향을 통째로 지정: 기본 자세의 (뼈 방향, 앞) → 새 (뼈 방향, 앞)
  const frameQ = (a, f) => { const A = a.clone().normalize(), F = f.clone().sub(A.clone().multiplyScalar(f.dot(A))).normalize(), S = A.clone().cross(F); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(A, F, S)); };
  function setWorldQ(bone, qw) { bone.parent.updateWorldMatrix(true, false); const pw = bone.parent.getWorldQuaternion(new THREE.Quaternion()); bone.quaternion.copy(pw.invert().multiply(qw)); bone.updateWorldMatrix(false, true); }
  function orientBone(bone, axisW, frontW) { const r = human.restW.get(bone); const d = frameQ(axisW, frontW).multiply(frameQ(r.axis, V(1, 0, 0)).invert()); setWorldQ(bone, d.multiply(r.q.clone())); }
  // 다리(비틀림 없음): 무릎뼈는 pole 쪽을 향하고, 발은 footQ(월드 회전)만큼 기본 자세에서 돌린 방향으로 고정
  function legFlat(side, ankleTarget, pole, footQ) {
    const { B, len } = human, x = side < 0 ? '_l' : '_r';
    const T = wpos(B['thigh' + x]);
    const K = ik(T, ankleTarget, len.thigh, len.shin, pole);
    orientBone(B['thigh' + x], K.clone().sub(T), pole);
    orientBone(B['calf' + x], ankleTarget.clone().sub(wpos(B['calf' + x])), pole);
    setWorldQ(B['foot' + x], footQ.clone().multiply(human.restW.get(B['foot' + x]).q));
  }
  // 팔: 어깨 → 팔꿈치 → 손(주먹이 G를 쥠). 팔꿈치가 몸통 안으로 들어가지 않게 바깥쪽 유지
  function arm(side, G, pole) {
    const { B, len } = human, x = side < 0 ? '_l' : '_r';
    const S = wpos(B['upperarm' + x]);
    const solve = (t) => ik(S, G, len.upper, len.fore + len.palm, pole.clone().add(V(0, 0, t * side)).normalize());
    const inside = (e) => Math.abs(S.z) + 0.03 - Math.abs(e.z);   // > 0 이면 팔꿈치가 몸통 쪽으로 들어감
    let E = solve(0);
    if (inside(E) > 0) {
      // 필요한 만큼만 바깥으로: 이분 탐색으로 최소 보정값을 찾아 자세가 끊기지 않고 연속으로 바뀜
      let lo = 0, hi = 3;
      if (inside(solve(hi)) <= 0) { for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (inside(solve(m)) > 0) lo = m; else hi = m; } }
      E = solve(hi);
    }
    aim(B['upperarm' + x], B['lowerarm' + x], E);
    const Ew = wpos(B['lowerarm' + x]);
    const dir = G.clone().sub(Ew).normalize();
    aim(B['lowerarm' + x], B['hand' + x], Ew.clone().add(dir.clone().multiplyScalar(len.fore)));
    const Wp = wpos(B['hand' + x]);
    aim(B['hand' + x], B['middle_01' + x], Wp.clone().add(dir.multiplyScalar(0.1)));
    return E;
  }
  // 손은 모든 운동에서 주먹: 기본 자세에서 손가락마다 손바닥 쪽으로 접히는 축을 찾아 두고 그 축으로 접음
  function setupFist() {
    const { root, rest } = human; const g = (n) => root.getObjectByName(n);
    const axes = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
    const plan = [];
    for (const sfx of ['_l', '_r']) {
      rest.forEach((q, b) => b.quaternion.copy(q)); root.updateWorldMatrix(true, true);
      const hp = wpos(g('hand' + sfx));
      const inward = V(0, 0, -Math.sign(hp.z));
      const pick = (bone, child, toward) => {
        let best = null, bestScore = -1e9; const r = bone.quaternion.clone(), c0 = wpos(child);
        for (const ax of axes) {
          bone.quaternion.copy(r).multiply(new THREE.Quaternion().setFromAxisAngle(ax, 0.7)); bone.updateWorldMatrix(false, true);
          const sc = wpos(child).sub(c0).dot(toward); if (sc > bestScore) { bestScore = sc; best = ax; }
        }
        bone.quaternion.copy(r); bone.updateWorldMatrix(false, true); return best;
      };
      // 손바닥 방향: (엄지 쪽 방향) × (손가락 방향), 오른손/왼손은 부호가 반대
      const hand = g('hand' + sfx), fDir = wpos(g('middle_01' + sfx)).sub(wpos(hand)).normalize();
      const tSide = wpos(g('index_01' + sfx)).sub(wpos(g('pinky_01' + sfx))).normalize();
      const palm = (sfx === '_r' ? tSide.clone().cross(fDir) : fDir.clone().cross(tSide)).normalize();
      // 혹시 부호가 반대면 엄지 위치로 바로잡기 (엄지는 손바닥 쪽에 있음)
      if (wpos(g('thumb_03' + sfx)).sub(wpos(hand)).dot(palm) < -0.005) palm.negate();
      human.palm = human.palm || {}; human.palm[sfx] = palm.clone();
      // 마디마다: 그 마디가 손바닥 쪽으로 접히는 회전축을 뼈 자체 좌표로 변환
      const curlAxis = (bone, child, toward) => {
        const d = wpos(child).sub(wpos(bone)).normalize();
        const w = d.clone().cross(toward).normalize();
        const q = new THREE.Quaternion(); bone.getWorldQuaternion(q);
        return w.applyQuaternion(q.invert()).normalize();
      };
      // 꽉 쥔 주먹: 모델 손가락은 꽉 접으면 살이 찢어져 보여서, 네 손가락은 접어 숨기고 매끈한 주먹 덩어리를 손에 붙임
      const side = fDir.clone().cross(palm).normalize(), H0 = wpos(hand);
      const toW = (x, y, z) => H0.clone().add(fDir.clone().multiplyScalar(x)).add(palm.clone().multiplyScalar(y)).add(side.clone().multiplyScalar(z));
      const fist = new THREE.Group(); hand.add(fist);
      const hq = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
      const cap = (p0, p1, r) => {   // 두 점(손 좌표) 사이 둥근 캡슐
        const A = toW(...p0), B2 = toW(...p1), d = B2.clone().sub(A);
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.001, d.length()), 6, 14), clayMat); m.castShadow = true;
        const wq = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
        m.quaternion.copy(hq.clone().multiply(wq)); m.position.copy(hand.worldToLocal(A.clone().add(B2).multiplyScalar(0.5))); fist.add(m);
      };
      const rows = { index: 0.0118, middle: 0.0122, ring: 0.0115, pinky: 0.0098 }, kz = {};
      let zMin = 9, zMax = -9, xMid = 0;
      for (const fn in rows) {
        const k = wpos(g(fn + '_01' + sfx)).sub(H0), x = k.dot(fDir), y = k.dot(palm), z = k.dot(side), r = rows[fn], f = fn === 'pinky' ? 0.82 : 1;
        // 첫 마디: 손가락 뿌리 관절에서 손바닥 쪽으로 꺾여 내려감 / 둘째 마디: 손바닥 쪽으로 다시 꺾여 손목 방향으로
        cap([x + 0.004, y + 0.002, z], [x + 0.006, y + 0.036 * f, z], r);
        cap([x + 0.002, y + 0.04 * f, z], [x - 0.028 * f, y + 0.042 * f, z], r * 0.95);
        zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); xMid += x / 4; kz[fn] = [x, y, z];
      }
      // 손가락 안쪽 빈 곳을 채우는 덩어리 (손바닥과 접힌 손가락 사이)
      const fill = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.034, zMax - zMin + 0.012, 3, 0.012), clayMat); fill.castShadow = true;
      fill.quaternion.copy(hq.clone().multiply(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fDir, palm, side))));
      fill.position.copy(hand.worldToLocal(toW(xMid - 0.018, 0.022, (zMin + zMax) / 2))); fist.add(fill);
      human.fistMesh = human.fistMesh || {}; human.fistMesh[sfx] = fill;
      // 엄지: 첫 관절에서 앞으로 나와 검지·중지 둘째 마디 위를 가로질러 덮음 (모델 엄지 끝 두 마디는 숨김)
      { const t = wpos(g('thumb_02' + sfx)).sub(H0), tx = t.dot(fDir), ty = t.dot(palm), tz = t.dot(side);
        const P1 = [tx + 0.022, Math.max(ty, 0.03) + 0.014, tz * 0.6 + kz.index[2] * 0.4], P2 = [kz.index[0] - 0.014, 0.054, (kz.index[2] + kz.middle[2]) / 2];
        cap([tx, ty, tz], P1, 0.0125); cap(P1, P2, 0.0112); g('thumb_02' + sfx).scale.setScalar(0.001); }
      for (const fn of ['index', 'middle', 'ring', 'pinky']) { const b1 = g(fn + '_01' + sfx); b1.scale.setScalar(0.001); }
      // 엄지: 손바닥 앞을 가로질러 검지·중지 위를 덮음
      const t1 = g('thumb_01' + sfx), t2 = g('thumb_02' + sfx), t3 = g('thumb_03' + sfx);
      const acrossT = palm.clone().multiplyScalar(0.7).add(tSide.clone().multiplyScalar(-0.7)).normalize();
      const ta = curlAxis(t2, t3, acrossT);
      plan.push([t1, curlAxis(t1, t2, acrossT), 0.15]);
    }
    rest.forEach((q, b) => b.quaternion.copy(q)); root.updateWorldMatrix(true, true);
    human.fist = plan;
  }
  function applyFist() { for (const [b, ax, a] of human.fist) b.quaternion.copy(human.rest.get(b)).multiply(new THREE.Quaternion().setFromAxisAngle(ax, a)); }

  const ctx = { THREE, V, M, scene, human, anat, wpos, aim, resetBody, moveBody, leg, legFlat, arm, applyFist, setPath, tube, bent, cyl, box, plates, ik };
  const rig = makeRig(ctx);
  const lp = rig.logoAt || V(rig.target.x, 0, 1.05); logo.position.set(lp.x, 0.004, lp.z);
  for (const [k, v] of Object.entries(rig.muscles || {})) anat.uniforms.uAct.value[MUSCLE[k]] = v;

  const draco = new DRACOLoader().setDecoderPath(DRACO_URL);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const loadP = new Promise((resolve, reject) => loader.load(HUMAN_URL, (g) => { try { setupHuman(g.scene); resolve(); } catch (e) { reject(e); } }, undefined, reject));
  function setupHuman(root) {
    root.rotation.y = Math.PI / 2; // 모델 정면(+z) → 기구 앞쪽(+x)
    root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; o.material = o.geometry.attributes._muscle ? anat.material : clayMat; } });
    scene.add(root);
    const B = {};
    ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
      'middle_01_l', 'middle_01_r', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r'].forEach((n) => { B[n] = root.getObjectByName(n); if (!B[n]) throw Error('bone ' + n); });
    const rest = new Map(); root.traverse((o) => { if (o.isBone) rest.set(o, o.quaternion.clone()); });
    root.updateWorldMatrix(true, true);
    const d = (a, b) => wpos(B[a]).distanceTo(wpos(B[b]));
    const len = {
      upper: d('upperarm_l', 'lowerarm_l'), fore: d('lowerarm_l', 'hand_l'), palm: d('hand_l', 'middle_01_l') * 0.9,
      thigh: d('thigh_l', 'calf_l'), shin: d('calf_l', 'foot_l'), ankleH: wpos(B.foot_l).y, foot: d('foot_l', 'ball_l')
    };
    Object.assign(human, { root, B, rest, len });
    // 얼굴 없는 짙은 캐릭터: 몸은 무광 짙은 색, 머리는 동그란 검은 구로 덮음
    if (rig.style !== 'clay') {   // 모든 운동 기본: 얼굴 없는 짙은 캐릭터
      anat.material.color.set(0x2b2c30); anat.material.roughness = 0.72; clayMat.color.set(0x2b2c30); clayMat.roughness = 0.72;
    }
    // 다리 뼈의 기본 자세 방향(월드): 뼈 방향 + 앞(+x) — 다리를 비틀림 없이 돌리는 데 사용
    human.restW = new Map();
    for (const x of ['_l', '_r']) for (const [b, c] of [['thigh', 'calf'], ['calf', 'foot'], ['foot', 'ball']]) { const bone = B[b + x]; human.restW.set(bone, { q: bone.getWorldQuaternion(new THREE.Quaternion()), axis: wpos(B[c + x]).sub(wpos(bone)).normalize() }); }
    setupFist();
    // 얼굴 없는 캐릭터: 머리·손·발을 동그란 공으로 — 원래 머리·손·발은 뼈 크기를 0에 가깝게 줄여 숨기고, 그 자리에 공을 붙임
    if (rig.style !== 'clay') {   // 모든 운동 기본: 얼굴 없는 짙은 캐릭터
      const S0 = 0.001;
      const attachBall = (bone, center, r, mat) => {
        bone.scale.setScalar(S0); root.updateWorldMatrix(true, true);
        const m = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 28), mat); m.castShadow = true;
        m.position.copy(bone.worldToLocal(center.clone())); m.scale.setScalar(1 / S0); bone.add(m); return m;
      };
      rest.forEach((q, b) => b.quaternion.copy(q)); root.updateWorldMatrix(true, true);
      const headC = wpos(B.head).add(V(0.022, 0.078, 0));
      const handC = {}, footC = {};
      for (const x of ['_l', '_r']) {
        const h = wpos(B['hand' + x]), hd = wpos(B['middle_01' + x]).sub(h).normalize(); handC[x] = { c: h.clone().add(hd.clone().multiplyScalar(0.062)), d: hd };   // 손: 손목에서 쥐는 지점(약 8cm)까지 이어지는 둥근 주먹
        // 발: 뒤꿈치~발끝 길이의 납작하고 긴 타원 (발 방향 = 발목→발가락 뿌리, 바닥과 수평)
        const a = wpos(B['foot' + x]), t = wpos(B['ball' + x]), dir = t.clone().sub(a).setY(0).normalize();
        footC[x] = { c: a.clone().add(dir.clone().multiplyScalar(0.055)).setY(0.044), dir };
      }
      // 머리: 몸과 같은 색, 실제 머리 비율의 달걀형 (세로 길고, 앞뒤보다 옆이 좁음) — 기본 자세의 방향에 맞춰 붙임
      const head = attachBall(B.head, headC, 1, clayMat);
      head.scale.set(0.104 / S0, 0.122 / S0, 0.09 / S0);
      head.quaternion.copy(B.head.getWorldQuaternion(new THREE.Quaternion()).invert());
      // 목: 머리 원래 모양을 숨기면 목 윗부분이 가늘게 빨려 들어가므로, 목 굵기 원통으로 머리까지 이어 줌
      { const nk0 = wpos(B.neck_01), top = headC.clone().add(V(-0.01, -0.04, 0)), d = top.clone().sub(nk0);
        const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, d.length(), 6, 20), clayMat); neck.castShadow = true;
        const mid = nk0.clone().add(top).multiplyScalar(0.5);
        neck.position.copy(B.head.worldToLocal(mid.clone())); neck.scale.setScalar(1 / S0);
        neck.quaternion.copy(B.head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())));
        B.head.add(neck); }
      for (const x of ['_l', '_r']) {
        const fist = attachBall(B['hand' + x], handC[x].c, 1, clayMat);
        fist.scale.set(0.046 / S0, 0.064 / S0, 0.042 / S0);          // 손 방향(세로)으로 조금 긴 타원
        fist.quaternion.copy(B['hand' + x].getWorldQuaternion(new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), handC[x].d)));
        human.fistMesh[x] = fist;
        // 운동화: 발 뼈에 붙임 (흰 갑피 + 흰 중창 + 짙은 밑창 + 주황 옆줄 + 끈 + 발목 입구)
        const foot = B['foot' + x], A0 = wpos(foot), dir = footC[x].dir, up = V(0, 1, 0);
        foot.scale.setScalar(S0); root.updateWorldMatrix(true, true);
        const shoe = new THREE.Group(); shoe.position.copy(foot.worldToLocal(A0.clone())); shoe.scale.setScalar(1 / S0);
        shoe.quaternion.copy(foot.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, up, dir.clone().cross(up).normalize()))));
        foot.add(shoe);
        shoe.add(makeSneaker(A0.y));
      }
    }
    rig.fit();
    human.ready = true;
  }

  // ---------------- 카메라 ----------------
  const target = rig.target;
  const VIEWS = rig.views;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enablePan = false; controls.enableDamping = false;
  controls.minDistance = 2.2; controls.maxDistance = 7;
  controls.minPolarAngle = 0.35; controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.addEventListener('change', () => render());
  let fitK = 1;
  function placeView(name) { const v = VIEWS[name] || VIEWS.diag; camera.position.copy(target).add(v.clone().sub(target).multiplyScalar(fitK)); controls.update(); }
  let tween = 0;
  function setView(name) {
    const v = VIEWS[name]; if (!v) return;
    const from = camera.position.clone(), to = target.clone().add(v.clone().sub(target).multiplyScalar(fitK));
    const a = from.clone().sub(target), b = to.clone().sub(target), t0 = performance.now(), dur = 700;
    const sa = new THREE.Spherical().setFromVector3(a), sb = new THREE.Spherical().setFromVector3(b);
    let dTheta = sb.theta - sa.theta; if (dTheta > Math.PI) dTheta -= 2 * Math.PI; if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    cancelAnimationFrame(tween);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const sp = new THREE.Spherical(sa.radius + (sb.radius - sa.radius) * e, sa.phi + (sb.phi - sa.phi) * e, sa.theta + dTheta * e);
      camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sp)); controls.update(); render();
      if (k < 1) tween = requestAnimationFrame(step);
    };
    tween = requestAnimationFrame(step);
  }
  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false); camera.aspect = w / h;
    const nk = w / h < 1.15 ? 1.32 : 1;
    if (nk !== fitK) { camera.position.sub(target).multiplyScalar(nk / fitK).add(target); fitK = nk; controls.update(); }
    camera.updateProjectionMatrix(); render();
  }
  const ro = new ResizeObserver(resize); ro.observe(container);

  // ---------------- 동작 ----------------
  let last = { p: 0, ph: 0 };
  function pose(p, ph) {
    last = { p, ph };
    rig.poseMachine(p);
    if (human.ready) { rig.poseHuman(p); }
    anat.uniforms.uWork.value = ph === 1 || ph === 2 ? 1 : ph === 3 ? 0.55 : 0.15;
    render();
  }
  function render() { renderer.render(scene, camera); }
  placeView('diag'); resize(); pose(0, 0);
  loadP.then(() => pose(last.p, last.ph)).catch((e) => console.error('human load failed', e));
  return {
    draw: pose, ready: loadP, setView,
    dispose() { cancelAnimationFrame(tween); pmrem.dispose(); draco.dispose(); ro.disconnect(); controls.dispose(); renderer.dispose(); renderer.domElement.remove(); }
  };
}

// ============================================================
// 기구 1: 원판식 하이 로우 (LEXCO MasterPro)
// ============================================================
function highRowRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const T = 0.075, Y0 = 0.04;
  const P = V(-0.9, 1.9);   // 레버 회전축 (머리 뒤 위쪽)
  let R = 1.36;             // 회전축 → 손잡이 길이 (체형에 맞춰 다시 계산)
  let A0 = -15 * Math.PI / 180, A1 = -45 * Math.PI / 180;
  for (const z of [-0.55, 0.55]) tube(V(-1.55, Y0, z), V(0.72, Y0, z * 0.62), T, M.frame, mach);
  tube(V(-1.55, Y0, -0.55), V(-1.55, Y0, 0.55), T, M.frame, mach);
  tube(V(0.72, Y0, -0.34), V(0.72, Y0, 0.34), T, M.frame, mach);
  tube(V(-0.35, Y0, -0.5), V(-0.35, Y0, 0.5), T, M.frame, mach);
  tube(V(-0.35, Y0, 0), V(0.72, Y0, 0), T, M.frame, mach);
  for (const s of [-1, 1]) {
    const z = 0.5 * s;
    tube(V(-1.5, Y0, z), V(-0.93, 1.92, z), T, M.frame, mach);
    bent([V(-0.36, Y0, z), V(-0.48, 0.78, z), V(-0.78, 1.28, z), V(-0.88, 1.88, z)], T, M.frame, mach);
    tube(V(-1.27, 0.78, z), V(-0.48, 0.78, z), T * 0.9, M.frame, mach);
    const horn = cyl(0.026, 0.22, M.chrome, 'z'); horn.position.set(-0.98, 0.62, z + 0.13 * s); mach.add(horn);
    const horn2 = cyl(0.026, 0.22, M.chrome, 'z'); horn2.position.set(-1.12, 1.08, z + 0.13 * s); mach.add(horn2);
    const hub = cyl(0.075, 0.13, M.frameEdge, 'z'); hub.position.set(P.x, P.y, z); mach.add(hub);
    const cap = cyl(0.03, 0.15, M.chrome, 'z'); cap.position.set(P.x, P.y, z); mach.add(cap);
  }
  tube(V(-0.93, 2.0, -0.56), V(-0.93, 2.0, 0.56), T, M.frame, mach);
  tube(V(-0.78, 1.28, -0.5), V(-0.78, 1.28, 0.5), T * 0.9, M.frame, mach);
  tube(V(-1.05, 2.06, 0), V(0.15, 2.06, 0), 0.09, M.frame, mach);
  tube(V(-0.93, 2.0, 0), V(-1.05, 2.06, 0), 0.09, M.frame, mach);
  // 좌석 (높이 조절식)
  tube(V(-0.02, Y0, 0), V(-0.02, 0.36, 0), 0.07, M.frame, mach);
  const seatG = new THREE.Group(); mach.add(seatG);
  const seatPost = box(0.05, 0.42, 0.05, M.chrome); seatPost.position.set(-0.02, 0.3, 0); seatG.add(seatPost);
  const seat = box(0.44, 0.08, 0.36, M.pad); seat.position.set(0.02, 0.53, 0); seatG.add(seat);
  const seatBase = box(0.38, 0.03, 0.3, M.frame); seatBase.position.set(0.02, 0.48, 0); seatG.add(seatBase);
  // 허벅지 고정 패드 (높이 조절식)
  tube(V(0.6, Y0, 0), V(0.6, 0.5, 0), 0.065, M.frame, mach);
  const padG = new THREE.Group(); mach.add(padG);
  const padPost = box(0.045, 0.4, 0.045, M.chrome); padPost.position.set(0.6, 0.5, 0); padG.add(padPost);
  bent([V(0.6, 0.66, 0), V(0.42, 0.82, 0)], 0.06, M.frame, padG);
  for (const s of [-1, 1]) { const roll = cyl(0.062, 0.2, M.pad, 'z'); roll.position.set(0.4, 0.8, 0.13 * s); padG.add(roll); }
  const rollAxle = cyl(0.02, 0.06, M.chrome, 'z'); rollAxle.position.set(0.4, 0.8, 0); padG.add(rollAxle);

  // 레버 (좌우 따로) — 길이 R이 바뀌면 다시 만듦
  const GZ = 0.27;
  let levers = [];
  function buildLevers() {
    for (const lv of levers) { scene.remove(lv.pivot); lv.pivot.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
    levers = [];
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(P.x, P.y, 0.42 * s); scene.add(pivot);
      const armG = new THREE.Group(); pivot.add(armG);
      const dz = (GZ - 0.42) * s;
      tube(V(-0.42, 0, 0), V(R - 0.08, 0, dz), 0.08, M.frame, armG);
      tube(V(R - 0.1, 0.02, dz), V(R, -0.04, dz), 0.06, M.frame, armG);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.17, 18), M.rubber);
      grip.position.set(R + 0.005, -0.12, dz); grip.rotation.z = 0.25; grip.castShadow = true; armG.add(grip);
      const gripEnd = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 18), M.chrome); gripEnd.position.set(R + 0.027, -0.205, dz); gripEnd.rotation.z = 0.25; armG.add(gripEnd);
      const horn = cyl(0.026, 0.26, M.chrome, 'z'); horn.position.set(-0.42, 0, 0.13 * s); armG.add(horn);
      plates(armG, M, V(-0.42, 0, 0), s);
      levers.push({ pivot, armG, s });
    }
  }
  buildLevers();
  const handWorld = (ang, s, z = GZ) => { const lx = R + 0.005, ly = -0.12, c = Math.cos(ang), n = Math.sin(ang); return V(P.x + lx * c - ly * n, P.y + lx * n + ly * c, z * s); };
  const pathPts = () => { const pts = []; for (let i = 0; i <= 40; i++) pts.push(handWorld(A0 + (A1 - A0) * i / 40, 1, GZ + 0.12)); return pts; };
  setPath(pathPts());

  // 앉은 자세: 상체 살짝 뒤로, 허벅지는 패드 아래, 발은 바닥
  function poseBody(p) {
    const { B, len } = human;
    resetBody(V(0.02, human.hipY, 0));
    const lean = 0.07 + 0.05 * p;
    const sp = wpos(B.spine_01), L = wpos(B.neck_01).distanceTo(sp);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(-Math.sin(lean) * L, Math.cos(lean) * L, 0)));
    const nk = wpos(B.neck_01);
    aim(B.neck_01, B.head, nk.clone().add(V(0.02, wpos(B.head).distanceTo(nk), 0)));
    for (const [c, u] of [['clavicle_l', 'upperarm_l'], ['clavicle_r', 'upperarm_r']]) aim(B[c], B[u], wpos(B[u]).add(V(-0.035 * p, -0.02 * p + 0.01, 0)));
    for (const s of [-1, 1]) {
      const Tp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      const K = Tp.clone().add(V(len.thigh * Math.cos(-0.05), len.thigh * Math.sin(-0.05), 0.02 * s));
      const dy = K.y - len.ankleH;
      const A = dy < len.shin ? V(K.x + Math.min(0.3, Math.sqrt(len.shin * len.shin - dy * dy)), len.ankleH, K.z + 0.01 * s) : K.clone().add(V(0.03, -len.shin, 0));
      leg(s, A, V(1, 0.2, 0.15 * s).normalize());
    }
  }

  return {
    muscles: { lats: 1, midback: 0.8, drear: 0.75, biceps: 0.65 },
    logoAt: V(0.1, 0, -0.95),   // 바닥 로고: 기구 뒤쪽 바닥 (카메라가 높아 앞쪽 바닥은 화면 밖)
    target: V(-0.25, 1.05, 0),
    views: { side: V(-0.2, 1.3, 3.75), front: V(3.2, 1.4, 0.5), diag: V(2.1, 1.75, 2.6), back: V(-3.3, 1.65, 1.2) },
    // 실제 하이 로우 궤적에 맞춰 좌석 높이·레버 길이·각도를 계산
    //  시작: 팔을 위·앞으로 거의 다 뻗음(어깨에서 약 42° 위) / 끝: 손은 윗가슴 앞, 팔꿈치는 옆구리 뒤·바깥
    fit() {
      const { B, len } = human;
      human.hipY = 0.65; poseBody(0);
      const S0 = wpos(B.upperarm_r), shH = S0.y - human.hipY;
      const dz = GZ - Math.abs(S0.z);
      const reach = Math.sqrt(Math.pow((len.upper + len.fore + len.palm) * 0.96, 2) - dz * dz);
      const th = 42 * Math.PI / 180;
      const a = { x: reach * Math.cos(th), y: reach * Math.sin(th) }, b = { x: 0.14, y: -0.13 };
      const c = (b.x * b.x + b.y * b.y - a.x * a.x - a.y * a.y) / 2;
      let Sy = P.y - (c - (b.x - a.x) * (P.x - S0.x)) / (b.y - a.y);
      human.hipY = Math.min(0.85, Math.max(0.5, Sy - shH)); Sy = human.hipY + shH;
      const G0 = { x: S0.x + a.x, y: Sy + a.y }, G1 = { x: S0.x + b.x, y: Sy + b.y };
      const dist = Math.hypot(G0.x - P.x, G0.y - P.y);
      R = Math.sqrt(Math.max(0.01, dist * dist - 0.0144)) - 0.005;
      const off = Math.atan2(-0.12, R + 0.005);
      A0 = Math.atan2(G0.y - P.y, G0.x - P.x) - off;
      A1 = Math.atan2(G1.y - P.y, G1.x - P.x) - off;
      buildLevers();
      seatG.position.y = human.hipY - 0.085 - 0.57;
      padG.position.y = human.hipY + 0.07 + 0.065 - 0.8;
      setPath(pathPts());
    },
    poseMachine(p) { const ang = A0 + (A1 - A0) * p; for (const lv of levers) lv.armG.rotation.z = ang; },
    poseHuman(p) {
      const ang = A0 + (A1 - A0) * p;
      poseBody(p); applyFist();
      for (const s of [-1, 1]) arm(s, handWorld(ang, s), V(-0.55, -0.8, 0.32 * s).normalize());
    }
  };
}

// ============================================================
// 기구 2: 체스트 서포트 티바 로우 (원판식)
// ============================================================
function tBarRowRig(ctx) {
  // 체스트 서포트 티바 로우 (원판식) — 실제 사용 영상 기준
  //  - 발판은 맨 뒤, 레버 회전축은 발판 바로 앞(발 근처, 바닥 가까이)
  //  - 레버는 1.5m 이상 길게 앞으로 뻗고, 손잡이는 어깨 아래, 원판은 맨 앞 끝
  //  - 몸은 발끝부터 머리까지 일직선으로 약 35° 기울어지고, 가슴을 패드에 댐
  //  - 패드는 앞쪽 바닥에서 비스듬히 올라온 A자 다리가 받치고, 뒤로는 회전축 쪽으로 받침 빔
  //  - 당기면 레버 앞쪽이 뒤 회전축을 중심으로 올라가 손잡이가 거의 수직으로 가슴까지 올라옴
  const { scene, M, human, wpos, aim, resetBody, moveBody, leg, arm, applyFist, setPath } = ctx;
  const T = 0.08, Y0 = 0.04;
  const TILT = 42 * Math.PI / 180;                       // 몸·패드 기울기
  const u = V(Math.cos(TILT), Math.sin(TILT)), n = V(-Math.sin(TILT), Math.cos(TILT));
  const PADL = 0.5, PADT = 0.09;
  const FOOT_X = -1.0, PLATE_TOP = 0.09;                  // 발 위치(발목 x)와 발판 윗면 높이
  const GZ = 0.2, GY = 0.08;                              // 손잡이 좌우 위치 / 레버 위로 올라온 높이
  const HORN = 0.55, PLATE_AT = 0.36;                     // 원판 봉 길이 / 원판 위치 (손잡이 끝에서 앞으로)
  let mach = null, lever = null, P = V(-0.8, 0.14), R = 1.3, A0 = 0.3, A1 = 0.55;
  let padCenter = V(0, 1), padLow = V(0, 1), legsA = [], brace = [];

  // 일직선 자세: 발 → 엉덩이 → 어깨가 한 줄, 가슴은 패드에
  function poseBody(p) {
    const { B, len } = human;
    resetBody(V(0, 1.0, 0));
    const tilt = TILT + 0.03 * p;                         // 당길 때 가슴을 살짝 듦
    const d = V(Math.cos(tilt), Math.sin(tilt));
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(d));
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(d));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(Math.cos(tilt + 0.25), Math.sin(tilt + 0.25)).multiplyScalar(hl)));
    for (const [c, uu] of [['clavicle_l', 'upperarm_l'], ['clavicle_r', 'upperarm_r']]) aim(B[c], B[uu], wpos(B[uu]).add(n.clone().multiplyScalar(0.035 * p)).add(d.clone().multiplyScalar(-0.02 * p)));
    // 다리: 몸통과 일직선으로 뒤·아래로 쭉 (무릎 아주 살짝)
    const L = (len.thigh + len.shin) * 0.985;
    for (const s of [-1, 1]) {
      const hp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      leg(s, hp.clone().sub(V(Math.cos(TILT), Math.sin(TILT)).multiplyScalar(L)).setZ(0.15 * s), V(Math.sin(TILT), -Math.cos(TILT), 0.15 * s).normalize(), V(1, 0, 0)); // 무릎은 몸 앞쪽(바닥 쪽)으로
    }
    // 발목이 발판 위 정해진 자리에 오도록 몸 전체를 옮김
    const al = wpos(B.foot_l), ar = wpos(B.foot_r);
    const ank = al.add(ar).multiplyScalar(0.5);
    moveBody(V(FOOT_X - ank.x, PLATE_TOP + len.ankleH - ank.y, 0));
  }

  function build() {
    if (mach) { scene.remove(mach); mach.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
    mach = new THREE.Group(); scene.add(mach);
    // 가슴 패드 (몸과 같은 기울기)
    const pad = box(PADL, PADT, 0.32, M.pad); pad.position.copy(padCenter); pad.rotation.z = TILT; mach.add(pad);
    const base = box(PADL * 0.75, 0.04, 0.2, M.frameEdge); base.position.copy(padCenter).add(n.clone().multiplyScalar(-PADT / 2 - 0.02)); base.rotation.z = TILT; mach.add(base);
    // 앞쪽 A자 다리: 패드 아래 → 앞쪽 바닥 (레버는 두 다리 사이로 지나감)
    for (const [a, b] of legsA) tube(a, b, T, M.frame, mach);
    tube(legsA[0][1], legsA[1][1], 0.06, M.frame, mach);
    for (const [, b] of legsA) { const ft = box(0.16, 0.02, 0.1, M.rubber); ft.position.set(b.x, 0.01, b.z); mach.add(ft); }
    // 뒤쪽 받침 빔: 패드 아래 → 회전축 받침 (두 다리 사이)
    tube(brace[0], brace[1], 0.06, M.frame, mach);
    // 바닥 프레임: 회전축 받침 ↔ 앞 다리
    tube(V(P.x, Y0), V(legsA[0][1].x, Y0), 0.07, M.frame, mach);
    // 회전축 받침대 + 노란 핀
    tube(V(P.x, Y0, -0.12), V(P.x, Y0, 0.12), 0.07, M.frame, mach);
    for (const s of [-1, 1]) tube(V(P.x, Y0, 0.09 * s), V(P.x, P.y, 0.09 * s), 0.05, M.frame, mach);
    const hub = cyl(0.045, 0.2, M.frameEdge, 'z'); hub.position.copy(P); mach.add(hub);
    const pin = cyl(0.028, 0.24, new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4 }), 'z'); pin.position.copy(P); mach.add(pin);
    // 발판 (맨 뒤, 바닥)
    const plate = box(0.42, PLATE_TOP - 0.02, 0.6, M.rubber); plate.position.set(FOOT_X - 0.02, (PLATE_TOP - 0.02) / 2 + 0.02, 0); mach.add(plate);
    const plateFrame = box(0.46, 0.03, 0.64, M.frame); plateFrame.position.set(FOOT_X - 0.02, 0.015, 0); mach.add(plateFrame);
    tube(V(FOOT_X + 0.2, Y0), V(P.x, Y0), 0.06, M.frame, mach);
    // 레버
    lever = new THREE.Group(); lever.position.copy(P); mach.add(lever);
    tube(V(0, 0), V(R + 0.02, 0), 0.055, M.frame, lever);
    for (const s of [-1, 1]) {
      // Y자 받침 → 패러럴 손잡이(앞뒤 방향)
      tube(V(R - 0.18, 0), V(R - 0.04, GY, 0.11 * s), 0.045, M.frame, lever);
      tube(V(R - 0.04, GY, 0.11 * s), V(R - 0.04, GY, GZ * s), 0.04, M.frame, lever);
      const g = cyl(0.019, 0.15, M.rubber, 'x'); g.position.set(R + 0.04, GY, GZ * s); lever.add(g);
      const e = cyl(0.022, 0.015, M.chrome, 'x'); e.position.set(R + 0.12, GY, GZ * s); lever.add(e);
    }
    // 원판 봉 (레버 끝에서 앞으로 곧게) + 원판
    const horn = cyl(0.026, HORN, M.chrome, 'x'); horn.position.set(R + 0.02 + HORN / 2, 0, 0); lever.add(horn);
    const collar = cyl(0.045, 0.06, M.frameEdge, 'x'); collar.position.set(R + 0.06, 0, 0); lever.add(collar);
    for (let i = 0; i < 2; i++) { const pl = cyl(i ? 0.19 : 0.225, 0.04, M.plate, 'x'); pl.position.set(R + 0.02 + PLATE_AT + i * 0.045, 0, 0); lever.add(pl); }
  }

  const handWorld = (ang, s) => { const c = Math.cos(ang), sn = Math.sin(ang), lx = R + 0.04, ly = GY; return V(P.x + lx * c - ly * sn, P.y + lx * sn + ly * c, GZ * s); };
  const plateCenter = (ang, k) => { const c = Math.cos(ang), sn = Math.sin(ang), d = R + 0.02 + PLATE_AT + k * 0.045; return V(P.x + d * c, P.y + d * sn); };
  const pathPts = () => { const pts = []; for (let i = 0; i <= 40; i++) pts.push(handWorld(A0 + (A1 - A0) * i / 40, 1).setZ(GZ + 0.12)); return pts; };

  // 겹침 검사 (동작 전 구간) — 겹치면 개발자 콘솔에 알림
  function segDist(p1, p2, q1, q2) {
    const d1 = p2.clone().sub(p1), d2 = q2.clone().sub(q1), r = p1.clone().sub(q1);
    const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2), den = a * e - b * b;
    if (a < 1e-9) { const t0 = Math.min(1, Math.max(0, f / e)); return p1.distanceTo(q1.clone().add(d2.multiplyScalar(t0))); }
    let s1 = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
    let t = (b * s1 + f) / e; if (t < 0) { t = 0; s1 = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s1 = Math.min(1, Math.max(0, (b - c) / a)); }
    return p1.clone().add(d1.multiplyScalar(s1)).distanceTo(q1.clone().add(d2.multiplyScalar(t)));
  }
  function checkOverlap() {
    const { B } = human, r = { legBrace: 9, legLever: 9, platesFrame: 9, platesBody: 9, platesFloor: 9, gripsFrame: 9, leverFrame: 9 };
    const frameSegs = legsA.concat([brace]);
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      poseBody(p);
      const ang = A0 + (A1 - A0) * p;
      const lv0 = P.clone(), lv1 = V(P.x + (R + 0.02) * Math.cos(ang), P.y + (R + 0.02) * Math.sin(ang));
      for (const x of ['_l', '_r']) {
        const hp = wpos(B['thigh' + x]), kn = wpos(B['calf' + x]), an = wpos(B['foot' + x]);
        r.legBrace = Math.min(r.legBrace, segDist(hp, kn, brace[0], brace[1]) - 0.085 - 0.03, segDist(kn, an, brace[0], brace[1]) - 0.06 - 0.03);
        r.legLever = Math.min(r.legLever, segDist(hp, kn, lv0, lv1) - 0.085 - 0.03, segDist(kn, an, lv0, lv1) - 0.06 - 0.03);
      }
      for (const [a, b] of legsA) r.leverFrame = Math.min(r.leverFrame, segDist(lv0, lv1, a, b) - 0.03 - T / 2);
      for (const s of [-1, 1]) { const g = handWorld(ang, s); frameSegs.forEach(([a, b], fi) => { const v = segDist(g.clone().add(V(-0.08, 0)), g.clone().add(V(0.08, 0)), a, b) - 0.02 - T / 2; r.gripsFrame = Math.min(r.gripsFrame, v); }); }
      const hd = wpos(B.head), nk = wpos(B.neck_01), s3 = wpos(B.spine_03), c2 = Math.cos(ang), s2 = Math.sin(ang);
      for (const k of [0, 1]) {
        const pc = plateCenter(ang, k);
        for (let i = 0; i < 24; i++) {
          const t = i / 24 * Math.PI * 2, pt = pc.clone().add(V(-s2 * Math.sin(t) * 0.225, c2 * Math.sin(t) * 0.225, Math.cos(t) * 0.225));
          for (const [a, b] of frameSegs) r.platesFrame = Math.min(r.platesFrame, segDist(pt, pt, a, b) - T / 2);
          r.platesBody = Math.min(r.platesBody, pt.distanceTo(hd) - 0.13, segDist(pt, pt, nk, s3) - 0.16);
          r.platesFloor = Math.min(r.platesFloor, pt.y);
        }
      }
    }
    for (const k in r) if (typeof r[k] === 'number') r[k] = +r[k].toFixed(3);
    human.tbarCheck = r;
    if (Object.values(r).some((v) => v < 0)) console.warn('티바 로우: 겹치는 부분이 있어요', r);
  }

  return {
    muscles: { midback: 1, lats: 0.9, drear: 0.8, biceps: 0.6, traps: 0.45 },
    logoAt: V(0.35, 0, 0.72),
    target: V(-0.25, 0.75, 0),
    views: { side: V(-0.2, 0.95, 4.1), front: V(3.3, 1.2, 0.8), diag: V(2.2, 1.5, 3.0), back: V(-3.4, 1.4, 1.4) },
    fit() {
      const { B, len } = human;
      poseBody(0);
      // 패드: 가슴 앞면 아래, 몸과 같은 기울기
      const chest = wpos(B.spine_03).add(n.clone().multiplyScalar(-0.12)).setZ(0);
      padCenter = chest.clone().add(n.clone().multiplyScalar(-PADT / 2)).add(u.clone().multiplyScalar(-0.04));
      padLow = padCenter.clone().add(u.clone().multiplyScalar(-PADL / 2));
      const under = (t) => padCenter.clone().add(u.clone().multiplyScalar(t)).add(n.clone().multiplyScalar(-PADT / 2 - 0.04));
      // 회전축: 발판 바로 앞, 바닥 가까이
      P = V(FOOT_X + 0.24, 0.14);
      // 시작: 팔을 아래로 다 뻗어 손잡이를 잡음 (어깨보다 6cm 앞)
      const S0 = wpos(B.upperarm_r);
      const dz = GZ - Math.abs(S0.z);
      const reach = Math.sqrt(Math.pow((len.upper + len.fore + len.palm) * 0.96, 2) - dz * dz);
      const G0 = V(S0.x + 0.06, S0.y - Math.sqrt(reach * reach - 0.0036));
      const dist = Math.hypot(G0.x - P.x, G0.y - P.y), lx = Math.sqrt(Math.max(0.01, dist * dist - GY * GY));
      R = lx - 0.04;
      A0 = Math.atan2(G0.y - P.y, G0.x - P.x) - Math.atan2(GY, lx);
      // A자 다리: 패드 뒤쪽 아래 → 손잡이가 지나가는 길 바로 뒤쪽 바닥 (손잡이·팔은 다리 앞에서 움직임, 레버는 두 다리 사이)
      const top = under(-PADL * 0.25);
      const footFwd = Math.min(top.x + 0.04, G0.x - 0.3);
      legsA = [-1, 1].map((s) => [top.clone().setZ(0.07 * s), V(footFwd, Y0, 0.44 * s)]);
      // 뒤쪽 받침 빔: 패드 뒤쪽 아래 → 회전축 받침 위 (레버보다 위, 다리 사이)
      brace = [under(-PADL * 0.35), V(P.x + 0.02, P.y + 0.1)];
      // 끝: 손잡이가 패드 아랫면 가까이(가슴) 오거나 팔꿈치가 충분히 굽혀질 때까지
      poseBody(1);
      const S1 = wpos(B.upperarm_r);
      A1 = A0;
      for (let ang = A0; ang < A0 + 1.0; ang += 0.002) {
        const G = handWorld(ang, 1); A1 = ang;
        if (G.clone().sub(padCenter).dot(n) > -(PADT / 2 + 0.1) || G.distanceTo(S1) < 0.26) break;
      }
      build();
      setPath(pathPts());
      checkOverlap();
    },
    poseMachine(p) { if (lever) lever.rotation.z = A0 + (A1 - A0) * p; },
    poseHuman(p) {
      const ang = A0 + (A1 - A0) * p;
      poseBody(p); applyFist();
      // 패러럴 그립: 팔꿈치는 몸 가까이 붙여 뒤·위로 (엉덩이 쪽)
      for (const s of [-1, 1]) arm(s, handWorld(ang, s), V(-0.85, 0.45, 0.18 * s).normalize());
    }
  };
}

// ============================================================
// 기구 3: 사이드 레터럴 레이즈 머신 (gym80 원판식) — 사용 영상 기준
//  - 낮고 긴 벤치에 똑바로 앉음 (기구를 등지고 앞을 봄)
//  - 레버 회전축은 어깨 바로 뒤에 어깨와 같은 축으로 있어, 레버가 팔과 나란히 돌아감
//  - 레버는 팔 바깥쪽을 따라 내려와 엉덩이 옆 세로 손잡이로 이어짐
//  - 팔을 옆(약간 앞, 견갑면 20°)으로 어깨 높이까지 들어 올림, 팔꿈치는 살짝만 굽힘
//  - 원판은 레버 바깥쪽 봉에 꽂혀 함께 돌아감
// ============================================================
function lateralRaiseRig(ctx) {
  // gym80 원판식 사이드 레터럴 레이즈 — 매장 기구 사진 기준
  //  - 작은 의자에 앉아 바로 앞 기둥을 마주 봄 (다리는 기둥 양옆으로)
  //  - 기둥 위 T자 머리 양쪽에 앞뒤로 긴 회전 원통 — 축은 어깨를 지나는 앞뒤 선
  //  - 원통 뒤쪽 끝(사람 쪽)에서 손잡이 레버가 팔 바깥으로 내려오고, 아래 끝은 앞으로 꺾인 L자
  //  - 원통 앞쪽 끝의 물방울 판 → 연결봉(턴버클) → 기둥 앞 V자 레버 끝 (원판 봉). 팔을 들면 원판이 올라감
  //  - 바닥 앞쪽에 원판 보관 봉
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const T = 0.075, Y0 = 0.04;
  const SEAT = 0.5;
  const SCAP = 10 * Math.PI / 180;           // 살짝 앞쪽으로 드는 각도
  const TH0 = 6 * Math.PI / 180, TH1 = 82 * Math.PI / 180;
  const REAR = 0.25, FRONT = 0.63;           // 회전 원통: 어깨 앞 25cm ~ 63cm (어깨·가슴과 겹치지 않게 사람은 조금 뒤에)
  const DROP = 0.1;                          // 손잡이 레버 세로 부분: 팔 앞 10cm
  const OUT = 0.06;                          // 손잡이 레버는 팔 바깥 6cm (주먹 가운데를 지남)
  const LINK = 0.13;                         // 물방울 판: 회전축 → 연결봉 고리
  const mach = new THREE.Group(); scene.add(mach);
  const S = {}, A = {}, Dn = V(0, -1, 0), Raise = {};
  let Lg = 0.6, colX = 0.3, crossY = 1.2, rodLen = {}, Hc = V(0, 0), e0 = {};
  const lev = {};

  function bar(w, h, mat) { const m = new THREE.Mesh(new THREE.BoxGeometry(1, w, h), mat); m.castShadow = m.receiveShadow = true; mach.add(m); return m; }
  function rod(r, mat) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 20), mat); m.castShadow = m.receiveShadow = true; mach.add(m); return m; }
  function placeBar(m, a, b, up) { const d = b.clone().sub(a); m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(d.length(), 1, 1); m.quaternion.setFromUnitVectors(V(1, 0, 0), d.normalize()); if (up) { const cur = V(0, 1, 0).applyQuaternion(m.quaternion), want = up.clone().sub(d.clone().multiplyScalar(up.dot(d))).normalize(); const ang = Math.atan2(cur.clone().cross(want).dot(d), cur.dot(want)); m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(d, ang)); } }
  function placeRod(m, a, b) { const d = b.clone().sub(a); m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(1, Math.max(1e-4, d.length()), 1); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); }
  function disc(r, t, mat) { const m = cyl(r, t, mat, 'y'); mach.add(m); return m; }

  // 레버 회전 좌표: u = 팔 방향, v = 바깥(들수록 위로), w = 회전축(앞쪽)
  function frame(s, th) {
    const u = Dn.clone().multiplyScalar(Math.cos(th)).add(Raise[s].clone().multiplyScalar(Math.sin(th))).normalize();
    const v = u.clone().cross(A[s]).normalize();
    if (Dn.clone().cross(A[s]).z * s < 0) v.negate();
    return { u, v, w: A[s].clone() };
  }
  const L = (s, th, a, b, c) => { const f = frame(s, th); return S[s].clone().add(f.u.multiplyScalar(a)).add(f.v.multiplyScalar(b)).add(f.w.multiplyScalar(c)); };
  const grip = (s, th) => L(s, th, Lg, OUT, 0);   // 손잡이 가로 부분(사람 쪽으로 꺾인 L자) 가운데
  const linkAt = (s, th) => L(s, th, 0, LINK, FRONT + 0.03);
  // V자 레버(원판 레버): 기둥 앞 회전점 Hc에서 앞뒤 축(x)으로 돎
  const rotX = (e, a) => V(e.x, e.y * Math.cos(a) - e.z * Math.sin(a), e.y * Math.sin(a) + e.z * Math.cos(a));
  const yokeEnd = (s, psi) => Hc.clone().add(rotX(e0[s], -s * psi));
  function solvePsi(s, th) {
    const Lk = linkAt(s, th); let lo = -0.4, hi = 1.4;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (Lk.distanceTo(yokeEnd(s, m)) > rodLen[s]) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  function buildFrame() {
    // 회전 원통 (고정 위치에서 축만 돎) + 뒤 끝 은색 캡
    const front = {};
    for (const s of [-1, 1]) {
      const a = L(s, 0, 0, 0, REAR), b = L(s, 0, 0, 0, FRONT);
      const ax = rod(0.07, M.frame); placeRod(ax, a, b);
      const cap = rod(0.06, M.chrome); placeRod(cap, a.clone().sub(A[s].clone().multiplyScalar(0.012)), a);
      front[s] = L(s, 0, 0, 0, FRONT - 0.1);
    }
    // T자 머리: 두 원통을 잇는 가로대 + 가운데 기둥 (기둥은 무릎 사이로 내려감)
    tube(front[-1], front[1], 0.09, M.frame, mach);
    colX = (front[-1].x + front[1].x) / 2; crossY = (front[-1].y + front[1].y) / 2;
    const col = box(0.2, crossY - Y0, 0.15, M.frame); col.position.set(colX, (crossY + Y0) / 2, 0); mach.add(col);
    // 의자: 작은 패드 + 크롬 기둥 (높이 조절)
    const seat = box(0.36, 0.08, 0.36, M.pad); seat.position.set(-0.12, SEAT - 0.04, 0); mach.add(seat);
    const post = cyl(0.03, SEAT - 0.16, M.chrome, 'y'); post.position.set(-0.12, (SEAT - 0.08 + 0.12) / 2, 0); mach.add(post);
    tube(V(-0.12, 0.12), V(-0.12, 0.2), 0.07, M.frame, mach);
    // 바닥 프레임: 의자 → 기둥 → 앞 (가운데 한 줄), 뒤·앞 가로 발
    const fx = colX + 0.62;
    tube(V(-0.12, 0.08), V(fx, 0.08), 0.09, M.frame, mach);
    tube(V(-0.12, Y0, -0.3), V(-0.12, Y0, 0.3), T, M.frame, mach);
    tube(V(fx, Y0, -0.5), V(fx, Y0, 0.5), T, M.frame, mach);
    // V자 레버 회전점: 기둥 앞쪽 가운데 높이
    Hc = V(colX + 0.13, 0.98, 0);
    const hub = cyl(0.05, 0.16, M.frameEdge, 'x'); hub.position.copy(Hc); mach.add(hub);
    tube(V(colX + 0.08, Hc.y), Hc, 0.08, M.frame, mach);
    // 원판 보관 봉 (앞쪽 아래, 양옆으로)
    tube(V(fx - 0.1, 0.08), V(fx - 0.1, 0.42), 0.07, M.frame, mach);
    for (const s of [-1, 1]) {
      const pin = cyl(0.026, 0.3, M.chrome, 'z'); pin.position.set(fx - 0.1, 0.34, 0.17 * s); mach.add(pin);
      for (let i = 0; i < 2; i++) { const pl = cyl(i ? 0.19 : 0.225, 0.04, M.plate, 'z'); pl.position.set(fx - 0.1, 0.34, (0.1 + i * 0.045) * s); mach.add(pl); }
    }
    // V자 레버 시작 자세: 회전점에서 바깥·아래로, 끝은 연결봉 고리 바로 아래
    for (const s of [-1, 1]) {
      const Lk = linkAt(s, TH0);
      const end = V(Hc.x + 0.12, 0.66, Lk.z + 0.04 * s);
      e0[s] = end.clone().sub(Hc);
      rodLen[s] = Lk.distanceTo(end);
    }
  }
  function buildLevers() {
    for (const s of [-1, 1]) {
      const o = lev[s] = {};
      o.plateR = bar(0.11, 0.03, M.frame);            // 뒤 끝 판 (손잡이 레버가 붙음)
      o.arm = [rod(0.024, M.frame), rod(0.024, M.frame), rod(0.024, M.frame)];
      o.grip = rod(0.027, M.rubber); o.collar = disc(0.03, 0.02, M.chrome); o.cap = rod(0.025, M.chrome);
      o.plateF = bar(0.12, 0.03, M.frame);            // 앞 끝 물방울 판
      o.boltF = [disc(0.035, 0.05, M.frameEdge), disc(0.025, 0.05, M.chrome)];
      o.tie = rod(0.014, M.frameEdge); o.tieEnds = [rod(0.008, M.chrome), rod(0.008, M.chrome)];
      o.yoke = bar(0.08, 0.06, M.frame); o.horn = rod(0.026, M.chrome);
      o.plates = [disc(0.225, 0.04, M.plate), disc(0.19, 0.04, M.plate)];
    }
  }
  function placeLever(s, th) {
    const o = lev[s]; if (!o) return;
    const f = frame(s, th);
    // 뒤 끝 판 → 손잡이 레버 (원통 끝에서 아래로, 팔 바깥을 따라) → L자 꺾임
    const pR = L(s, th, 0, 0, REAR - 0.02), pRb = L(s, th, 0.15, OUT, REAR - 0.02);
    placeBar(o.plateR, pR, pRb, f.w);
    // 세로 부분은 팔 앞으로 내려오고, 아래 끝에서 사람 쪽(뒤)으로 꺾인 가로 손잡이를 주먹으로 쥠
    const k1 = L(s, th, 0.3, OUT, DROP), k2 = L(s, th, Lg, OUT, DROP), k3 = L(s, th, Lg, OUT, -0.07);
    placeRod(o.arm[0], pRb, k1); placeRod(o.arm[1], k1, k2.clone().add(f.u.clone().multiplyScalar(0.012))); placeRod(o.arm[2], k2, L(s, th, Lg, OUT, 0.05));
    placeRod(o.grip, L(s, th, Lg, OUT, 0.05), k3);
    o.collar.position.copy(L(s, th, Lg, OUT, 0.055)); o.collar.quaternion.setFromUnitVectors(V(0, 1, 0), f.w);
    placeRod(o.cap, k3, L(s, th, Lg, OUT, -0.09));
    // 앞 끝 물방울 판 → 연결봉 → V자 레버
    const pF = L(s, th, 0, 0, FRONT + 0.03), Lk = linkAt(s, th);
    placeBar(o.plateF, pF, Lk.clone().add(f.v.clone().multiplyScalar(0.03)), f.w);
    for (const d of o.boltF) { d.position.copy(pF); d.quaternion.setFromUnitVectors(V(0, 1, 0), f.w); }
    const psi = solvePsi(s, th), E = yokeEnd(s, psi);
    const dir = E.clone().sub(Lk).normalize();
    placeRod(o.tieEnds[0], Lk, Lk.clone().add(dir.clone().multiplyScalar(0.07)));
    placeRod(o.tie, Lk.clone().add(dir.clone().multiplyScalar(0.07)), E.clone().sub(dir.clone().multiplyScalar(0.07)));
    placeRod(o.tieEnds[1], E.clone().sub(dir.clone().multiplyScalar(0.07)), E);
    placeBar(o.yoke, Hc, E, V(1, 0, 0));
    placeRod(o.horn, E, E.clone().add(V(0.32, 0, 0)));
    o.plates.forEach((pl, i) => { pl.position.copy(E).add(V(0.14 + i * 0.045, 0, 0)); pl.quaternion.setFromUnitVectors(V(0, 1, 0), V(1, 0, 0)); });
    o.E = E;
  }

  // 앉은 자세: 상체 곧게, 다리는 기둥 양옆으로 벌려 발은 바닥
  function poseBody() {
    const { B, len } = human;
    resetBody(V(-0.12, SEAT + 0.085, 0));
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(Math.sin(0.02) * Ls, Math.cos(0.02) * Ls, 0)));
    const nk = wpos(B.neck_01);
    aim(B.neck_01, B.head, nk.clone().add(V(0.02, wpos(B.head).distanceTo(nk), 0)));
    for (const s of [-1, 1]) {
      const Tp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      const K = Tp.clone().add(V(len.thigh * Math.cos(-0.1) * 0.97, len.thigh * Math.sin(-0.1), 0.13 * s));
      const dy = K.y - len.ankleH;
      const Af = V(K.x + Math.min(0.1, Math.sqrt(Math.max(0, len.shin * len.shin - dy * dy))), len.ankleH, K.z + 0.06 * s);
      leg(s, Af, V(1, 0.2, 0.45 * s).normalize(), V(1, 0, 0.3 * s).normalize());
    }
  }
  function poseFull(p) {
    const th = TH0 + (TH1 - TH0) * p;
    poseBody(); applyFist();
    // 주먹 가운데가 손잡이 레버를 감싸도록 손 목표를 살짝 바깥으로
    for (const s of [-1, 1]) { const f = frame(s, th); arm(s, L(s, th, Lg - 0.01, OUT + 0.02, 0), f.w.clone().negate().add(V(0, -0.3, 0)).normalize()); }
  }

  function checkOverlap() {
    const { B } = human, r = { leverBody: 9, leverArm: 9, leverHead: 9, axleHead: 9, tieArm: 9, platesBody: 9, legsColumn: 9, legsPlates: 9, yokeKnees: 9 };
    const colSeg = [V(colX, Y0), V(colX, crossY)];
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const th = TH0 + (TH1 - TH0) * p;
      poseFull(p); this.poseMachine(p);
      const pel = wpos(B.pelvis), s3 = wpos(B.spine_03), nk = wpos(B.neck_01), hd = wpos(B.head).add(V(0, 0.06, 0));
      for (const s of [-1, 1]) {
        const x = s < 0 ? '_l' : '_r';
        const sh = wpos(B['upperarm' + x]), el = wpos(B['lowerarm' + x]), wr = wpos(B['hand' + x]);
        const segs = [[L(s, th, 0.15, OUT, REAR - 0.02), L(s, th, 0.3, OUT, DROP)], [L(s, th, 0.3, OUT, DROP), L(s, th, Lg - 0.06, OUT, DROP)]];
        r.platesBody = Math.min(r.platesBody, segDistG(L(s, th, 0, 0.11, REAR - 0.02), L(s, th, 0.15, OUT, REAR - 0.02), sh, el) - 0.05 - 0.04, segDistG(L(s, th, 0, 0.11, REAR - 0.02), L(s, th, 0.15, OUT, REAR - 0.02), s3, s3) - 0.18);
        for (const [a, b] of segs) {
          r.leverBody = Math.min(r.leverBody, segDistG(a, b, pel, s3) - 0.024 - 0.17);
          r.leverArm = Math.min(r.leverArm, segDistG(a, b, sh, el) - 0.024 - 0.05);
          r.leverHead = Math.min(r.leverHead, segDistG(a, b, nk, hd) - 0.024 - 0.12);
        }
        r.axleHead = Math.min(r.axleHead, segDistG(L(s, th, 0, 0, REAR), L(s, th, 0, 0, FRONT), hd, hd) - 0.07 - 0.12, segDistG(L(s, th, 0, 0, REAR), L(s, th, 0, 0, FRONT), sh, sh) - 0.07 - 0.06);
        const E = lev[s].E, Lk = linkAt(s, th);
        r.tieArm = Math.min(r.tieArm, segDistG(Lk, E, sh, el) - 0.05, segDistG(Lk, E, el, wr) - 0.05);
        const th1 = wpos(B['thigh' + x]), kn = wpos(B['calf' + x]), an = wpos(B['foot' + x]);
        r.legsColumn = Math.min(r.legsColumn, segDistG(th1, kn, colSeg[0], colSeg[1]) - 0.075 - 0.08, segDistG(kn, an, colSeg[0], colSeg[1]) - 0.06 - 0.08);
        for (let i = 0; i < 16; i++) {
          const t = i / 16 * Math.PI * 2, pt = E.clone().add(V(0.14, Math.cos(t) * 0.225, Math.sin(t) * 0.225));
          r.platesBody = Math.min(r.platesBody, segDistG(pt, pt, sh, el) - 0.06, segDistG(pt, pt, el, wr) - 0.05);
          r.legsPlates = Math.min(r.legsPlates, segDistG(pt, pt, th1, kn) - 0.08, segDistG(pt, pt, kn, an) - 0.06);
        }
        r.yokeKnees = Math.min(r.yokeKnees, segDistG(Hc, E, kn, an) - 0.04 - 0.06, segDistG(Hc, E, th1, kn) - 0.04 - 0.08);
      }
    }
    for (const k in r) r[k] = +r[k].toFixed(3);
    human.latCheck = r;
    if (Object.values(r).some((v) => v < 0)) console.warn('레터럴 레이즈: 겹치는 부분이 있어요', r);
  }

  return {
    muscles: { dside: 1, dfront: 0.5, traps: 0.5, drear: 0.4 },
    target: V(0.05, 1.0, 0),
    logoAt: V(-0.6, 0, 0.75),
    views: { front: V(3.3, 1.5, 0.6), side: V(0.1, 1.3, 3.6), diag: V(-2.3, 1.7, 2.5), back: V(-3.1, 1.6, 0.9) },
    fit() {
      const { B, len } = human;
      poseBody();
      for (const s of [-1, 1]) {
        S[s] = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']);
        Raise[s] = V(Math.sin(SCAP), 0, Math.cos(SCAP) * s).normalize();
        A[s] = Raise[s].clone().cross(Dn).normalize(); if (A[s].x < 0) A[s].negate();
      }
      Lg = (len.upper + len.fore + len.palm) * 0.95;
      buildFrame(); buildLevers();
      const pts = []; for (let i = 0; i <= 40; i++) pts.push(grip(1, TH0 + (TH1 - TH0) * i / 40).add(V(-0.08, 0, 0)));
      setPath(pts);
      checkOverlap.call(this);
    },
    poseMachine(p) { if (!lev[1]) return; const th = TH0 + (TH1 - TH0) * p; for (const s of [-1, 1]) placeLever(s, th); },
    poseHuman: (p) => poseFull(p)
  };
}

// ============================================================
// 기구 4: 바벨 벤치프레스 (일반 플랫 벤치 + 랙)
//  - 벤치에 등을 대고 누움 (머리는 랙 쪽, 발은 바닥 양옆)
//  - 어깨너비 약 1.5배 그립, 바는 J자 궤적: 위에서는 어깨 위, 아래에서는 가슴 중앙(유두선 높이)에 터치
//  - 팔꿈치는 몸통과 45~70°, 손목은 바 아래 곧게
// ============================================================
function benchPressRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, moveBody, leg, arm, applyFist, setPath } = ctx;
  const T = 0.07, Y0 = 0.04;
  const BENCH_TOP = 0.44, BENCH_X0 = -0.78, BENCH_X1 = 0.5, BENCH_W = 0.28;
  const GRIP = 0.4;                           // 손 위치 (몸 중심에서 좌우 40cm)
  const BAR_R = 0.0145, BAR_HALF = 1.1;       // 올림픽 바 반지름·반길이
  const PLATE_Z = 0.86;
  const mach = new THREE.Group(); scene.add(mach);
  let top = V(0, 1), bottom = V(0, 0.5), rackX = -0.5, hookY = 1, bar = null;

  // 벤치
  const pad = box(BENCH_X1 - BENCH_X0, 0.07, BENCH_W, M.pad); pad.position.set((BENCH_X0 + BENCH_X1) / 2, BENCH_TOP - 0.035, 0); mach.add(pad);
  const padBase = box(BENCH_X1 - BENCH_X0 - 0.04, 0.03, BENCH_W - 0.06, M.frame); padBase.position.set((BENCH_X0 + BENCH_X1) / 2, BENCH_TOP - 0.085, 0); mach.add(padBase);
  for (const x of [BENCH_X0 + 0.12, BENCH_X1 - 0.12]) { tube(V(x, Y0), V(x, BENCH_TOP - 0.1), T, M.frame, mach); tube(V(x, Y0, -0.2), V(x, Y0, 0.2), T, M.frame, mach); }
  tube(V(BENCH_X0 + 0.12, Y0), V(BENCH_X1 - 0.12, Y0), T, M.frame, mach);

  // 바 진행: p=0 위(팔 뻗음), p=1 가슴 터치. 내려갈수록 발 쪽(가슴 중앙)으로, 올라오며 어깨 위로 돌아가는 J커브
  // J커브: 위쪽에서는 앞뒤로 더 움직이고 가슴 가까이에서는 거의 수직 (출발 순간 속도도 유한해 끊김 없음)
  const barAt = (p) => { const k = 1 - (1 - p) * (1 - p); return V(top.x + (bottom.x - top.x) * k, top.y + (bottom.y - top.y) * p); };

  function buildRackAndBar() {
    // 랙: 머리 쪽 기둥 2개 + J훅 (바가 쉬는 자리, 위 위치보다 살짝 머리 쪽·위)
    for (const s of [-1, 1]) {
      const z = 0.56 * s;
      tube(V(rackX, Y0, z), V(rackX, hookY + 0.35, z), 0.06, M.frame, mach);
      tube(V(rackX - 0.25, Y0, z), V(rackX + 0.12, Y0, z), 0.06, M.frame, mach);
      tube(V(rackX, hookY - 0.03, z), V(rackX + 0.06, hookY - 0.03, z), 0.04, M.frame, mach);
      tube(V(rackX + 0.06, hookY - 0.03, z), V(rackX + 0.06, hookY + 0.04, z), 0.03, M.frame, mach);
      // 원판 보관 봉
      const h = cyl(0.026, 0.2, M.chrome, 'z'); h.position.set(rackX - 0.18, 0.32, z + 0.1 * s); mach.add(h);
      for (let i = 0; i < 2; i++) { const pl = cyl(i ? 0.19 : 0.225, 0.04, M.plate, 'z'); pl.position.set(rackX - 0.18, 0.32, z + (0.12 + i * 0.045) * s); mach.add(pl); }
    }
    tube(V(rackX - 0.25, Y0, -0.56), V(rackX - 0.25, Y0, 0.56), 0.06, M.frame, mach);
    tube(V(rackX, hookY + 0.35, -0.56), V(rackX, hookY + 0.35, 0.56), 0.06, M.frame, mach);
    // 바벨: 가운데 봉 + 슬리브 + 원판 + 클립
    bar = new THREE.Group(); scene.add(bar);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(BAR_R, BAR_R, 1.32, 20), M.chrome); shaft.rotation.x = Math.PI / 2; shaft.castShadow = true; bar.add(shaft);
    for (const s of [-1, 1]) {
      const sl = cyl(0.025, 0.42, M.chrome, 'z'); sl.position.set(0, 0, (0.66 + 0.21) * s); bar.add(sl);
      const col = cyl(0.04, 0.03, M.chrome, 'z'); col.position.set(0, 0, 0.665 * s); bar.add(col);
      for (let i = 0; i < 2; i++) { const pl = cyl(i ? 0.19 : 0.225, 0.045, M.plate, 'z'); pl.position.set(0, 0, (PLATE_Z + i * 0.05) * s); bar.add(pl); const hb = cyl(0.04, 0.05, M.frameEdge, 'z'); hb.position.copy(pl.position); bar.add(hb); }
      const clip = cyl(0.035, 0.025, M.frameEdge, 'z'); clip.position.set(0, 0, (PLATE_Z + 0.09) * s); bar.add(clip);
    }
  }

  // 누운 자세: 몸통은 머리 쪽(-x)으로 수평, 앞면이 위를 봄, 등은 벤치 위, 발은 바닥 양옆
  function poseBody(p) {
    const { B, len } = human;
    resetBody(V(0.1, 1.0, 0));
    const toHead = V(-1, 0.04, 0).normalize();            // 허리를 아주 살짝 아치
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(V(-1, 0, 0)));
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(toHead));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(-1, -0.06, 0).normalize().multiplyScalar(hl)));
    // 날개뼈 모으기: 어깨를 벤치 쪽(아래)·발 쪽으로 살짝
    for (const [c, u] of [['clavicle_l', 'upperarm_l'], ['clavicle_r', 'upperarm_r']]) aim(B[c], B[u], wpos(B[u]).add(V(0.012, -0.015, 0)));
    // 등이 벤치 윗면에 닿도록 몸 전체를 옮김 (가슴 뒷면 = 등뼈 위치에서 아래로 11cm)
    const back = wpos(B.spine_02).add(V(0, -0.115, 0));
    moveBody(V(-0.32 - wpos(B.upperarm_r).x, BENCH_TOP - back.y, 0));
    // 다리: 무릎은 위로, 발은 벤치 양옆 바닥
    for (const s of [-1, 1]) {
      const hp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      leg(s, V(hp.x + 0.5, len.ankleH, 0.3 * s), V(0.3, 1, 0.3 * s).normalize());
    }
  }
  // 가슴 표면 높이: 몸 가운데(z=0)에서 위→아래로 직선을 쏴 몸 메시와 만나는 높이
  const ray = new THREE.Raycaster();
  function chestSurfaceY(x) {
    const meshes = []; human.root.traverse((o) => { if (o.isSkinnedMesh && o.geometry.attributes._muscle) { o.skeleton.update(); meshes.push(o); } });
    human.root.updateMatrixWorld(true);
    ray.set(V(x, 2.5, 0), V(0, -1, 0));
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? hit.point.y : wpos(human.B.spine_03).y + 0.12;
  }
  function poseFull(p) {
    poseBody(p); applyFist();
    const b = barAt(p);
    // 팔꿈치: 바 아래쪽·약간 발 쪽 (몸통과 45~70°)
    for (const s of [-1, 1]) arm(s, V(b.x, b.y, GRIP * s), V(0.35, -1, 0.55 * s).normalize());
  }

  function segDist(p1, p2, q1, q2) {
    const d1 = p2.clone().sub(p1), d2 = q2.clone().sub(q1), r = p1.clone().sub(q1);
    const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2), den = a * e - b * b;
    if (a < 1e-9) { const t0 = Math.min(1, Math.max(0, f / e)); return p1.distanceTo(q1.clone().add(d2.multiplyScalar(t0))); }
    let s1 = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
    let t = (b * s1 + f) / e; if (t < 0) { t = 0; s1 = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s1 = Math.min(1, Math.max(0, (b - c) / a)); }
    return p1.clone().add(d1.multiplyScalar(s1)).distanceTo(q1.clone().add(d2.multiplyScalar(t)));
  }
  function checkOverlap() {
    const { B } = human, r = { barRack: 9, platesRack: 9, barFace: 9, barNeck: 9, barChestGap: 9, elbowBench: 9, legsBench: 9, platesFloor: 9 };
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      poseFull(p);
      const b = barAt(p), b0 = V(b.x, b.y, -BAR_HALF), b1 = V(b.x, b.y, BAR_HALF);
      for (const s of [-1, 1]) {
        const post0 = V(rackX, Y0, 0.56 * s), post1 = V(rackX, hookY + 0.35, 0.56 * s);
        r.barRack = Math.min(r.barRack, segDist(b0, b1, post0, post1) - 0.025 - 0.03);
        for (const pz of [PLATE_Z, PLATE_Z + 0.05]) {
          // 원판 둘레(지름 45cm)와 기둥
          for (let i = 0; i < 16; i++) { const t = i / 16 * Math.PI * 2, pt = V(b.x + Math.cos(t) * 0.225, b.y + Math.sin(t) * 0.225, pz * s); r.platesRack = Math.min(r.platesRack, segDist(pt, pt, post0, post1) - 0.03); r.platesFloor = Math.min(r.platesFloor, pt.y); }
        }
        const x = s < 0 ? '_l' : '_r', el = wpos(B['lowerarm' + x]);
        // 팔꿈치가 벤치 몸체를 뚫지 않는지 (벤치 폭 안쪽이면서 윗면보다 아래)
        r.elbowBench = Math.min(r.elbowBench, Math.abs(el.z) > BENCH_W / 2 + 0.05 || el.y > BENCH_TOP + 0.05 ? 9 : Math.abs(el.z) - BENCH_W / 2 - 0.05);
        const kn = wpos(B['calf' + x]), an = wpos(B['foot' + x]);
        r.legsBench = Math.min(r.legsBench, (kn.x > BENCH_X1 || an.x > BENCH_X1 ? Math.abs(an.z) - 0.2 : 9), an.x > BENCH_X1 - 0.12 ? 9 : Math.abs(an.z) - 0.25);
      }
      const hd = wpos(B.head), nk = wpos(B.neck_01), s3 = wpos(B.spine_03);
      r.barFace = Math.min(r.barFace, segDist(hd, hd, V(b.x, b.y, -0.2), V(b.x, b.y, 0.2)) - 0.13 - BAR_R);
      r.barNeck = Math.min(r.barNeck, segDist(nk, nk, V(b.x, b.y, -0.2), V(b.x, b.y, 0.2)) - 0.09 - BAR_R);
      if (p === 1) r.barChestGap = b.y - BAR_R - chestSurfaceY(b.x);   // 바 아랫면과 가슴 사이 (0에 가까워야 살짝 닿음)
    }
    for (const k in r) r[k] = +r[k].toFixed(3);
    human.benchCheck = r;
    if (['barRack', 'platesRack', 'barFace', 'barNeck', 'elbowBench', 'legsBench', 'platesFloor'].some((k) => r[k] < 0)) console.warn('벤치프레스: 겹치는 부분이 있어요', r);
  }

  return {
    muscles: { pec: 1, dfront: 0.7, triceps: 0.7 },
    target: V(-0.1, 0.72, 0),
    logoAt: V(0.1, 0, -0.95),
    // 옆 시점은 원판이 몸을 가리지 않도록 위에서 비스듬히
    views: { side: V(0.25, 2.75, 2.3), front: V(3.0, 1.5, 0.6), diag: V(2.0, 1.8, 2.3), back: V(-3.0, 1.6, 1.0) },
    fit() {
      const { B, len } = human;
      poseBody(0);
      const S = wpos(B.upperarm_r), s3 = wpos(B.spine_03);
      const dz = GRIP - Math.abs(S.z);
      const reach = Math.sqrt(Math.pow((len.upper + len.fore + len.palm) * 0.97, 2) - dz * dz);
      top = V(S.x + 0.01, S.y + reach);                          // 팔을 뻗은 위치: 어깨 바로 위
      // 바가 닿는 곳: 유두선(가슴 중앙) — 어깨 관절에서 발 쪽으로 약 11cm. 위에서 몸에 직선을 쏴 실제 가슴 표면 높이를 찾음
      const touchX = S.x + 0.11;
      bottom = V(touchX, chestSurfaceY(touchX) + BAR_R + 0.006);
      rackX = top.x - 0.16; hookY = top.y + 0.02;
      buildRackAndBar();
      const pts = []; for (let i = 0; i <= 40; i++) { const b = barAt(i / 40); pts.push(V(b.x, b.y, GRIP + 0.1)); }
      setPath(pts);
      checkOverlap();
    },
    poseMachine(p) { if (bar) { const b = barAt(p); bar.position.set(b.x, b.y, 0); } },
    poseHuman: (p) => poseFull(p)
  };
}

// ============================================================
// 공통 도우미: 두 선분 사이 최단 거리 (겹침 검사용)
// ============================================================
function segDistG(p1, p2, q1, q2) {
  const d1 = p2.clone().sub(p1), d2 = q2.clone().sub(q1), r = p1.clone().sub(q1);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2), den = a * e - b * b;
  if (a < 1e-9 && e < 1e-9) return p1.distanceTo(q1);
  if (a < 1e-9) { const t0 = Math.min(1, Math.max(0, f / e)); return p1.distanceTo(q1.clone().add(d2.multiplyScalar(t0))); }
  if (e < 1e-9) { const s0 = Math.min(1, Math.max(0, -c / a)); return q1.distanceTo(p1.clone().add(d1.multiplyScalar(s0))); }
  let s1 = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  let t = (b * s1 + f) / e; if (t < 0) { t = 0; s1 = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s1 = Math.min(1, Math.max(0, (b - c) / a)); }
  return p1.clone().add(d1.multiplyScalar(s1)).distanceTo(q1.clone().add(d2.multiplyScalar(t)));
}
// 바벨 (가운데 봉 + 슬리브 + 원판 + 클립), z축 방향
function makeBarbell(M, plateZ = 0.86) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0145, 1.32, 20), M.chrome); shaft.rotation.x = Math.PI / 2; shaft.castShadow = true; g.add(shaft);
  for (const s of [-1, 1]) {
    const sl = cyl(0.025, 0.42, M.chrome, 'z'); sl.position.set(0, 0, (0.66 + 0.21) * s); g.add(sl);
    const col = cyl(0.04, 0.03, M.chrome, 'z'); col.position.set(0, 0, 0.665 * s); g.add(col);
    for (let i = 0; i < 2; i++) { const pl = cyl(i ? 0.19 : 0.225, 0.045, M.plate, 'z'); pl.position.set(0, 0, (plateZ + i * 0.05) * s); g.add(pl); const hb = cyl(0.04, 0.05, M.frameEdge, 'z'); hb.position.copy(pl.position); g.add(hb); }
    const clip = cyl(0.035, 0.025, M.frameEdge, 'z'); clip.position.set(0, 0, (plateZ + 0.09) * s); g.add(clip);
  }
  return g;
}

// ============================================================
// 기구 5: 랫풀다운 (케이블 머신, 와이드 그립)
//  - 무릎 패드가 있는 의자에 기구를 마주 보고 앉음
//  - 위에서 팔을 뻗어 바를 잡고, 상체를 살짝 뒤로 젖히며 바를 윗가슴(쇄골 아래)까지 당김
//  - 바는 얼굴 앞을 지나가고, 케이블은 위 도르래 → 기둥 → 무게 스택으로 이어져 당기면 스택이 올라감
// ============================================================
function latPulldownRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const T = 0.075, Y0 = 0.04, SEAT = 0.48;
  const GRIP = 0.38, BAR_HALF = 0.6, BAR_R = 0.015;
  const COLX = 0.72, PULLEY_Y = 2.3;
  const mach = new THREE.Group(); scene.add(mach);
  let top = V(0, 2), bottom = V(0, 1.2), pulley = V(0, PULLEY_Y), barG = null, cable = null, cable2 = null, stackMove = null, stack0 = 0;

  // 의자 + 무릎 패드
  tube(V(0, Y0), V(0, SEAT - 0.08), T, M.frame, mach);
  const seat = box(0.42, 0.08, 0.36, M.pad); seat.position.set(0.0, SEAT - 0.04, 0); mach.add(seat);
  tube(V(-0.1, Y0), V(COLX, Y0), T, M.frame, mach);
  tube(V(-0.1, Y0, -0.3), V(-0.1, Y0, 0.3), T, M.frame, mach);
  const kneeG = new THREE.Group(); mach.add(kneeG);
  // 기둥 + 무게 스택 + 위 빔
  for (const s of [-1, 1]) tube(V(COLX, Y0, 0.16 * s), V(COLX, PULLEY_Y + 0.1, 0.16 * s), T, M.frame, mach);
  tube(V(COLX, Y0, -0.34), V(COLX, Y0, 0.34), T, M.frame, mach);
  for (const s of [-1, 1]) tube(V(COLX - 0.12, Y0, 0.34 * s), V(COLX + 0.3, Y0, 0.34 * s), T, M.frame, mach);
  for (const s of [-1, 1]) { const rod = cyl(0.012, 1.4, M.chrome, 'y'); rod.position.set(COLX - 0.1, 0.8, 0.09 * s); mach.add(rod); }
  const stackFixed = new THREE.Group(); mach.add(stackFixed);
  stackMove = new THREE.Group(); mach.add(stackMove);
  for (let i = 0; i < 12; i++) {
    const pl = box(0.12, 0.045, 0.26, i >= 6 ? M.frameEdge : M.frame); pl.position.set(COLX - 0.1, 0.1 + i * 0.05, 0);
    (i >= 6 ? stackMove : stackFixed).add(pl);
  }
  const pin = cyl(0.012, 0.2, new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4 }), 'z'); pin.position.set(COLX - 0.1, 0.1 + 6 * 0.05, 0.12); stackMove.add(pin);
  const shroud = box(0.04, 1.3, 0.34, M.frame); shroud.position.set(COLX + 0.0, 0.78, 0); mach.add(shroud);

  function build() {
    // 위 빔: 기둥 꼭대기 → 사용자 위 도르래
    tube(V(COLX, PULLEY_Y + 0.1, -0.16), V(COLX, PULLEY_Y + 0.1, 0.16), T, M.frame, mach);
    tube(V(COLX, PULLEY_Y + 0.1), V(pulley.x - 0.05, PULLEY_Y + 0.1), 0.09, M.frame, mach);
    const pw = cyl(0.06, 0.04, M.frameEdge, 'z'); pw.position.copy(pulley).add(V(0, 0.02, 0)); mach.add(pw);
    const pw2 = cyl(0.06, 0.04, M.frameEdge, 'z'); pw2.position.set(COLX - 0.1, PULLEY_Y + 0.02, 0); mach.add(pw2);
    // 바: 가운데 곧은 부분 + 양 끝이 살짝 아래로 꺾인 랫 바 + 고무 그립
    barG = new THREE.Group(); scene.add(barG);
    tube(V(0, 0, -0.42), V(0, 0, 0.42), 0.03, M.chrome, barG);
    for (const s of [-1, 1]) {
      tube(V(0, 0, 0.42 * s), V(0, -0.07, BAR_HALF * s), 0.03, M.chrome, barG);
      const g = cyl(0.019, 0.16, M.rubber, 'z'); g.position.set(0, 0, GRIP * s); g.rotation.x = Math.PI / 2; barG.add(g);
    }
    const hook = cyl(0.02, 0.04, M.frameEdge, 'y'); hook.position.set(0, 0.03, 0); barG.add(hook);
    const cm = new THREE.MeshStandardMaterial({ color: 0x2b2f2e, roughness: 0.5, metalness: 0.3 });
    cable = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 8), cm); scene.add(cable);
    cable2 = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 8), cm); scene.add(cable2);
    // 무릎 패드: 허벅지 바로 위
    const { B } = human;
    const kn = wpos(B.calf_r), th = wpos(B.thigh_r);
    const kp = th.clone().lerp(kn, 0.78).add(V(0, 0.15, 0));
    tube(V(0.36, Y0), V(0.36, kp.y - 0.06), 0.065, M.frame, kneeG);
    tube(V(0.36, kp.y - 0.06), V(kp.x, kp.y - 0.06), 0.06, M.frame, kneeG);
    for (const s of [-1, 1]) { const roll = cyl(0.065, 0.22, M.pad, 'z'); roll.position.set(kp.x, kp.y, 0.14 * s); kneeG.add(roll); }
    tube(V(kp.x, kp.y - 0.06, 0), V(kp.x, kp.y, 0), 0.04, M.frame, kneeG);
  }
  function placeRod(m, a, b) { const d = b.clone().sub(a); m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(1, d.length(), 1); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); }
  // 바 진행: p=0 위(팔 뻗음), p=1 윗가슴. 얼굴을 피해 처음엔 수직으로 내려오다 가슴 쪽으로
  const barAt = (p) => { const k = p * p; return V(top.x + (bottom.x - top.x) * k, top.y + (bottom.y - top.y) * p); };

  // 앉은 자세: 당길수록 상체를 뒤로 (5° → 18°)
  function poseBody(p) {
    const { B, len } = human;
    resetBody(V(0.0, SEAT + 0.085, 0));
    const lean = (5 + 13 * p) * Math.PI / 180;
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(-Math.sin(lean) * Ls, Math.cos(lean) * Ls, 0)));
    const nk = wpos(B.neck_01);
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(0.12) , Math.cos(0.12), 0).multiplyScalar(wpos(B.head).distanceTo(nk))));
    for (const [c, u] of [['clavicle_l', 'upperarm_l'], ['clavicle_r', 'upperarm_r']]) aim(B[c], B[u], wpos(B[u]).add(V(-0.025 * p, -0.03 * p + 0.015 * (1 - p), 0)));
    for (const s of [-1, 1]) {
      const Tp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      const K = Tp.clone().add(V(len.thigh * Math.cos(-0.06), len.thigh * Math.sin(-0.06), 0.03 * s));
      const dy = K.y - len.ankleH;
      const Af = dy < len.shin ? V(K.x + Math.min(0.2, Math.sqrt(len.shin * len.shin - dy * dy)), len.ankleH, K.z + 0.02 * s) : K.clone().add(V(0.05, -len.shin, 0));
      leg(s, Af, V(1, 0.2, 0.15 * s).normalize());
    }
  }
  function poseFull(p) {
    poseBody(p); applyFist();
    const b = barAt(p);
    // 팔꿈치: 옆·아래로 내려오며 몸통 쪽으로 (광배근으로 당기기)
    for (const s of [-1, 1]) arm(s, V(b.x, b.y, GRIP * s), V(-0.08, -1, 0.75 * s).normalize());
  }

  function checkOverlap() {
    const { B } = human, r = { barHead: 9, cableHead: 9, barKneePad: 9, elbowsSeat: 9, handsColumn: 9 };
    for (const p of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      poseFull(p);
      const b = barAt(p), hd = wpos(B.head), nk = wpos(B.neck_01);
      const headC = hd.clone().add(V(0, 0.06, 0));
      r.barHead = Math.min(r.barHead, segDistG(headC, headC, V(b.x, b.y, -0.3), V(b.x, b.y, 0.3)) - 0.115 - BAR_R);
      r.cableHead = Math.min(r.cableHead, segDistG(headC, headC, V(b.x, b.y), pulley) - 0.115);
      for (const x of ['_l', '_r']) { const el = wpos(B['lowerarm' + x]); r.elbowsSeat = Math.min(r.elbowsSeat, el.y - SEAT - 0.05); }
      r.handsColumn = Math.min(r.handsColumn, COLX - 0.06 - (b.x + 0.05));
    }
    for (const k in r) r[k] = +r[k].toFixed(3);
    human.lpCheck = r;
    if (Object.values(r).some((v) => v < 0)) console.warn('랫풀다운: 겹치는 부분이 있어요', r);
  }

  return {
    muscles: { lats: 1, midback: 0.6, biceps: 0.6, drear: 0.45 },
    target: V(0.05, 1.25, 0),
    logoAt: V(-0.55, 0, 0.7),
    // 앞은 기둥이 가리므로 앞쪽 대각선에서
    views: { side: V(0.05, 1.45, 3.9), front: V(2.6, 1.75, 2.3), diag: V(-2.4, 1.9, 2.8), back: V(-3.3, 1.7, 1.0) },
    fit() {
      const { B, len } = human;
      // ---- 등·엉덩이 표면을 직접 찾아 등받이 면과 의자 면에 맞춤 ----
      {
        dN = 0; dT = 0; poseBody(0);
        const ms = []; human.root.traverse((o) => { if (o.isSkinnedMesh && o.geometry.attributes._muscle) { o.skeleton.update(); ms.push(o); } }); human.root.updateMatrixWorld(true);
        const rc = new THREE.Raycaster();
        // 등: 등받이 면 쪽(아래)에서 몸으로 쏴서 면에 가장 가까운(가장 튀어나온) 점
        let backMin = 9;
        for (const u of [0.25, 0.35, 0.45, 0.55, 0.65]) for (const z of [-0.08, 0, 0.08]) {
          const o = J.clone().add(t.clone().multiplyScalar(u)).add(nF.clone().multiplyScalar(-0.5)).setZ(z);
          rc.set(o, nF); const h = rc.intersectObjects(ms, false)[0]; if (h) backMin = Math.min(backMin, h.point.clone().sub(J).dot(nF));
        }
        dN = backMin < 1 ? -backMin : 0;
        poseBody(0);
        // 엉덩이: 의자 아래에서 위로 쏴서 가장 낮은 점 → 의자 윗면에 닿게 등받이를 따라 이동
        const pel = wpos(B.pelvis); let low = 9;
        for (const dx of [-0.08, -0.03, 0.02, 0.07, 0.12]) for (const z of [-0.08, 0.08]) { rc.set(V(pel.x + dx, -0.5, z), V(0, 1, 0)); const h = rc.intersectObjects(ms, false)[0]; if (h) low = Math.min(low, h.point.y); }
        if (low < 1) dT = (SEAT_Y - low) / t.y;
        poseBody(0);
      }
      const S = wpos(B.upperarm_r), dz = GRIP - Math.abs(S.z);
      const reach = Math.sqrt(Math.pow((len.upper + len.fore + len.palm) * 0.96, 2) - dz * dz);
      top = V(S.x + 0.16, S.y + Math.sqrt(reach * reach - 0.16 * 0.16));   // 팔을 위·살짝 앞으로 뻗음
      poseBody(1);
      const S1 = wpos(B.upperarm_r), s3 = wpos(B.spine_03);
      // 끝 지점: 등으로 당겨 팔꿈치가 몸통 옆선(어깨 줄)까지 내려온 곳에서 멈춤 — 팔꿈치가 등 뒤로 빠질 만큼 누르지 않음
      const lean1 = 18 * Math.PI / 180, fwd = V(Math.cos(lean1), Math.sin(lean1));
      const bx = s3.x + 0.19;
      let yHi = S1.y + 0.2, yLo = S1.y - 0.07;
      const behind = (y) => { bottom = V(bx, y); poseFull(1); let m = 9; for (const x of ['_l', '_r']) m = Math.min(m, wpos(B['lowerarm' + x]).sub(wpos(B['upperarm' + x])).dot(fwd)); return m; };
      if (behind(yLo) < -0.02) { for (let i = 0; i < 16; i++) { const m = (yHi + yLo) / 2; if (behind(m) < -0.02) yLo = m; else yHi = m; } bottom = V(bx, yHi); } else bottom = V(bx, yLo);
      pulley = V(top.x + 0.02, PULLEY_Y);
      poseBody(0);
      build();
      const pts = []; for (let i = 0; i <= 40; i++) { const b = barAt(i / 40); pts.push(V(b.x, b.y, GRIP + 0.1)); }
      setPath(pts);
      stack0 = barAt(0).distanceTo(pulley);
      checkOverlap();
    },
    poseMachine(p) {
      if (!barG) return;
      const b = barAt(p);
      barG.position.set(b.x, b.y, 0);
      placeRod(cable, b.clone().add(V(0, 0.05, 0)), pulley);
      placeRod(cable2, V(COLX - 0.1, PULLEY_Y, 0), V(COLX - 0.1, 0.69 + (b.distanceTo(pulley) - stack0), 0));
      stackMove.position.y = b.distanceTo(pulley) - stack0;   // 케이블이 당겨진 만큼 스택이 올라감
    },
    poseHuman: (p) => poseFull(p)
  };
}

// ============================================================
// 기구 6: 랙 데드리프트 (랙 풀) — 파워랙 안전바 위 바벨
//  - 안전바를 무릎 바로 아래 높이로 맞추고, 바는 발 중앙 위·정강이 앞에
//  - 시작: 엉덩이를 뒤로 접고 등은 곧게(약 45°), 팔은 수직으로 바를 잡음
//  - 끝: 엉덩이를 앞으로 밀어 완전히 일어섬 (바는 허벅지를 스치듯 수직으로 올라감)
// ============================================================
function rackDeadliftRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const T = 0.07, Y0 = 0.04, GRIP = 0.25, BAR_R = 0.0145;
  let RX0 = -0.55, RX1 = 0.5; const RZ = 0.6;     // 파워랙 기둥 위치 (바 위치에 맞춰 다시 정함)
  const mach = new THREE.Group(); scene.add(mach);
  let bar = null, barX = 0.1, pinY = 0.5, table = [], footX = 0, curTuck = 0, lastBX = 0.1;

  function buildRack() {
    for (const x of [RX0, RX1]) for (const s of [-1, 1]) {
      tube(V(x, Y0, RZ * s), V(x, 2.2, RZ * s), T, M.frame, mach);
      for (let k = 0; k < 18; k++) { const h = box(0.004, 0.02, 0.02, M.frameEdge); h.position.set(x + (x > 0 ? -0.037 : 0.037), 0.4 + k * 0.08, RZ * s); mach.add(h); }
    }
    for (const s of [-1, 1]) { tube(V(RX0, Y0, RZ * s), V(RX1, Y0, RZ * s), T, M.frame, mach); tube(V(RX0, 2.2, RZ * s), V(RX1, 2.2, RZ * s), T, M.frame, mach); }
    for (const x of [RX0, RX1]) { tube(V(x, 2.2, -RZ), V(x, 2.2, RZ), T, M.frame, mach); tube(V(x, Y0, -RZ), V(x, Y0, RZ), T, M.frame, mach); }
    // 안전바 (무릎 바로 아래 높이, 기둥 안쪽을 앞뒤로)
    for (const s of [-1, 1]) {
      const sb = cyl(0.025, RX1 - RX0 + 0.1, M.chrome, 'x'); sb.position.set((RX0 + RX1) / 2, pinY - BAR_R - 0.025, (RZ - 0.06) * s); mach.add(sb);
      for (const x of [RX0, RX1]) { const pinp = cyl(0.015, 0.1, new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4 }), 'z'); pinp.position.set(x, pinY - BAR_R - 0.025, (RZ + 0.01) * s); mach.add(pinp); }
    }
    // 바닥 플랫폼
    const plat = box(1.2, 0.02, 1.3, M.rubber); plat.position.set((RX0 + RX1) / 2, 0.01, 0); mach.add(plat);
    bar = makeBarbell(M); scene.add(bar);
  }

  // 자세 표: 몸통 기울기 φ(수직 기준)와 엉덩이 위치를 미리 계산해 두고 재생 때 보간
  function poseAt(phi, hipX, hipY) {
    const { B, len } = human;
    resetBody(V(hipX, hipY, 0));
    const d = V(Math.sin(phi), Math.cos(phi)), dp = V(Math.sin(phi + curTuck), Math.cos(phi + curTuck));
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(dp));            // curTuck < 0: 엉덩이를 조이며 골반을 살짝 말아 넣음
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(d));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    const look = phi * 0.6;                                     // 목은 몸통과 거의 일직선 (시선은 앞쪽 바닥)
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(look), Math.cos(look)).multiplyScalar(hl)));
    for (const s of [-1, 1]) leg(s, V(footX, len.ankleH, 0.13 * s), V(1, 0, 0.12 * s).normalize());
  }
  // 엉덩이 관절(허벅지 뼈 시작점)이 목표 위치 H에 오도록 골반을 맞춤 (골반 회전으로 생기는 차이를 두 번 보정)
  function poseHip(phi, H) {
    const { B } = human;
    let px = H.x, py = H.y + 0.02;
    for (let k = 0; k < 3; k++) { poseAt(phi, px, py); const J = wpos(B.thigh_r); px += H.x - J.x; py += H.y - J.y; }
    poseAt(phi, px, py);
    return { px, py };
  }
  // 엉덩이 위치가 정해졌을 때, 어깨가 바 바로 위(팔 수직)에 오는 몸통 기울기 φ
  function solvePhi(H) {
    const { B } = human;
    let lo = 0, hi = 1.45;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; poseHip(m, H); if (wpos(B.upperarm_r).x > barX + 0.015) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  function poseFull(p) {
    const n = table.length - 1, f = Math.min(n, Math.max(0, p * n)), i = Math.min(n - 1, Math.floor(f)), t = f - i;
    const a = table[i], b = table[i + 1];
    const phi = a.phi + (b.phi - a.phi) * t, hx = a.px + (b.px - a.px) * t, hy = a.py + (b.py - a.py) * t, by = a.by + (b.by - a.by) * t;
    curTuck = a.tuck + (b.tuck - a.tuck) * t; lastBX = a.bx + (b.bx - a.bx) * t;
    poseAt(phi, hx, hy); applyFist();
    for (const s of [-1, 1]) arm(s, V(lastBX, by, GRIP * s), V(-0.2, 0, 1 * s).normalize());   // 팔은 곧게, 팔꿈치는 바깥
    return by;
  }

  function checkOverlap() {
    const { B } = human, r = { barShin: 9, barThighDepth: 9, barRack: 9, platesRack: 9, hands: 9, platesFloor: 9 };
    for (const p of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const by = poseFull(p);
      for (const x of ['_l', '_r']) {
        const an = wpos(B['foot' + x]), kn = wpos(B['calf' + x]), th = wpos(B['thigh' + x]);
        r.barShin = Math.min(r.barShin, segDistG(V(lastBX, by, -0.35), V(lastBX, by, 0.35), an, kn) - 0.055 - BAR_R);
        r.barThighDepth = Math.min(r.barThighDepth, segDistG(V(lastBX, by, -0.35), V(lastBX, by, 0.35), kn, th) - 0.075 - BAR_R);
      }
      for (const x of [RX0, RX1]) for (const s of [-1, 1]) r.barRack = Math.min(r.barRack, segDistG(V(lastBX, by, -1.1), V(lastBX, by, 1.1), V(x, Y0, RZ * s), V(x, 2.2, RZ * s)) - 0.025 - T / 2);
      for (const s of [-1, 1]) for (let k = 0; k < 16; k++) { const t = k / 16 * Math.PI * 2, pt = V(lastBX + Math.cos(t) * 0.225, by + Math.sin(t) * 0.225, 0.86 * s); for (const x of [RX0, RX1]) r.platesRack = Math.min(r.platesRack, segDistG(pt, pt, V(x, Y0, RZ * s), V(x, 2.2, RZ * s)) - T / 2); r.platesFloor = Math.min(r.platesFloor, pt.y - 0.02); }
      for (const x of ['_l', '_r']) { const h = wpos(B['hand' + x]); r.hands = Math.min(r.hands, Math.abs(h.z) - 0.2); }
    }
    for (const k in r) r[k] = +r[k].toFixed(3);
    human.dlCheck = r;
    // 바가 정강이·허벅지를 '스치는' 건 정상이라 -2cm까지는 허용
    if (r.barShin < -0.02 || r.barThighDepth < -0.02 || r.barRack < 0 || r.platesRack < 0 || r.platesFloor < 0) console.warn('랙 데드리프트: 겹치는 부분이 있어요', r);
  }

  return {
    muscles: { glute: 1, ham: 0.9, erector: 0.9, quad: 0.45, traps: 0.55, lats: 0.4, forearm: 0.4 },
    target: V(0.0, 0.95, 0),
    logoAt: V(-0.1, 0, 1.05),
    views: { side: V(0.0, 1.2, 3.8), front: V(3.4, 1.4, 0.8), diag: V(2.4, 1.7, 2.7), back: V(-3.4, 1.6, 1.0) },
    fit() {
      const { B, len } = human;
      // 정강이는 수직(무릎이 발목 바로 위), 바는 무릎 바로 앞 → 바가 다리를 뚫지 않고 스치며 올라감
      footX = 0.0;
      const K = V(footX, len.ankleH + len.shin);
      barX = footX + 0.06 + 0.0145 + 0.006;
      pinY = K.y - 0.05;                                       // 안전바: 무릎 바로 아래
      const armLen = (len.upper + len.fore + len.palm) * 0.98;
      const hipAt = (beta) => K.clone().add(V(-Math.sin(beta) * len.thigh, Math.cos(beta) * len.thigh));
      // w: 끝 자세 쪽으로 갈수록 1 — 어깨를 바 위에 맞추는 기울기 대신 곧게 선 자세 + 골반 말아 넣기
      // 다리 앞 표면 찾기 (바가 다리를 뚫지 않고 표면을 타고 올라가게) — 허벅지·정강이 정점만 미리 골라 그 위치만 계산 (빠름)
      const legVerts = [];
      human.root.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        const bi = o.skeleton.bones.map((bn) => /^(thigh|calf)_(l|r)$/.test(bn.name)), si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
        const ids = []; for (let i = 0; i < si.count; i++) { let w = 0; for (let k = 0; k < 4; k++) if (bi[si.getComponent(i, k)]) w += sw.getComponent(i, k); if (w > 0.6) ids.push(i); }
        legVerts.push([o, ids]);
      });
      const vtmp = new THREE.Vector3();
      const legFront = (y) => { let fx = -9; human.root.updateMatrixWorld(true);
        for (const [m, ids] of legVerts) { m.skeleton.update(); for (const i of ids) { m.getVertexPosition(i, vtmp); vtmp.applyMatrix4(m.matrixWorld); if (Math.abs(vtmp.y - y) < 0.02 && vtmp.x > fx) fx = vtmp.x; } }
        return fx; };
      // w: 끝 자세 쪽으로 갈수록 1 — 어깨를 바 위에 맞추는 기울기 대신 곧게 선 자세 + 골반 말아 넣기
      const sample = (beta, w = 0) => {
        const H = hipAt(beta); curTuck = 0;
        let phi = solvePhi(H);
        phi = phi * (1 - w) + (-0.015) * w; curTuck = -0.14 * w;
        const r = poseHip(phi, H), S = wpos(B.upperarm_r);
        const byAt = (bx) => S.y - Math.sqrt(Math.max(0.01, armLen * armLen - (bx - S.x) ** 2));
        let bx = barX, by = byAt(bx);
        for (let k = 0; k < 3; k++) { bx = Math.max(barX, legFront(by) + BAR_R + 0.004); by = byAt(bx); }
        return { phi, tuck: curTuck, px: r.px, py: r.py, by, bx };
      };
      // 시작 β0: 바 높이가 안전바 높이가 되는 허벅지 각도 (엉덩이를 뒤로 뺀 정도)
      let lo = 0.2, hi = 1.3;
      for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (sample(m).by > pinY) lo = m; else hi = m; }
      const b0 = (lo + hi) / 2, bE = 2 * Math.PI / 180;       // 끝: 허벅지 2° (다리를 거의 다 펴고 바르게 섬)
      table = [];
      for (let i = 0; i <= 30; i++) { const p = i / 30, k = Math.min(1, Math.max(0, (p - 0.35) / 0.65)), w = k * k * k * (k * (k * 6 - 15) + 10); const t = sample(b0 + (bE - b0) * p, w); t.by = Math.max(pinY, t.by); table.push(t); }
      table[0].by = pinY;
      // 바 앞뒤 위치는 부드럽게 (이웃 평균)
      for (let pass = 0; pass < 3; pass++) for (let i = 1; i < table.length - 1; i++) table[i].bx = Math.max(table[i].bx, (table[i - 1].bx + table[i + 1].bx) / 2);
      // 랙은 바 위치 기준: 바보다 앞 45cm, 뒤 65cm
      RX1 = barX + 0.45; RX0 = barX - 0.65;
      buildRack();
      setPath(table.map((t) => V(t.bx, t.by, GRIP + 0.12)));
      checkOverlap();
    },
    poseMachine(p) {
      if (!bar || !table.length) return;
      const n = table.length - 1, f = Math.min(n, Math.max(0, p * n)), i = Math.min(n - 1, Math.floor(f)), t = f - i;
      bar.position.set(table[i].bx + (table[i + 1].bx - table[i].bx) * t, table[i].by + (table[i + 1].by - table[i].by) * t, 0);
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 추가 운동 공통 도우미
// ============================================================
function mkPlaceRod(scene, r, mat) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 10), mat); m.castShadow = true; scene.add(m); return m; }
function placeRodBetween(m, a, b) { const d = b.clone().sub(a); m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(1, Math.max(1e-4, d.length()), 1); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); }
function cableMat() { return new THREE.MeshStandardMaterial({ color: 0x2b2f2e, roughness: 0.5, metalness: 0.3 }); }
// 무게 스택(위 6장은 움직임) — 반환: 움직이는 그룹
function weightStack(mach, M, x, z = 0) {
  const fixed = new THREE.Group(), move = new THREE.Group(); mach.add(fixed); mach.add(move);
  for (const s of [-1, 1]) { const rod = cyl(0.012, 1.4, M.chrome, 'y'); rod.position.set(x, 0.8, z + 0.09 * s); mach.add(rod); }
  for (let i = 0; i < 12; i++) { const pl = box(0.12, 0.045, 0.26, i >= 6 ? M.frameEdge : M.frame); pl.position.set(x, 0.1 + i * 0.05, z); (i >= 6 ? move : fixed).add(pl); }
  const pin = cyl(0.012, 0.2, new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4 }), 'z'); pin.position.set(x, 0.1 + 6 * 0.05, z + 0.12); move.add(pin);
  return move;
}
// 파워랙 (기둥 4개 + J훅 + 안전바)
function powerRack(mach, M, x0, x1, rz, hookY, pinY) {
  const T = 0.07, Y0 = 0.04;
  for (const x of [x0, x1]) for (const s of [-1, 1]) tube(V(x, Y0, rz * s), V(x, 2.2, rz * s), T, M.frame, mach);
  for (const s of [-1, 1]) { tube(V(x0, Y0, rz * s), V(x1, Y0, rz * s), T, M.frame, mach); tube(V(x0, 2.2, rz * s), V(x1, 2.2, rz * s), T, M.frame, mach); }
  for (const x of [x0, x1]) { tube(V(x, 2.2, -rz), V(x, 2.2, rz), T, M.frame, mach); tube(V(x, Y0, -rz), V(x, Y0, rz), T, M.frame, mach); }
  for (const s of [-1, 1]) {
    // J훅 (앞 기둥 안쪽)
    tube(V(x1, hookY - 0.03, rz * s), V(x1 - 0.07, hookY - 0.03, rz * s), 0.04, M.frame, mach);
    tube(V(x1 - 0.07, hookY - 0.03, rz * s), V(x1 - 0.07, hookY + 0.04, rz * s), 0.03, M.frame, mach);
    if (pinY != null) { const sb = cyl(0.025, x1 - x0 + 0.1, M.chrome, 'x'); sb.position.set((x0 + x1) / 2, pinY, (rz - 0.06) * s); mach.add(sb); }
  }
  const plat = box(x1 - x0 + 0.1, 0.02, 2 * rz + 0.1, M.rubber); plat.position.set((x0 + x1) / 2, 0.01, 0); mach.add(plat);
}
// 덤벨 (손잡이는 z축 방향)
function makeDumbbell(M) {
  const g = new THREE.Group();
  const h = cyl(0.017, 0.13, M.chrome, 'z'); g.add(h);
  for (const s of [-1, 1]) { const head = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.07, 6), M.plate); head.rotation.x = Math.PI / 2; head.position.set(0, 0, 0.1 * s); head.castShadow = true; g.add(head); }
  return g;
}
// 앉은 자세 공통: 골반 위치, 상체 기울기(+ = 뒤로), 발 위치
function seatedPose(ctx, hip, leanBack, feet, kneePole, look = 0.0) {
  const { human, wpos, aim, resetBody, leg } = ctx; const { B } = human;
  resetBody(hip);
  const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp);
  aim(B.spine_01, B.neck_01, sp.clone().add(V(-Math.sin(leanBack) * Ls, Math.cos(leanBack) * Ls, 0)));
  const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
  aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(look), Math.cos(look)).multiplyScalar(hl)));
  for (const s of [-1, 1]) leg(s, feet(s), kneePole(s));
}
function sampleSmooth(table, p) { const n = table.length - 1, f = Math.min(n, Math.max(0, p * n)), i = Math.min(n - 1, Math.floor(f)), t = f - i, a = table[i], b = table[i + 1], o = {}; for (const k in a) o[k] = typeof a[k] === 'number' ? a[k] + (b[k] - a[k]) * t : a[k]; return o; }

// ============================================================
// 기구 7: 바벨 백 스쿼트 (파워랙)
// ============================================================
function squatRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const GRIP = 0.33, FOOTZ = 0.17;
  let table = [], bar = null, midX = 0.05;
  function poseAt(phi, px, py) {
    const { B, len } = human;
    resetBody(V(px, py, 0));
    const d = V(Math.sin(phi), Math.cos(phi));
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(d));
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(d));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk), look = phi * 0.55;
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(look), Math.cos(look)).multiplyScalar(hl)));
    for (const s of [-1, 1]) leg(s, V(0, len.ankleH, FOOTZ * s), V(1, 0, 0.4 * s).normalize());
  }
  function poseHip(phi, H) { const { B } = human; let px = H.x, py = H.y + 0.02; for (let k = 0; k < 3; k++) { poseAt(phi, px, py); const J = wpos(B.thigh_r); px += H.x - J.x; py += H.y - J.y; } poseAt(phi, px, py); return { px, py }; }
  // 바 위치: 양 어깨 가운데에서 등 쪽 7cm, 위로 4cm (승모근 위 하이바)
  function barPos(phi) { const { B } = human; const mid = wpos(B.upperarm_l).add(wpos(B.upperarm_r)).multiplyScalar(0.5); return mid.add(V(-Math.cos(phi) * 0.075, Math.sin(phi) * 0.075, 0)).add(V(Math.sin(phi) * 0.04, Math.cos(phi) * 0.04, 0)).setZ(0); }
  function solvePhi(H) { let lo = 0, hi = 1.2; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; poseHip(m, H); if (barPos(m).x < midX) lo = m; else hi = m; } return (lo + hi) / 2; }
  function poseFull(p) {
    const t = sampleSmooth(table, p);
    poseAt(t.phi, t.px, t.py); applyFist();
    const b = V(t.bx, t.by);
    for (const s of [-1, 1]) arm(s, V(b.x, b.y, GRIP * s), V(-0.7, -0.7, 0.3 * s).normalize());
    return b;
  }
  return {
    muscles: { quad: 1, glute: 0.9, ham: 0.45, erector: 0.6, calf: 0.25 },
    target: V(0.0, 1.0, 0), logoAt: V(0.1, 0, 1.05),
    views: { side: V(1.2, 1.45, 3.6), front: V(3.4, 1.5, 0.9), diag: V(2.4, 1.8, 2.7), back: V(-3.3, 1.6, 1.1) },
    fit() {
      const { B, len } = human;
      const A = V(0, len.ankleH);
      const sample = (beta, alpha) => {
        const K = A.clone().add(V(Math.sin(alpha) * len.shin, Math.cos(alpha) * len.shin));
        const H = K.clone().add(V(-Math.sin(beta) * len.thigh, Math.cos(beta) * len.thigh));
        const phi = solvePhi(H), r = poseHip(phi, H), b = barPos(phi);
        return { phi, px: r.px, py: r.py, bx: b.x, by: b.y };
      };
      // 깊이: 허벅지 각도 6°(선 자세) → 84°(허벅지가 바닥과 거의 평행), 정강이 3° → 34°
      table = [];
      for (let i = 0; i <= 30; i++) { const p = i / 30; table.push(sample((6 + 78 * p) * Math.PI / 180, (3 + 31 * p) * Math.PI / 180)); }
      const topY = table[0].by, botY = table[30].by;
      powerRack(mach, M, midX - 0.6, midX + 0.5, 0.6, topY - 0.02, botY - 0.12);
      bar = makeBarbell(M); scene.add(bar);
      setPath(table.map((t) => V(t.bx, t.by, GRIP + 0.12)));
      // 겹침 검사
      const r = { barNeck: 9, platesRack: 9, kneesInside: 9, platesFloor: 9 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        const b = poseFull(p), nk = wpos(B.neck_01), hd = wpos(B.head);
        r.barNeck = Math.min(r.barNeck, segDistG(nk, hd, V(b.x, b.y, -0.2), V(b.x, b.y, 0.2)) - 0.06);
        for (const s of [-1, 1]) for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2, pt = V(b.x + Math.cos(a) * 0.225, b.y + Math.sin(a) * 0.225, 0.86 * s); for (const x of [midX - 0.6, midX + 0.5]) r.platesRack = Math.min(r.platesRack, segDistG(pt, pt, V(x, 0, 0.6 * s), V(x, 2.2, 0.6 * s)) - 0.035); r.platesFloor = Math.min(r.platesFloor, pt.y); }
        r.kneesInside = Math.min(r.kneesInside, Math.abs(wpos(B.calf_r).z) - 0.08);
      }
      for (const k in r) r[k] = +r[k].toFixed(3); human.sqCheck = r;
      if (Object.values(r).some((v) => v < 0)) console.warn('스쿼트: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) { if (bar && table.length) { const t = sampleSmooth(table, p); bar.position.set(t.bx, t.by, 0); } },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 8: 인클라인 벤치프레스 (30°)
// ============================================================
function inclineBenchRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, moveBody, leg, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const TH = 30 * Math.PI / 180, t = V(-Math.cos(TH), Math.sin(TH)), nF = V(Math.sin(TH), Math.cos(TH));
  const GRIP = 0.4, BAR_R = 0.0145, J = V(0.05, 0.47), SEAT_Y = 0.46;
  let top = V(0, 1.5), bottom = V(0, 1.1), bar = null, dN = null, dT = 0;   // dN·dT: 몸 표면을 재서 등받이·의자에 붙이는 이동량
  function poseBody(p) {
    const { B, len } = human;
    resetBody(V(0.18, SEAT_Y + 0.09, 0));
    // 허리를 과하게 젖히지 않게: 골반을 앉는 판과 등받이 사이 각도로 눕히고, 척추를 마디마다 나눠 등받이를 따라가게 (등 위쪽만 살짝 아치)
    const dirAt = (deg) => V(-Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0);
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(dirAt(38)));
    aim(B.spine_01, B.spine_02, wpos(B.spine_01).add(dirAt(34)));
    aim(B.spine_02, B.spine_03, wpos(B.spine_02).add(dirAt(31)));
    aim(B.spine_03, B.neck_01, wpos(B.spine_03).add(dirAt(33)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(dirAt(34).multiplyScalar(hl)));
    for (const [c, u] of [['clavicle_l', 'upperarm_l'], ['clavicle_r', 'upperarm_r']]) aim(B[c], B[u], wpos(B[u]).add(nF.clone().multiplyScalar(-0.012)));
    // 등이 등받이 면(J를 지나고 기울기 TH)에 닿게
    if (dN === null) { const back = wpos(B.spine_02).add(nF.clone().multiplyScalar(-0.115)); moveBody(nF.clone().multiplyScalar(-back.clone().sub(J).dot(nF))); }
    else moveBody(nF.clone().multiplyScalar(dN).add(t.clone().multiplyScalar(dT)));
    for (const s of [-1, 1]) { const hp = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']); leg(s, V(hp.x + 0.55, len.ankleH, 0.3 * s), V(0.3, 1, 0.3 * s).normalize()); }
  }
  const barAt = (p) => { const k = 1 - (1 - p) * (1 - p); return V(top.x + (bottom.x - top.x) * k, top.y + (bottom.y - top.y) * p); };
  function poseFull(p) { poseBody(p); applyFist(); const b = barAt(p); for (const s of [-1, 1]) arm(s, V(b.x, b.y, GRIP * s), V(0.5, -0.9, 0.55 * s).normalize()); return b; }
  return {
    muscles: { pec: 1, dfront: 0.85, triceps: 0.6 },
    target: V(-0.15, 0.95, 0), logoAt: V(0.1, 0, -0.95),
    views: { side: V(0.0, 2.3, 2.9), front: V(3.0, 1.7, 0.7), diag: V(2.1, 1.9, 2.3), back: V(-3.0, 1.8, 1.0) },
    fit() {
      const { B, len } = human;
      poseBody(0);
      const S = wpos(B.upperarm_r), dz = GRIP - Math.abs(S.z);
      const reach = Math.sqrt(Math.pow((len.upper + len.fore + len.palm) * 0.97, 2) - dz * dz);
      top = V(S.x + 0.02, S.y + reach);
      // 윗가슴: 어깨에서 몸통 따라 발 쪽 8cm 지점의 가슴 표면 (위에서 직선을 쏴 찾음)
      const ray = new THREE.Raycaster(), meshes = [];
      human.root.traverse((o) => { if (o.isSkinnedMesh && o.geometry.attributes._muscle) { o.skeleton.update(); meshes.push(o); } });
      human.root.updateMatrixWorld(true);
      const c = S.clone().add(t.clone().multiplyScalar(-0.08)).setZ(0);
      ray.set(c.clone().add(nF.clone().multiplyScalar(1.2)), nF.clone().negate());
      const hit = ray.intersectObjects(meshes, false)[0];
      const surf = hit ? hit.point : c.clone().add(nF.clone().multiplyScalar(0.12));
      bottom = V(surf.x, surf.y + BAR_R + 0.006);
      // 벤치: 앉는 판 + 30° 등받이 + 머리 쪽 받침대(J훅)
      const pad = box(0.82, 0.07, 0.28, M.pad); pad.position.copy(J.clone().add(t.clone().multiplyScalar(0.43)).add(nF.clone().multiplyScalar(-0.035))); pad.rotation.z = Math.PI - TH; mach.add(pad);
      const seat = box(0.46, 0.07, 0.3, M.pad); seat.position.set(J.x + 0.24, SEAT_Y - 0.035, 0); mach.add(seat);
      const pb = J.clone().add(t.clone().multiplyScalar(0.55)).add(nF.clone().multiplyScalar(-0.1));
      tube(V(pb.x, 0.04), pb, 0.07, M.frame, mach); tube(V(J.x + 0.3, 0.04), V(J.x + 0.3, SEAT_Y - 0.08), 0.07, M.frame, mach);
      tube(V(pb.x - 0.15, 0.04), V(J.x + 0.45, 0.04), 0.07, M.frame, mach);
      const ux = top.x - 0.14;
      for (const s of [-1, 1]) {
        tube(V(ux, 0.04, 0.56 * s), V(ux, top.y + 0.12, 0.56 * s), 0.06, M.frame, mach);
        tube(V(ux, top.y - 0.02, 0.56 * s), V(ux + 0.07, top.y - 0.02, 0.56 * s), 0.04, M.frame, mach);
        tube(V(ux + 0.07, top.y - 0.02, 0.56 * s), V(ux + 0.07, top.y + 0.05, 0.56 * s), 0.03, M.frame, mach);
        tube(V(ux - 0.2, 0.04, 0.56 * s), V(ux + 0.15, 0.04, 0.56 * s), 0.06, M.frame, mach);
      }
      tube(V(ux - 0.2, 0.04, -0.56), V(ux - 0.2, 0.04, 0.56), 0.06, M.frame, mach);
      tube(V(ux - 0.2, 0.04), V(pb.x, 0.04), 0.06, M.frame, mach);
      bar = makeBarbell(M); scene.add(bar);
      const pts = []; for (let i = 0; i <= 40; i++) { const b = barAt(i / 40); pts.push(V(b.x, b.y, GRIP + 0.1)); } setPath(pts);
      const r = { barFace: 9, barRack: 9, platesRack: 9, chestGap: 9 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        const b = poseFull(p), hd = wpos(B.head).add(V(0, 0.05, 0));
        r.barFace = Math.min(r.barFace, segDistG(hd, hd, V(b.x, b.y, -0.2), V(b.x, b.y, 0.2)) - 0.13);
        for (const s of [-1, 1]) { r.barRack = Math.min(r.barRack, segDistG(V(b.x, b.y, -1.1), V(b.x, b.y, 1.1), V(ux, 0, 0.56 * s), V(ux, top.y + 0.12, 0.56 * s)) - 0.05); for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2, pt = V(b.x + Math.cos(a) * 0.225, b.y + Math.sin(a) * 0.225, 0.86 * s); r.platesRack = Math.min(r.platesRack, segDistG(pt, pt, V(ux, 0, 0.56 * s), V(ux, top.y + 0.12, 0.56 * s)) - 0.03); } }
      }
      r.chestGap = +(bottom.y - BAR_R - surf.y).toFixed(3);
      for (const k in r) r[k] = +r[k].toFixed(3); human.ibCheck = r;
      if (['barFace', 'barRack', 'platesRack'].some((k) => r[k] < 0)) console.warn('인클라인 벤치: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) { if (bar) { const b = barAt(p); bar.position.set(b.x, b.y, 0); } },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 9: 체스트 프레스 머신 (원판식, 손잡이가 앞으로 밀리며 살짝 모임)
// ============================================================
function chestPressRig(ctx) {
  const { scene, M, human, wpos, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const SEAT = 0.5, LEAN = 10 * Math.PI / 180;
  const piv = {}, g0 = {}, axis = {}, ang = {}, lev = {};
  const body = (p) => seatedPose(ctx, V(-0.05, SEAT + 0.085, 0), LEAN, (s) => V(0.42, human.len.ankleH, 0.17 * s), (s) => V(1, 0.2, 0.2 * s).normalize());
  const gripAt = (s, p) => g0[s].clone().sub(piv[s]).applyAxisAngle(axis[s], ang[s] * p).add(piv[s]);
  function poseFull(p) { body(p); applyFist(); for (const s of [-1, 1]) arm(s, gripAt(s, p), V(-0.35, -1, 0.65 * s).normalize()); }
  return {
    muscles: { pec: 1, dfront: 0.7, triceps: 0.7 },
    target: V(0.1, 1.1, 0), logoAt: V(0.4, 0, 0.95),
    views: { side: V(0.1, 1.35, 3.7), front: V(3.2, 1.55, 1.2), diag: V(2.3, 1.75, 2.6), back: V(-3.1, 1.7, 1.2) },
    fit() {
      const { B, len } = human;
      body(0);
      const reach = (len.upper + len.fore + len.palm) * 0.95;
      for (const s of [-1, 1]) {
        const S = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']);
        g0[s] = S.clone().add(V(0.13, -0.11, 0.1 * s));                      // 시작: 가슴 옆 (팔꿈치는 뒤)
        const g1 = S.clone().add(V(Math.sqrt(reach * reach - 0.1 * 0.1 - 0.05 * 0.05), -0.1, -0.05 * s)); // 끝: 앞으로 뻗고 살짝 모임
        // 회전축: 어깨 뒤·위 (두 손잡이 위치에서 같은 거리)
        const P = V(0, S.y + 0.55, (Math.abs(S.z) + 0.16) * s);
        const c0 = (P.y - g0[s].y) ** 2 + (P.z - g0[s].z) ** 2, c1 = (P.y - g1.y) ** 2 + (P.z - g1.z) ** 2;
        P.x = (g1.x * g1.x - g0[s].x * g0[s].x + c1 - c0) / (2 * (g1.x - g0[s].x));
        piv[s] = P;
        const a = g0[s].clone().sub(P), b = g1.clone().sub(P);
        axis[s] = a.clone().cross(b).normalize(); ang[s] = a.angleTo(b);
        // 레버: 회전축 → 손잡이 (막대 2개) + 세로 손잡이 + 원판
        const o = lev[s] = { g: new THREE.Group() }; scene.add(o.g);
        o.rod = mkPlaceRod(scene, 0.03, M.frame); o.grip = mkPlaceRod(scene, 0.019, M.rubber);
        o.horn = mkPlaceRod(scene, 0.026, M.chrome);
        o.plates = [cyl(0.225, 0.04, M.plate, 'y'), cyl(0.19, 0.04, M.plate, 'y')]; o.plates.forEach((m) => scene.add(m));
        const hub = cyl(0.06, 0.12, M.frameEdge, 'y'); hub.position.copy(P); hub.quaternion.setFromUnitVectors(V(0, 1, 0), axis[s]); mach.add(hub);
        tube(V(P.x - 0.05, 0.04, P.z), V(P.x - 0.05, P.y + 0.1, P.z), 0.075, M.frame, mach);
      }
      tube(V(piv[1].x - 0.05, piv[1].y + 0.1, piv[-1].z), V(piv[1].x - 0.05, piv[1].y + 0.1, piv[1].z), 0.075, M.frame, mach);
      tube(V(piv[1].x - 0.05, 0.04, piv[-1].z), V(piv[1].x - 0.05, 0.04, piv[1].z), 0.075, M.frame, mach);
      // 의자 + 등받이 (10° 뒤로)
      const seat = box(0.42, 0.08, 0.36, M.pad); seat.position.set(0.0, SEAT - 0.04, 0); mach.add(seat);
      const back = box(0.08, 0.62, 0.34, M.pad); back.position.set(-0.17 - Math.sin(LEAN) * 0.31, SEAT + 0.34, 0); back.rotation.z = LEAN; mach.add(back);
      tube(V(0, 0.04), V(0, SEAT - 0.08), 0.07, M.frame, mach); tube(V(-0.24, SEAT - 0.06), V(-0.24 - Math.sin(LEAN) * 0.4, SEAT + 0.3), 0.06, M.frame, mach);
      tube(V(piv[1].x - 0.05, 0.04), V(0.05, 0.04), 0.07, M.frame, mach);
      const pts = []; for (let i = 0; i <= 40; i++) pts.push(gripAt(1, i / 40).add(V(0, 0, 0.1))); setPath(pts);
      const r = { leverHead: 9, leverBody: 9, platesBody: 9 };
      for (const p of [0, 0.5, 1]) { poseFull(p); this.poseMachine(p); const hd = wpos(B.head), s3 = wpos(B.spine_03), pel = wpos(B.pelvis); for (const s of [-1, 1]) { const g = gripAt(s, p); r.leverHead = Math.min(r.leverHead, segDistG(hd, hd, piv[s], g) - 0.12 - 0.03); r.leverBody = Math.min(r.leverBody, segDistG(piv[s], g, pel, s3) - 0.17 - 0.03); const pc = lev[s].plates[0].position; r.platesBody = Math.min(r.platesBody, segDistG(pc, pc, pel, s3) - 0.17 - 0.225, pc.distanceTo(hd) - 0.13 - 0.225); } }
      for (const k in r) r[k] = +r[k].toFixed(3); human.cpCheck = r;
      if (Object.values(r).some((v) => v < 0)) console.warn('체스트 프레스: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) {
      for (const s of [-1, 1]) {
        const o = lev[s]; if (!o) continue;
        const g = gripAt(s, p), P = piv[s];
        placeRodBetween(o.rod, P, g.clone().add(V(0, 0.09, 0)));
        placeRodBetween(o.grip, g.clone().add(V(0, -0.08, 0)), g.clone().add(V(0, 0.09, 0)));
        // 원판: 회전축 바깥쪽 봉 (레버와 함께 돌아감)
        const out = axis[s].clone().multiplyScalar(s * axis[s].z >= 0 ? 1 : -1);
        const dirBack = P.clone().sub(g).normalize();
        const hc = P.clone().add(dirBack.clone().multiplyScalar(0.25));
        placeRodBetween(o.horn, hc, hc.clone().add(out.clone().multiplyScalar(0.25)));
        o.plates.forEach((pl, i) => { pl.position.copy(hc).add(out.clone().multiplyScalar(0.1 + i * 0.045)); pl.quaternion.setFromUnitVectors(V(0, 1, 0), out); });
      }
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 10: 시티드 케이블 로우 (V 손잡이)
// ============================================================
function seatedRowRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, legFlat, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  // 멀티 스테이션 케이블 타워 + 낮은 긴 벤치 + 기울어진 발판 (사진 기준) — 기구 색은 검정
  const blk = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.42, metalness: 0.5 });
  const blkE = new THREE.MeshStandardMaterial({ color: 0x2c2f31, roughness: 0.35, metalness: 0.6 });
  const SEAT = 0.42, HIP = V(-0.12, SEAT + 0.085, 0), BEAM = 0.2;
  const PLT = 62 * Math.PI / 180, u = V(Math.cos(PLT), Math.sin(PLT)), n = V(-Math.sin(PLT), Math.cos(PLT));   // 발판: u = 면을 따라 위, n = 사람 쪽 법선
  const PL = 0.44, S_ANK = 0.11;                                   // 발판 길이, 발판 아래 끝 → 발목 위치(면 방향)
  const footQ = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), PLT);
  let P0 = V(0.5, 0.26), ANK = V(0.6, 0.4), PUL = V(0.95, 0.92), TOWX = 1.65, TOP = 2.2;
  let h0 = V(0, 0), h1 = V(0, 0), handle = null, cable = null, cable2 = null, stack = null, d0 = 0;
  const PR = 0.06;                                                 // 도르래 반지름
  const lean = (p) => (-14 + 18 * p) * Math.PI / 180;          // 시작 앞으로 14° → 끝 뒤로 4°
  function body(p) {
    const { B } = human;
    resetBody(HIP.clone());
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp), lb = lean(p);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(-Math.sin(lb) * Ls, Math.cos(lb) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(0, 1, 0).multiplyScalar(hl)));
    for (const s of [-1, 1]) legFlat(s, ANK.clone().setZ(0.12 * s), V(0.35, 1, 0.12 * s).normalize(), footQ);
  }
  const hAt = (p) => h0.clone().lerp(h1, p);
  const cableEnd = (h) => { const d = h.clone().sub(PUL).setZ(0).normalize(); return PUL.clone().add(V(-d.y, d.x).multiplyScalar(d.x < 0 ? -PR : PR)); };   // 도르래 바퀴 아래쪽 접선 근처
  function poseFull(p) { body(p); applyFist(); const h = hAt(p); for (const s of [-1, 1]) arm(s, V(h.x, h.y, 0.055 * s), V(-1, -0.25, 0.3 * s).normalize()); }
  return {
    muscles: { midback: 1, lats: 0.9, biceps: 0.55, drear: 0.5 },
    target: V(0.4, 0.85, 0), logoAt: V(-0.4, 0, 0.9),
    views: { side: V(0.4, 1.3, 4.3), front: V(3.6, 1.7, 1.9), diag: V(-2.0, 1.8, 3.0), back: V(-3.2, 1.6, 1.1) },
    fit() {
      const { B, len } = human;
      // 발목 위치: 엉덩이에서 다리 길이 94% (무릎 살짝 굽힘), 발판 아래 끝은 빔 위
      resetBody(HIP.clone());
      const T = wpos(B.thigh_r), A = len.ankleH, D = (len.thigh + len.shin) * 0.94;
      const ay = BEAM + 0.07 + u.y * S_ANK + n.y * A;
      ANK = V(T.x + Math.sqrt(D * D - (T.y - ay) * (T.y - ay)), ay);
      P0 = ANK.clone().sub(u.clone().multiplyScalar(S_ANK)).sub(n.clone().multiplyScalar(A));     // 발판 면 아래 끝(가운데)
      const PT = P0.clone().add(u.clone().multiplyScalar(PL));                                    // 발판 위 끝
      PUL = V(PT.x + 0.2, PT.y + 0.32);
      body(0);
      const S = wpos(B.upperarm_r), reach = (len.upper + len.fore + len.palm) * 0.95;
      const dS = PUL.clone().sub(S).setZ(0).normalize();
      h0 = V(S.x + dS.x * reach, S.y + dS.y * reach);                // 팔이 도르래 쪽을 향해 쭉 뻗음
      body(1);
      const pel = wpos(B.pelvis);
      h1 = V(pel.x + 0.21, pel.y + 0.24);                        // 배꼽 앞
      body(0);
      // ---- 벤치: 길고 낮은 패드 + 앞뒤 받침 ----
      const BX0 = -1.25, BX1 = P0.x - 0.12;
      const seat = new THREE.Mesh(new RoundedBoxGeometry(BX1 - BX0, 0.075, 0.32, 3, 0.025), M.pad); seat.castShadow = true; seat.position.set((BX0 + BX1) / 2, SEAT - 0.0375, 0); mach.add(seat);
      const sb = box(BX1 - BX0 - 0.06, 0.03, 0.26, blk); sb.position.set((BX0 + BX1) / 2, SEAT - 0.09, 0); mach.add(sb);
      for (const s of [-1, 1]) tube(V(BX0 + 0.12, SEAT - 0.1, 0.11 * s), V(BX0 + 0.04, 0.02, 0.13 * s), 0.06, blk, mach);   // 뒤 다리
      tube(V(BX0 + 0.04, 0.03, -0.16), V(BX0 + 0.04, 0.03, 0.16), 0.05, blk, mach);
      tube(V(BX0 + 0.12, BEAM), V(TOWX, BEAM), 0.09, blk, mach);                                  // 바닥 쪽 긴 빔 (벤치 아래 → 타워)
      tube(V(BX0 + 0.12, BEAM), V(BX0 + 0.12, SEAT - 0.1), 0.06, blk, mach);
      tube(V(BX1 - 0.15, BEAM), V(BX1 - 0.15, SEAT - 0.1), 0.07, blk, mach);
      // ---- 발판 받침 판 (구멍 뚫린 옆판) + 발판 ----
      const PX = PUL.x;
      const sh = new THREE.Shape();
      const b0 = P0.clone().add(n.clone().multiplyScalar(-0.04));
      sh.moveTo(b0.x - 0.04, BEAM + 0.04); sh.lineTo(PX + 0.04, BEAM + 0.04); sh.lineTo(PX + 0.04, PUL.y - 0.16); sh.lineTo(PX - 0.06, PUL.y - 0.16);
      const tb = PT.clone().add(n.clone().multiplyScalar(-0.04)); sh.lineTo(tb.x + 0.02, tb.y - 0.04); sh.lineTo(b0.x, b0.y);
      sh.closePath();
      for (let i = 0; i < 4; i++) { const t = (i + 0.7) / 4.4, cx = b0.x + 0.1 + t * (PX - b0.x - 0.1), cy = BEAM + 0.12 + (i % 2) * 0.03 + t * 0.06; const hpth = new THREE.Path(); hpth.absellipse(cx, cy, 0.03, 0.045, 0, Math.PI * 2, false, 0); sh.holes.push(hpth); }
      const fork = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 24 }), blk);
      fork.position.z = -0.015; fork.castShadow = true; mach.add(fork);
      const fp = new THREE.Mesh(new RoundedBoxGeometry(0.035, PL, 0.52, 2, 0.01), blk); fp.castShadow = true;
      fp.position.copy(P0.clone().add(u.clone().multiplyScalar(PL / 2)).add(n.clone().multiplyScalar(-0.018))); fp.rotation.z = PLT - Math.PI / 2; mach.add(fp);
      const tr = box(0.004, PL - 0.04, 0.48, M.rubber); tr.position.copy(P0.clone().add(u.clone().multiplyScalar(PL / 2)).add(n.clone().multiplyScalar(0.001))); tr.rotation.z = PLT - Math.PI / 2; mach.add(tr);
      for (let i = 0; i < 7; i++) { const g = box(0.006, 0.008, 0.46, blkE); g.position.copy(P0.clone().add(u.clone().multiplyScalar(0.05 + i * 0.056)).add(n.clone().multiplyScalar(0.004))); g.rotation.z = PLT - Math.PI / 2; mach.add(g); }
      // ---- 도르래 기둥: 발판 뒤에서 위로, 꼭대기에 둥근 도르래 덮개 ----
      tube(V(PX, BEAM), V(PX, PUL.y), 0.085, blk, mach);
      for (const s of [-1, 1]) { const cv = cyl(0.085, 0.012, blkE, 'z'); cv.position.set(PUL.x, PUL.y, 0.035 * s); mach.add(cv); }
      const wh = cyl(PR, 0.03, M.chrome, 'z'); wh.position.set(PUL.x, PUL.y, 0); mach.add(wh);
      const ax = cyl(0.014, 0.1, M.chrome, 'z'); ax.position.set(PUL.x, PUL.y, 0); mach.add(ax);
      // 손잡이 걸이 (기둥 앞 작은 받침)
      const tray = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.02, 0.22, 2, 0.008), blk); tray.position.set(PX - 0.1, PUL.y - 0.2, 0); tray.rotation.z = -0.12; mach.add(tray);
      // ---- 케이블 타워: 기둥 4개 + 위 아치 + 무게 스택 ----
      const TX0 = TOWX, TX1 = TOWX + 0.62, TZ = 0.42;
      for (const x of [TX0, TX1]) for (const s of [-1, 1]) tube(V(x, 0.02, TZ * s), V(x, TOP, TZ * s), 0.09, blk, mach);
      for (const s of [-1, 1]) { tube(V(TX0, 0.04, TZ * s), V(TX1, 0.04, TZ * s), 0.08, blk, mach); tube(V(TX0 - 0.06, TOP + 0.03, TZ * s), V(TX1 + 0.06, TOP + 0.03, TZ * s), 0.08, blk, mach); }
      for (const x of [TX0, TX1]) { tube(V(x, 0.04, -TZ), V(x, 0.04, TZ), 0.08, blk, mach); tube(V(x, TOP + 0.03, -TZ - 0.06), V(x, TOP + 0.03, TZ + 0.06), 0.08, blk, mach); }
      const cap = new THREE.Mesh(new RoundedBoxGeometry(TX1 - TX0 + 0.26, 0.05, 2 * TZ + 0.26, 2, 0.02), blkE); cap.position.set((TX0 + TX1) / 2, TOP + 0.1, 0); mach.add(cap);
      const SX = TX0 + 0.16;
      stack = weightStack(mach, M, SX);
      for (const s of [-1, 1]) { const st2 = weightStack(mach, M, TX0 + 0.42, 0.25 * s); st2.position.y = 0; }   // 옆 스테이션 스택 (안 움직임)
      for (const s of [-1, 1]) tube(V(SX, 1.52, 0.09 * s), V(SX, TOP, 0.09 * s), 0.025, M.chrome, mach);
      const tp = cyl(PR, 0.03, M.chrome, 'z'); tp.position.set(SX, TOP - 0.05, 0); mach.add(tp);
      const tp2 = cyl(PR, 0.03, M.chrome, 'z'); tp2.position.set(TX0 - 0.02, TOP - 0.05, 0); mach.add(tp2);
      // ---- 케이블: 도르래 꼭대기 → 타워 위 도르래 → 스택 ----
      const cm = cableMat();
      const fixedC = mkPlaceRod(scene, 0.004, cm); placeRodBetween(fixedC, V(PUL.x, PUL.y + PR, 0), V(TX0 - 0.02 - PR * 0.7, TOP - 0.05 + PR * 0.7, 0));
      const topC = mkPlaceRod(scene, 0.004, cm); placeRodBetween(topC, V(TX0 - 0.02, TOP - 0.05 + PR, 0), V(SX, TOP - 0.05 + PR, 0));
      cable = mkPlaceRod(scene, 0.004, cm); cable2 = mkPlaceRod(scene, 0.004, cm);
      // V 손잡이
      handle = new THREE.Group(); scene.add(handle);
      for (const s of [-1, 1]) { tube(V(0.0, 0, 0), V(-0.02, -0.06, 0.055 * s), 0.025, M.chrome, handle); const g = cyl(0.019, 0.13, M.rubber, 'y'); g.position.set(-0.02, -0.06, 0.055 * s); handle.add(g); }
      const hk = cyl(0.012, 0.03, M.chrome, 'x'); hk.position.set(0.015, 0.0, 0); handle.add(hk);
      d0 = V(h0.x + 0.02, h0.y + 0.06).distanceTo(PUL);
      const pts = []; for (let i = 0; i <= 30; i++) { const h = hAt(i / 30); pts.push(V(h.x, h.y, 0.2)); } setPath(pts);
      // ---- 검사: 손잡이·케이블이 다리에 닿지 않는지, 발바닥이 발판에 붙는지 ----
      const r = { handleKnees: 9, cableLegs: 9, handleTorso: 9 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) { poseFull(p); const h = hAt(p), ce = cableEnd(V(h.x + 0.02, h.y + 0.06)); for (const x of ['_l', '_r']) { const kn = wpos(B['calf' + x]), th = wpos(B['thigh' + x]), an = wpos(B['foot' + x]); r.handleKnees = Math.min(r.handleKnees, segDistG(V(h.x, h.y - 0.06, -0.08), V(h.x, h.y - 0.06, 0.08), th, kn) - 0.07); r.cableLegs = Math.min(r.cableLegs, segDistG(V(h.x, h.y + 0.06), ce, kn, an) - 0.06, segDistG(V(h.x, h.y + 0.06), ce, th, kn) - 0.075); } const pel = wpos(B.pelvis), s3 = wpos(B.spine_03); r.handleTorso = Math.min(r.handleTorso, segDistG(V(h.x, h.y, 0), V(h.x, h.y, 0), pel, s3) - 0.16); }
      for (const k in r) r[k] = +r[k].toFixed(3); human.srCheck = r;
      if (['handleKnees', 'cableLegs', 'handleTorso'].some((k) => r[k] < 0)) console.warn('시티드 로우: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) {
      if (!handle) return;
      const h = hAt(p), hp = V(h.x + 0.02, h.y + 0.06, 0);
      handle.position.copy(hp);
      const ce = cableEnd(hp); placeRodBetween(cable, hp, ce);
      const lift = Math.max(0, hp.distanceTo(PUL) - d0); stack.position.y = lift;
      const SX = TOWX + 0.16; placeRodBetween(cable2, V(SX, TOP - 0.05, 0), V(SX, 0.69 + lift, 0));
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 11: 45° 레그 프레스 (원판식)
// ============================================================
function legPressRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, legFlat, arm, applyFist, setPath, bent } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  // 등받이: 바닥에서 30° (많이 눕힘) — 레일: 45°. 발판은 레일에 수직
  const BACK = 30 * Math.PI / 180;
  const tH = V(-Math.cos(BACK), Math.sin(BACK));                   // 엉덩이 → 머리 방향
  const RAIL = 45 * Math.PI / 180, r = V(Math.cos(RAIL), Math.sin(RAIL));
  const footDir = V(-Math.sin(RAIL), Math.cos(RAIL));             // 발판 면을 따라 위쪽 (발끝 방향)
  const HIP = V(0, 0.5);
  // 골반: 등받이보다 조금 더 뒤로 말아(엉덩이를 살짝 넣음) 허벅지가 골반에 비해 너무 접히지 않게 — 많이 접히면 엉덩이 살이 허벅지에 끌려 납작해짐
  const pelvisDeg = (p) => 172 + 10 * p;
  // 발 회전: 바닥에 선 발을 발판(레일에 수직) 위로 — 바닥(+y)이 -r, 앞(+x)이 발판 위쪽이 되게 z축으로 회전
  const footQ = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.atan2(footDir.y, footDir.x));
  let a0 = V(0, 0), s1 = 0, H = V(0, 0), sled = null;
  const ankleAt = (p) => a0.clone().sub(r.clone().multiplyScalar(s1 * p));
  function body(p) {
    const { B, len } = human;
    resetBody(HIP.clone());
    // 골반은 등받이처럼 뒤로 눕힘 (내릴수록 살짝 더) — 엉덩이 관절이 지나치게 접혀 다리가 배에서 나온 것처럼 보이지 않게
    const pd = pelvisDeg(p) * Math.PI / 180;
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(V(Math.cos(pd), Math.sin(pd))));
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(tH));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk), hd = BACK + 0.55;  // 고개는 살짝 들어 발판 쪽을 봄
    aim(B.neck_01, B.head, nk.clone().add(V(-Math.cos(hd), Math.sin(hd)).multiplyScalar(hl)));
    const A = ankleAt(p);
    for (const s of [-1, 1]) {
      const x = s < 0 ? '_l' : '_r';
      const At = A.clone().setZ(0.17 * s);
      // 무릎은 엉덩이-발목 선의 위쪽(가슴 방향), 살짝 바깥으로
      const Ht = wpos(B['thigh' + x]), d = At.clone().sub(Ht);
      const pole = V(-d.y, d.x, 0).normalize().add(V(0, 0, 0.12 * s)).normalize();
      legFlat(s, At, pole, footQ);
    }
  }
  function poseFull(p) {
    body(p); applyFist();
    const { B } = human; const hp = wpos(B.thigh_r);
    for (const s of [-1, 1]) arm(s, V(hp.x + 0.02, hp.y + 0.03, 0.34 * s), V(0.1, -1, 0.6 * s).normalize());
  }
  // 무릎 각도(도)
  function kneeDeg(x) { const { B } = human; const T = wpos(B['thigh' + x]), K = wpos(B['calf' + x]), A = wpos(B['foot' + x]); return T.sub(K).angleTo(A.sub(K)) * 180 / Math.PI; }
  return {
    style: 'shadow',
    muscles: { quad: 1, glute: 0.8, ham: 0.4, calf: 0.25 },
    target: V(0.15, 0.85, 0), logoAt: V(-0.5, 0, 1.0),
    views: { side: V(0.3, 1.5, 3.9), front: V(3.3, 1.8, 1.6), diag: V(2.0, 2.0, 3.0), back: V(-3.0, 1.9, 1.4) },
    fit() {
      const { B, len } = human;
      body(0);
      H = wpos(B.thigh_r).setZ(0);
      const L = len.thigh + len.shin;
      // 다 폈을 때: 엉덩이에서 62° 위쪽, 다리 길이 98.5% (무릎 약 160°, 완전히 잠그지 않음)
      const th0 = 62 * Math.PI / 180;
      a0 = H.clone().add(V(Math.cos(th0), Math.sin(th0)).multiplyScalar(L * 0.985));
      // 내렸을 때: 무릎 약 95°가 되는 거리까지 레일을 따라 내려옴
      const K1 = 102 * Math.PI / 180, target = Math.sqrt(len.thigh ** 2 + len.shin ** 2 - 2 * len.thigh * len.shin * Math.cos(K1));
      s1 = 0; for (let k = 0; k < 600; k++) { if (ankleAt(1).distanceTo(H) <= target) break; s1 += 0.002; }
      // ---- 기구 (마스터프로 45° 레그 프레스 사진 기준) ----
      const T = 0.075, Y0 = 0.04;
      const brown = new THREE.MeshStandardMaterial({ color: 0x8a5532, roughness: 0.55, metalness: 0.02 });
      const sledOff = len.ankleH + 0.035;                              // 발목 → 발판 가운데
      // 레일: 썰매 아래쪽 뒤로 45° (사각 기둥 + 안쪽 크롬 가이드 봉)
      const railLo = ankleAt(1).add(r.clone().multiplyScalar(sledOff + 0.12)).add(footDir.clone().multiplyScalar(-0.3)).sub(r.clone().multiplyScalar(0.35));
      const railHi = railLo.clone().add(r.clone().multiplyScalar(s1 + 0.95));
      const RZ = 0.3;
      for (const s of [-1, 1]) {
        const lo = railLo.clone().setZ(RZ * s), hi = railHi.clone().setZ(RZ * s);
        tube(lo, hi, 0.08, M.frame, mach);
        const gr = lo.clone().add(footDir.clone().multiplyScalar(0.07)).setZ((RZ - 0.06) * s), gh = hi.clone().add(footDir.clone().multiplyScalar(0.07)).setZ((RZ - 0.06) * s);
        tube(gr, gh, 0.03, M.chrome, mach);
        // 안전 멈춤 구멍 (레일 옆 작은 점들)
        for (let i = 0; i < 6; i++) { const h = cyl(0.012, 0.01, M.rubber, 'z'); h.position.copy(lo.clone().add(r.clone().multiplyScalar(0.25 + i * 0.07))).setZ((RZ + 0.041) * s); mach.add(h); }
        // 아래 끝 받침
        tube(V(lo.x, Y0, lo.z), lo, 0.075, M.frame, mach);
        // 뒤 A자 프레임: 레일 위 끝에서 바닥으로 세로 기둥 + 뒤로 비스듬한 다리
        tube(V(hi.x, Y0, hi.z), hi.clone().add(V(0, 0.05, 0)), 0.085, M.frame, mach);
        tube(hi.clone().add(V(0, -0.2, 0)), V(hi.x + 0.42, Y0, hi.z), 0.07, M.frame, mach);
        // 원판 보관 봉 (뒤 기둥 바깥쪽, 두 높이)
        for (const yy of [0.45, 0.95]) { const st = cyl(0.026, 0.3, M.chrome, 'z'); st.position.set(hi.x, yy, (RZ + 0.19) * s); mach.add(st); }
      }
      // 레일 사이 가로대 + 꼭대기 긴 크롬 보관 봉
      tube(railLo.clone().setZ(-RZ), railLo.clone().setZ(RZ), 0.07, M.frame, mach);
      tube(railHi.clone().add(V(0, 0.05, 0)).setZ(-RZ), railHi.clone().add(V(0, 0.05, 0)).setZ(RZ), 0.08, M.frame, mach);
      tube(railHi.clone().add(V(0, 0.05, 0)), railHi.clone().add(V(0, 0.3, 0)), 0.07, M.frame, mach);
      const topBar = cyl(0.028, 1.5, M.chrome, 'z'); topBar.position.copy(railHi.clone().add(V(0, 0.34, 0))); mach.add(topBar);
      for (const s of [-1, 1]) { const col = cyl(0.04, 0.07, M.rubber, 'z'); col.position.copy(railHi.clone().add(V(0, 0.34, 0.06 * s))); mach.add(col); }
      // 썰매: 넓은 미끄럼 방지 발판 + 위 U자 손잡이 + 레일을 타는 받침 + 양옆 원판 봉(위·아래)
      sled = new THREE.Group(); scene.add(sled);
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), r);
      const plate = box(0.045, 0.66, 0.86, M.frame); plate.quaternion.copy(q); sled.add(plate);
      const tread = box(0.006, 0.62, 0.82, new THREE.MeshStandardMaterial({ color: 0x1c1d1e, roughness: 0.55, metalness: 0.4 })); tread.position.copy(r.clone().multiplyScalar(-0.025)); tread.quaternion.copy(q); sled.add(tread);
      for (let i = 0; i < 9; i++) for (let j = 0; j < 12; j++) { const d = box(0.004, 0.012, 0.03, M.frameEdge); d.position.copy(r.clone().multiplyScalar(-0.029).add(footDir.clone().multiplyScalar(-0.27 + i * 0.068))).setZ(-0.37 + j * 0.067 + (i % 2) * 0.033); d.quaternion.copy(q); d.rotateX((i + j) % 2 ? 0.6 : -0.6); sled.add(d); }
      const uTop = footDir.clone().multiplyScalar(0.33);
      bent([uTop.clone().add(r.clone().multiplyScalar(0.02)).setZ(-0.36), uTop.clone().add(footDir.clone().multiplyScalar(0.12)).add(r.clone().multiplyScalar(0.03)).setZ(-0.36), uTop.clone().add(footDir.clone().multiplyScalar(0.12)).add(r.clone().multiplyScalar(0.13)).setZ(-0.36), uTop.clone().add(r.clone().multiplyScalar(0.1)).setZ(-0.36)], 0.032, M.frame, sled);
      const bk0 = footDir.clone().multiplyScalar(-0.3).add(r.clone().multiplyScalar(0.12));   // 발판 아래 뒤 = 레일 위
      const bk1 = footDir.clone().multiplyScalar(0.05).add(r.clone().multiplyScalar(0.16));
      for (const s of [-1, 1]) {
        const car = box(0.42, 0.09, 0.09, M.frame); car.quaternion.copy(q); car.position.copy(bk0).add(r.clone().multiplyScalar(0.06)).setZ(RZ * s); sled.add(car);
        tube(V(0, 0, 0.3 * s).add(r.clone().multiplyScalar(0.03)), bk1.clone().setZ(RZ * s), 0.06, M.frame, sled);
        tube(bk0.clone().setZ(RZ * s), bk1.clone().setZ(RZ * s), 0.06, M.frame, sled);
        const wheel = cyl(0.035, 0.03, M.chrome, 'z'); wheel.position.copy(bk0.clone().add(r.clone().multiplyScalar(0.06))).setZ((RZ - 0.06) * s); sled.add(wheel);
        for (const at of [bk0, bk1]) {
          const horn = cyl(0.026, 0.34, M.chrome, 'z'); horn.position.copy(at).setZ((RZ + 0.19) * s); sled.add(horn);
          const cap = cyl(0.03, 0.02, M.rubber, 'z'); cap.position.copy(at).setZ((RZ + 0.37) * s); sled.add(cap);
        }
      }
      // 의자(엉덩이 밑) + 등받이(30°) — 몸 표면을 직접 찾아 딱 닿게 (동작 가운데 자세 기준), 갈색 가죽
      body(0.5);
      const meshes = []; human.root.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.update(); meshes.push(o); } }); human.root.updateMatrixWorld(true);
      const ray = new THREE.Raycaster();
      const surf = (from, dir) => { ray.set(from, dir); const h = ray.intersectObjects(meshes, false)[0]; return h ? h.point : null; };
      const pm = (pelvisDeg(0.5) + 90) * Math.PI / 180, post = V(Math.cos(pm), Math.sin(pm));   // 골반 뒤(엉덩이) 방향
      const pel = wpos(B.pelvis).setZ(0);
      let butt = null;
      for (const z of [-0.08, 0.08]) { const h = surf(pel.clone().add(post.clone().multiplyScalar(0.6)).setZ(z), post.clone().negate()); if (h && (!butt || h.clone().sub(pel).dot(post) > butt.clone().sub(pel).dot(post))) butt = h; }
      if (!butt) butt = pel.clone().add(post.clone().multiplyScalar(0.12));
      const seatC = butt.clone().setZ(0).add(post.clone().multiplyScalar(0.05));
      const seat = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.1, 0.44, 3, 0.03), brown); seat.castShadow = true; seat.position.copy(seatC); seat.rotation.z = Math.atan2(-post.y, -post.x) - Math.PI / 2; mach.add(seat);
      const nB = V(-Math.sin(BACK), -Math.cos(BACK));                  // 등받이 면에서 몸 반대쪽(아래) 방향
      const sp2 = wpos(B.spine_02).setZ(0);
      const backHit = surf(sp2.clone().add(nB.clone().multiplyScalar(0.6)), nB.clone().negate()) || sp2.clone().add(nB.clone().multiplyScalar(0.11));
      const backC = backHit.clone().setZ(0).add(nB.clone().multiplyScalar(0.05)).add(tH.clone().multiplyScalar(0.05));
      const bk = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.1, 0.44, 3, 0.03), brown); bk.castShadow = true; bk.position.copy(backC); bk.rotation.z = -BACK + Math.PI; mach.add(bk);
      const bkBase = box(0.9, 0.03, 0.3, M.frame); bkBase.position.copy(backC.clone().add(nB.clone().multiplyScalar(0.065))); bkBase.rotation.z = -BACK + Math.PI; mach.add(bkBase);
      // 바닥 프레임: 의자 뒤에서 뒤 A자 프레임까지 긴 사각 프레임
      const headEnd = backC.clone().add(tH.clone().multiplyScalar(0.45));
      const X0 = Math.min(headEnd.x, seatC.x) - 0.05, X1 = railHi.x + 0.45;
      for (const s of [-1, 1]) tube(V(X0 + 0.25, Y0, 0.34 * s), V(X1, Y0, 0.34 * s), 0.08, M.frame, mach);
      tube(V(X1, Y0, -0.45), V(X1, Y0, 0.45), 0.08, M.frame, mach);
      tube(V(X0 + 0.25, Y0, -0.34), V(X0 + 0.25, Y0, 0.34), 0.08, M.frame, mach);
      tube(V(X0, Y0), V(X0 + 0.25, Y0), 0.08, M.frame, mach); tube(V(X0, Y0, -0.2), V(X0, Y0, 0.2), 0.07, M.frame, mach);
      // 의자 받침 + 등받이 각도 조절 기둥 (숫자 구멍, 노란 손잡이)
      tube(V(seatC.x + 0.02, Y0), seatC.clone().add(post.clone().multiplyScalar(0.06)), 0.08, M.frame, mach);
      const pivotB = backC.clone().add(nB.clone().multiplyScalar(0.08)).add(tH.clone().multiplyScalar(0.18));
      tube(V(pivotB.x, Y0), V(pivotB.x, pivotB.y - 0.12), 0.07, M.frame, mach);
      const adj = cyl(0.03, 0.22, M.chrome, 'y'); adj.position.set(pivotB.x, pivotB.y - 0.06 - 0.06, 0); mach.add(adj);
      const knob = cyl(0.028, 0.04, new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4 }), 'z'); knob.position.set(pivotB.x, pivotB.y - 0.32, -0.08); mach.add(knob);
      tube(V(pivotB.x, pivotB.y - 0.32, -0.04), V(pivotB.x, pivotB.y - 0.32, 0), 0.03, M.frame, mach);
      // 옆 손잡이
      //  주먹을 쥔 손 안쪽(손가락이 감싼 고리 가운데)을 지나, 손가락 마디 줄 방향으로 손잡이를 세움 → 손잡이가 정확히 손에 쥐어짐
      poseFull(0.5);
      for (const s of [-1, 1]) {
        const x = s < 0 ? '_l' : '_r', g = (n) => wpos(human.root.getObjectByName(n + x));
        const c = human.fistMesh[x].getWorldPosition(new THREE.Vector3());
        const k = g('index_01').sub(g('pinky_01')).normalize();
        const top = c.clone().add(k.clone().multiplyScalar(0.075)), bot = c.clone().sub(k.clone().multiplyScalar(0.075));
        const lo = top.y < bot.y ? top : bot, hi = lo === top ? bot : top;
        tube(lo, hi, 0.04, M.rubber, mach);
        const cap = cyl(0.026, 0.015, M.chrome, 'y'); cap.position.copy(hi); cap.quaternion.setFromUnitVectors(V(0, 1, 0), hi.clone().sub(lo).normalize()); mach.add(cap);
        // 받침: 의자 옆에서 손잡이 아래 끝까지
        const base = V(seatC.x + 0.02, seatC.y - 0.05, lo.z);
        tube(base, lo, 0.035, M.frame, mach);
        tube(V(seatC.x + 0.02, seatC.y - 0.05, 0.18 * s), base, 0.035, M.frame, mach);
      }
      // 이동 경로
      setPath(Array.from({ length: 31 }, (_, i) => ankleAt(i / 30).setZ(0.45)));
      // ---- 겹침·자세 검사 ----
      const res = { kneeTop: 0, kneeBottom: 0, ankleTop: 0, ankleBottom: 0, kneesChest: 9, soleGap: 9, hipFlexTop: 0, hipFlexBottom: 0 };
      for (const p of [0, 0.5, 1]) {
        poseFull(p); this.poseMachine(p);
        const A = ankleAt(p);
        { const dn = wpos(B.pelvis).sub(wpos(B.spine_01)), th = wpos(B.calf_r).sub(wpos(B.thigh_r)), f = +(dn.angleTo(th) * 180 / Math.PI).toFixed(0); if (p === 0) res.hipFlexTop = f; if (p === 1) res.hipFlexBottom = f; }
        for (const x of ['_l', '_r']) {
          const kn = wpos(B['calf' + x]), s3 = wpos(B.spine_03);
          res.kneesChest = Math.min(res.kneesChest, kn.distanceTo(s3) - 0.25);
          // 정강이-발 각도 (90 = 중립)
          const ank = wpos(B['foot' + x]), ball = wpos(B['ball' + x]);
          const ang = kn.clone().sub(ank).angleTo(ball.clone().sub(ank)) * 180 / Math.PI;
          if (p === 0) { res.kneeTop = +kneeDeg(x).toFixed(0); res.ankleTop = +ang.toFixed(0); }
          if (p === 1) { res.kneeBottom = +kneeDeg(x).toFixed(0); res.ankleBottom = +ang.toFixed(0); }
        }
        const face = A.clone().add(r.clone().multiplyScalar(sledOff - 0.045));
        res.soleGap = Math.min(res.soleGap, face.clone().sub(A).dot(r) - len.ankleH * 0.9);
      }
      res.kneesChest = +res.kneesChest.toFixed(3); res.soleGap = +res.soleGap.toFixed(3);
      human.lpressCheck = res;
      if (res.kneesChest < 0) console.warn('레그 프레스: 겹치는 부분이 있어요', res);
    },
    poseMachine(p) { if (sled) sled.position.copy(ankleAt(p).add(r.clone().multiplyScalar(human.len.ankleH + 0.035)).add(footDir.clone().multiplyScalar(0.07))); },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 12: 덤벨 숄더 프레스 (등받이 벤치)
// ============================================================
function shoulderPressRig(ctx) {
  const { scene, M, human, wpos, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const SEAT = 0.48, LEAN = 8 * Math.PI / 180;
  const db = {}, lo = {}, hi = {};
  const body = () => seatedPose(ctx, V(-0.05, SEAT + 0.085, 0), LEAN, (s) => V(0.4, human.len.ankleH, 0.22 * s), (s) => V(1, 0.2, 0.25 * s).normalize());
  const handAt = (s, p) => { const k = Math.sin(p * Math.PI / 2); return lo[s].clone().lerp(hi[s], p).add(V(0.0, 0, 0)); };
  function poseFull(p) { body(); applyFist(); for (const s of [-1, 1]) arm(s, handAt(s, p), V(0.1, -0.35, 1 * s).normalize()); }
  return {
    muscles: { dfront: 1, dside: 0.75, triceps: 0.7, traps: 0.45 },
    target: V(0.0, 1.25, 0), logoAt: V(0.5, 0, 0.9),
    views: { side: V(0.05, 1.5, 3.7), front: V(3.3, 1.7, 0.6), diag: V(2.3, 1.9, 2.6), back: V(-3.0, 1.8, 1.2) },
    fit() {
      const { B, len } = human;
      body();
      const reach = (len.upper + len.fore + len.palm) * 0.95;
      for (const s of [-1, 1]) {
        const S = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']);
        lo[s] = S.clone().add(V(0.04, 0.12, 0.26 * s));                                   // 귀 옆 높이, 팔꿈치는 손 바로 아래
        hi[s] = S.clone().add(V(0.03, Math.sqrt(reach * reach - 0.03 * 0.03 - 0.07 * 0.07), 0.07 * s));
        db[s] = makeDumbbell(M); scene.add(db[s]);
      }
      // 등받이 벤치 (거의 수직)
      const seat = box(0.42, 0.08, 0.34, M.pad); seat.position.set(-0.02, SEAT - 0.04, 0); mach.add(seat);
      const back = box(0.08, 0.72, 0.32, M.pad); back.position.set(-0.2 - Math.sin(LEAN) * 0.36, SEAT + 0.38, 0); back.rotation.z = LEAN; mach.add(back);
      tube(V(-0.02, 0.04), V(-0.02, SEAT - 0.08), 0.07, M.frame, mach); tube(V(-0.27, SEAT - 0.06), V(-0.27 - Math.sin(LEAN) * 0.5, SEAT + 0.45), 0.06, M.frame, mach);
      tube(V(-0.45, 0.04), V(0.3, 0.04), 0.07, M.frame, mach); tube(V(-0.45, 0.04, -0.25), V(-0.45, 0.04, 0.25), 0.07, M.frame, mach); tube(V(0.3, 0.04, -0.22), V(0.3, 0.04, 0.22), 0.07, M.frame, mach);
      setPath(Array.from({ length: 31 }, (_, i) => handAt(1, i / 30).add(V(0, 0, 0.12))));
      const r = { dbHead: 9, dbEach: 9, elbowsBack: 9 };
      for (const p of [0, 0.5, 1]) { poseFull(p); this.poseMachine(p); const hd = wpos(B.head).add(V(0, 0.06, 0)); for (const s of [-1, 1]) { for (const e of [-1, 1]) { const head = db[s].localToWorld(V(0, 0, 0.1 * e)); r.dbHead = Math.min(r.dbHead, head.distanceTo(hd) - 0.11 - 0.075); } const el = wpos(B[s < 0 ? 'lowerarm_l' : 'lowerarm_r']), sh = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']); r.elbowsBack = Math.min(r.elbowsBack, el.x - (sh.x - 0.1)); } r.dbEach = Math.min(r.dbEach, db[1].localToWorld(V(0, 0, -0.1)).distanceTo(db[-1].localToWorld(V(0, 0, 0.1))) - 0.15); }
      for (const k in r) r[k] = +r[k].toFixed(3); human.spCheck = r;
      if (Object.values(r).some((v) => v < 0)) console.warn('숄더 프레스: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) { for (const s of [-1, 1]) if (db[s]) { const h = handAt(s, p); db[s].position.copy(h); db[s].rotation.set(0, 0, 0); } },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 13: 케이블 푸시다운 (스트레이트 바)
// ============================================================
function pushdownRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, leg, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const COLX = 0.62, PUL = V(0.42, 2.05), LEAN = 10 * Math.PI / 180;
  const E = {}; let foreL = 0.3, bar = null, cable = null, cable2 = null, stack = null, d0 = 0;
  const A0 = 20 * Math.PI / 180, A1 = -82 * Math.PI / 180;      // 팔뚝 각도: 수평 위 20° → 거의 수직 아래
  function body() {
    const { B, len } = human;
    resetBody(V(-0.02, (len.thigh + len.shin) * 0.97 + len.ankleH + 0.016, 0));
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(Math.sin(LEAN) * Ls, Math.cos(LEAN) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(0.1), Math.cos(0.1)).multiplyScalar(hl)));
    for (const s of [-1, 1]) leg(s, V(0.02, len.ankleH, 0.15 * s), V(1, 0, 0.15 * s).normalize());
  }
  const handAt = (s, p) => { const a = A0 + (A1 - A0) * p; return E[s].clone().add(V(Math.cos(a) * foreL, Math.sin(a) * foreL, -0.02 * s)); };
  function poseFull(p) { body(); applyFist(); const { B } = human; for (const s of [-1, 1]) { const S = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']); arm(s, handAt(s, p), E[s].clone().sub(S).normalize().add(V(-0.3, 0, 0))); } }
  return {
    muscles: { triceps: 1, forearm: 0.3 },
    target: V(0.15, 1.15, 0), logoAt: V(-0.5, 0, 0.85),
    views: { side: V(0.1, 1.4, 3.6), front: V(2.6, 1.7, 2.0), diag: V(-1.8, 1.8, 2.8), back: V(-3.1, 1.7, 1.0) },
    fit() {
      const { B, len } = human;
      body();
      foreL = len.fore + len.palm;
      for (const s of [-1, 1]) { const S = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']); E[s] = S.clone().add(V(0.05, -len.upper * 0.995, -0.03 * s)); }  // 팔꿈치는 옆구리에 고정
      for (const s of [-1, 1]) tube(V(COLX, 0.04, 0.18 * s), V(COLX, 2.25, 0.18 * s), 0.075, M.frame, mach);
      tube(V(COLX, 2.25, -0.18), V(COLX, 2.25, 0.18), 0.075, M.frame, mach);
      tube(V(COLX, 2.15), V(PUL.x, PUL.y + 0.06), 0.06, M.frame, mach);
      tube(V(COLX - 0.2, 0.04, -0.35), V(COLX - 0.2, 0.04, 0.35), 0.075, M.frame, mach); tube(V(COLX - 0.2, 0.04), V(COLX + 0.3, 0.04), 0.075, M.frame, mach);
      const pw = cyl(0.05, 0.04, M.frameEdge, 'z'); pw.position.copy(PUL); mach.add(pw);
      stack = weightStack(mach, M, COLX - 0.1);
      bar = new THREE.Group(); scene.add(bar);
      tube(V(0, 0, -0.24), V(0, 0, 0.24), 0.026, M.chrome, bar); for (const s of [-1, 1]) { const g = cyl(0.018, 0.1, M.rubber, 'z'); g.position.set(0, 0, 0.13 * s); bar.add(g); }
      const cm = cableMat(); cable = mkPlaceRod(scene, 0.004, cm); cable2 = mkPlaceRod(scene, 0.004, cm);
      const c0 = handAt(1, 0).setZ(0); d0 = c0.distanceTo(PUL);
      setPath(Array.from({ length: 31 }, (_, i) => handAt(1, i / 30).setZ(0.25)));
      const r = { barTorso: 9, cableFace: 9, elbowsInside: 9 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) { poseFull(p); const h = handAt(1, p).setZ(0), hd = wpos(B.head).add(V(0, 0.05, 0)), s3 = wpos(B.spine_03), pel = wpos(B.pelvis); r.barTorso = Math.min(r.barTorso, segDistG(V(h.x, h.y, -0.2), V(h.x, h.y, 0.2), pel, s3) - 0.16); r.cableFace = Math.min(r.cableFace, segDistG(hd, hd, h, PUL) - 0.12); for (const x of ['_l', '_r']) r.elbowsInside = Math.min(r.elbowsInside, Math.abs(wpos(B['lowerarm' + x]).z) - 0.16); }
      for (const k in r) r[k] = +r[k].toFixed(3); human.pdCheck = r;
      if (Object.values(r).some((v) => v < 0)) console.warn('푸시다운: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) {
      if (!bar) return;
      const h = handAt(1, p).setZ(0); bar.position.copy(h);
      placeRodBetween(cable, h, PUL);
      const lift = Math.max(0, d0 - 0 + (h.distanceTo(PUL) - d0)); stack.position.y = h.distanceTo(PUL) - d0;
      placeRodBetween(cable2, V(COLX - 0.1, 2.15, 0), V(COLX - 0.1, 0.69 + Math.max(0, h.distanceTo(PUL) - d0), 0));
    },
    poseHuman: (p) => { poseFull(p); }
  };
}


// ============================================================
// 기구 14: 어시스트 풀업 머신 (무릎 패드식, 무게 스택이 몸무게를 덜어 줌)
//  - 무릎 패드에 무릎을 꿇고 올라가 위쪽 넓은 손잡이를 잡음
//  - 당겨 올라가면 무릎 패드가 몸과 함께 올라가고, 내려가면 패드가 내려가며 무게 스택이 들림
//  - 캐릭터: 얼굴 없는 짙은 캐릭터 (style: 'shadow')
// ============================================================
function assistedPullupRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, moveBody, legFlat, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const T = 0.075, Y0 = 0.04;
  const GZ = 0.44;                                  // 손잡이: 가운데에서 44cm (어깨너비보다 넓게)
  const LEAN0 = 6 * Math.PI / 180, LEAN1 = 16 * Math.PI / 180;   // 상체: 내려갔을 때 살짝, 올라가면 조금 더 뒤로
  const R = 0.78, R2 = 0.32;                        // 무릎 패드 레버 길이 / 회전축 앞쪽 짧은 팔
  let P0 = V(0, 1.1), G = {}, Pv = V(0, 0), A0 = 0, padTop0 = 0, Xu = 0.5, kneeX = 0, lift = 0.45;
  let pad = null, leverBar = null, leverFront = null, cable = [], stack = null, F = V(0, 0), cableLen1 = 0, cableTop = V(0, 0);
  // 발: 무릎 꿇은 자세 — 힘을 빼고 패드 뒤 끝에서 아래로 늘어짐 (발끝이 뒤쪽 아래 약 45°)
  const footQ = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI + 0.8);
  const ang = (p) => -A0 + 2 * A0 * p;              // 레버 각도 (패드 쪽이 내려간 상태 → 올라간 상태)
  const padAt = (p) => Pv.clone().add(V(-Math.cos(ang(p)) * R, Math.sin(ang(p)) * R));
  const frontAt = (p) => Pv.clone().add(V(Math.cos(ang(p)) * R2, -Math.sin(ang(p)) * R2));
  function poseBody(p) {
    const { B, len } = human;
    const off = padAt(p).sub(padAt(0));
    resetBody(P0.clone().add(off));
    const lean = LEAN0 + (LEAN1 - LEAN0) * p;
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(-Math.sin(lean) * Ls, Math.cos(lean) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk), look = -0.25 - 0.1 * p;   // 시선은 손잡이 쪽 위로
    aim(B.neck_01, B.head, nk.clone().add(V(-Math.sin(look), Math.cos(look)).multiplyScalar(hl)));
    for (const s of [-1, 1]) {
      const x = s < 0 ? '_l' : '_r', H = wpos(B['thigh' + x]);
      const K = H.clone().add(V(Math.sin(0.08) * len.thigh, -Math.cos(0.08) * len.thigh, 0.03 * s));
      const A = K.clone().add(V(-len.shin, -0.02, 0.01 * s));          // 정강이는 패드 위에 수평으로
      legFlat(s, A, V(1, -1, 0.1 * s).normalize(), footQ);
    }
  }
  function poseFull(p) { poseBody(p); applyFist(); for (const s of [-1, 1]) arm(s, G[s], V(0.25, -0.45, 1 * s).normalize()); }
  return {
    style: 'shadow',
    muscles: { lats: 1, biceps: 0.7, midback: 0.6, drear: 0.4, forearm: 0.3 },
    target: V(0.0, 1.35, 0), logoAt: V(-0.75, 0, 0.6),
    views: { side: V(-0.2, 1.6, 4.2), front: V(3.6, 1.8, 1.3), diag: V(-2.6, 2.0, 3.0), back: V(-3.8, 1.8, 0.8) },
    fit() {
      const { B, len } = human;
      // 무릎 꿇은 높이: 내려간 자세(팔 쭉 폄)에서 손잡이가 머리 위 약 2.2m
      P0 = V(0, 0.98);
      poseBody(0);
      // 손잡이 높이: 내려간 자세에서 팔꿈치가 살짝 굽은 정도 (팔 길이의 89%) — 팔을 끝까지 쭉 뻗어 들고 있지 않게
      const reach = (len.upper + len.fore + len.palm) * 0.89;
      for (const s of [-1, 1]) {
        const S = wpos(B[s < 0 ? 'upperarm_l' : 'upperarm_r']), dz = GZ - Math.abs(S.z), dx = 0.12;
        G[s] = V(S.x + dx, S.y + Math.sqrt(reach * reach - dz * dz - dx * dx), GZ * s);
      }
      // 올라간 자세: 어깨가 손잡이보다 17cm 아래 (턱이 손잡이 높이)
      const S0 = wpos(B.upperarm_r);
      lift = (G[1].y - 0.17) - S0.y;
      // 무릎 패드: 무릎 바로 아래, 정강이를 받침 / 레버 회전축은 앞쪽 (원을 그리며 움직여도 앞뒤 차이 3cm 정도)
      const kn = wpos(B.calf_r); kneeX = kn.x;
      padTop0 = kn.y - 0.055;
      A0 = Math.asin(lift / 2 / R);
      const padC0 = V(kn.x - 0.07, padTop0 - 0.04);              // 패드 뒤 끝이 발목 바로 앞 → 발은 패드 밖으로 늘어짐
      Pv = padC0.clone().add(V(Math.cos(-A0) * R, -Math.sin(-A0) * R));   // padAt(0) = padC0
      Xu = Math.max(Pv.x + 0.12, G[1].x + 0.28);
      // ---- 프레임 ----
      const TOP = G[1].y + 0.32;
      for (const s of [-1, 1]) {
        tube(V(Xu, Y0, 0.52 * s), V(Xu, TOP, 0.52 * s), 0.09, M.frame, mach);
        tube(V(Xu - 0.35, Y0, 0.52 * s), V(Xu + 0.5, Y0, 0.52 * s), T, M.frame, mach);
        // 위 팔: 기둥 꼭대기 → 손잡이 위
        const hTop = V(G[s].x - 0.02, G[s].y + 0.16, 0.52 * s);
        tube(V(Xu, TOP - 0.05, 0.52 * s), hTop, 0.07, M.frame, mach);
        // 발 디딤판 (올라갈 때)
        const st = box(0.26, 0.04, 0.16, M.rubber); st.position.set(kneeX + 0.12, 0.42, 0.4 * s); mach.add(st);
        tube(V(Xu, 0.4, 0.52 * s), V(kneeX + 0.24, 0.4, 0.45 * s), 0.05, M.frame, mach);
      }
      tube(V(Xu, TOP, -0.52), V(Xu, TOP, 0.52), 0.09, M.frame, mach);
      tube(V(Xu - 0.35, Y0, -0.52), V(Xu - 0.35, Y0, 0.52), T, M.frame, mach);
      tube(V(Xu + 0.5, Y0, -0.52), V(Xu + 0.5, Y0, 0.52), T, M.frame, mach);
      // 무게 스택 (기둥 뒤쪽 가운데) + 위 도르래
      const SX = Xu + 0.24;
      stack = weightStack(mach, M, SX);
      tube(V(SX - 0.14, Y0), V(SX - 0.14, TOP - 0.3), 0.06, M.frame, mach);
      tube(V(SX - 0.14, TOP - 0.3), V(Xu, TOP - 0.3), 0.06, M.frame, mach);
      cableTop = V(SX, TOP - 0.36);
      const pw = cyl(0.05, 0.04, M.frameEdge, 'z'); pw.position.copy(cableTop); mach.add(pw);
      F = V(SX - 0.06, 0.1);
      const pw2 = cyl(0.04, 0.04, M.frameEdge, 'z'); pw2.position.copy(F); mach.add(pw2);
      // 레버 회전축 받침
      tube(V(Pv.x, Y0), V(Pv.x, Pv.y), 0.08, M.frame, mach);
      tube(V(Pv.x - 0.1, Y0), V(Xu, Y0), T, M.frame, mach);
      const hub = cyl(0.05, 0.2, M.frameEdge, 'z'); hub.position.copy(Pv); mach.add(hub);
      // ---- 손잡이: 주먹 안(손가락 고리 가운데)을 지나 손가락 마디 줄 방향으로 ----
      poseFull(0.5);
      for (const s of [-1, 1]) {
        const x = s < 0 ? '_l' : '_r', g = (n) => wpos(human.root.getObjectByName(n + x));
        const c = human.fistMesh[x].getWorldPosition(new THREE.Vector3());
        const k = g('index_01').sub(g('pinky_01')).normalize();
        const a = c.clone().add(k.clone().multiplyScalar(0.08)), b = c.clone().sub(k.clone().multiplyScalar(0.08));
        const outer = Math.abs(a.z) > Math.abs(b.z) ? a : b, inner = outer === a ? b : a;
        tube(inner, outer, 0.042, M.rubber, mach);
        const cap = cyl(0.026, 0.015, M.chrome, 'y'); cap.position.copy(inner); cap.quaternion.setFromUnitVectors(V(0, 1, 0), inner.clone().sub(outer).normalize()); mach.add(cap);
        tube(outer, V(G[s].x - 0.02, G[s].y + 0.16, 0.52 * s), 0.05, M.frame, mach);
      }
      // ---- 움직이는 부분: 무릎 패드 + 레버 + 케이블 ----
      pad = new THREE.Group(); scene.add(pad);
      const pd = box(0.5, 0.08, 0.46, M.pad); pd.position.set(-0.06, 0, 0); pad.add(pd);
      const pdBase = box(0.46, 0.03, 0.3, M.frame); pdBase.position.set(-0.06, -0.055, 0); pad.add(pdBase);
      leverBar = mkPlaceRod(scene, 0.04, M.frame); leverFront = mkPlaceRod(scene, 0.04, M.frame);
      const cm = cableMat(); cable = [mkPlaceRod(scene, 0.004, cm), mkPlaceRod(scene, 0.004, cm), mkPlaceRod(scene, 0.004, cm)];
      cableLen1 = frontAt(1).distanceTo(F);
      const pts = []; for (let i = 0; i <= 30; i++) { poseBody(i / 30); pts.push(wpos(B.upperarm_r).add(V(0, 0, 0.2))); } setPath(pts);
      // ---- 검사 ----
      const r = { headHandles: 9, headFrame: 9, kneePad: 9, legsPad: 9, legsSteps: 9 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        poseFull(p); this.poseMachine(p);
        const hd = wpos(B.head).add(V(0, 0.08, 0));
        for (const s of [-1, 1]) {
          r.headHandles = Math.min(r.headHandles, hd.distanceTo(G[s]) - 0.14 - 0.05);
          r.headFrame = Math.min(r.headFrame, segDistG(hd, hd, V(G[s].x - 0.02, G[s].y + 0.16, 0.52 * s), V(Xu, TOP - 0.05, 0.52 * s)) - 0.14 - 0.04);
          const x = s < 0 ? '_l' : '_r', kn = wpos(B['calf' + x]), an = wpos(B['foot' + x]);
          const top = padAt(p).y + 0.04;
          r.kneePad = Math.min(r.kneePad, kn.y - top - 0.03);
          r.legsPad = Math.min(r.legsPad, an.y - top - 0.03);
          r.legsSteps = Math.min(r.legsSteps, Math.abs(kn.z) < 0.32 ? 9 : 0);
        }
      }
      for (const k in r) r[k] = +r[k].toFixed(3); human.puCheck = r;
      if (Object.values(r).some((v) => v < -0.02)) console.warn('어시스트 풀업: 겹치는 부분이 있어요', r);
    },
    poseMachine(p) {
      if (!pad) return;
      const pc = padAt(p); pad.position.copy(pc);
      placeRodBetween(leverBar, pc.clone().add(V(0, -0.07, 0)), Pv);
      const fr = frontAt(p); placeRodBetween(leverFront, Pv, fr);
      const l = Math.max(0, fr.distanceTo(F) - cableLen1);
      stack.position.y = l;
      placeRodBetween(cable[0], fr, F);
      placeRodBetween(cable[1], F, cableTop.clone().add(V(-0.05, 0, 0)));
      placeRodBetween(cable[2], cableTop.clone().add(V(0.05, 0, 0)), V(cableTop.x + 0.05 - 0.05, 0.69 + l));
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 15: 스탠딩 힙 어브덕션 (부티빌더 스탠딩 어브덕터, 원판식)
//  - 사다리 프레임 손잡이를 잡고 서 있다가, 앉으며(무릎 약 80°) 좌우 발판+무릎 패드를 함께 바깥으로 벌리고, 일어서며 모음
// ============================================================
function hipAbductionRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, legFlat, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const blk = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.42, metalness: 0.5 });
  const blkE = new THREE.MeshStandardMaterial({ color: 0x2e3133, roughness: 0.38, metalness: 0.55 });
  const org = new THREE.MeshStandardMaterial({ color: 0xfe6201, roughness: 0.45, metalness: 0.2 });
  // p = 0: 똑바로 서서 발·무릎 모음 → p = 1: 무릎 안쪽 각도 약 80°까지 앉으며 발판과 무릎 패드가 함께 바깥으로 벌어짐
  //  - 좌우 발판 + 무릎 패드가 한 덩어리(스윙 팔)로, 사람 뒤쪽 아래의 세로 축을 중심으로 바깥으로 돎 → 발과 무릎이 같이 벌어지고 같이 모임
  const PLAT = 0.17, FZ = 0.13, TOE = 0.12, D2R = Math.PI / 180;
  const lerp = (a, b, t) => a + (b - a) * t;
  const kneeIn = (p) => lerp(174, 80, p) * D2R;                     // 무릎 안쪽 각도
  const shinFw = (p) => lerp(2, 32, p) * D2R;                       // 정강이 앞으로 기울기
  const lean = (p) => lerp(6, 32, p) * D2R;                         // 상체 앞으로 기울기
  const PSI = 17 * D2R;                                              // 스윙 팔이 벌어지는 각도
  const psi = (p) => PSI * p;
  const PIVX = -0.62;                                               // 스윙 축 (발뒤꿈치 뒤, 가운데)
  let FX = 0.6, G = {}, unit = {}, wArm = null;
  const PT = 0.07;
  // 발목 위치 (스윙 팔과 함께 돎)
  const ankleAt = (s, p) => { const a = -s * psi(p), d = V(0 - PIVX, 0, FZ * s).applyAxisAngle(V(0, 1, 0), a); return V(PIVX + d.x, human.len.ankleH + PLAT, d.z); };
  function body(p) {
    const { B, len } = human;
    // 발목 → 무릎 → 엉덩이 관절을 옆에서 본 평면에서 계산하고, 골반을 거기에 맞춤
    const g = shinFw(p), f = Math.PI - kneeIn(p);
    const Ak = V(ankleAt(1, p).x, len.ankleH + PLAT), Kk = Ak.clone().add(V(Math.sin(g), Math.cos(g)).multiplyScalar(len.shin));
    const Hk = Kk.clone().add(V(Math.sin(g - f), Math.cos(g - f)).multiplyScalar(len.thigh));
    resetBody(V(0, 0, 0)); const o = wpos(B.thigh_r).sub(wpos(B.pelvis));
    // 발이 옆으로 벌어진 만큼 엉덩이 높이를 조금 낮춰 무릎 각도를 유지
    const w = Math.abs(ankleAt(1, p).z) - Math.abs(o.z), L2 = Hk.clone().sub(Ak).length(), dy = L2 - Math.sqrt(Math.max(0.01, L2 * L2 - w * w));
    resetBody(V(Hk.x - o.x, Hk.y - o.y - dy, 0));
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp), lb = lean(p);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(Math.sin(lb) * Ls, Math.cos(lb) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk), la = lb * 0.5;
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(la), Math.cos(la)).multiplyScalar(hl)));
    for (const s of [-1, 1]) {
      const a = -s * psi(p), toe = V(1, 0, 0).applyAxisAngle(V(0, 1, 0), a - TOE * s);
      const fq = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), a - TOE * s);
      legFlat(s, ankleAt(s, p), toe.clone().add(V(0, 0, 0.05 * s)).normalize(), fq);   // 무릎은 발끝 방향을 따라감
    }
  }
  function poseFull(p) { body(p); applyFist(); for (const s of [-1, 1]) arm(s, G[s], V(-0.3, -1, 0.5 * s).normalize()); }
  return {
    muscles: { glute: 1, quad: 0.45, ham: 0.15 },
    target: V(0.05, 0.92, 0), logoAt: V(-0.9, 0, 0.9),
    views: { side: V(0.05, 1.25, 4.4), front: V(3.2, 1.8, 2.3), diag: V(-2.9, 1.8, 2.7), back: V(-4.1, 1.55, 0.3) },
    fit() {
      const { B, len } = human;
      // 손잡이: 위쪽 세로 고리 손잡이를 앉은 자세의 어깨 높이에서 쥠 (서 있을 때도 닿는 거리)
      const armL = len.upper + len.fore + len.palm * 0.5;
      body(1); const S1 = wpos(B.upperarm_r); body(0); const S0 = wpos(B.upperarm_r);
      let gx = S1.x + armL * 0.86; const gy = S1.y + 0.03, gz = 0.2;
      const reach = (x) => Math.max(V(x, gy, gz).distanceTo(S0), V(x, gy, gz).distanceTo(S1));
      while (reach(gx) > armL * 0.97 && gx > S1.x) gx -= 0.01;
      FX = gx + 0.06;
      for (const s of [-1, 1]) G[s] = V(gx, gy, gz * s);
      // 무릎 바깥 표면 (앉은 자세에서 몸 표면을 직접 찾음) → 패드 위치를 스윙 팔 좌표로
      const meshes = []; human.root.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
      const ray = new THREE.Raycaster();
      const kneeOut = (s, p) => {
        body(p); human.root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); }); human.root.updateMatrixWorld(true);
        const K = wpos(B[s < 0 ? 'calf_l' : 'calf_r']).add(V(0, 0.05, 0));
        ray.set(V(K.x, K.y, 1.5 * s), V(0, 0, -s)); const h = ray.intersectObjects(meshes, false)[0];
        return h ? h.point : K.clone().add(V(0, 0, 0.06 * s));
      };
      // 스윙 팔 좌표: 축(PIVX, 0, 0) 기준, 팔 회전 전(p=0) 방향
      const toUnit = (s, P, p) => P.clone().sub(V(PIVX, 0, 0)).applyAxisAngle(V(0, 1, 0), s * psi(p));
      const padL = {};
      for (const s of [-1, 1]) {
        const q1 = toUnit(s, kneeOut(s, 1), 1), q0 = toUnit(s, kneeOut(s, 0), 0);
        padL[s] = V((q0.x + q1.x) / 2, (q0.y + q1.y) / 2 + 0.04, (Math.abs(q1.z) > Math.abs(q0.z) ? q1.z : q0.z) + s * (PT / 2 + 0.004));
      }
      body(0);
      // ---- 바닥 프레임 (길이 약 1.6m) ----
      const X0 = PIVX - 0.12, X1 = FX + 0.95, RZ = 0.29;
      for (const s of [-1, 1]) tube(V(X0, 0.05, RZ * s), V(X1, 0.05, RZ * s), 0.08, blk, mach);
      for (const x of [X0, FX, X1]) tube(V(x, 0.05, -RZ), V(x, 0.05, RZ), 0.08, blk, mach);
      for (const x of [X0 + 0.04, X1 - 0.04]) for (const s of [-1, 1]) { const f = box(0.1, 0.03, 0.1, M.rubber); f.position.set(x, 0.015, (RZ + 0.03) * s); mach.add(f); }
      // 스윙 축 (세로 원통) + 받침
      const hub = cyl(0.06, 0.12, blkE, 'y'); hub.position.set(PIVX, PLAT - 0.09, 0); mach.add(hub);
      tube(V(PIVX, 0.05), V(PIVX, PLAT - 0.14), 0.09, blk, mach);
      // 가운데 고정 디딤판 (오르내릴 때 밟는 판)
      const mid = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.03, 0.1, 2, 0.008), blkE); mid.position.set(0.02, PLAT - 0.05, 0); mach.add(mid);
      tube(V(0.02, 0.05), V(0.02, PLAT - 0.065), 0.06, blk, mach);
      // 바닥 레일 위 미끄럼 받침 (발판 아래 바퀴가 지나는 판)
      const rail = box(0.12, 0.02, 2 * RZ, blkE); rail.position.set(0.05, 0.1, 0); mach.add(rail);
      // ---- 좌우 스윙 팔: 축 → 발판(미끄럼 방지) → 바깥 세로 기둥 → 무릎 패드 ----
      for (const s of [-1, 1]) {
        const g = new THREE.Group(); g.position.set(PIVX, 0, 0); mach.add(g); unit[s] = g;
        const fz = FZ * s, fx = -PIVX;                                   // 발판 가운데 (팔 좌표)
        tube(V(0.02, PLAT - 0.09, 0.03 * s), V(fx - 0.12, PLAT - 0.09, fz), 0.06, blk, g);   // 축 → 발판 아래
        const fp = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.03, 0.2, 2, 0.008), blkE); fp.position.set(fx + 0.04, PLAT - 0.015, fz); fp.castShadow = fp.receiveShadow = true; g.add(fp);
        for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { const d = box(0.014, 0.004, 0.014, M.frameEdge); d.position.set(fx - 0.11 + i * 0.06, PLAT + 0.001, fz - 0.06 + j * 0.06); g.add(d); }
        const under = box(0.36, 0.05, 0.06, blk); under.position.set(fx + 0.04, PLAT - 0.055, fz); g.add(under);
        const wheel = cyl(0.03, 0.03, M.rubber, 'x'); wheel.position.set(fx + 0.05, 0.14, fz); g.add(wheel);
        tube(V(fx + 0.05, PLAT - 0.08, fz), V(fx + 0.05, 0.15, fz), 0.04, blk, g);
        // 무릎 패드 + 바깥 기둥
        const P = padL[s], post = V(P.x, 0, P.z + s * (PT / 2 + 0.035));
        tube(V(post.x, PLAT - 0.06, fz), V(post.x, PLAT - 0.06, post.z), 0.05, blk, g);
        tube(V(post.x, PLAT - 0.06, post.z), V(post.x, P.y + 0.2, post.z), 0.06, blk, g);
        const pad = new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.42, PT, 3, 0.025), M.pad); pad.castShadow = true; pad.position.copy(P); g.add(pad);
        const pb = box(0.2, 0.36, 0.015, blkE); pb.position.set(P.x, P.y, P.z + s * (PT / 2 + 0.008)); g.add(pb);
        // 주황 연결대 (스윙 팔 → 원판 팔 쪽)
        tube(V(fx - 0.1, PLAT - 0.12, fz), V(fx + 0.2, PLAT - 0.12, fz * 0.5), 0.03, org, g);
      }
      // ---- 사다리 프레임 + 위 고리 손잡이 (세로 부분을 쥠) ----
      const TOPY = gy + 0.3;
      for (const s of [-1, 1]) {
        tube(V(FX, 0.05, 0.2 * s), V(FX, TOPY, 0.2 * s), 0.065, blk, mach);
        bent([V(FX, gy - 0.24, 0.2 * s), V(gx, gy - 0.2, 0.2 * s), V(gx, gy + 0.22, 0.2 * s), V(FX, TOPY - 0.02, 0.2 * s)], 0.04, blk, mach);
        tube(V(gx, gy - 0.12, 0.2 * s), V(gx, gy + 0.14, 0.2 * s), 0.046, M.rubber, mach);
        tube(V(FX, 0.9, 0.2 * s), V(FX + 0.4, 0.05, 0.2 * s), 0.06, blk, mach);
      }
      for (let y = 0.55; y < gy - 0.2; y += 0.19) tube(V(FX, y, -0.2), V(FX, y, 0.2), 0.045, blk, mach);
      tube(V(FX, TOPY, -0.2), V(FX, TOPY, 0.2), 0.05, blk, mach);
      const logo = box(0.02, 0.24, 0.34, blkE); logo.position.set(FX + 0.01, 0.95, 0); mach.add(logo);
      // ---- 원판 팔: 프레임 아래 축에서 뒤로 뻗고 끝에 옆으로 원판 봉 ----
      wArm = new THREE.Group(); wArm.position.set(FX - 0.25, 0.2, 0); mach.add(wArm);
      const wa = box(1.05, 0.08, 0.08, blk); wa.position.set(0.52, 0, 0); wArm.add(wa);
      for (const s of [-1, 1]) { const hz = cyl(0.025, 0.42, M.chrome, 'z'); hz.position.set(1.0, 0, 0.21 * s); wArm.add(hz); const pl = cyl(0.22, 0.045, M.plate, 'z'); pl.position.set(1.0, 0, 0.14 * s); wArm.add(pl); const ob = box(0.03, 0.18, 0.025, org); ob.position.set(0.05, 0.05, 0.05 * s); wArm.add(ob); }
      const piv = cyl(0.045, 0.2, blkE, 'z'); piv.position.set(FX - 0.25, 0.2, 0); mach.add(piv);
      tube(V(FX - 0.25, 0.05), V(FX - 0.25, 0.16), 0.08, blk, mach);
      tube(V(0.1, 0.1, 0), V(FX - 0.25, 0.2, 0), 0.05, org, mach);              // 발판 쪽 → 원판 팔 연결
      const stop = box(0.08, 0.06, 0.12, M.rubber); stop.position.set(FX + 0.75, 0.11, 0); mach.add(stop);
      // 이동 경로: 오른 무릎
      setPath(Array.from({ length: 31 }, (_, i) => { body(i / 30); return wpos(B.calf_r).add(V(0, 0.08, 0.1)); }));
      // ---- 검사: 무릎-패드 간격, 무릎 각도, 발바닥이 발판에 붙는지 ----
      const r = { padGapMin: 9, padGapMax: -9, kneeDeg: 0, footOnPlate: 0 };
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        poseFull(p); this.poseMachine(p);
        for (const s of [-1, 1]) {
          const ko = kneeOut(s, p), pc = unit[s].localToWorld(padL[s].clone());
          const d = (pc.z - ko.z) * s - PT / 2; r.padGapMin = Math.min(r.padGapMin, d); r.padGapMax = Math.max(r.padGapMax, d);
          const A = wpos(B[s < 0 ? 'foot_l' : 'foot_r']), At = ankleAt(s, p); r.footOnPlate = Math.max(r.footOnPlate, A.distanceTo(At));
        }
        const T = wpos(B.thigh_r), K = wpos(B.calf_r), A = wpos(B.foot_r); r.kneeDeg = T.sub(K).angleTo(A.sub(K)) * 180 / Math.PI;
      }
      for (const k in r) r[k] = +r[k].toFixed(3); human.abCheck = r;
      body(0);
    },
    poseMachine(p) {
      if (!wArm) return;
      for (const s of [-1, 1]) unit[s].rotation.y = -s * psi(p);
      wArm.rotation.z = psi(p) * 1.5;
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

// ============================================================
// 기구 16: 벨트 스쿼트 (부티빌더 벨트 스쿼트, 레버 원판식)
//  - 넓은 발판 위에 서서 엉덩이에 벨트를 차고, 벨트 앞 고리를 체인으로 다리 사이의 레버 끝에 연결
//  - 앞쪽 Y자 기둥의 가운데 가로 손잡이를 잡고 스쿼트 — 레버는 뒤쪽 아래 축을 중심으로 오르내림 (원판은 축 가까이)
// ============================================================
function beltSquatRig(ctx) {
  const { scene, M, human, wpos, aim, resetBody, legFlat, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const blk = new THREE.MeshStandardMaterial({ color: 0x3b3e41, roughness: 0.45, metalness: 0.45 });
  const blkE = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 0.4, metalness: 0.5 });
  const org = new THREE.MeshStandardMaterial({ color: 0xfe6201, roughness: 0.5, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd9dcdd, roughness: 0.25, metalness: 0.85 });
  const PLAT = 0.14, FZ = 0.21, TOE = 0.33, D2R = Math.PI / 180;
  const lerp = (a, b, t) => a + (b - a) * t;
  // p = 0: 선 자세 → p = 1: 깊은 스쿼트 (무릎 안쪽 약 75°), 상체는 비교적 세움
  const kneeIn = (p) => lerp(172, 75, p) * D2R, shinFw = (p) => lerp(3, 36, p) * D2R, lean = (p) => lerp(8, 24, p) * D2R;
  const P = V(1.5, 0.46, 0);                                          // 레버 축
  let L = 1.4, C = 0.2, G = {}, UX = 0.5, lever = null, chain = null, straps = [], dRings = [], ring = null, tRest = 0;
  // 벨트: 엉덩이 둘레의 몸 정점(위·아래 두 줄)을 골라 두고, 매 장면 그 정점 위치를 따라 띠를 만듦 → 몸에 딱 붙어 튀지 않음
  const NB = 60, NR = 6; let bm = null, cand = [], restY = [], rowY = [], cOff = V(0, 0, 0), beltGeo = null, beltMesh = null, quadOrder = [];
  const vtmp = new THREE.Vector3(), angJ = (j) => -Math.PI + (j + 0.5) / NB * 2 * Math.PI;
  const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  // 준비 동작 (p < 0): -1 → -0.6 벨트 차기, -0.6 → -0.3 앉아서 체인 걸기, -0.3 → 0 일어서서 레버 들기
  function stage(p) {
    if (p >= 0) return { q: p, wrap: 1, clip: 1, mode: 'main', k: 0 };
    if (p < -0.6) return { q: 0, wrap: sm((p + 1) / 0.4), clip: 0, mode: 'wrap', k: (p + 1) / 0.4 };
    if (p < -0.3) { const k = (p + 0.6) / 0.3; return { q: sm(k / 0.55), wrap: 1, clip: sm((k - 0.55) / 0.45), mode: 'clip', k }; }
    const k = (p + 0.3) / 0.3; return { q: 1 - sm(k), wrap: 1, clip: 1, mode: 'stand', k };
  }
  const ankle = (s) => V(0.0, human.len.ankleH + PLAT, FZ * s);
  function body(p) {
    const { B, len } = human;
    const g = shinFw(p), f = Math.PI - kneeIn(p);
    const Ak = V(0, len.ankleH + PLAT), Kk = Ak.clone().add(V(Math.sin(g), Math.cos(g)).multiplyScalar(len.shin * Math.cos(TOE * 0.5)));
    const Hk = Kk.clone().add(V(Math.sin(g - f), Math.cos(g - f)).multiplyScalar(len.thigh * Math.cos(TOE * 0.5)));
    resetBody(V(0, 0, 0)); const o = wpos(B.thigh_r).sub(wpos(B.pelvis));
    const w = FZ - Math.abs(o.z), L2 = Hk.clone().sub(Ak).length(), dy = L2 - Math.sqrt(Math.max(0.01, L2 * L2 - w * w));
    resetBody(V(Hk.x - o.x, Hk.y - o.y - dy, 0));
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp), lb = lean(p);
    aim(B.spine_01, B.neck_01, sp.clone().add(V(Math.sin(lb) * Ls, Math.cos(lb) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk), la = lb * 0.4;
    aim(B.neck_01, B.head, nk.clone().add(V(Math.sin(la), Math.cos(la)).multiplyScalar(hl)));
    for (const s of [-1, 1]) {
      const toe = V(Math.cos(TOE), 0, Math.sin(TOE) * s);
      legFlat(s, ankle(s), toe.clone().add(V(0, 0.15, 0)).normalize(), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), -TOE * s));   // 무릎은 발끝 방향
    }
  }
  // 벨트 띠 정점 갱신 → 앞 고리 R, 양옆 D링 위치 반환
  function beltUpdate() {
    const { B } = human; bm.skeleton.update(); bm.updateMatrixWorld(true);
    const c = wpos(B.pelvis).add(cOff), pos = beltGeo.attributes.position;
    // 각 칸: 정해진 방향(각도)으로, 그 근처 몸 정점들 중 가장 바깥까지의 거리 + 두께 → 띠가 항상 몸 바깥을 감쌈
    for (let r = 0; r < NR; r++) for (let j = 0; j < NB; j++) {
      let rm = 0, ys = 0; const cs = cand[r][j];
      for (const i of cs) { bm.getVertexPosition(i, vtmp); vtmp.applyMatrix4(bm.matrixWorld); const a = Math.atan2(vtmp.z - c.z, vtmp.x - c.x), da = Math.cos(a - angJ(j)); rm = Math.max(rm, Math.hypot(vtmp.x - c.x, vtmp.z - c.z) * Math.max(0.9, da)); ys += vtmp.y; }
      const y = rowY[r] + (cs.length ? ys / cs.length - restY[r][j] : 0), a = angJ(j), k = r * (NB + 1) + j;
      pos.setXYZ(k, c.x + Math.cos(a) * (rm + 0.016), y, c.z + Math.sin(a) * (rm + 0.016));
      if (j === 0) pos.setXYZ(r * (NB + 1) + NB, pos.getX(k), pos.getY(k), pos.getZ(k));
    }
    pos.needsUpdate = true; beltGeo.computeVertexNormals(); beltGeo.computeBoundingSphere();
    const mid = (j) => { const jj = ((j % NB) + NB) % NB, a = Math.floor(NR / 2) * (NB + 1) + jj, b = (Math.floor(NR / 2) - 1) * (NB + 1) + jj; return V(pos.getX(a), pos.getY(a), pos.getZ(a)).add(V(pos.getX(b), pos.getY(b), pos.getZ(b))).multiplyScalar(0.5); };
    const outAt = (j) => { const m = mid(j); return m.clone().add(V(m.x - c.x, 0, m.z - c.z).normalize().multiplyScalar(0.012)); };
    const front = outAt(NB / 2), dj = Math.round(NB * 0.1);
    return { c, R: front.clone().add(V(0.05, -0.09, 0)), D: { [-1]: outAt(NB / 2 - dj), 1: outAt(NB / 2 + dj) }, at: (ang) => { const f = (ang + Math.PI) / (2 * Math.PI) * NB - 0.5, j = Math.floor(f), t = f - j; return outAt(j).lerp(outAt(j + 1), t); } };
  }
  function poseFull(p) {
    const st = stage(p); body(st.q); applyFist();
    if (st.mode === 'main') { for (const s of [-1, 1]) arm(s, G[s], V(-0.2, -1, 0.6 * s).normalize()); return st; }
    const bt = beltUpdate(), pole = (s) => V(-0.5, -0.7, 0.8 * s).normalize();
    for (const s of [-1, 1]) {
      let T;
      if (st.mode === 'wrap') { const ang = s * Math.max(0.2, Math.PI * (1 - st.wrap) * 0.6 + 0.2); T = bt.at(ang).add(V(0.03, 0, 0.03 * s)).lerp(bt.R.clone().add(V(0.02, 0.02, 0.07 * s)), sm((st.k - 0.75) / 0.25)); }
      else if (st.mode === 'clip') { const E = leverAt(tRest), lo = E.clone().add(V(0.02, 0.03, 0.07 * s)), fr = bt.R.clone().add(V(0.02, 0.02, 0.07 * s)); T = st.k < 0.55 ? fr.clone().lerp(lo, sm(st.k / 0.45)) : lo.clone().lerp(fr, st.clip); }
      else T = bt.R.clone().add(V(0.02, 0.02, 0.07 * s)).lerp(G[s], sm(st.k * 1.3));
      arm(s, T, st.mode === 'stand' ? pole(s).lerp(V(-0.2, -1, 0.6 * s), sm(st.k)).normalize() : pole(s));
    }
    return st;
  }
  const leverAt = (t) => V(P.x - L * Math.cos(t), P.y + L * Math.sin(t), 0);
  // 벨트 고리 R에서 체인 길이 C만큼 아래, 레버 원 위의 점
  function leverEnd(R) {
    const at = (t) => V(P.x - L * Math.cos(t), P.y + L * Math.sin(t), 0);
    // 레버 끝 E: 축 P에서 L, 벨트 고리 R에서 체인 길이 C인 점 (두 원의 교점 중 아래쪽)
    //  닿지 않으면 R 쪽으로 가장 가까운 레버 위치 (체인이 팽팽) → 어떤 자세에서도 끊김 없이 이어짐
    const dx = R.x - P.x, dy = R.y - P.y, d = Math.hypot(dx, dy);
    let E;
    if (d >= L + C || d <= Math.abs(L - C)) E = V(P.x + dx / d * L, P.y + dy / d * L, 0);
    else { const a = (L * L - C * C + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L * L - a * a)), bx = P.x + dx / d * a, by2 = P.y + dy / d * a;
      const e1 = V(bx - dy / d * h, by2 + dx / d * h, 0), e2 = V(bx + dy / d * h, by2 - dx / d * h, 0); E = e1.y < e2.y ? e1 : e2; }
    const t = Math.atan2(E.y - P.y, P.x - E.x); return { t, E: at(t) };
  }
  return {
    muscles: { quad: 1, glute: 0.9, ham: 0.35, calf: 0.2 },
    target: V(0.25, 0.92, 0), logoAt: V(-0.8, 0, 0.9),
    views: { side: V(0.4, 1.3, 4.7), front: V(3.6, 1.8, 2.2), diag: V(-2.6, 1.9, 3.1), back: V(-3.9, 1.6, 0.6) },
    fit() {
      const { B, len } = human;
      // ---- 벨트: 엉덩이 둘레의 몸 정점을 골라 둠 ----
      body(0); human.root.updateMatrixWorld(true);
      const pel = wpos(B.pelvis), by = pel.y + 0.15;                  // 허리 높이 (엉덩이 위)
      const okBone = /^(pelvis|spine_01|spine_02)$/; let ids = [];
      human.root.traverse((o) => {
        if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
        const bi = o.skeleton.bones.map((bn) => okBone.test(bn.name)), si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, list = [];
        for (let i = 0; i < si.count; i++) { let w = 0; for (let k = 0; k < 4; k++) if (bi[si.getComponent(i, k)]) w += sw.getComponent(i, k); if (w > 0.9) list.push(i); }
        if (list.length > ids.length) { ids = list; bm = o; }
      });
      bm.skeleton.update();
      const wp = ids.map((i) => { bm.getVertexPosition(i, vtmp); return vtmp.clone().applyMatrix4(bm.matrixWorld); });
      // 띠 가운데: 그 높이 정점들의 앞뒤 가운데
      { let mn = 9, mx = -9; for (const v of wp) if (Math.abs(v.y - by) < 0.02 && Math.abs(v.z) < 0.05) { mn = Math.min(mn, v.x); mx = Math.max(mx, v.x); } cOff = V(mn < mx ? (mn + mx) / 2 - pel.x : 0, 0, 0); }
      const cx = pel.x + cOff.x;
      cand = []; restY = []; rowY = [];
      for (let r = 0; r < NR; r++) {
        const yRow = by + 0.055 - 0.11 * r / (NR - 1), cr = [], ry = [];
        for (let j = 0; j < NB; j++) {
          const list = [];
          wp.forEach((v, n) => { if (Math.abs(v.y - yRow) > 0.03) return; const a = Math.atan2(v.z, v.x - cx); let d = Math.abs(a - angJ(j)); d = Math.min(d, 2 * Math.PI - d); if (d > 1.6 * Math.PI / NB) return; list.push([Math.hypot(v.x - cx, v.z), n]); });
          list.sort((x, y) => y[0] - x[0]); const top = list.slice(0, 4);
          cr.push(top.map((t) => ids[t[1]])); ry.push(top.length ? top.reduce((s2, t) => s2 + wp[t[1]].y, 0) / top.length : yRow);
        }
        // 빈 칸은 이웃 칸으로 채움
        for (let k = 0; k < NB; k++) for (let j = 0; j < NB; j++) if (!cr[j].length) { const nb = cr[(j + 1) % NB].length ? (j + 1) % NB : (j + NB - 1) % NB; if (cr[nb].length) { cr[j] = cr[nb]; ry[j] = ry[nb]; } }
        cand.push(cr); restY.push(ry); rowY.push(yRow);
      }
      beltGeo = new THREE.BufferGeometry(); beltGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(NR * (NB + 1) * 3), 3));
      // 띠 사각형을 등 가운데에서 앞쪽으로 펼쳐지는 순서로 (벨트 차는 장면에서 앞으로 감기게)
      const quads = []; for (let j = 0; j < NB; j++) { const ac = -Math.PI + (j + 1) / NB * 2 * Math.PI; quads.push([Math.PI - Math.abs(ac), j]); }
      quads.sort((x, y) => x[0] - y[0]); const idx = [];
      for (const [, j] of quads) for (let r = 0; r < NR - 1; r++) { const a = r * (NB + 1) + j, b = a + 1, c2 = a + NB + 1, d = c2 + 1; idx.push(a, c2, b, b, c2, d); }
      beltGeo.setIndex(idx);
      beltMesh = new THREE.Mesh(beltGeo, new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.8, side: THREE.DoubleSide })); beltMesh.castShadow = true; beltMesh.frustumCulled = false; scene.add(beltMesh);
      for (const s of [-1, 1]) { const dr = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.005, 6, 16), steel); scene.add(dr); dRings.push([dr, s]); }
      ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.006, 8, 20), steel); scene.add(ring);
      const cm = new THREE.MeshStandardMaterial({ color: 0xbfc3c5, roughness: 0.3, metalness: 0.8 });
      for (const s of [-1, 1]) { const st = mkPlaceRod(scene, 0.007, M.rubber); straps.push([st, s]); }
      chain = mkPlaceRod(scene, 0.007, cm);
      // ---- 레버 길이: 선 자세에서 체인이 거의 수직이 되게 ----
      const R0 = beltUpdate().R;
      L = Math.hypot(P.x - R0.x, P.y - (R0.y - C));
      body(1); tRest = leverEnd(beltUpdate().R).t - 0.02;                 // 받침에 놓인 레버 각도 (가장 깊이 앉은 자세보다 조금 아래)
      // ---- 손잡이 위치: 선 자세·앉은 자세 모두 손이 닿는 가운데 가로 손잡이 ----
      const armL = len.upper + len.fore + len.palm * 0.5, Ss = [0, 0.5, 1].map((p) => { body(p); return wpos(B.upperarm_r); });
      const gy = (Ss[0].y + Ss[2].y) / 2 - 0.12, gz = 0.3;
      let gx = Ss[2].x + 0.6;
      while (Ss.some((S) => V(gx, gy, gz).distanceTo(S) > armL * 0.96) && gx > Ss[2].x + 0.25) gx -= 0.01;
      for (const s of [-1, 1]) G[s] = V(gx, gy, gz * s);
      UX = gx + 0.03;
      body(0);
      // ---- 바닥: 발판 두 장 + 뒤 바퀴, 긴 프레임이 레버 축까지 ----
      const PX0 = -0.55, PX1 = 0.38;
      for (const s of [-1, 1]) {
        const fp = new THREE.Mesh(new RoundedBoxGeometry(PX1 - PX0, 0.03, 0.4, 2, 0.008), blkE); fp.position.set((PX0 + PX1) / 2, PLAT - 0.015, 0.205 * s); fp.castShadow = fp.receiveShadow = true; mach.add(fp);
        for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) { const sl = box(0.07, 0.004, 0.018, M.rubber); sl.position.set(PX0 + 0.1 + i * 0.09, PLAT + 0.001, (0.07 + j * 0.075) * s); mach.add(sl); }
        tube(V(PX0, 0.07, 0.36 * s), V(P.x + 0.1, 0.07, 0.36 * s), 0.09, blk, mach);
        const wh = cyl(0.055, 0.04, M.rubber, 'z'); wh.position.set(PX0 - 0.03, 0.055, 0.42 * s); mach.add(wh);
        const hb = cyl(0.02, 0.05, steel, 'z'); hb.position.set(PX0 - 0.03, 0.055, 0.42 * s); mach.add(hb);
        for (const x of [PX1 - 0.05, UX + 0.4, P.x]) { const ft = box(0.08, 0.03, 0.08, M.rubber); ft.position.set(x, 0.015, 0.36 * s); mach.add(ft); }
      }
      for (const x of [PX0, PX1, UX, P.x + 0.1]) tube(V(x, 0.07, -0.36), V(x, 0.07, 0.36), 0.08, blk, mach);
      tube(V(PX1, 0.09, 0), V(P.x, 0.09, 0), 0.09, blk, mach);
      // ---- 앞 Y자 기둥: 가운데 손잡이 + 위 가로봉, 주황 띠 ----
      const TOP = gy + 0.5;
      for (const s of [-1, 1]) {
        tube(V(UX, 0.07, 0.09 * s), V(UX, gy + 0.08, 0.09 * s), 0.08, blk, mach);
        tube(V(UX, gy + 0.08, 0.09 * s), V(UX + 0.05, TOP, 0.15 * s), 0.08, blk, mach);
        tube(V(UX, gy - 0.18, 0.09 * s), V(UX + 0.06, gy - 0.02, 0.3 * s), 0.05, blk, mach);     // 손잡이 받침 V자
        tube(V(UX + 0.4, 0.07, 0.09 * s), V(UX, gy - 0.25, 0.09 * s), 0.07, blk, mach);          // 뒤 버팀
      }
      const mid = cyl(0.025, 0.95, M.rubber, 'z'); mid.position.set(gx, gy, 0); mach.add(mid);
      const midIn = cyl(0.028, 0.3, blk, 'z'); midIn.position.set(gx, gy, 0); mach.add(midIn);
      const top = cyl(0.026, 0.8, M.rubber, 'z'); top.position.set(UX + 0.05, TOP, 0); mach.add(top);
      const tplate = box(0.03, 0.18, 0.34, blk); tplate.position.set(UX + 0.05, TOP - 0.1, 0); mach.add(tplate);
      const lg = box(0.004, 0.06, 0.06, org); lg.position.set(UX + 0.033, TOP - 0.1, 0); mach.add(lg);
      for (const s of [-1, 1]) {
        const band = box(0.012, gy - 0.12, 0.06, org); band.position.set(gx + 0.02, (gy + 0.09) / 2, 0.24 * s); band.rotation.x = 0.06 * s; mach.add(band);
      }
      // 뒤 축 받침 (U자 브래킷) + 원판 봉
      for (const s of [-1, 1]) { const br = box(0.12, P.y + 0.02, 0.04, blk); br.position.set(P.x, (P.y + 0.07) / 2, 0.1 * s); mach.add(br); }
      const ax = cyl(0.03, 0.26, steel, 'z'); ax.position.copy(P); mach.add(ax);
      // 레버가 쉬는 받침
      { const xr = UX + 0.12, d = (P.x - xr) / Math.cos(tRest), yr = P.y + d * Math.sin(tRest) - 0.045 - 0.025;
        const rest = box(0.08, 0.05, 0.12, M.rubber); rest.position.set(xr, yr, 0); mach.add(rest); tube(V(xr, 0.07), V(xr, yr - 0.025), 0.06, blk, mach); }
      // ---- 레버 (축 기준, -x 방향으로 뻗음) ----
      lever = new THREE.Group(); lever.position.copy(P); mach.add(lever);
      tube(V(0, 0, 0), V(-L + 0.2, 0, 0), 0.09, blk, lever);
      const tip = box(0.32, 0.07, 0.012, steel); tip.position.set(-L + 0.12, 0, 0.05); lever.add(tip);
      const tip2 = tip.clone(); tip2.position.z = -0.05; lever.add(tip2);
      for (let i = 0; i < 4; i++) { const hole = cyl(0.008, 0.11, M.rubber, 'z'); hole.position.set(-L + 0.05 + i * 0.06, 0, 0); lever.add(hole); }
      const sw = cyl(0.012, 0.11, steel, 'z'); sw.position.set(-L, 0, 0); lever.add(sw);
      const sleeveP = V(-0.22, 0, 0);
      const horn = cyl(0.025, 0.95, steel, 'z'); horn.position.copy(sleeveP); lever.add(horn);
      for (const s of [-1, 1]) { const sl = cyl(0.03, 0.22, M.rubber, 'z'); sl.position.set(sleeveP.x, 0, 0.36 * s); lever.add(sl); const pl = cyl(0.225, 0.045, M.plate, 'z'); pl.position.set(sleeveP.x, 0, 0.27 * s); lever.add(pl); }
      // 이동 경로: 엉덩이
      setPath(Array.from({ length: 31 }, (_, i) => { body(i / 30); return wpos(B.pelvis).add(V(-0.2, 0, 0.35)); }));
      // ---- 검사 ----
      const r = { kneeDeg: 0, chainKnee: 9, leverShin: 9, beltDrop: 0 };
      let y0 = 0;
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        poseFull(p); syncMach(p);
        const T = wpos(B.thigh_r), K = wpos(B.calf_r), A = wpos(B.foot_r); r.kneeDeg = +(T.clone().sub(K).angleTo(A.clone().sub(K)) * 180 / Math.PI).toFixed(1);
        const R = beltUpdate().R, { E } = leverEnd(R);
        for (const x of ['_l', '_r']) { const k = wpos(B['calf' + x]), a = wpos(B['foot' + x]), t = wpos(B['thigh' + x]); r.chainKnee = Math.min(r.chainKnee, segDistG(R, E, t, k) - 0.08); r.leverShin = Math.min(r.leverShin, segDistG(E, P, k, a) - 0.1); }
        if (p === 0) y0 = R.y; else r.beltDrop = +(y0 - R.y).toFixed(3);
      }
      r.chainKnee = +r.chainKnee.toFixed(3); r.leverShin = +r.leverShin.toFixed(3);
      human.bsCheck = r;
      body(0);
    },
    // 벨트·체인·레버는 사람 자세를 따라가므로 사람을 움직인 뒤에 맞춤
    poseMachine() {},
    poseHuman: (p) => { poseFull(p); syncMach(p); }
  };
  function syncMach(p) {
    if (!lever) return;
    const st = stage(p), bt = beltUpdate();
    beltGeo.setDrawRange(0, 6 * (NR - 1) * Math.round(NB * st.wrap));
    // 레버: 체인을 걸기 전에는 받침 위, 건 뒤에는 벨트를 따라감 (받침 아래로는 안 내려감)
    let t = tRest;
    if (st.mode === 'clip') t = tRest + (Math.max(tRest, leverEnd(bt.R).t) - tRest) * st.clip;
    else if (st.clip >= 1) t = Math.max(tRest, leverEnd(bt.R).t);
    lever.rotation.z = -t;
    const E = leverAt(t);
    const show = st.wrap > 0.98;
    for (const [dr, s] of dRings) { dr.visible = show; dr.position.copy(bt.D[s]); dr.lookAt(bt.c.clone().setY(dr.position.y)); }
    ring.visible = show; ring.position.copy(bt.R); ring.rotation.set(0, Math.PI / 2, 0);
    for (const [stp, s] of straps) { stp.visible = show; placeRodBetween(stp, bt.D[s], bt.R); }
    // 체인: 걸기 전에는 레버 끝에 늘어져 있다가, 손이 들어 올려 벨트 앞 고리에 걺
    let ce;
    if (st.mode === 'wrap' || (st.mode === 'clip' && st.k < 0.55)) ce = E.clone().add(V(0.02, -0.14, 0));
    else if (st.mode === 'clip') ce = E.clone().add(V(0.02, -0.14, 0)).lerp(bt.R, st.clip);
    else ce = bt.R;
    placeRodBetween(chain, E, ce);
  }
}

// ============================================================
// 기구 17: 라잉(프론) 레그 컬 — 렉스코 마스터프로 LPS-120 (무게 스택식)
//  - 엎드려 허벅지는 높고 기운 패드, 가슴은 머리 쪽 패드, 가슴 패드 양옆 아래로 내려온 세로 손잡이를 잡음
//  - 무릎 관절을 회전축(캠)과 맞추고, 롤러를 발목 바로 위에 걸어 뒤꿈치를 엉덩이 쪽으로 당김
//  - 조절 두 군데 (mode 'adjust'):
//      ① 무릎(시작 각도): 회전축 위쪽 노란 둥근 핀을 당긴 채 레버를 돌려 시작 각도를 맞추고 놓음
//      ② 발목(롤러 높이): 레버 끝 반원 구멍판의 회색 손잡이(노란 캡)를 당긴 채 롤러 팔을 올렸다 내렸다 해서 발목 바로 위에 맞추고 놓음
// ============================================================
function legCurlRig(ctx, mode) {
  const { scene, M, human, wpos, aim, resetBody, legFlat, arm, applyFist, setPath } = ctx;
  const mach = new THREE.Group(); scene.add(mach);
  const blk = new THREE.MeshStandardMaterial({ color: 0x141516, roughness: 0.45, metalness: 0.45 });
  const blkE = new THREE.MeshStandardMaterial({ color: 0x25272a, roughness: 0.4, metalness: 0.55 });
  const grey = new THREE.MeshStandardMaterial({ color: 0x55595d, roughness: 0.5, metalness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd2d6d8, roughness: 0.22, metalness: 0.9 });
  const yel = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4, metalness: 0.1 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd0141a, roughness: 0.4, metalness: 0.2 });
  const D2R = Math.PI / 180, lerp = (a, b, t) => a + (b - a) * t, sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const THIGH = 15 * D2R;                                            // 허벅지 패드 기울기 (무릎 쪽이 낮음)
  const F0 = 12 * D2R, F1 = 118 * D2R;                               // 무릎 굽힘: 시작 → 끝
  const flex = (p) => lerp(F0, F1, p);
  const LZ = -0.33;                                                   // 레버가 도는 면 (사람 왼쪽 바깥)
  let K = V(0, 0.55, 0), H = V(0.4, 0.66, 0), G = {}, GT = {}, lever = null, cam = null, kneePin = null, rollArm = null, ankPin = null, LR = 0.4, rollAng0 = 0, rollR = 0.055, R0 = V(-0.4, 0, 0), Q = V(-0.3, 0.1, 0);
  const dTh = V(-Math.cos(THIGH), -Math.sin(THIGH), 0);
  const shinDir = (f) => dTh.clone().applyAxisAngle(V(0, 0, 1), -f);
  function bodyLying(f) {
    const { B, len } = human;
    resetBody(V(0.48, 0.78, 0));
    aim(B.pelvis, B.spine_01, wpos(B.pelvis).add(V(1, 0.1, 0)));
    aim(B.spine_01, B.neck_01, wpos(B.spine_01).add(V(1, -0.04, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(1, -0.4, 0).normalize().multiplyScalar(hl)));
    for (const s of [-1, 1]) {
      const T = wpos(B[s < 0 ? 'thigh_l' : 'thigh_r']);
      const Kp = T.clone().add(dTh.clone().multiplyScalar(len.thigh)), sd = shinDir(f);
      const A = Kp.clone().add(sd.clone().multiplyScalar(len.shin)).setZ(T.z * 1.05);
      const fq = new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), sd).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -0.35));
      legFlat(s, A, V(0, -1, 0), fq);
    }
  }
  function bodyStand() {
    const { B, len } = human;
    resetBody(V(K.x - 0.82, (len.thigh + len.shin) * 0.94 + len.ankleH, -0.16));
    const sp = wpos(B.spine_01), Ls = wpos(B.neck_01).distanceTo(sp), lb = 55 * D2R;
    aim(B.spine_01, B.neck_01, sp.clone().add(V(Math.sin(lb) * Ls, Math.cos(lb) * Ls, 0)));
    const nk = wpos(B.neck_01), hl = wpos(B.head).distanceTo(nk);
    aim(B.neck_01, B.head, nk.clone().add(V(0.8, 0.3, 0).normalize().multiplyScalar(hl)));
    for (const s of [-1, 1]) legFlat(s, V(K.x - 0.76, len.ankleH, -0.16 + 0.13 * s), V(1, 0, 0), new THREE.Quaternion());
  }
  // ---- 조절 장면 (p: 0 → 1) ----
  //  ① 무릎: 0.00~0.10 노란 핀 당김 / 0.10~0.36 레버 돌림 / 0.36~0.46 핀 놓음
  //  ② 발목: 0.52~0.60 회색 손잡이 당김 / 0.60~0.86 롤러 팔 내림(올라가 있던 롤러를 발목 위로) / 0.86~0.96 놓음
  const KNEE_FROM = 55 * D2R, ANK_FROM = -38 * D2R;
  const adj = (p) => ({
    kPin: p < 0.1 ? sm(p / 0.08) : p < 0.36 ? 1 : 1 - sm((p - 0.36) / 0.08),
    lev: lerp(KNEE_FROM, F0, sm((p - 0.1) / 0.26)),
    aPin: p < 0.52 ? 0 : p < 0.6 ? sm((p - 0.52) / 0.07) : p < 0.86 ? 1 : 1 - sm((p - 0.86) / 0.08),
    beta: lerp(ANK_FROM, 0, sm((p - 0.6) / 0.26)),
    step: p < 0.48 ? 'knee' : 'ankle'
  });
  // 레버는 무릎 축 K에서 시작 자세 기준으로 -(f-F0)만큼 돎, 롤러 팔은 레버 끝 Q에서 beta만큼 따로 돎
  const rotZ = (v, a) => v.clone().applyAxisAngle(V(0, 0, 1), a);
  const rollerAt = (f, beta = 0) => K.clone().add(rotZ(Q.clone().add(rotZ(R0.clone().sub(Q), beta)), -(f - F0)));
  function poseFull(p) {
    if (mode === 'adjust') {
      bodyStand(); applyFist();
      const a = adj(p);
      // 손 위치는 레버(이미 돌아간 상태) 기준 좌표에서 구함
      lever.updateMatrixWorld(true);
      const ro = rollArm.localToWorld(R0.clone().sub(Q).add(V(0.02, rollR + 0.035, 0.12)));
      const kp = kneePin.localToWorld(V(0, 0, -0.03));
      const ap = ankPin.localToWorld(V(0, 0.03, 0));
      arm(-1, a.step === 'knee' ? kp : ap, V(-0.3, -0.5, -0.8).normalize());
      arm(1, ro, V(-0.3, -0.7, 0.7).normalize());
      return;
    }
    bodyLying(flex(p)); applyFist();
    for (const s of [-1, 1]) arm(s, GT[s] || G[s], V(-0.5, 0.2, 0.9 * s).normalize());
  }
  return {
    muscles: mode === 'adjust' ? {} : { ham: 1, calf: 0.35, glute: 0.2 },
    target: mode === 'adjust' ? V(-0.2, 0.7, -0.2) : V(0.35, 0.75, -0.15), logoAt: V(0.3, 0, 1.0),
    views: mode === 'adjust' ? { side: V(-0.3, 1.2, 3.0), front: V(1.8, 1.5, 1.8), diag: V(0.9, 1.7, 2.7), back: V(-2.6, 1.6, 1.0) } : { side: V(0.35, 1.3, 4.0), front: V(3.4, 1.7, 1.8), diag: V(-2.0, 1.8, 3.0), back: V(-2.9, 1.6, 1.4) },
    fit() {
      const { B, len } = human;
      bodyLying(F0);
      K = wpos(B.calf_r).setZ(0); H = wpos(B.thigh_r).setZ(0);
      const meshes = []; human.root.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.update(); meshes.push(o); } }); human.root.updateMatrixWorld(true);
      const ray = new THREE.Raycaster();
      const under = (x, z) => { ray.set(V(x, -0.5, z), V(0, 1, 0)); const h = ray.intersectObjects(meshes, false)[0]; return h ? h.point.y : null; };
      const over = (x, z) => { ray.set(V(x, 3, z), V(0, -1, 0)); const h = ray.intersectObjects(meshes, false)[0]; return h ? h.point.y : null; };
      const S = wpos(B.upperarm_r), pel = wpos(B.pelvis);
      let chestY = 9; for (let x = pel.x + 0.14; x < S.x - 0.02; x += 0.04) for (const z of [-0.08, 0, 0.08]) { const y = under(x, z); if (y !== null) chestY = Math.min(chestY, y); }
      if (chestY > 5) chestY = 0.66;
      let thY = 9; const tx = H.x + (K.x - H.x) * 0.55; for (const z of [-0.09, 0.09]) { const y = under(tx, z); if (y !== null) thY = Math.min(thY, y); }
      if (thY > 5) thY = chestY;
      // 롤러: 발목 바로 위(아킬레스 쪽) 표면에 닿게
      const Ar = wpos(B.foot_r), sd = shinDir(F0);
      const rc = Ar.clone().add(sd.clone().multiplyScalar(-0.05)).setZ(0);
      let topY = over(rc.x, Ar.z); if (topY === null) topY = rc.y + 0.05;
      const rollC = V(rc.x, topY + rollR + 0.004, 0);
      LR = rollC.distanceTo(K); rollAng0 = Math.atan2(rollC.y - K.y, rollC.x - K.x);
      // 롤러 팔: 롤러에서 정강이 뒤쪽(위)으로 0.21 올라간 곳이 레버 끝 Q (사진처럼 롤러 팔이 거의 세로로 매달림)
      R0 = rollC.clone().sub(K); { const nb = V(-sd.y, sd.x, 0); if (nb.y < 0) nb.negate(); Q = R0.clone().add(nb.multiplyScalar(0.21)).add(sd.clone().multiplyScalar(-0.03)); }
      // ---- 패드: 허벅지 패드(넓고 높음, 무릎 쪽으로 기움) + 가슴 패드(머리 쪽) ----
      const CX0 = pel.x + 0.06, CX1 = S.x + 0.1, KX = K.x + 0.06;
      const tpL = (CX0 - KX) / Math.cos(THIGH), tc = V((CX0 + KX) / 2, 0, 0);
      tc.y = thY + (tc.x - tx) * Math.tan(THIGH) - 0.06;
      const thp = new THREE.Mesh(new RoundedBoxGeometry(tpL + 0.04, 0.12, 0.52, 3, 0.04), M.pad); thp.position.copy(tc); thp.rotation.z = THIGH; thp.castShadow = true; mach.add(thp);
      const thb = box(tpL - 0.02, 0.03, 0.46, blk); thb.position.copy(tc).add(V(Math.sin(THIGH) * 0.075, -Math.cos(THIGH) * 0.075, 0)); thb.rotation.z = THIGH; mach.add(thb);
      const chest = new THREE.Mesh(new RoundedBoxGeometry(CX1 - CX0 - 0.04, 0.1, 0.4, 3, 0.035), M.pad); chest.position.set((CX0 + CX1) / 2 + 0.02, chestY - 0.05, 0); chest.rotation.z = -3 * D2R; chest.castShadow = true; mach.add(chest);
      const chb = box(CX1 - CX0 - 0.1, 0.03, 0.34, blk); chb.position.set((CX0 + CX1) / 2 + 0.02, chestY - 0.115, 0); mach.add(chb);
      // ---- 바닥 사각 프레임 + 다리 ----
      const X0 = K.x - 0.5, X1 = CX1 + 0.12, BZ = 0.34;
      for (const s of [-1, 1]) { tube(V(X0, 0.05, BZ * s), V(X1, 0.05, BZ * s), 0.08, blk, mach); }
      for (const x of [X0, KX + 0.08, X1]) tube(V(x, 0.05, -BZ), V(x, 0.05, BZ), 0.08, blk, mach);
      for (const x of [X0 + 0.03, X1 - 0.03]) for (const s of [-1, 1]) { const f = box(0.14, 0.015, 0.1, blk); f.position.set(x, 0.008, (BZ + 0.04) * s); mach.add(f); }
      const pY = tc.y - 0.1;
      for (const s of [-1, 1]) { tube(V(KX + 0.22, 0.05, 0.2 * s), V(KX + 0.22, pY, 0.2 * s), 0.07, blk, mach); tube(V(CX1 - 0.12, 0.05, 0.16 * s), V(CX1 - 0.12, chestY - 0.13, 0.16 * s), 0.07, blk, mach); }
      tube(V(KX + 0.22, pY, -0.2), V(KX + 0.22, pY, 0.2), 0.07, blk, mach);
      tube(V(KX + 0.22, pY - 0.05), V(CX1 - 0.12, chestY - 0.16), 0.07, blk, mach);
      // ---- 가슴 패드 양옆 아래로 내려온 손잡이 (사진처럼 아래·머리 쪽으로 기운 세로 손잡이) ----
      for (const s of [-1, 1]) {
        const top = V(CX1 - 0.1, chestY - 0.13, 0.17 * s), side = V(CX1 - 0.06, chestY - 0.15, 0.25 * s);
        const g0 = V(CX1 - 0.02, chestY - 0.22, 0.26 * s), g1 = V(CX1 + 0.05, chestY - 0.46, 0.26 * s);
        bent([top, side, g0], 0.04, blk, mach);
        tube(g0, g1, 0.044, M.rubber, mach);
        const cap = cyl(0.02, 0.04, steel, 'y'); cap.position.copy(g1.clone().add(g1.clone().sub(g0).normalize().multiplyScalar(0.02))); cap.quaternion.setFromUnitVectors(V(0, 1, 0), g1.clone().sub(g0).normalize()); mach.add(cap);
        G[s] = g0.clone().lerp(g1, 0.45);
      }
      // ---- 무게 스택 기둥: 벤치 뒤 넓은 판, 위 빨간 줄, 가운데 세로 홈 ----
      const TX0 = KX + 0.12, TX1 = CX1 + 0.04, TW = TX1 - TX0, TH = 1.62, TZ = -0.6;
      const tower = new THREE.Mesh(new RoundedBoxGeometry(TW, TH, 0.3, 3, 0.03), blk); tower.position.set((TX0 + TX1) / 2, TH / 2 + 0.02, TZ); tower.castShadow = true; mach.add(tower);
      const stripe = box(TW - 0.06, 0.018, 0.005, red); stripe.position.set((TX0 + TX1) / 2, TH - 0.07, TZ + 0.152); mach.add(stripe);
      const sx = (TX0 + TX1) / 2 + TW * 0.12;
      const slot = new THREE.Mesh(new RoundedBoxGeometry(0.11, 1.0, 0.02, 3, 0.05), blkE); slot.position.set(sx, 0.95, TZ + 0.15); mach.add(slot);
      for (let i = 0; i < 10; i++) { const w = box(0.08, 0.035, 0.01, i < 3 ? blkE : M.frameEdge); w.position.set(sx, 0.18 + i * 0.045, TZ + 0.155); mach.add(w); }
      const label = box(0.18, 0.26, 0.004, steel); label.position.set((TX0 + TX1) / 2 - TW * 0.14, 1.2, TZ + 0.152); mach.add(label);
      // 케이블 도르래 판 (기둥 왼쪽 위) + 케이블
      const pb = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.3, 0.06, 2, 0.02), blk); pb.position.set(TX0 - 0.05, TH - 0.18, TZ + 0.1); mach.add(pb);
      const cable = mkPlaceRod(scene, 0.004, cableMat()); placeRodBetween(cable, V(TX0 - 0.07, TH - 0.25, TZ + 0.13), V(K.x + 0.17, K.y + 0.05, LZ - 0.09));
      // ---- 회전축 부분: 큰 캠 원판 + 구멍 뚫린 선택 원판 + 축 받침 ----
      const hub = cyl(0.06, 0.2, blk, 'z'); hub.position.set(K.x, K.y, LZ - 0.1); mach.add(hub);
      tube(V(K.x, K.y, LZ - 0.15), V(TX0, K.y + 0.12, TZ + 0.12), 0.08, blk, mach);
      tube(V(K.x + 0.02, 0.05, LZ - 0.1), V(K.x, K.y - 0.06, LZ - 0.1), 0.08, blk, mach);
      tube(V(K.x, K.y, LZ - 0.1), V(KX + 0.22, pY, -0.2), 0.07, blk, mach);            // 축 받침 → 패드 아래 프레임 (사진의 비스듬한 팔)
      cam = new THREE.Group(); cam.position.set(K.x, K.y, 0); mach.add(cam);
      const bigCam = cyl(0.19, 0.03, blk, 'z'); bigCam.position.z = LZ - 0.09; cam.add(bigCam);
      const sel = cyl(0.12, 0.012, steel, 'z'); sel.position.z = LZ - 0.12; cam.add(sel);
      for (let i = 0; i < 10; i++) { const a = 0.3 + i * 0.28, hle = cyl(0.01, 0.016, M.rubber, 'z'); hle.position.set(Math.cos(a) * 0.095, Math.sin(a) * 0.095, LZ - 0.12); cam.add(hle); }
      // ---- 레버: 무릎 축 → 레버 끝(반원 구멍판) → 아래로 롤러 팔 → 롤러 ----
      lever = new THREE.Group(); lever.position.set(K.x, K.y, 0); mach.add(lever);
      const plate = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.17, 0.03, 2, 0.02), blk); plate.position.set(0, 0, LZ - 0.04); lever.add(plate);
      tube(V(0, 0, LZ), V(Q.x, Q.y, LZ), 0.075, blk, lever);
      // ① 무릎 각도 핀: 회전축 위쪽 노란 둥근 손잡이 (바깥으로 당김)
      const qd = Q.clone().normalize(), kpP = qd.clone().multiplyScalar(0.12).add(V(0, 0.07, 0));
      kneePin = new THREE.Group(); kneePin.position.set(kpP.x, kpP.y, LZ - 0.08); lever.add(kneePin);
      { const st = cyl(0.009, 0.06, steel, 'z'); st.position.z = 0.0; kneePin.add(st); const k = cyl(0.03, 0.03, yel, 'z'); k.position.z = -0.04; kneePin.add(k); const kk = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 10), yel); kk.scale.set(1, 1, 0.5); kk.position.z = -0.055; kneePin.add(kk); }
      // 레버 끝: 반원 구멍판(롤러 높이 칸) + 회색 손잡이 + 노란 캡
      const semi = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.012, 32, 1, false, 0, Math.PI), steel); semi.rotation.x = Math.PI / 2; semi.rotation.y = Math.PI; semi.position.set(Q.x, Q.y, LZ - 0.045); lever.add(semi);
      for (let i = 0; i < 6; i++) { const a = Math.PI * 0.55 + i * 0.16, hle = cyl(0.009, 0.016, M.rubber, 'z'); hle.position.set(Q.x + Math.cos(a) * 0.085, Q.y + Math.sin(a) * 0.085, LZ - 0.045); lever.add(hle); }
      const qhub = cyl(0.04, 0.09, blk, 'z'); qhub.position.set(Q.x, Q.y, LZ + 0.005); lever.add(qhub);
      // 롤러 팔 (Q에서 아래로) — 각도를 바꾸면 롤러가 올라가고 내려감
      rollArm = new THREE.Group(); rollArm.position.set(Q.x, Q.y, 0); lever.add(rollArm);
      const rl = R0.clone().sub(Q);
      tube(V(0, 0, LZ + 0.03), V(rl.x, rl.y, LZ + 0.03), 0.06, blk, rollArm);
      ankPin = new THREE.Group(); ankPin.position.set(-0.07, 0.07, LZ - 0.07); rollArm.add(ankPin);
      { const hd = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.16, 0.045, 2, 0.015), grey); hd.position.y = -0.02; ankPin.add(hd); const st = cyl(0.008, 0.05, steel, 'y'); st.position.y = 0.08; ankPin.add(st); const cp = cyl(0.018, 0.035, yel, 'y'); cp.position.y = 0.115; ankPin.add(cp); }
      const rax = cyl(0.016, Math.abs(LZ) + 0.3, steel, 'z'); rax.position.set(rl.x, rl.y, (LZ + 0.3) / 2); rollArm.add(rax);
      for (const [z0, z1] of [[-0.28, -0.005], [0.005, 0.28]]) { const rp = cyl(rollR, z1 - z0, M.pad, 'z'); rp.position.set(rl.x, rl.y, (z0 + z1) / 2); rollArm.add(rp); }
      for (const z of [-0.285, 0.285]) { const e = cyl(rollR - 0.006, 0.014, grey, 'z'); e.position.set(rl.x, rl.y, z); rollArm.add(e); const b = cyl(0.012, 0.016, steel, 'z'); b.position.set(rl.x, rl.y, z + Math.sign(z) * 0.006); rollArm.add(b); }
      // 주먹 가운데가 손잡이 가운데에 오도록 손 목표를 조금씩 보정
      if (mode !== 'adjust') for (let it = 0; it < 3; it++) { poseFull(0); for (const s of [-1, 1]) { const fm = human.fistMesh[s < 0 ? '_l' : '_r'].getWorldPosition(new THREE.Vector3()); GT[s] = (GT[s] || G[s].clone()).add(G[s].clone().sub(fm)); } }
      setPath(Array.from({ length: 31 }, (_, i) => rollerAt(flex(i / 30)).setZ(0.34)));
      // ---- 검사 ----
      const r = { kneeAxis: 0, rollerAnkle: 9, kneeEnd: 0, handGrip: 0 };
      bodyLying(F0); r.kneeAxis = +wpos(B.calf_r).setZ(0).distanceTo(K).toFixed(3);
      for (const p of [0, 0.5, 1]) { bodyLying(flex(p)); const rcw = rollerAt(flex(p)), a = wpos(B.foot_r).setZ(0), k = wpos(B.calf_r).setZ(0); r.rollerAnkle = Math.min(r.rollerAnkle, +(segDistG(rcw, rcw, k, a) - rollR).toFixed(3)); }
      { const T = wpos(B.thigh_r), Kk = wpos(B.calf_r), A = wpos(B.foot_r); r.kneeEnd = +(180 - T.sub(Kk).angleTo(A.sub(Kk)) * 180 / Math.PI).toFixed(1); }
      poseFull(0); if (mode !== 'adjust') r.handGrip = +wpos(B.upperarm_r).distanceTo(G[1]).toFixed(3);
      human.lcCheck = r;
    },
    poseMachine(p) {
      if (!lever) return;
      const a = mode === 'adjust' ? adj(p) : null, f = a ? a.lev : flex(p);
      lever.rotation.z = -(f - F0);
      cam.rotation.z = a ? 0 : -(f - F0);
      kneePin.position.z = LZ - 0.08 - (a ? 0.035 * a.kPin : 0);
      rollArm.rotation.z = a ? a.beta : 0;
      ankPin.position.y = 0.07 + (a ? 0.03 * a.aPin : 0);
    },
    poseHuman: (p) => { poseFull(p); }
  };
}

export function createHighRow(container) { return createStage(container, highRowRig); }
export function createTBarRow(container) { return createStage(container, tBarRowRig); }
export function createLateralRaise(container) { return createStage(container, lateralRaiseRig); }
export function createBenchPress(container) { return createStage(container, benchPressRig); }
export function createLatPulldown(container) { return createStage(container, latPulldownRig); }
export function createRackDeadlift(container) { return createStage(container, rackDeadliftRig); }
export function createSquat(container) { return createStage(container, squatRig); }
export function createInclineBench(container) { return createStage(container, inclineBenchRig); }
export function createChestPress(container) { return createStage(container, chestPressRig); }
export function createSeatedRow(container) { return createStage(container, seatedRowRig); }
export function createLegPress(container) { return createStage(container, legPressRig); }
export function createShoulderPress(container) { return createStage(container, shoulderPressRig); }
export function createPushdown(container) { return createStage(container, pushdownRig); }
export function createAssistedPullup(container) { return createStage(container, assistedPullupRig); }
export function createHipAbduction(container) { return createStage(container, hipAbductionRig); }
export function createBeltSquat(container) { return createStage(container, beltSquatRig); }
export function createLegCurl(container) { return createStage(container, (ctx) => legCurlRig(ctx, 'curl')); }
export function createLegCurlAdjust(container) { return createStage(container, (ctx) => legCurlRig(ctx, 'adjust')); }
