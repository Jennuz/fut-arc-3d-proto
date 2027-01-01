/**
 * physics.js
 * Movimiento de jugadores, física 3D del balón (gravedad, rozamiento,
 * efecto, botes), colisiones cuerpo a cuerpo, postes, travesaño, red,
 * vallas, detección de gol sin tunneling y acciones de balón
 * (pase, pase elevado, tiro, entrada).
 */
import { CONFIG } from './config.js';
import { state, pushEvent, attackDir, registerGoal, PHASE } from './state.js';

const F = CONFIG.FIELD;
const G = CONFIG.GOAL;
const B = CONFIG.BALL;
const P = CONFIG.PLAYER;

/* ------------------------------------------------------------------ */
/* Utilidades matemáticas                                              */
/* ------------------------------------------------------------------ */
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const hypot2 = (x, y) => Math.sqrt(x * x + y * y);

/** ¿Está el jugador dentro de su propia área grande? (sólo ahí el portero usa las manos) */
export function inOwnBox(p) {
  const ownGoalX = -attackDir(p.team) * F.HALF_L;
  return Math.abs(p.x - ownGoalX) <= F.BOX_DEPTH && Math.abs(p.y) <= F.BOX_HALF_W;
}

/**
 * Predice la posición del balón dentro de `t` segundos con un modelo
 * simplificado (sin colisiones). Lo usa la IA para anticiparse.
 */
export function predictBall(t) {
  const b = state.ball;
  let x = b.x;
  let y = b.y;
  let z = b.z;
  let vx = b.vx;
  let vy = b.vy;
  let vz = b.vz;
  const h = 0.05;
  for (let s = 0; s < t; s += h) {
    const airborne = z > B.R + 0.001 || vz > 0.01;
    if (airborne) {
      vz -= B.GRAVITY * h;
    } else {
      const hs = hypot2(vx, vy);
      if (hs > 0) {
        const ns = Math.max(0, hs - (B.GROUND_DECEL + B.GROUND_DRAG * hs) * h);
        vx *= ns / hs;
        vy *= ns / hs;
      }
    }
    x += vx * h;
    y += vy * h;
    z += vz * h;
    if (z < B.R) {
      z = B.R;
      vz = vz < -1.2 ? -vz * B.BOUNCE : 0;
    }
  }
  return { x, y, z };
}

/**
 * Velocidad inicial necesaria para que un balón rodando recorra `d` metros
 * y llegue con velocidad `va`. Resuelve la EDO dv/dt = -(a + k v) por bisección.
 */
function rollingSpeedFor(d, va) {
  const a = B.GROUND_DECEL;
  const k = B.GROUND_DRAG;
  const distFor = (v0) => {
    const T = Math.log((v0 + a / k) / (va + a / k)) / k;
    return (v0 - va) / k - (a / k) * T;
  };
  let lo = va;
  let hi = 60;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (distFor(mid) < d) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ------------------------------------------------------------------ */
/* Acciones de balón                                                    */
/* ------------------------------------------------------------------ */

/** Golpea el balón: lo libera del dueño y le aplica velocidad y efecto. */
export function kickBall(p, vx, vy, vz, spin = 0) {
  const b = state.ball;
  const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (sp > B.MAX_SPEED) {
    const k = B.MAX_SPEED / sp;
    vx *= k;
    vy *= k;
    vz *= k;
  }
  b.ownerId = -1;
  b.vx = vx;
  b.vy = vy;
  b.vz = vz;
  b.spin = spin;
  if (b.z < B.R) b.z = B.R;
  b.lastTouchId = p.id;
  b.lastKickerTeam = p.team;
  b.kickId += 1;
  p.kickCd = P.KICK_COOLDOWN;
  p.holdTimer = 0;
  pushEvent('kick', { id: p.id, power: Math.min(1, sp / B.MAX_SPEED) });
}

/**
 * Pase a un compañero.
 * Raso: se anticipa al movimiento del receptor y calcula la fuerza exacta.
 * Elevado/filtrado: apunta al espacio por delante del receptor con arco vertical.
 */
export function passTo(p, r, lofted = false) {
  const b = state.ball;
  const dir = attackDir(p.team);
  let tx;
  let ty;
  if (!lofted) {
    const d0 = hypot2(r.x - b.x, r.y - b.y);
    const tEst = d0 / 15;
    tx = r.x + r.vx * tEst * 0.85;
    ty = r.y + r.vy * tEst * 0.85;
    const dx = tx - b.x;
    const dy = ty - b.y;
    const d = Math.max(0.5, hypot2(dx, dy));
    const v0 = clamp(rollingSpeedFor(d, CONFIG.PASS.ARRIVE_SPEED), CONFIG.PASS.MIN_SPEED, CONFIG.PASS.MAX_SPEED);
    kickBall(p, (dx / d) * v0, (dy / d) * v0, 0, 0);
  } else {
    tx = r.x + dir * CONFIG.PASS.LEAD_AHEAD + r.vx * 0.45;
    ty = r.y + r.vy * 0.45;
    tx = clamp(tx, -F.HALF_L + 1, F.HALF_L - 1);
    ty = clamp(ty, -F.HALF_W + 1, F.HALF_W - 1);
    const dx = tx - b.x;
    const dy = ty - b.y;
    const d = Math.max(1, hypot2(dx, dy));
    const T = clamp(d / 15, CONFIG.PASS.LOFT_MIN_T, CONFIG.PASS.LOFT_MAX_T);
    const vz = (B.GRAVITY * T) / 2;
    // El balón cae un poco antes del objetivo y rueda hacia él.
    const hv = (d * 0.86) / T;
    kickBall(p, (dx / d) * hv, (dy / d) * hv, vz, 0);
  }
  state.lastPassLine = { x1: b.x, y1: b.y, x2: tx, y2: ty, life: 1.2, lofted };
  pushEvent('pass', { from: p.id, to: r.id, lofted });
}

/**
 * Tiro a puerta.
 * @param power 0..1 fuerza cargada
 * @param over  0..1 sobrecarga (aumenta la dispersión vertical)
 * @param aimY  coordenada y objetivo sobre la línea de gol
 */
export function shoot(p, power, over, aimY) {
  const b = state.ball;
  const S = CONFIG.SHOT;
  const dir = attackDir(p.team);
  const gx = dir * (F.HALF_L + 0.5);
  const ty = clamp(aimY, -(G.HALF_W - 0.35), G.HALF_W - 0.35);
  const dx = gx - b.x;
  const dy = ty - b.y;
  const d = Math.max(1, hypot2(dx, dy));
  const speed = lerp(S.MIN_SPEED, S.MAX_SPEED, power);
  const spread = S.SPREAD + over * 0.06 + (p.wantSprint ? 0.025 : 0) + d * 0.002;
  const ang = Math.atan2(dy, dx) + (Math.random() - 0.5) * 2 * spread;
  // Altura objetivo al llegar a la portería; la sobrecarga la eleva de forma aleatoria.
  const zTarget = 0.35 + power * 1.15 + Math.random() * 0.35 + over * S.OVER_LIFT * (0.35 + Math.random() * 0.65);
  const t = d / (speed * 0.93);
  const vz = Math.max(S.BASE_LIFT * 0.3, (zTarget - B.R + (B.GRAVITY * t * t) / 2) / t);
  const spin = (Math.random() - 0.5) * 0.8;
  kickBall(p, Math.cos(ang) * speed, Math.sin(ang) * speed, vz, spin);
  pushEvent('shot', { id: p.id, power, over });
}

/** Despeje largo (portero o defensa en apuros). */
export function clearBall(p, tx, ty) {
  const b = state.ball;
  const dx = tx - b.x;
  const dy = ty - b.y;
  const d = Math.max(1, hypot2(dx, dy));
  const T = clamp(d / 17, 1.0, 1.9);
  const vz = (B.GRAVITY * T) / 2;
  const hv = (d * 0.8) / T;
  kickBall(p, (dx / d) * hv, (dy / d) * hv, vz, 0);
}

/**
 * Entrada / intento de robo. Tiene cooldown y, si falla, el jugador queda
 * unos instantes recuperándose.
 * @returns {boolean} true si el balón cambió de pies
 */
export function tryTackle(p) {
  const T = CONFIG.TACKLE;
  if (p.tackleCd > 0 || p.stunned > 0) return false;
  const b = state.ball;
  p.tackleCd = T.COOLDOWN;
  p.vx += p.fx * T.LUNGE;
  p.vy += p.fy * T.LUNGE;
  pushEvent('tackle', { id: p.id });
  const d = hypot2(b.x - p.x, b.y - p.y);
  if (d > T.RANGE || b.z > 1.2 || b.inNet) {
    p.stunned = T.RECOVER_TIME * 0.6;
    return false;
  }
  if (b.ownerId < 0) {
    // Balón suelto: lo toca hacia adelante.
    kickBall(p, p.fx * 7, p.fy * 7, 0.6, 0);
    return true;
  }
  const o = state.players[b.ownerId];
  if (o.team === p.team) return false;
  if (o.isGK && o.holdTimer > 0) {
    p.stunned = T.RECOVER_TIME;
    return false;
  }
  const tbx = (b.x - p.x) / Math.max(d, 0.01);
  const tby = (b.y - p.y) / Math.max(d, 0.01);
  let chance = T.SUCCESS + 0.15 * (p.fx * tbx + p.fy * tby) - 0.2 * (d / T.RANGE - 0.5);
  if (o.wantSprint) chance += 0.05;
  if (Math.random() < chance) {
    const ox = b.x - o.x;
    const oy = b.y - o.y;
    const ol = Math.max(0.01, hypot2(ox, oy));
    let kx = p.fx * 0.55 + (ox / ol) * 0.45;
    let ky = p.fy * 0.55 + (oy / ol) * 0.45;
    const kl = Math.max(0.01, hypot2(kx, ky));
    kx /= kl;
    ky /= kl;
    b.ownerId = -1;
    b.vx = kx * 6;
    b.vy = ky * 6;
    b.vz = 0.8;
    b.spin = 0;
    b.lastTouchId = p.id;
    b.lastKickerTeam = p.team;
    b.kickId += 1;
    o.kickCd = 0.45;
    o.stunned = T.VICTIM_STUN;
    p.kickCd = 0.1;
    pushEvent('steal', { id: p.id, from: o.id });
    return true;
  }
  p.stunned = T.RECOVER_TIME;
  pushEvent('tackleFail', { id: p.id });
  return false;
}

/* ------------------------------------------------------------------ */
/* Jugadores                                                            */
/* ------------------------------------------------------------------ */

function updatePlayers(dt) {
  const ball = state.ball;
  for (const p of state.players) {
    p.kickCd = Math.max(0, p.kickCd - dt);
    p.tackleCd = Math.max(0, p.tackleCd - dt);
    p.stunned = Math.max(0, p.stunned - dt);
    p.celebrate = Math.max(0, p.celebrate - dt);

    // Estirada del portero: movimiento balístico en el plano, sin control.
    if (p.diving > 0) {
      p.diving = Math.max(0, p.diving - dt);
      const k = 0.35 + 0.65 * (p.diving / CONFIG.GK.DIVE_TIME);
      p.vx = p.diveDirX * CONFIG.GK.DIVE_SPEED * k;
      p.vy = p.diveDirY * CONFIG.GK.DIVE_SPEED * k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.diving === 0) p.stunned = 0.35; // se levanta del suelo
      continue;
    }

    const hasBall = ball.ownerId === p.id;
    const teamFactor =
      p.team === state.humanTeam ? CONFIG.AI.MATE_SPEED_FACTOR : CONFIG.AI.RIVAL_SPEED_FACTOR;
    const desLen = hypot2(p.desVx, p.desVy);
    const sprinting = p.wantSprint && p.stamina > P.STAMINA_MIN_SPRINT && desLen > 0.5 && !p.isGK;
    let maxSpeed = p.isGK ? P.GK_SPEED : sprinting ? P.SPRINT : P.SPEED;
    maxSpeed *= teamFactor;
    if (p.id === state.activeId && p.team === state.humanTeam) maxSpeed /= teamFactor; // el humano no se penaliza
    if (hasBall) maxSpeed *= P.WITH_BALL_FACTOR;
    if (p.stunned > 0) maxSpeed *= 0.25;

    // Stamina: se gasta al esprintar y se recupera al trotar/caminar.
    if (sprinting) p.stamina = Math.max(0, p.stamina - P.STAMINA_DRAIN * dt);
    else p.stamina = Math.min(1, p.stamina + P.STAMINA_REGEN * dt * (desLen < 2 ? 1.6 : 1));

    let dvx = p.desVx;
    let dvy = p.desVy;
    if (desLen > maxSpeed) {
      dvx *= maxSpeed / desLen;
      dvy *= maxSpeed / desLen;
    }
    // Aceleración limitada hacia la velocidad deseada.
    let ax = dvx - p.vx;
    let ay = dvy - p.vy;
    const al = hypot2(ax, ay);
    const maxDelta = P.ACCEL * dt * (p.stunned > 0 ? 0.3 : 1);
    if (al > maxDelta) {
      ax *= maxDelta / al;
      ay *= maxDelta / al;
    }
    p.vx += ax;
    p.vy += ay;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Orientación: sigue a la intención de movimiento (o a la velocidad).
    let tfx = 0;
    let tfy = 0;
    if (desLen > 0.3) {
      tfx = dvx / Math.max(desLen, 0.001);
      tfy = dvy / Math.max(desLen, 0.001);
    } else {
      const sp = hypot2(p.vx, p.vy);
      if (sp > 0.4) {
        tfx = p.vx / sp;
        tfy = p.vy / sp;
      }
    }
    if (tfx !== 0 || tfy !== 0) {
      const k = Math.min(1, P.TURN_RATE * dt * (hasBall ? 0.85 : 1));
      p.fx += (tfx - p.fx) * k;
      p.fy += (tfy - p.fy) * k;
      const fl = hypot2(p.fx, p.fy);
      if (fl > 1e-4) {
        p.fx /= fl;
        p.fy /= fl;
      } else {
        p.fx = tfx;
        p.fy = tfy;
      }
    }
  }

  resolvePlayerCollisions();
  for (const p of state.players) constrainPlayer(p);
}

/** Separa a los jugadores que se solapan (colisión circular). */
function resolvePlayerCollisions() {
  const list = state.players;
  const minD = P.R * 2;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const c = list[j];
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 0.001;
      const nx = d2 > 0 ? dx / d : 1;
      const ny = d2 > 0 ? dy / d : 0;
      const push = (minD - d) / 2;
      a.x -= nx * push;
      a.y -= ny * push;
      c.x += nx * push;
      c.y += ny * push;
      // Amortigua la velocidad relativa sobre la normal (choque inelástico).
      const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
      if (rv < 0) {
        a.vx += nx * rv * 0.5;
        a.vy += ny * rv * 0.5;
        c.vx -= nx * rv * 0.5;
        c.vy -= ny * rv * 0.5;
      }
    }
  }
}

/** Mantiene al jugador dentro de las vallas y fuera de la estructura de los arcos. */
function constrainPlayer(p) {
  const limX = F.HALF_L + F.END_BOARD - P.R;
  const limY = F.HALF_W + F.SIDE_BOARD - P.R;
  p.x = clamp(p.x, -limX, limX);
  p.y = clamp(p.y, -limY, limY);
  for (const s of [-1, 1]) {
    const u = s * p.x;
    if (u > F.HALF_L - P.R && u < F.HALF_L + G.DEPTH + P.R && Math.abs(p.y) < G.HALF_W + P.R) {
      const penFront = u - (F.HALF_L - P.R);
      const penBack = F.HALF_L + G.DEPTH + P.R - u;
      const penSide = G.HALF_W + P.R - Math.abs(p.y);
      const m = Math.min(penFront, penBack, penSide);
      if (m === penFront) p.x = s * (F.HALF_L - P.R);
      else if (m === penBack) p.x = s * (F.HALF_L + G.DEPTH + P.R);
      else p.y = Math.sign(p.y || 1) * (G.HALF_W + P.R);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Balón                                                                */
/* ------------------------------------------------------------------ */

/** Balón controlado: va ligeramente por delante con pequeños toques. */
function carryBall(dt) {
  const b = state.ball;
  const p = state.players[b.ownerId];
  b.prevX = b.x;
  b.prevY = b.y;
  b.prevZ = b.z;
  if (p.isGK && p.holdTimer > 0) {
    // Portero con el balón en las manos.
    const nx = p.x + p.fx * 0.35;
    const ny = p.y + p.fy * 0.35;
    b.vx = (nx - b.x) / Math.max(dt, 1e-4);
    b.vy = (ny - b.y) / Math.max(dt, 1e-4);
    b.x = nx;
    b.y = ny;
    b.z = 1.05;
    b.vz = 0;
    return;
  }
  const speed = hypot2(p.vx, p.vy);
  b.touchPhase += dt * (3 + speed * 1.15);
  const touch = P.DRIBBLE_TOUCH * Math.max(0, Math.sin(b.touchPhase)) * Math.min(1, speed / 5);
  const dist = P.DRIBBLE_DIST + touch + speed * 0.02;
  const tx = p.x + p.fx * dist;
  const ty = p.y + p.fy * dist;
  const k = 1 - Math.exp(-18 * dt);
  const nx = b.x + (tx - b.x) * k;
  const ny = b.y + (ty - b.y) * k;
  b.vx = (nx - b.x) / Math.max(dt, 1e-4);
  b.vy = (ny - b.y) / Math.max(dt, 1e-4);
  b.vz = 0;
  b.x = nx;
  b.y = ny;
  b.z = B.R;
  b.spin = 0;
  collideBoards(b);
  detectGoal(b);
  if (b.inNet) b.ownerId = -1;
}

/** Integra el balón libre con sub-pasos para evitar atravesar postes. */
function integrateBall(dt) {
  const b = state.ball;
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const steps = clamp(Math.ceil((speed * dt) / B.SUBSTEP_DIST), 1, 16);
  const h = dt / steps;
  for (let s = 0; s < steps; s++) {
    b.prevX = b.x;
    b.prevY = b.y;
    b.prevZ = b.z;
    const airborne = b.z > B.R + 0.001 || b.vz > 0.01;
    const hs = hypot2(b.vx, b.vy);
    if (airborne) {
      b.vz -= B.GRAVITY * h;
      const k = 1 - B.AIR_DRAG * h;
      b.vx *= k;
      b.vy *= k;
      b.vz *= k;
      if (hs > 0.5) {
        // Efecto (fuerza perpendicular a la velocidad horizontal).
        const a = (b.spin * B.SPIN_FORCE * h) / hs;
        const ovx = b.vx;
        b.vx += -b.vy * a;
        b.vy += ovx * a;
      }
    } else if (hs > 0) {
      const ns = Math.max(0, hs - (B.GROUND_DECEL + B.GROUND_DRAG * hs) * h);
      b.vx *= ns / hs;
      b.vy *= ns / hs;
      if (ns > 0.5) {
        const a = (b.spin * B.SPIN_FORCE * 0.25 * h) / ns;
        const ovx = b.vx;
        b.vx += -b.vy * a;
        b.vy += ovx * a;
      }
    }
    b.spin *= Math.exp(-B.SPIN_DECAY * h);

    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;

    // Bote contra el césped.
    if (b.z < B.R) {
      b.z = B.R;
      if (b.vz < -1.2) {
        if (b.vz < -4) pushEvent('bounce', { strength: Math.min(1, -b.vz / 12) });
        b.vz = -b.vz * B.BOUNCE;
        b.vx *= B.BOUNCE_FRICTION;
        b.vy *= B.BOUNCE_FRICTION;
      } else {
        b.vz = 0;
      }
    }

    if (b.inNet) {
      constrainInNet(b);
    } else {
      collidePosts(b);
      detectGoal(b);
      if (b.inNet) constrainInNet(b);
      else collideGoalFrame(b);
      collideBoards(b);
    }
  }
}

/** Rebote contra los postes (cilindros verticales) y el travesaño (cilindro horizontal). */
function collidePosts(b) {
  const minD = B.R + G.POST_R;
  const e = B.POST_RESTITUTION;
  for (const s of [-1, 1]) {
    const px = s * F.HALF_L;
    if (b.z < G.HEIGHT + B.R) {
      for (const py of [-G.HALF_W, G.HALF_W]) {
        const dx = b.x - px;
        const dy = b.y - py;
        const d = hypot2(dx, dy);
        if (d < minD && d > 1e-6 && b.z < G.HEIGHT) {
          const nx = dx / d;
          const ny = dy / d;
          b.x = px + nx * minD;
          b.y = py + ny * minD;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= (1 + e) * vn * nx;
            b.vy -= (1 + e) * vn * ny;
            if (vn < -3) pushEvent('post', { strength: Math.min(1, -vn / 20) });
          }
        }
      }
    }
    // Travesaño
    if (Math.abs(b.y) < G.HALF_W) {
      const dx = b.x - px;
      const dz = b.z - G.HEIGHT;
      const d = hypot2(dx, dz);
      if (d < minD && d > 1e-6) {
        const nx = dx / d;
        const nz = dz / d;
        b.x = px + nx * minD;
        b.z = G.HEIGHT + nz * minD;
        const vn = b.vx * nx + b.vz * nz;
        if (vn < 0) {
          b.vx -= (1 + e) * vn * nx;
          b.vz -= (1 + e) * vn * nz;
          if (vn < -3) pushEvent('post', { strength: Math.min(1, -vn / 20) });
        }
      }
    }
  }
}

/**
 * Detección de gol: usa el segmento anterior -> actual del centro del balón.
 * Es gol sólo si el balón cruza COMPLETAMENTE la línea (centro más allá de
 * línea + radio) entre los postes y por debajo del travesaño.
 */
function detectGoal(b) {
  if (b.inNet) return;
  const line = F.HALF_L + B.R;
  for (const s of [-1, 1]) {
    const prevU = s * b.prevX;
    const u = s * b.x;
    if (prevU <= line && u > line) {
      const t = (line - prevU) / Math.max(u - prevU, 1e-6);
      const cy = b.prevY + (b.y - b.prevY) * t;
      const cz = b.prevZ + (b.z - b.prevZ) * t;
      if (Math.abs(cy) < G.HALF_W && cz < G.HEIGHT) {
        b.inNet = s;
        b.ownerId = -1;
        registerGoal(s === 1 ? 0 : 1);
      }
    }
  }
}

/** Con el balón dentro del arco: la red lo frena y lo retiene. */
function constrainInNet(b) {
  const s = b.inNet;
  const e = B.NET_RESTITUTION;
  const u = s * b.x;
  const uMin = F.HALF_L + B.R;
  const uMax = F.HALF_L + G.DEPTH - B.R;
  if (u > uMax) {
    b.x = s * uMax;
    if (s * b.vx > 0) b.vx = -b.vx * e;
    b.vy *= 0.7;
  } else if (u < uMin) {
    b.x = s * uMin;
    if (s * b.vx < 0) b.vx = -b.vx * e;
  }
  const yMax = G.HALF_W - B.R;
  if (Math.abs(b.y) > yMax) {
    b.y = Math.sign(b.y) * yMax;
    b.vy = -b.vy * e;
  }
  const zMax = G.HEIGHT - B.R;
  if (b.z > zMax) {
    b.z = zMax;
    if (b.vz > 0) b.vz = -b.vz * e;
  }
}

/**
 * Colisión del balón con el exterior del arco (redes laterales, red de
 * fondo y techo) cuando NO entra por la boca del arco.
 */
function collideGoalFrame(b) {
  const e = B.NET_RESTITUTION * 2;
  for (const s of [-1, 1]) {
    const u = s * b.x;
    const inside =
      u > F.HALF_L &&
      u < F.HALF_L + G.DEPTH + B.R &&
      Math.abs(b.y) < G.HALF_W + B.R &&
      b.z < G.HEIGHT + B.R;
    if (!inside) continue;
    // Si venía por la boca del arco, no es colisión exterior.
    const prevInMouth = Math.abs(b.prevY) < G.HALF_W && b.prevZ < G.HEIGHT && s * b.prevX <= F.HALF_L + B.R;
    if (prevInMouth) continue;
    const penSide = G.HALF_W + B.R - Math.abs(b.y);
    const penBack = F.HALF_L + G.DEPTH + B.R - u;
    const penTop = G.HEIGHT + B.R - b.z;
    const m = Math.min(penSide, penBack, penTop);
    if (m === penSide) {
      const sy = Math.sign(b.y || 1);
      b.y = sy * (G.HALF_W + B.R);
      if (b.vy * sy < 0) b.vy = -b.vy * e;
    } else if (m === penBack) {
      b.x = s * (F.HALF_L + G.DEPTH + B.R);
      if (s * b.vx < 0) b.vx = -b.vx * e;
    } else {
      b.z = G.HEIGHT + B.R;
      if (b.vz < 0) b.vz = -b.vz * e;
    }
  }
}

/** Vallas perimetrales (estilo arcade: el balón rebota y el juego no se corta). */
function collideBoards(b) {
  const e = B.BOARD_RESTITUTION;
  const limY = F.HALF_W + F.SIDE_BOARD - B.R;
  if (Math.abs(b.y) > limY) {
    const sy = Math.sign(b.y);
    b.y = sy * limY;
    if (b.vy * sy > 0) {
      if (Math.abs(b.vy) > 4) pushEvent('board', { strength: Math.min(1, Math.abs(b.vy) / 20) });
      b.vy = -b.vy * e;
    }
  }
  const limX = F.HALF_L + F.END_BOARD - B.R;
  if (Math.abs(b.x) > limX) {
    const sx = Math.sign(b.x);
    b.x = sx * limX;
    if (b.vx * sx > 0) {
      if (Math.abs(b.vx) > 4) pushEvent('board', { strength: Math.min(1, Math.abs(b.vx) / 20) });
      b.vx = -b.vx * e;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Posesión                                                             */
/* ------------------------------------------------------------------ */

/** Decide quién controla un balón suelto (o si el portero lo ataja/despeja). */
function checkPossession() {
  const b = state.ball;
  if (b.ownerId >= 0 || b.inNet) return;
  let best = null;
  let bestD = Infinity;
  let bestHands = false;
  for (const p of state.players) {
    if (p.kickCd > 0) continue;
    if (p.stunned > 0 && p.diving === 0) continue;
    const hands = p.isGK && inOwnBox(p);
    const reach = hands ? (p.diving > 0 ? CONFIG.GK.DIVE_REACH : CONFIG.GK.REACH) : P.CONTROL_RADIUS;
    const maxZ = hands ? 2.55 : P.CONTROL_MAX_Z;
    const d = hypot2(b.x - p.x, b.y - p.y);
    if (d < reach && b.z < maxZ && d < bestD) {
      if (hands && p.lastSaveKick === b.kickId) continue; // ya intentó este balón
      best = p;
      bestD = d;
      bestHands = hands;
    }
  }
  if (!best) return;
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);

  if (bestHands) {
    best.lastSaveKick = b.kickId;
    const fromRival = b.lastKickerTeam !== best.team;
    let chance = fromRival ? clamp(1.4 - (speed - 12) / 20, 0.3, 0.97) : 1;
    if (best.diving > 0) chance -= (bestD / CONFIG.GK.DIVE_REACH) * 0.2;
    if (Math.random() >= chance) return; // se le escapa
    if (speed < 21 || Math.random() < 0.45) {
      // Atrapa el balón.
      b.ownerId = best.id;
      b.lastTouchId = best.id;
      b.vx = b.vy = b.vz = b.spin = 0;
      best.holdTimer = CONFIG.GK.HOLD_TIME;
      best.diving = 0;
      pushEvent('save', { id: best.id, kind: 'catch' });
    } else {
      // Despeja con los puños: el balón sale hacia afuera.
      const dir = attackDir(best.team);
      const side = Math.sign(b.y - best.y || Math.random() - 0.5);
      b.vx = dir * (4 + Math.random() * 5);
      b.vy = side * (5 + Math.random() * 5);
      b.vz = 3 + Math.random() * 3;
      b.spin = 0;
      b.lastTouchId = best.id;
      b.lastKickerTeam = best.team;
      b.kickId += 1;
      best.kickCd = 0.4;
      pushEvent('save', { id: best.id, kind: 'parry' });
    }
    return;
  }

  if (speed > P.CONTROL_MAX_SPEED) {
    // Demasiado fuerte para controlar: rebota en el cuerpo.
    const nx = (b.x - best.x) / Math.max(bestD, 0.01);
    const ny = (b.y - best.y) / Math.max(bestD, 0.01);
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= 1.6 * vn * nx;
      b.vy -= 1.6 * vn * ny;
    }
    b.vx *= 0.5;
    b.vy *= 0.5;
    b.vz = Math.abs(b.vz) * 0.5 + 1;
    b.lastTouchId = best.id;
    best.kickCd = 0.25;
    pushEvent('deflect', { id: best.id });
    return;
  }

  b.ownerId = best.id;
  b.lastTouchId = best.id;
  b.vz = 0;
  b.z = B.R;
  b.spin = 0;
  b.touchPhase = 0;
  pushEvent('control', { id: best.id });
}

/* ------------------------------------------------------------------ */
/* Paso principal                                                       */
/* ------------------------------------------------------------------ */

/** Avanza toda la física un paso de `dt` segundos. */
export function stepPhysics(dt) {
  updatePlayers(dt);
  const b = state.ball;
  if (b.ownerId >= 0) carryBall(dt);
  else integrateBall(dt);
  if (state.phase === PHASE.PLAYING) checkPossession();
  if (state.lastPassLine) {
    state.lastPassLine.life -= dt;
    if (state.lastPassLine.life <= 0) state.lastPassLine = null;
  }
}
