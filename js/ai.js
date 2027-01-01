/**
 * ai.js
 * Máquina de estados finitos por jugador (sin librerías externas) y
 * traducción del input humano a acciones.
 *
 * Estados de campo: OWNER, CHASE, PRESS, COVER_LANE, FORMATION, SUPPORT,
 * RUN_INTO_SPACE, CELEBRATE, IDLE.
 * Estados de portero: GK_GUARD, GK_RUSH, GK_DIVE, GK_HOLD.
 */
import { CONFIG } from './config.js';
import { state, attackDir, PHASE, pushEvent } from './state.js';
import {
  clamp,
  hypot2,
  passTo,
  shoot,
  tryTackle,
  clearBall,
  kickBall,
  predictBall,
} from './physics.js';

const F = CONFIG.FIELD;
const G = CONFIG.GOAL;
const PL = CONFIG.PLAYER;

/* ------------------------------------------------------------------ */
/* Utilidades de IA                                                     */
/* ------------------------------------------------------------------ */

/** Escribe la velocidad deseada para ir hacia (tx, ty) con llegada suave. */
function moveTo(p, tx, ty, sprint = false, arrive = 1.4) {
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = hypot2(dx, dy);
  p.targetX = tx;
  p.targetY = ty;
  if (d < 0.12) {
    p.desVx = 0;
    p.desVy = 0;
    p.wantSprint = false;
    return;
  }
  const maxS = sprint ? PL.SPRINT : PL.SPEED;
  const s = d < arrive ? maxS * (d / arrive) : maxS;
  p.desVx = (dx / d) * s;
  p.desVy = (dy / d) * s;
  p.wantSprint = sprint && d > 3 && p.stamina > 0.25;
}

/** Distancia mínima de un rival a la línea de pase A->B (claridad de la línea). */
function laneClearance(ax, ay, bx, by, team) {
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy || 1;
  let minD = Infinity;
  for (const o of state.players) {
    if (o.team === team) continue;
    const t = ((o.x - ax) * dx + (o.y - ay) * dy) / L2;
    if (t < 0.03 || t > 1.08) continue;
    const tc = clamp(t, 0, 1);
    const d = hypot2(o.x - (ax + dx * tc), o.y - (ay + dy * tc));
    if (d < minD) minD = d;
  }
  return minD;
}

/** Rival más cercano a un punto. */
function nearestOpponent(x, y, team) {
  let best = null;
  let bd = Infinity;
  for (const o of state.players) {
    if (o.team === team) continue;
    const d = hypot2(o.x - x, o.y - y);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return { player: best, dist: bd };
}

/**
 * Elige el mejor receptor de pase.
 * Combina orientación (hacia dónde mira / apunta el pasador), claridad de la
 * línea, desmarque del receptor, progreso hacia el arco rival y distancia.
 * @param human si es true, la orientación pesa más (pase "inteligente" dirigido)
 */
export function chooseBestPass(p, fx, fy, human = false) {
  const dir = attackDir(p.team);
  let best = null;
  let bestScore = -Infinity;
  let bestClear = 0;
  const fl = hypot2(fx, fy);
  for (const m of state.players) {
    if (m.team !== p.team || m.id === p.id) continue;
    const dx = m.x - p.x;
    const dy = m.y - p.y;
    const d = hypot2(dx, dy);
    if (d < 2.2 || d > 40) continue;
    const align = fl > 0.01 ? (dx * fx + dy * fy) / (d * fl) : 0;
    const clearRaw = laneClearance(p.x, p.y, m.x, m.y, p.team);
    const clear = clamp((clearRaw - 0.7) / 2.5, 0, 1);
    const open = clamp((nearestOpponent(m.x, m.y, p.team).dist - 1) / 5, 0, 1);
    const progress = clamp(((m.x - p.x) * dir) / 20, -1, 1);
    const distPref = 1 - Math.abs(d - 12) / 26;
    let score =
      align * (human ? 2.6 : 0.6) + clear * 1.4 + open * 0.8 + progress * (human ? 0.4 : 0.9) + distPref * 0.4;
    if (m.isGK) score -= human ? 1.5 : 1.0;
    if (score > bestScore) {
      bestScore = score;
      best = m;
      bestClear = clearRaw;
    }
  }
  return best ? { player: best, score: bestScore, clearance: bestClear } : null;
}

/**
 * Punto de intercepción: el primer instante en que el jugador puede llegar
 * a la posición futura del balón.
 */
function interceptPoint(p) {
  const speed = PL.SPRINT * 0.9;
  for (let t = 0; t <= 2.0; t += 0.1) {
    const pb = predictBall(t);
    if (hypot2(pb.x - p.x, pb.y - p.y) <= speed * t + 0.6) return pb;
  }
  return predictBall(2.0);
}

/** Posición de formación desplazada según el balón. */
function formationSlot(p, attacking) {
  const slot = CONFIG.FORMATION[p.index];
  const dir = attackDir(p.team);
  const b = state.ball;
  const ballAx = clamp((b.x * dir) / F.HALF_L, -1, 1);
  let ax = slot.ax + ballAx * 0.45 + (attacking ? 0.22 : -0.06);
  if (!attacking && slot.role !== 'FWD') ax = Math.min(ax, ballAx - 0.08); // quedarse del lado del propio arco
  ax = clamp(ax, -0.86, 0.82);
  const ay = clamp(slot.ay * (attacking ? 0.85 : 0.6) + (b.y / F.HALF_W) * 0.35, -0.9, 0.9);
  return { x: ax * F.HALF_L * dir, y: ay * F.HALF_W };
}

/** Repulsión suave entre compañeros para que no se amontonen. */
function applySeparation(p) {
  let rx = 0;
  let ry = 0;
  for (const m of state.players) {
    if (m.team !== p.team || m.id === p.id) continue;
    const dx = p.x - m.x;
    const dy = p.y - m.y;
    const d = hypot2(dx, dy);
    if (d < 3 && d > 0.01) {
      const k = (3 - d) / 3;
      rx += (dx / d) * k;
      ry += (dy / d) * k;
    }
  }
  p.desVx += rx * 3;
  p.desVy += ry * 3;
}

/* ------------------------------------------------------------------ */
/* Comportamientos                                                      */
/* ------------------------------------------------------------------ */

/** Lado del arco más lejano al portero rival (con algo de azar). */
function farPostAim(p) {
  const rivalGK = state.players.find((q) => q.team !== p.team && q.isGK);
  const side = rivalGK.y > 0.3 ? -1 : rivalGK.y < -0.3 ? 1 : Math.random() < 0.5 ? -1 : 1;
  return side * G.HALF_W * (0.45 + Math.random() * 0.5);
}

/** Dueño del balón controlado por la IA: conducir, pasar o tirar. */
function behaveOwner(p, dt) {
  const dir = attackDir(p.team);
  const gx = dir * F.HALF_L;
  const distGoal = hypot2(gx - p.x, -p.y);
  const pressure = nearestOpponent(p.x, p.y, p.team);

  // Conducción: hacia el arco, esquivando al rival que tiene delante.
  let tx = gx;
  let ty = p.y * 0.55;
  const o = pressure.player;
  if (o && pressure.dist < 4.5) {
    const ahead = (o.x - p.x) * dir > -0.5;
    if (ahead) {
      const side = Math.sign(p.y - o.y || (Math.random() - 0.5));
      ty = p.y + side * 6;
    }
  }
  ty = clamp(ty, -F.HALF_W + 2, F.HALF_W - 2);
  const spaceAhead = pressure.dist > 5 || (o && (o.x - p.x) * dir < 0);
  moveTo(p, tx, ty, spaceAhead && p.stamina > 0.35, 0.5);
  p.aiState = 'OWNER';

  p.decideTimer -= dt;
  if (p.decideTimer > 0) return;
  p.decideTimer = CONFIG.AI.DECIDE_INTERVAL * (0.8 + Math.random() * 0.6);

  // ¿Tiro?
  if (distGoal < CONFIG.AI.SHOOT_RANGE && Math.abs(p.y) < 12 && (p.x - gx) * -dir > 1.5) {
    const chance = distGoal < 10 ? 0.8 : 0.4;
    if (Math.random() < chance) {
      const power = clamp(0.5 + distGoal / 35, 0.5, 0.95);
      shoot(p, power, 0, farPostAim(p));
      return;
    }
  }
  // ¿Pase?
  const best = chooseBestPass(p, dir, 0, false);
  if (!best) return;
  const d = hypot2(best.player.x - p.x, best.player.y - p.y);
  const lofted = best.clearance < 1.4 && d > 12;
  if (pressure.dist < CONFIG.AI.PRESS_TRIGGER && best.score > 0.3) {
    passTo(p, best.player, lofted);
  } else if (best.score > 1.9 && Math.random() < 0.2) {
    passTo(p, best.player, lofted);
  }
}

/** Presión al dueño del balón con intento de robo respetando el cooldown. */
function behavePress(p, dt) {
  const b = state.ball;
  const owner = b.ownerId >= 0 ? state.players[b.ownerId] : null;
  const tx = owner ? owner.x + owner.vx * 0.25 : b.x;
  const ty = owner ? owner.y + owner.vy * 0.25 : b.y;
  const d = hypot2(b.x - p.x, b.y - p.y);
  moveTo(p, tx, ty, d > 4, 0.3);
  p.aiState = 'PRESS';
  p.decideTimer -= dt;
  if (p.decideTimer <= 0) {
    p.decideTimer = CONFIG.AI.DECIDE_INTERVAL;
    if (owner && d < CONFIG.TACKLE.RANGE * 0.85 && p.tackleCd === 0 && Math.random() < CONFIG.AI.TACKLE_CHANCE) {
      tryTackle(p);
    }
  }
}

/** Persigue un balón suelto hasta el punto de intercepción. */
function behaveChase(p) {
  const ip = interceptPoint(p);
  const d = hypot2(ip.x - p.x, ip.y - p.y);
  moveTo(p, ip.x, ip.y, d > 3, 0.2);
  p.aiState = 'CHASE';
}

/** Tapa la línea de pase entre el dueño del balón y el atacante más peligroso. */
function behaveCoverLane(p, owner) {
  const dir = attackDir(p.team);
  const ownGoalX = -dir * F.HALF_L;
  let danger = null;
  let bd = Infinity;
  for (const o of state.players) {
    if (o.team === p.team || o.isGK || o.id === owner.id) continue;
    const d = hypot2(o.x - ownGoalX, o.y);
    if (d < bd) {
      bd = d;
      danger = o;
    }
  }
  if (!danger) {
    const s = formationSlot(p, false);
    moveTo(p, s.x, s.y);
    p.aiState = 'FORMATION';
    return;
  }
  const tx = owner.x + (danger.x - owner.x) * 0.45;
  const ty = owner.y + (danger.y - owner.y) * 0.45;
  moveTo(p, tx, ty, hypot2(tx - p.x, ty - p.y) > 6);
  p.aiState = 'COVER_LANE';
}

/** Apoyo en ataque: abrirse y ofrecer línea de pase. */
function behaveSupport(p, owner) {
  const s = formationSlot(p, true);
  let tx = s.x;
  let ty = s.y;
  if (owner) {
    const dx = tx - owner.x;
    const dy = ty - owner.y;
    const d = hypot2(dx, dy);
    const sp = CONFIG.AI.SPACING;
    if (d < sp) {
      const nx = d > 0.01 ? dx / d : 0;
      const ny = d > 0.01 ? dy / d : 1;
      tx = owner.x + nx * sp;
      ty = owner.y + ny * sp;
    }
  }
  tx = clamp(tx, -F.HALF_L + 2, F.HALF_L - 2);
  ty = clamp(ty, -F.HALF_W + 1.5, F.HALF_W - 1.5);
  moveTo(p, tx, ty, hypot2(tx - p.x, ty - p.y) > 8);
  applySeparation(p);
  p.aiState = 'SUPPORT';
}

/** Desmarque de ruptura: picar al espacio a la espalda de la defensa. */
function behaveRun(p, owner) {
  const dir = attackDir(p.team);
  const ref = owner || state.ball;
  const tx = dir * Math.min(ref.x * dir + 9, F.HALF_L - 5);
  let ty;
  if (Math.abs(ref.y) < 4) ty = Math.sign(p.y || 1) * 6;
  else ty = -Math.sign(ref.y) * 5;
  moveTo(p, tx, ty, hypot2(tx - p.x, ty - p.y) > 5);
  applySeparation(p);
  p.aiState = 'RUN_INTO_SPACE';
}

/** Mantener la estructura defensiva. */
function behaveFormation(p, attacking) {
  const s = formationSlot(p, attacking);
  moveTo(p, s.x, s.y, hypot2(s.x - p.x, s.y - p.y) > 10);
  applySeparation(p);
  p.aiState = 'FORMATION';
}

/* ------------------------------------------------------------------ */
/* Portero                                                              */
/* ------------------------------------------------------------------ */

function updateGK(p, dt) {
  const GK = CONFIG.GK;
  const dir = attackDir(p.team);
  const gx = -dir * F.HALF_L;
  const b = state.ball;

  // Con el balón: lo retiene un instante y despeja rápido.
  if (b.ownerId === p.id) {
    p.desVx = p.desVy = 0;
    p.wantSprint = false;
    p.fx = dir;
    p.fy = 0;
    p.aiState = 'GK_HOLD';
    if (p.holdTimer > 0) {
      p.holdTimer -= dt;
      if (p.holdTimer > 0) return;
    }
    const best = chooseBestPass(p, dir, 0, false);
    if (best && best.score > 1.1 && best.clearance > 2) {
      const d = hypot2(best.player.x - p.x, best.player.y - p.y);
      passTo(p, best.player, d > 15);
    } else {
      clearBall(p, dir * (4 + Math.random() * 10), (Math.random() - 0.5) * 24);
    }
    return;
  }

  if (p.diving > 0) {
    p.aiState = 'GK_DIVE';
    return;
  }
  if (p.stunned > 0) {
    p.desVx = p.desVy = 0;
    return;
  }

  // Amenaza: balón suelto que viaja hacia el propio arco.
  if (b.ownerId < 0 && !b.inNet && b.vx * -dir > 3) {
    const distLine = Math.abs(gx - b.x);
    const t = distLine / Math.abs(b.vx);
    if (t < GK.REACT_TIME) {
      const yAt = b.y + b.vy * t;
      if (Math.abs(yAt) < G.HALF_W + 0.6) {
        const dy = yAt - p.y;
        if (Math.abs(dy) > 0.9) {
          const dx = dir * 0.25;
          const l = hypot2(dx, dy);
          p.diving = GK.DIVE_TIME;
          p.diveDirX = dx / l;
          p.diveDirY = dy / l;
          p.aiState = 'GK_DIVE';
          pushEvent('dive', { id: p.id });
          return;
        }
        moveTo(p, gx + dir * 0.6, clamp(yAt, -G.HALF_W, G.HALF_W), true, 0.3);
        p.aiState = 'GK_GUARD';
        return;
      }
    }
  }

  // Achicar: el balón entra en la zona peligrosa.
  const bd = hypot2(b.x - gx, b.y);
  const owner = b.ownerId >= 0 ? state.players[b.ownerId] : null;
  const rivalOwns = owner && owner.team !== p.team;
  if (bd < GK.RUSH_DIST && (rivalOwns || (!owner && b.z < 1.5))) {
    const tgt = owner ? { x: owner.x, y: owner.y } : interceptPoint(p);
    const tx = clamp(tgt.x, Math.min(gx, gx + dir * F.BOX_DEPTH), Math.max(gx, gx + dir * F.BOX_DEPTH));
    const ty = clamp(tgt.y, -F.BOX_HALF_W, F.BOX_HALF_W);
    moveTo(p, tx, ty, true, 0.2);
    p.aiState = 'GK_RUSH';
    return;
  }

  // Cubrir el ángulo: sobre la línea balón-centro del arco.
  const vx = b.x - gx;
  const vy = b.y;
  const depth = GK.LINE_OFFSET + clamp(bd * 0.04, 0, 1.2);
  const t = depth / Math.max(Math.abs(vx), 0.5);
  const tx = gx + dir * depth;
  const ty = clamp(vy * t, -(G.HALF_W - 0.4), G.HALF_W - 0.4);
  moveTo(p, tx, ty, false, 0.8);
  p.aiState = 'GK_GUARD';
}

/* ------------------------------------------------------------------ */
/* Bucle de IA                                                          */
/* ------------------------------------------------------------------ */

/** Actualiza la IA de todos los jugadores que no controla el humano. */
export function updateAI(dt) {
  const phase = state.phase;
  const b = state.ball;
  const humanId = state.autopilot ? -1 : state.activeId;

  if (phase === PHASE.KICKOFF || phase === PHASE.FULLTIME) {
    for (const p of state.players) {
      if (p.id === humanId && phase === PHASE.KICKOFF) continue;
      p.desVx = p.desVy = 0;
      p.wantSprint = false;
      p.aiState = p.isGK ? 'GK_GUARD' : 'IDLE';
    }
    return;
  }

  if (phase === PHASE.GOAL) {
    for (const p of state.players) {
      const dir = attackDir(p.team);
      if (p.celebrate > 0 && !p.isGK) {
        // Celebración: carrera hacia el banderín más cercano.
        moveTo(p, dir * (F.HALF_L - 3), Math.sign(p.y || 1) * (F.HALF_W - 3), false, 2);
        p.aiState = 'CELEBRATE';
      } else if (p.isGK) {
        moveTo(p, -dir * (F.HALF_L - 1), 0, false);
        p.aiState = 'GK_GUARD';
      } else {
        const s = formationSlot(p, false);
        moveTo(p, s.x * 0.6, s.y, false);
        p.desVx *= 0.5;
        p.desVy *= 0.5;
        p.aiState = 'IDLE';
      }
    }
    return;
  }

  if (phase !== PHASE.PLAYING) return;

  const owner = b.ownerId >= 0 ? state.players[b.ownerId] : null;
  const possTeam = owner ? owner.team : -1;
  const pb = predictBall(0.3);

  for (let team = 0; team < 2; team++) {
    const outfield = state.players.filter((p) => p.team === team && !p.isGK);
    const attacking = possTeam === team || (possTeam === -1 && b.lastKickerTeam === team);
    const byDist = outfield
      .slice()
      .sort((a, c) => hypot2(a.x - pb.x, a.y - pb.y) - hypot2(c.x - pb.x, c.y - pb.y));
    const aiSorted = byDist.filter((p) => p.id !== humanId);
    const humanNearest = byDist.length > 0 && byDist[0].id === humanId;

    if (attacking) {
      let chaser = null;
      if (!owner && !humanNearest) chaser = aiSorted[0] || null;
      // El atacante más adelantado (que no sea el dueño) pica al espacio.
      const dir = attackDir(team);
      let runner = null;
      let runnerAx = -Infinity;
      for (const p of aiSorted) {
        if (p === owner || p === chaser) continue;
        if (p.x * dir > runnerAx) {
          runnerAx = p.x * dir;
          runner = p;
        }
      }
      for (const p of aiSorted) {
        if (p === owner) behaveOwner(p, dt);
        else if (p === chaser) behaveChase(p);
        else if (p === runner) behaveRun(p, owner);
        else behaveSupport(p, owner);
      }
    } else {
      let presser = null;
      let coverer = null;
      if (humanNearest) {
        coverer = aiSorted[0] || null;
      } else {
        presser = aiSorted[0] || null;
        coverer = aiSorted[1] || null;
      }
      for (const p of aiSorted) {
        if (p === presser) {
          if (owner) behavePress(p, dt);
          else behaveChase(p);
        } else if (p === coverer && owner) behaveCoverLane(p, owner);
        else behaveFormation(p, false);
      }
    }
  }

  for (const p of state.players) {
    if (p.isGK) updateGK(p, dt);
  }
}

/* ------------------------------------------------------------------ */
/* Control humano                                                       */
/* ------------------------------------------------------------------ */

/** Cambia el control al compañero de campo más cercano al balón. */
export function switchToNearest() {
  const pb = predictBall(0.3);
  const cur = state.activeId;
  let best = null;
  let bd = Infinity;
  for (const p of state.players) {
    if (p.team !== state.humanTeam || p.isGK || p.id === cur) continue;
    const d = hypot2(p.x - pb.x, p.y - pb.y);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  if (best) {
    state.activeId = best.id;
    pushEvent('switch', { id: best.id });
  }
}

/** Ejecuta un pase humano (raso o elevado) hacia el mejor receptor. */
function humanPass(p, fx, fy, lofted) {
  const best = chooseBestPass(p, fx, fy, true);
  if (best) {
    passTo(p, best.player, lofted);
    state.pendingReceiverId = best.player.id;
    if (!best.player.isGK) state.activeId = best.player.id; // el control sigue al balón
  } else {
    kickBall(p, fx * 12, fy * 12, lofted ? 5 : 0, 0);
  }
}

/** Ejecuta un tiro humano; el input lateral orienta el tiro hacia un palo. */
function humanShoot(p, power, over, mx, my, ml) {
  let aimY;
  if (ml > 0.3) aimY = clamp((my / ml) * 1.3, -1, 1) * G.HALF_W * 0.85;
  else aimY = farPostAim(p);
  shoot(p, power, over, aimY);
}

/**
 * Traduce state.input en movimiento y acciones del jugador activo.
 * El movimiento es relativo a la cámara (usa la base que escribe render.js).
 */
export function updateHuman(dt) {
  if (state.autopilot) return;
  const p = state.players[state.activeId];
  const inp = state.input;
  const H = state.human;
  const b = state.ball;
  const cam = state.camera;

  let mx = cam.rightX * inp.moveX + cam.forwardX * inp.moveY;
  let my = cam.rightY * inp.moveX + cam.forwardY * inp.moveY;
  const ml = hypot2(mx, my);
  if (ml > 1) {
    mx /= ml;
    my /= ml;
  }

  if (state.phase !== PHASE.PLAYING && state.phase !== PHASE.KICKOFF) {
    H.charging = false;
    H.charge = H.over = 0;
    state.suggestedReceiverId = -1;
    return;
  }

  // Movimiento (en KICKOFF el humano espera el pitazo).
  if (state.phase === PHASE.KICKOFF) {
    p.desVx = p.desVy = 0;
  } else {
    const pendingMine = b.ownerId < 0 && state.pendingReceiverId === p.id && b.lastKickerTeam === p.team;
    if (ml < 0.15 && pendingMine) {
      // Asistencia de recepción: si no hay input, va a buscar el pase.
      const ip = interceptPoint(p);
      moveTo(p, ip.x, ip.y, false, 0.2);
    } else {
      p.desVx = mx * PL.SPRINT;
      p.desVy = my * PL.SPRINT;
      if (!inp.sprint) {
        p.desVx *= PL.SPEED / PL.SPRINT;
        p.desVy *= PL.SPEED / PL.SPRINT;
      }
    }
    p.wantSprint = inp.sprint;
  }
  p.aiState = 'HUMAN';

  // Temporizadores de buffer.
  H.passBuffer = Math.max(0, H.passBuffer - dt);
  H.loftBuffer = Math.max(0, H.loftBuffer - dt);
  H.shotBuffer = Math.max(0, H.shotBuffer - dt);

  const has = b.ownerId === p.id;
  let fx = p.fx;
  let fy = p.fy;
  if (ml > 0.2) {
    fx = mx / Math.max(ml, 0.001);
    fy = my / Math.max(ml, 0.001);
  }

  if (state.phase === PHASE.PLAYING) {
    // Cambio de jugador / entrada.
    const owner = b.ownerId >= 0 ? state.players[b.ownerId] : null;
    if (inp.switchPlayer && !has) switchToNearest();
    if (inp.tackle && !has) tryTackle(p);
    if (inp.switchOrTackle && !has) {
      const nearOwner = owner && owner.team !== p.team && hypot2(b.x - p.x, b.y - p.y) < 2.2;
      if (nearOwner) tryTackle(p);
      else switchToNearest();
    }
  }

  const active = state.players[state.activeId];
  const hasNow = b.ownerId === active.id;

  // Pase raso / elevado.
  if (inp.pass) {
    if (hasNow && state.phase === PHASE.PLAYING) humanPass(active, fx, fy, false);
    else H.passBuffer = CONFIG.PASS.BUFFER;
  }
  if (inp.loft) {
    if (hasNow && state.phase === PHASE.PLAYING) humanPass(active, fx, fy, true);
    else H.loftBuffer = CONFIG.PASS.BUFFER;
  }

  // Carga del tiro: mantener para cargar; pasarse del máximo acumula sobrecarga.
  if (inp.shootHeld) {
    H.charging = true;
    if (H.charge < 1) H.charge = Math.min(1, H.charge + dt / CONFIG.SHOT.CHARGE_TIME);
    else H.over = Math.min(1, H.over + dt / CONFIG.SHOT.OVERCHARGE_MAX);
  }
  if (inp.shootRelease && H.charging) {
    const power = Math.max(0.15, H.charge);
    const over = H.over;
    H.charging = false;
    H.charge = 0;
    H.over = 0;
    if (hasNow && state.phase === PHASE.PLAYING) humanShoot(active, power, over, mx, my, ml);
    else {
      H.shotBuffer = CONFIG.PASS.BUFFER;
      H.shotPower = power;
      H.shotOver = over;
    }
  }

  // Acciones en buffer al recibir el balón.
  const a2 = state.players[state.activeId];
  if (b.ownerId === a2.id && state.phase === PHASE.PLAYING && a2.kickCd === 0) {
    if (H.shotBuffer > 0) {
      humanShoot(a2, H.shotPower, H.shotOver, mx, my, ml);
      H.shotBuffer = 0;
    } else if (H.passBuffer > 0) {
      humanPass(a2, fx, fy, false);
      H.passBuffer = 0;
    } else if (H.loftBuffer > 0) {
      humanPass(a2, fx, fy, true);
      H.loftBuffer = 0;
    }
  }

  // Cambio automático: si un compañero de campo recibe, el control pasa a él.
  if (b.ownerId >= 0) {
    const o = state.players[b.ownerId];
    if (o.team === state.humanTeam && !o.isGK && o.id !== state.activeId) {
      state.activeId = o.id;
    }
  }

  // Receptor sugerido (marcador sutil en pantalla).
  const a3 = state.players[state.activeId];
  if (b.ownerId === a3.id) {
    const best = chooseBestPass(a3, fx, fy, true);
    state.suggestedReceiverId = best ? best.player.id : -1;
  } else {
    state.suggestedReceiverId = -1;
  }
}
