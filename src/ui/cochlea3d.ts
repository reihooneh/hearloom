// The 3D centrepiece: a translucent cochlear spiral with the basilar
// membrane inside it, rippling with the travelling wave the transmission-line
// model computes for the chosen frequency. Hair-cell markers fade where the
// audiogram says the cochlea is damaged.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { travellingWave, Wave, COCHLEA_LENGTH_MM, greenwood } from '../core/cochlea';

const N = 420; // samples along the membrane
const TURNS = 2.6;
const spiral = (t: number) => {
  const th = t * TURNS * Math.PI * 2;
  const r = 2.3 * (1 - 0.64 * t);
  return new THREE.Vector3(r * Math.cos(th), 2.6 * t - 1.3, r * Math.sin(th));
};

export interface CochleaView { setFreq(f: number): void; setDamping(fn?: (mm: number) => number, health?: (mm: number) => number): void; dispose(): void }

export function createCochleaView(host: HTMLElement, initialFreq: number): CochleaView {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.append(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 3.4, 7.6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 4;
  controls.maxDistance = 14;
  controls.autoRotate = !reduce;
  controls.autoRotateSpeed = 0.6;

  scene.add(new THREE.HemisphereLight(0xfff4e6, 0x3b1f3a, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(4, 8, 5);
  scene.add(key);

  // Bony shell (scala tube) tapering towards the apex
  const curvePts = Array.from({ length: 200 }, (_, i) => spiral(i / 199));
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const tube = new THREE.TubeGeometry(curve, 400, 0.42, 24, false);
  const pos = tube.attributes.position as THREE.BufferAttribute;
  // taper: pull vertices towards the curve as t grows
  for (let i = 0; i < pos.count; i++) {
    const seg = Math.floor(i / 25);
    const t = Math.min(1, seg / 400);
    const c = curve.getPointAt(t);
    const v = new THREE.Vector3().fromBufferAttribute(pos, i).sub(c).multiplyScalar(1 - 0.55 * t).add(c);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  tube.computeVertexNormals();
  const shell = new THREE.Mesh(tube, new THREE.MeshPhysicalMaterial({ color: 0xf2dfc8, transparent: true, opacity: 0.16, roughness: 0.4, side: THREE.DoubleSide, depthWrite: false }));
  scene.add(shell);

  // Basilar membrane ribbon
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array(N * 2 * 3);
  const cols = new Float32Array(N * 2 * 3);
  const idx: number[] = [];
  for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  geo.setIndex(idx);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const ribbon = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.05 }));
  scene.add(ribbon);

  // Hair-cell markers
  const M = 70;
  const cells = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 10, 8), new THREE.MeshStandardMaterial({ roughness: 0.3 }), M);
  scene.add(cells);

  const frame = Array.from({ length: N }, (_, i) => {
    const t = i / (N - 1);
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const out = new THREE.Vector3(p.x, 0, p.z).normalize(); // radial
    const up = new THREE.Vector3().crossVectors(tan, out).normalize();
    return { p, out, up, w: 0.16 + 0.3 * t };
  });

  let wave: Wave = travellingWave(initialFreq);
  let health: (mm: number) => number = () => 1;
  const cA = new THREE.Color(0x6e5a73), cB = new THREE.Color(0xe2725b), cC = new THREE.Color(0xffd36e);
  const tmp = new THREE.Color();
  const ampAt = (i: number) => {
    const mm = (i / (N - 1)) * COCHLEA_LENGTH_MM;
    const k = Math.min(wave.mm.length - 1, Math.round((mm / COCHLEA_LENGTH_MM) * (wave.mm.length - 1)));
    return { a: wave.amp[k], ph: wave.phase[k] };
  };
  const placeCells = () => {
    const m = new THREE.Matrix4();
    for (let j = 0; j < M; j++) {
      const i = Math.round((j / (M - 1)) * (N - 1));
      const f = frame[i];
      const p = f.p.clone().addScaledVector(f.out, f.w * 0.55).addScaledVector(f.up, 0.06);
      m.makeTranslation(p.x, p.y, p.z);
      cells.setMatrixAt(j, m);
      const hl = health((i / (N - 1)) * COCHLEA_LENGTH_MM);
      cells.setColorAt(j, new THREE.Color().setRGB(0.35 + 0.5 * (1 - hl), 0.42 + 0.4 * hl, 0.4 + 0.15 * hl));
    }
    cells.instanceMatrix.needsUpdate = true;
    if (cells.instanceColor) cells.instanceColor.needsUpdate = true;
  };
  const update = (time: number) => {
    const omega = time * 0.004;
    for (let i = 0; i < N; i++) {
      const { a, ph } = ampAt(i);
      const f = frame[i];
      const d = 0.45 * a * Math.cos(2 * Math.PI * ph + omega);
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? -0.5 : 0.5;
        const v = f.p.clone().addScaledVector(f.out, side * f.w).addScaledVector(f.up, d * (0.6 + 0.4 * (side + 0.5)));
        verts.set([v.x, v.y, v.z], (i * 2 + s) * 3);
        const c = a < 0.5 ? tmp.copy(cA).lerp(cB, a * 2) : tmp.copy(cB).lerp(cC, (a - 0.5) * 2);
        cols.set([c.r, c.g, c.b], (i * 2 + s) * 3);
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeVertexNormals();
  };
  placeCells();
  update(0);

  const resize = () => {
    const w = host.clientWidth || 300, hgt = host.clientHeight || 300;
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  let visible = true;
  const io = new IntersectionObserver((e) => { visible = e[0]?.isIntersecting ?? true; });
  io.observe(host);
  let raf = 0;
  const loop = (t: number) => {
    raf = requestAnimationFrame(loop);
    if (!visible) return;
    if (!reduce) update(t);
    controls.update();
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);
  let damping: ((mm: number) => number) | undefined;
  return {
    setFreq(f: number) { wave = travellingWave(Math.max(50, Math.min(18000, f)), damping ? { dampingAt: damping } : {}); if (reduce) update(0); },
    setDamping(fn, hfn) { damping = fn; health = hfn ?? (() => 1); wave = travellingWave(greenwood(1 - wave.cfMm / COCHLEA_LENGTH_MM), fn ? { dampingAt: fn } : {}); placeCells(); if (reduce) update(0); },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); controls.dispose(); renderer.dispose(); geo.dispose(); tube.dispose(); renderer.domElement.remove(); },
  };
}
