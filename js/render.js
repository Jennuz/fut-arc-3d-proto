/**
 * render.js
 * Escena 3D con Three.js: cancha con césped rayado procedural, líneas,
 * arcos con postes y red, estadio ligero, jugadores procedurales con dorsal,
 * balón con sombra de profundidad, anillo del jugador activo, marcador del
 * receptor sugerido, partículas de gol y overlay de depuración.
 *
 * Conversión de coordenadas: lógico (x, y, z) -> Three.js (x, z, y).
 */
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { state, PHASE } from './state.js';

const F = CONFIG.FIELD;
const G = CONFIG.GOAL;
const BR = CONFIG.BALL.R;

const isTouch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

let renderer;
let scene;
let camera;
let ballMesh;
let ballShadow;
let activeRing;
let activeArrow;
let receiverRing;
let receiverCone;
let debugLines;
let debugPositions;
let debugColors;
let confetti;
const nets = []; // { back, side } por arco para la animación de la red
const netWobble = { '-1': 0, 1: 0 };
const playerViews = [];
let time = 0;
let titleAngle = 0;
let lastMode = -1;

const camPos = new THREE.Vector3(0, 22, 30);
const camLook = new THREE.Vector3(0, 0, 0);
const tmpV = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpAxis = new THREE.Vector3();

/** Traduce coordenadas lógicas a un Vector3 de Three.js. */
function toThree(x, y, z, out = tmpV) {
  return out.set(x, z, y);
}

/* ------------------------------------------------------------------ */
/* Texturas procedurales (canvas en tiempo de ejecución)               */
/* ------------------------------------------------------------------ */

function canvasTexture(canvas, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  return tex;
}

/** Césped rayado + líneas reglamentarias dibujadas en un canvas. */
function makeFieldTexture(margin) {
  const W = F.LENGTH + margin * 2;
  const H = F.WIDTH + margin * 2;
  const px = isTouch ? 22 : 30; // píxeles por metro
  const c = document.createElement('canvas');
  c.width = Math.round(W * px);
  c.height = Math.round(H * px);
  const ctx = c.getContext('2d');
  const toC = (x, y) => [(x + W / 2) * px, (y + H / 2) * px];

  // Franjas de corte de césped a lo largo del campo.
  const stripes = 14;
  const sw = (W * px) / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? CONFIG.COLORS.GRASS_A : CONFIG.COLORS.GRASS_B;
    ctx.fillRect(i * sw, 0, sw + 1, c.height);
  }
  // Fuera de las líneas el césped es algo más oscuro.
  ctx.fillStyle = 'rgba(0,0,0,0.13)';
  const [fx0, fy0] = toC(-F.HALF_L, -F.HALF_W);
  ctx.fillRect(0, 0, c.width, fy0);
  ctx.fillRect(0, fy0 + F.WIDTH * px, c.width, c.height);
  ctx.fillRect(0, fy0, fx0, F.WIDTH * px);
  ctx.fillRect(fx0 + F.LENGTH * px, fy0, c.width, F.WIDTH * px);
  // Ruido sutil para que no se vea plano.
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
  }

  // Líneas
  ctx.strokeStyle = CONFIG.COLORS.LINE;
  ctx.fillStyle = CONFIG.COLORS.LINE;
  ctx.lineWidth = 0.12 * px;
  const rect = (x0, y0, x1, y1) => {
    const [a, b] = toC(x0, y0);
    const [c2, d] = toC(x1, y1);
    ctx.strokeRect(a, b, c2 - a, d - b);
  };
  const circle = (x, y, r, a0 = 0, a1 = Math.PI * 2, fill = false) => {
    const [cx, cy] = toC(x, y);
    ctx.beginPath();
    ctx.arc(cx, cy, r * px, a0, a1);
    if (fill) ctx.fill();
    else ctx.stroke();
  };
  rect(-F.HALF_L, -F.HALF_W, F.HALF_L, F.HALF_W);
  ctx.beginPath();
  ctx.moveTo(...toC(0, -F.HALF_W));
  ctx.lineTo(...toC(0, F.HALF_W));
  ctx.stroke();
  circle(0, 0, F.CENTER_R);
  circle(0, 0, 0.22, 0, Math.PI * 2, true);
  const arcA = Math.acos((F.BOX_DEPTH - F.PENALTY_SPOT) / 5);
  for (const s of [-1, 1]) {
    const gx = s * F.HALF_L;
    rect(Math.min(gx, gx - s * F.BOX_DEPTH), -F.BOX_HALF_W, Math.max(gx, gx - s * F.BOX_DEPTH), F.BOX_HALF_W);
    rect(Math.min(gx, gx - s * F.SMALL_DEPTH), -F.SMALL_HALF_W, Math.max(gx, gx - s * F.SMALL_DEPTH), F.SMALL_HALF_W);
    const spotX = gx - s * F.PENALTY_SPOT;
    circle(spotX, 0, 0.18, 0, Math.PI * 2, true);
    if (s === 1) circle(spotX, 0, 5, Math.PI - arcA, Math.PI + arcA);
    else circle(spotX, 0, 5, -arcA, arcA);
    // Banderines de córner (arcos de 1/4).
    circle(gx, -F.HALF_W, 0.8, s === 1 ? Math.PI / 2 : 0, s === 1 ? Math.PI : Math.PI / 2);
    circle(gx, F.HALF_W, 0.8, s === 1 ? Math.PI : -Math.PI / 2, s === 1 ? Math.PI * 1.5 : 0);
  }
  const tex = canvasTexture(c);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

/** Textura de red: cuadrícula blanca transparente. */
function makeNetTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, 64, 64);
  return c;
}

/** Público: puntitos de colores sobre gradas oscuras. */
function makeCrowdTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1a1f2e';
  ctx.fillRect(0, 0, c.width, c.height);
  const palette = [CONFIG.TEAMS[0].css, CONFIG.TEAMS[1].css, '#ffffff', '#f4d35e', '#9aa5b1', '#2b2d42', '#e0e0e0'];
  for (let y = 6; y < c.height; y += 10) {
    for (let x = 4; x < c.width; x += 7) {
      if (Math.random() < 0.12) continue;
      ctx.fillStyle = palette[(Math.random() * palette.length) | 0];
      ctx.beginPath();
      ctx.arc(x + Math.random() * 2, y + Math.random() * 2, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

/** Vallas publicitarias ficticias (sin marcas reales). */
function makeBoardTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const ctx = c.getContext('2d');
  const panels = [
    ['#0f1b3d', '#ffffff', 'FUT ARC 3D'],
    ['#ffe14a', '#111111', 'PROTOTIPO'],
    ['#1e6bff', '#ffffff', '5 v 5'],
    ['#ff4a2b', '#ffffff', 'ARCADE'],
  ];
  const w = c.width / panels.length;
  panels.forEach(([bg, fg, text], i) => {
    ctx.fillStyle = bg;
    ctx.fillRect(i * w, 0, w, c.height);
    ctx.fillStyle = fg;
    ctx.font = 'bold 38px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, i * w + w / 2, c.height / 2 + 2);
  });
  return c;
}

/** Dorsal: número grande sobre fondo transparente. */
function makeNumberTexture(num, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = 'bold 48px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 32, 35);
  return canvasTexture(c);
}

/** Balón: blanco con parches oscuros. */
function makeBallTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f5f5f5';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#1b1b1b';
  const spots = [
    [32, 64], [96, 64], [160, 64], [224, 64],
    [0, 20], [64, 20], [128, 20], [192, 20], [256, 20],
    [0, 108], [64, 108], [128, 108], [192, 108], [256, 108],
  ];
  for (const [x, y] of spots) {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const r = y === 64 ? 15 : 12;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.9);
    }
    ctx.closePath();
    ctx.fill();
  }
  return canvasTexture(c);
}

/** Sombra circular difuminada (gradiente radial). */
function makeBlobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.9)');
  g.addColorStop(0.5, 'rgba(0,0,0,0.5)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/* ------------------------------------------------------------------ */
/* Construcción de la escena                                           */
/* ------------------------------------------------------------------ */

function buildField() {
  const margin = F.END_BOARD + 1.6;
  const fieldTex = makeFieldTexture(margin);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(F.LENGTH + margin * 2, F.WIDTH + margin * 2),
    new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.95, metalness: 0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Piso exterior del estadio.
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(220, 220),
    new THREE.MeshStandardMaterial({ color: 0x1c2a1f, roughness: 1 })
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.02;
  scene.add(outer);

  // Vallas perimetrales.
  const boardTex = canvasTexture(makeBoardTexture());
  boardTex.wrapS = THREE.RepeatWrapping;
  const boardMatSide = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.6 });
  const boardMatEnd = boardMatSide.clone();
  boardMatEnd.map = boardTex.clone();
  boardMatSide.map.repeat.set(3, 1);
  boardMatEnd.map.repeat.set(2, 1);
  boardMatEnd.map.needsUpdate = true;
  const bh = F.BOARD_HEIGHT;
  const lenSide = F.LENGTH + F.END_BOARD * 2;
  const lenEnd = F.WIDTH + F.SIDE_BOARD * 2;
  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(lenSide, bh, 0.12), boardMatSide);
    side.position.copy(toThree(0, s * (F.HALF_W + F.SIDE_BOARD + 0.06), bh / 2));
    side.castShadow = false;
    side.receiveShadow = true;
    scene.add(side);
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.12, bh, lenEnd), boardMatEnd);
    end.position.copy(toThree(s * (F.HALF_L + F.END_BOARD + 0.06), 0, bh / 2));
    end.receiveShadow = true;
    scene.add(end);
  }

  // Gradas (lado lejano y fondos), escalonadas.
  const crowdTex = canvasTexture(makeCrowdTexture());
  crowdTex.wrapS = crowdTex.wrapT = THREE.RepeatWrapping;
  const standMatLong = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.9 });
  standMatLong.map.repeat.set(8, 1);
  const crowdTex2 = crowdTex.clone();
  crowdTex2.repeat.set(4, 1);
  crowdTex2.needsUpdate = true;
  const standMatEnd = new THREE.MeshStandardMaterial({ map: crowdTex2, roughness: 0.9 });
  for (let i = 0; i < 5; i++) {
    const h = 1.2 + i * 1.3;
    const far = new THREE.Mesh(new THREE.BoxGeometry(lenSide + 10, h, 2.2), standMatLong);
    far.position.copy(toThree(0, -(F.HALF_W + F.SIDE_BOARD + 2.6 + i * 2.2), h / 2));
    scene.add(far);
    for (const s of [-1, 1]) {
      if (i > 2) continue; // fondos más bajos para no tapar los arcos con la cámara lateral
      const end = new THREE.Mesh(new THREE.BoxGeometry(2.2, h, lenEnd + 6), standMatEnd);
      end.position.copy(toThree(s * (F.HALF_L + F.END_BOARD + 2.6 + i * 2.2), -1.5, h / 2));
      scene.add(end);
    }
  }
}

function buildGoals() {
  const postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.1 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, roughness: 0.5 });
  const netCanvas = makeNetTexture();
  const postGeo = new THREE.CylinderGeometry(G.POST_R, G.POST_R, G.HEIGHT, 12);
  const barGeo = new THREE.CylinderGeometry(G.POST_R, G.POST_R, G.HALF_W * 2 + G.POST_R * 2, 12);
  const thinGeoV = new THREE.CylinderGeometry(0.03, 0.03, G.HEIGHT, 6);
  const thinGeoD = new THREE.CylinderGeometry(0.03, 0.03, G.DEPTH, 6);
  const thinGeoW = new THREE.CylinderGeometry(0.03, 0.03, G.HALF_W * 2, 6);
  const cell = 0.25;

  const netMat = (w, h) => {
    const t = canvasTexture(netCanvas, w / cell, h / cell);
    return new THREE.MeshBasicMaterial({
      map: t,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  };

  for (const s of [-1, 1]) {
    const gx = s * F.HALF_L;
    const backX = s * (F.HALF_L + G.DEPTH);
    for (const py of [-G.HALF_W, G.HALF_W]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.copy(toThree(gx, py, G.HEIGHT / 2));
      post.castShadow = true;
      scene.add(post);
      const bp = new THREE.Mesh(thinGeoV, frameMat);
      bp.position.copy(toThree(backX, py, G.HEIGHT / 2));
      scene.add(bp);
      const top = new THREE.Mesh(thinGeoD, frameMat);
      top.rotation.z = Math.PI / 2;
      top.position.copy(toThree(gx + s * G.DEPTH * 0.5, py, G.HEIGHT));
      scene.add(top);
    }
    const bar = new THREE.Mesh(barGeo, postMat);
    bar.rotation.x = Math.PI / 2;
    bar.position.copy(toThree(gx, 0, G.HEIGHT));
    bar.castShadow = true;
    scene.add(bar);
    const backBar = new THREE.Mesh(thinGeoW, frameMat);
    backBar.rotation.x = Math.PI / 2;
    backBar.position.copy(toThree(backX, 0, G.HEIGHT));
    scene.add(backBar);

    // Redes
    const back = new THREE.Mesh(new THREE.PlaneGeometry(G.HALF_W * 2, G.HEIGHT), netMat(G.HALF_W * 2, G.HEIGHT));
    back.rotation.y = Math.PI / 2;
    back.position.copy(toThree(backX, 0, G.HEIGHT / 2));
    scene.add(back);
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(G.DEPTH, G.HALF_W * 2), netMat(G.DEPTH, G.HALF_W * 2));
    roof.rotation.x = -Math.PI / 2;
    roof.position.copy(toThree(gx + s * G.DEPTH * 0.5, 0, G.HEIGHT));
    scene.add(roof);
    for (const py of [-G.HALF_W, G.HALF_W]) {
      const side = new THREE.Mesh(new THREE.PlaneGeometry(G.DEPTH, G.HEIGHT), netMat(G.DEPTH, G.HEIGHT));
      side.position.copy(toThree(gx + s * G.DEPTH * 0.5, py, G.HEIGHT / 2));
      scene.add(side);
    }
    nets.push({ s, back, baseX: backX });
  }
}

// Geometrías compartidas por todos los jugadores.
const shared = {};
function sharedGeometries() {
  shared.torso = new THREE.CapsuleGeometry(0.24, 0.42, 4, 10);
  shared.shorts = new THREE.CylinderGeometry(0.24, 0.27, 0.3, 12);
  shared.leg = new THREE.CylinderGeometry(0.085, 0.07, 0.8, 8);
  shared.leg.translate(0, -0.4, 0);
  shared.arm = new THREE.CylinderGeometry(0.065, 0.055, 0.62, 8);
  shared.arm.translate(0, -0.31, 0);
  shared.head = new THREE.SphereGeometry(0.15, 14, 10);
  shared.hair = new THREE.SphereGeometry(0.157, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  shared.number = new THREE.PlaneGeometry(0.3, 0.3);
  shared.skinMats = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 })
  );
  shared.hairMats = ['#1b1209', '#3b2314', '#0d0d0d', '#6b4423'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 })
  );
}

function makePlayerView(p) {
  const team = CONFIG.TEAMS[p.team];
  const jerseyMat = new THREE.MeshStandardMaterial({ color: p.isGK ? team.gk : team.color, roughness: 0.55 });
  const shortsMat = new THREE.MeshStandardMaterial({ color: team.shorts, roughness: 0.7 });
  const sockMat = new THREE.MeshStandardMaterial({ color: p.team === 0 ? 0xf2f2f2 : 0x1a1a1a, roughness: 0.7 });
  const skin = shared.skinMats[(p.id * 7 + 3) % shared.skinMats.length];
  const hairMat = shared.hairMats[(p.id * 5 + 1) % shared.hairMats.length];

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const mk = (geo, mat, x, y, z, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    return m;
  };
  const legL = new THREE.Group();
  legL.position.set(-0.12, 0.85, 0);
  legL.add(mk(shared.leg, sockMat, 0, 0, 0));
  const legR = new THREE.Group();
  legR.position.set(0.12, 0.85, 0);
  legR.add(mk(shared.leg, sockMat, 0, 0, 0));
  body.add(legL, legR);
  body.add(mk(shared.shorts, shortsMat, 0, 0.93, 0));
  const torso = mk(shared.torso, jerseyMat, 0, 1.33, 0);
  torso.scale.set(1, 1, 0.78);
  body.add(torso);
  const armL = new THREE.Group();
  armL.position.set(-0.33, 1.56, 0);
  armL.add(mk(shared.arm, jerseyMat, 0, 0, 0));
  const armR = new THREE.Group();
  armR.position.set(0.33, 1.56, 0);
  armR.add(mk(shared.arm, jerseyMat, 0, 0, 0));
  body.add(armL, armR);
  body.add(mk(shared.head, skin, 0, 1.8, 0));
  const hair = mk(shared.hair, hairMat, 0, 1.82, -0.01);
  body.add(hair);

  const numTex = makeNumberTexture(p.number, team.number);
  const numMat = new THREE.MeshBasicMaterial({ map: numTex, transparent: true, depthWrite: false });
  const front = new THREE.Mesh(shared.number, numMat);
  front.position.set(0, 1.38, 0.2);
  const back = new THREE.Mesh(shared.number, numMat);
  back.position.set(0, 1.4, -0.2);
  back.rotation.y = Math.PI;
  body.add(front, back);

  scene.add(group);
  return { group, body, legL, legR, armL, armR };
}

function buildMarkers() {
  const ringMat = new THREE.MeshBasicMaterial({
    color: CONFIG.COLORS.ACTIVE_RING,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  activeRing = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.76, 40), ringMat);
  activeRing.rotation.x = -Math.PI / 2;
  activeRing.renderOrder = 2;
  scene.add(activeRing);
  // Flecha de orientación delante del anillo (se acuesta apuntando a +z local).
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.32);
  arrowShape.lineTo(0.2, 0);
  arrowShape.lineTo(-0.2, 0);
  arrowShape.closePath();
  const arrowGeo = new THREE.ShapeGeometry(arrowShape);
  arrowGeo.rotateX(Math.PI / 2);
  arrowGeo.translate(0, 0, 0.8);
  activeArrow = new THREE.Group();
  const arrowMesh = new THREE.Mesh(arrowGeo, ringMat);
  arrowMesh.renderOrder = 2;
  activeArrow.add(arrowMesh);
  scene.add(activeArrow);

  const recMat = new THREE.MeshBasicMaterial({
    color: CONFIG.COLORS.RECEIVER,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  receiverRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 32), recMat);
  receiverRing.rotation.x = -Math.PI / 2;
  receiverRing.renderOrder = 2;
  scene.add(receiverRing);
  receiverCone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 4), recMat);
  receiverCone.rotation.x = Math.PI;
  scene.add(receiverCone);
}

function buildBall() {
  ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(BR, 24, 16),
    new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.4 })
  );
  scene.add(ballMesh);
  ballShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent: true, depthWrite: false })
  );
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.renderOrder = 1;
  scene.add(ballShadow);
}

function buildDebug() {
  const max = 128;
  debugPositions = new Float32Array(max * 2 * 3);
  debugColors = new Float32Array(max * 2 * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(debugPositions, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(debugColors, 3).setUsage(THREE.DynamicDrawUsage));
  debugLines = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true })
  );
  debugLines.renderOrder = 10;
  debugLines.frustumCulled = false;
  debugLines.visible = false;
  scene.add(debugLines);
}

function buildConfetti() {
  const N = 420;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) pos[i * 3 + 1] = -100;
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  confetti = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ size: 0.22, vertexColors: true, transparent: true, depthWrite: false })
  );
  confetti.frustumCulled = false;
  confetti.userData = { vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0, N };
  scene.add(confetti);
}

/** Lanza `count` partículas desde (x, y, z) lógico con colores dados. */
function burst(x, y, z, colors, count, speed) {
  const d = confetti.userData;
  const pos = confetti.geometry.attributes.position.array;
  const col = confetti.geometry.attributes.color.array;
  const c = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const i = d.next;
    d.next = (d.next + 1) % d.N;
    const p = toThree(x + (Math.random() - 0.5) * 2, y + (Math.random() - 0.5) * 4, z);
    pos[i * 3] = p.x;
    pos[i * 3 + 1] = p.y;
    pos[i * 3 + 2] = p.z;
    const a = Math.random() * Math.PI * 2;
    const up = 0.5 + Math.random();
    d.vel[i * 3] = Math.cos(a) * speed * Math.random();
    d.vel[i * 3 + 1] = up * speed;
    d.vel[i * 3 + 2] = Math.sin(a) * speed * Math.random();
    d.life[i] = 1.6 + Math.random() * 1.2;
    c.set(colors[(Math.random() * colors.length) | 0]);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  confetti.geometry.attributes.color.needsUpdate = true;
}

function updateConfetti(dt) {
  const d = confetti.userData;
  const pos = confetti.geometry.attributes.position.array;
  for (let i = 0; i < d.N; i++) {
    if (d.life[i] <= 0) continue;
    d.life[i] -= dt;
    d.vel[i * 3 + 1] -= 6 * dt;
    d.vel[i * 3] *= 0.99;
    d.vel[i * 3 + 2] *= 0.99;
    pos[i * 3] += d.vel[i * 3] * dt;
    pos[i * 3 + 1] = Math.max(0.03, pos[i * 3 + 1] + d.vel[i * 3 + 1] * dt);
    pos[i * 3 + 2] += d.vel[i * 3 + 2] * dt;
    if (d.life[i] <= 0) pos[i * 3 + 1] = -100;
  }
  confetti.geometry.attributes.position.needsUpdate = true;
}

/* ------------------------------------------------------------------ */
/* API pública                                                          */
/* ------------------------------------------------------------------ */

/** Crea el renderer, la escena y todos los objetos. Lanza si no hay WebGL. */
export function initRender(canvas) {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isTouch || window.devicePixelRatio < 2,
    powerPreference: 'high-performance',
  });
  const maxPR = isTouch ? CONFIG.RENDER.PIXEL_RATIO_MAX_MOBILE : CONFIG.RENDER.PIXEL_RATIO_MAX;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(CONFIG.COLORS.SKY);
  scene.fog = new THREE.Fog(CONFIG.COLORS.SKY, 90, 170);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 400);
  camera.position.copy(camPos);

  // Iluminación de estadio ligera: hemisférica + direccional con sombras suaves.
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x2c4a22, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(-18, 40, 22);
  sun.castShadow = true;
  const size = isTouch ? CONFIG.RENDER.SHADOW_SIZE_MOBILE : CONFIG.RENDER.SHADOW_SIZE_DESKTOP;
  sun.shadow.mapSize.set(size, size);
  const sc = sun.shadow.camera;
  sc.left = -40;
  sc.right = 40;
  sc.top = 30;
  sc.bottom = -30;
  sc.near = 5;
  sc.far = 110;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  sharedGeometries();
  buildField();
  buildGoals();
  buildBall();
  buildMarkers();
  buildDebug();
  buildConfetti();
  playerViews.length = 0;
  for (const p of state.players) playerViews.push(makePlayerView(p));

  window.addEventListener('resize', onResize);
  onResize();
}

function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/** Proyecta un punto lógico a coordenadas de pantalla (px CSS). */
export function projectToScreen(x, y, z) {
  const v = toThree(x, y, z).project(camera);
  return {
    x: ((v.x + 1) / 2) * window.innerWidth,
    y: ((1 - v.y) / 2) * window.innerHeight,
    visible: v.z < 1 && v.z > -1,
  };
}

/** Cámara: broadcast (lateral elevada), cercana o cenital, con seguimiento suave. */
function updateCamera(dt) {
  const b = state.ball;
  const portrait = camera.aspect < 1;
  const mode = state.camera.mode;
  let fov = 45;
  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();

  if (state.phase === PHASE.TITLE) {
    titleAngle += dt * 0.08;
    desiredPos.set(Math.sin(titleAngle) * 46, 24, Math.cos(titleAngle) * 46);
    desiredLook.set(0, 0, 0);
    fov = portrait ? 65 : 45;
  } else {
    // Look-ahead hacia la portería más cercana al balón.
    const ahead = Math.sign(b.x || 1) * CONFIG.CAMERA.LOOK_AHEAD * clamp01(Math.abs(b.x) / F.HALF_L + 0.2);
    const focusX = Math.max(-F.HALF_L + 5, Math.min(F.HALF_L - 5, b.x + ahead));
    if (mode === 0) {
      fov = portrait ? 62 : 42;
      const dist = portrait ? 28 : 32;
      const height = portrait ? 36 : 22;
      desiredPos.set(focusX * (portrait ? 0.6 : 0.85), height, b.y * 0.3 + dist);
      desiredLook.set(focusX, 0, b.y * 0.45 - 2);
    } else if (mode === 1) {
      fov = portrait ? 66 : 50;
      desiredPos.set(b.x + ahead * 0.5, portrait ? 12 : 9, b.y + (portrait ? 17 : 13));
      desiredLook.set(b.x + ahead * 0.8, 0.6, b.y - 1);
    } else {
      fov = portrait ? 70 : 50;
      const h = portrait ? 62 : 52;
      desiredPos.set(focusX * 0.5, h, b.y * 0.3 + 9);
      desiredLook.set(focusX * 0.5, 0, b.y * 0.3);
    }
  }

  // Transición más rápida justo después de cambiar de modo.
  const switching = lastMode !== mode;
  lastMode = mode;
  const k = 1 - Math.exp(-(switching ? 12 : CONFIG.CAMERA.FOLLOW_LERP) * dt);
  camPos.lerp(desiredPos, k);
  camLook.lerp(desiredLook, k);
  camera.position.copy(camPos);
  if (state.shake > 0) {
    state.shake = Math.max(0, state.shake - dt);
    const s = state.shake * 0.5;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
  }
  camera.lookAt(camLook);
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
    camera.updateProjectionMatrix();
  }

  // Base de la cámara en el plano de juego para el movimiento relativo.
  camera.getWorldDirection(tmpDir);
  let fx = tmpDir.x;
  let fz = tmpDir.z;
  const l = Math.hypot(fx, fz) || 1;
  fx /= l;
  fz /= l;
  state.camera.forwardX = fx;
  state.camera.forwardY = fz;
  state.camera.rightX = -fz;
  state.camera.rightY = fx;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function updatePlayersView(dt) {
  const b = state.ball;
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    const v = playerViews[i];
    v.group.position.copy(toThree(p.x, p.y, 0));
    v.group.rotation.y = Math.atan2(p.fx, p.fy);
    const speed = Math.hypot(p.vx, p.vy);
    p.animPhase += dt * (4 + speed * 1.6);
    const amp = Math.min(speed / 6, 1);
    const swing = Math.sin(p.animPhase) * amp * 0.8;
    v.legL.rotation.x = swing;
    v.legR.rotation.x = -swing;
    v.armL.rotation.x = -swing * 0.8;
    v.armR.rotation.x = swing * 0.8;
    v.armL.rotation.z = 0;
    v.armR.rotation.z = 0;
    v.body.position.y = Math.abs(Math.sin(p.animPhase)) * 0.05 * amp;

    let leanZ = 0;
    let leanX = 0;
    if (p.diving > 0) {
      // Estirada lateral: se inclina hacia el lado del salto.
      const cross = p.fx * p.diveDirY - p.fy * p.diveDirX;
      const prog = 1 - p.diving / CONFIG.GK.DIVE_TIME;
      leanZ = -Math.sign(cross || 1) * Math.min(1.35, prog * 3);
      v.body.position.y = Math.sin(prog * Math.PI) * 0.5;
      v.armL.rotation.z = -2.6;
      v.armR.rotation.z = 2.6;
    } else if (p.stunned > 0) {
      leanX = 0.35;
    } else if (p.celebrate > 0) {
      v.armL.rotation.x = -2.9;
      v.armR.rotation.x = -2.9;
      v.body.position.y = Math.abs(Math.sin(time * 9 + p.id)) * 0.25;
    } else if (p.isGK && b.ownerId === p.id) {
      v.armL.rotation.x = -1.3;
      v.armR.rotation.x = -1.3;
    }
    v.body.rotation.z += (leanZ - v.body.rotation.z) * Math.min(1, dt * 14);
    v.body.rotation.x += (leanX - v.body.rotation.x) * Math.min(1, dt * 10);
  }
}

function updateBallView(dt) {
  const b = state.ball;
  ballMesh.position.copy(toThree(b.x, b.y, b.z));
  // Rotación visual según la velocidad horizontal.
  const hs = Math.hypot(b.vx, b.vy);
  if (hs > 0.05) {
    tmpAxis.set(b.vy, 0, -b.vx).normalize();
    tmpQ.setFromAxisAngle(tmpAxis, (hs * dt) / BR);
    ballMesh.quaternion.premultiply(tmpQ);
  }
  // Sombra de profundidad: escala y se difumina con la altura.
  const h = Math.max(0, b.z - BR);
  ballShadow.position.set(b.x, 0.02, b.y);
  const s = BR * 2.8 * (1 + h * 0.35);
  ballShadow.scale.set(s, s, 1);
  ballShadow.material.opacity = 0.75 / (1 + h * 0.7);
}

function updateMarkers() {
  const a = state.players[state.activeId];
  const show = state.phase !== PHASE.TITLE && state.phase !== PHASE.FULLTIME && !state.autopilot;
  activeRing.visible = show;
  activeArrow.visible = show;
  if (show) {
    const pulse = 1 + Math.sin(time * 6) * 0.07;
    activeRing.position.set(a.x, 0.03, a.y);
    activeRing.scale.set(pulse, pulse, pulse);
    activeArrow.position.set(a.x, 0.035, a.y);
    activeArrow.rotation.y = Math.atan2(a.fx, a.fy);
  }
  const rid = state.suggestedReceiverId;
  const showR = show && rid >= 0;
  receiverRing.visible = showR;
  receiverCone.visible = showR;
  if (showR) {
    const r = state.players[rid];
    receiverRing.position.set(r.x, 0.03, r.y);
    receiverCone.position.set(r.x, 2.35 + Math.sin(time * 5) * 0.08, r.y);
    receiverCone.rotation.y = time * 2;
  }
}

function updateNets(dt) {
  for (const n of nets) {
    const key = n.s === 1 ? 1 : '-1';
    if (netWobble[key] > 0) {
      netWobble[key] = Math.max(0, netWobble[key] - dt);
      n.back.position.x = n.baseX + n.s * Math.sin(time * 30) * 0.12 * netWobble[key];
    } else {
      n.back.position.x = n.baseX;
    }
  }
}

function updateDebug() {
  debugLines.visible = state.debug;
  if (!state.debug) return;
  let n = 0;
  const maxSeg = debugPositions.length / 6;
  const seg = (x1, y1, z1, x2, y2, z2, r, g, bl) => {
    if (n >= maxSeg) return;
    const o = n * 6;
    debugPositions[o] = x1;
    debugPositions[o + 1] = z1;
    debugPositions[o + 2] = y1;
    debugPositions[o + 3] = x2;
    debugPositions[o + 4] = z2;
    debugPositions[o + 5] = y2;
    for (let k = 0; k < 2; k++) {
      debugColors[o + k * 3] = r;
      debugColors[o + k * 3 + 1] = g;
      debugColors[o + k * 3 + 2] = bl;
    }
    n++;
  };
  for (const p of state.players) {
    // Velocidad (amarillo), orientación (blanco) y objetivo de la IA (cian).
    seg(p.x, p.y, 0.1, p.x + p.vx * 0.4, p.y + p.vy * 0.4, 0.1, 1, 0.9, 0.1);
    seg(p.x, p.y, 0.15, p.x + p.fx * 1.2, p.y + p.fy * 1.2, 0.15, 1, 1, 1);
    if (p.aiState !== 'HUMAN') seg(p.x, p.y, 0.05, p.targetX, p.targetY, 0.05, 0.2, 0.9, 1);
  }
  const b = state.ball;
  seg(b.x, b.y, b.z, b.x + b.vx * 0.3, b.y + b.vy * 0.3, b.z + b.vz * 0.3, 1, 0.25, 0.25);
  seg(b.x, b.y, 0.02, b.x, b.y, b.z, 0.6, 0.6, 0.6);
  const pl = state.lastPassLine;
  if (pl) seg(pl.x1, pl.y1, 0.2, pl.x2, pl.y2, 0.2, 0.2, 1, 0.3);
  const geo = debugLines.geometry;
  geo.setDrawRange(0, n * 2);
  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
}

/** Reacciona a los eventos del frame (gol, poste...). */
function handleEvents() {
  for (const e of state.events) {
    if (e.type === 'goal') {
      const s = state.ball.inNet || (e.team === 0 ? 1 : -1);
      netWobble[s === 1 ? 1 : '-1'] = 0.8;
      const team = CONFIG.TEAMS[e.team];
      burst(s * (F.HALF_L + 0.5), 0, 2.2, [team.css, '#ffffff', '#ffe14a'], 260, 7);
    } else if (e.type === 'post') {
      const b = state.ball;
      burst(b.x, b.y, b.z, ['#ffffff', '#fff3b0'], 24, 3 + e.strength * 4);
    }
  }
}

/** Dibuja un frame. `dt` es el tiempo real transcurrido (no el de simulación). */
export function updateRender(dt) {
  time += dt;
  handleEvents();
  updatePlayersView(dt);
  updateBallView(state.phase === PHASE.PAUSED ? 0 : dt);
  updateMarkers();
  updateNets(dt);
  updateConfetti(state.phase === PHASE.PAUSED ? 0 : dt);
  updateDebug();
  updateCamera(dt);
  renderer.render(scene, camera);
}

/** Datos para el overlay de debug. */
export function renderInfo() {
  const info = renderer.info;
  return { calls: info.render.calls, triangles: info.render.triangles };
}
