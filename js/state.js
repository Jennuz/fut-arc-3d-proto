/**
 * state.js
 * Estado global del partido: fases, marcador, reloj, jugadores, balón,
 * cámara, input y modo debug. También contiene el flujo del partido
 * (saque inicial, gol, final) porque sólo depende de datos, no del DOM.
 */
import { CONFIG } from './config.js';

// Fases posibles del partido.
export const PHASE = Object.freeze({
  TITLE: 'TITLE',
  KICKOFF: 'KICKOFF',
  PLAYING: 'PLAYING',
  GOAL: 'GOAL',
  PAUSED: 'PAUSED',
  FULLTIME: 'FULLTIME',
});

/** Crea el input "vacío" que llenan teclado y controles táctiles. */
function createInput() {
  return {
    moveX: 0, // derecha de la cámara (-1..1)
    moveY: 0, // adelante de la cámara (-1..1)
    sprint: false,
    shootHeld: false,
    // Eventos de un solo frame (flancos); main.js los limpia tras cada frame.
    pass: false,
    loft: false,
    shootRelease: false,
    switchPlayer: false,
    tackle: false,
    switchOrTackle: false,
    camera: false,
    pause: false,
    restart: false,
    debug: false,
    mute: false,
    start: false,
  };
}

/** Crea un jugador con todos sus campos inicializados. */
function createPlayer(id, team, index) {
  const slot = CONFIG.FORMATION[index];
  return {
    id,
    team,
    index,
    role: slot.role,
    isGK: slot.role === 'GK',
    number: slot.number,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    // Orientación (vector unitario en el plano).
    fx: team === 0 ? 1 : -1,
    fy: 0,
    // Velocidad deseada que escriben la IA o el control humano.
    desVx: 0,
    desVy: 0,
    wantSprint: false,
    stamina: 1,
    kickCd: 0,
    tackleCd: 0,
    stunned: 0,
    // IA
    aiState: 'FORMATION',
    decideTimer: Math.random() * CONFIG.AI.DECIDE_INTERVAL,
    targetX: 0,
    targetY: 0,
    // Portero
    diving: 0,
    diveDirX: 0,
    diveDirY: 0,
    holdTimer: 0,
    lastSaveKick: -1,
    // Render
    animPhase: Math.random() * Math.PI * 2,
    celebrate: 0,
  };
}

export const state = {
  phase: PHASE.TITLE,
  pausedFrom: null,
  timeLeft: CONFIG.MATCH_SECONDS,
  phaseTimer: 0,
  score: [0, 0],
  kickoffTeam: 0,
  lastScorerTeam: -1,
  elapsed: 0,
  players: [],
  ball: {
    x: 0,
    y: 0,
    z: CONFIG.BALL.R,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
    prevX: 0,
    prevY: 0,
    prevZ: CONFIG.BALL.R,
    ownerId: -1,
    lastTouchId: -1,
    lastKickerTeam: -1,
    kickId: 0,
    inNet: 0, // 0 = no; +1 / -1 = dentro de la red del arco en x positivo / negativo
    touchPhase: 0,
  },
  humanTeam: 0,
  activeId: 1,
  suggestedReceiverId: -1,
  pendingReceiverId: -1, // receptor del último pase humano (asistencia de recepción)
  // Datos del control humano (carga de tiro, buffers).
  human: {
    charge: 0,
    over: 0,
    charging: false,
    passBuffer: 0,
    loftBuffer: 0,
    shotBuffer: 0,
    shotPower: 0,
    shotOver: 0,
  },
  // Base de la cámara proyectada al plano de juego (la escribe render.js).
  camera: {
    mode: 0,
    rightX: 1,
    rightY: 0,
    forwardX: 0,
    forwardY: -1,
  },
  input: createInput(),
  debug: false,
  autopilot: false, // si es true, la IA también maneja al jugador humano (tests/demo)
  // Efectos temporales
  hitstop: 0,
  slowmo: 0,
  shake: 0,
  // Cola de eventos del frame (gol, patada, poste...) que consumen render/ui.
  events: [],
  // Última línea de pase elegida (para el overlay de debug).
  lastPassLine: null,
};

/** Añade un evento al frame actual. */
export function pushEvent(type, data = {}) {
  state.events.push({ type, ...data });
}

/** Limpia los flancos de input al final del frame. */
export function clearInputEdges() {
  const i = state.input;
  i.pass = i.loft = i.shootRelease = i.switchPlayer = i.tackle = false;
  i.switchOrTackle = i.camera = i.pause = i.restart = i.debug = i.mute = i.start = false;
}

/** Dirección de ataque de un equipo (+1 hacia x positivo, -1 hacia x negativo). */
export function attackDir(team) {
  return team === 0 ? 1 : -1;
}

/** Devuelve el jugador que controla el humano. */
export function activePlayer() {
  return state.players[state.activeId];
}

/** Crea los 10 jugadores (5 por equipo). Ids 0-4 equipo 0, 5-9 equipo 1. */
function createPlayers() {
  state.players = [];
  for (let team = 0; team < 2; team++) {
    for (let i = 0; i < CONFIG.FORMATION.length; i++) {
      state.players.push(createPlayer(state.players.length, team, i));
    }
  }
}

/** Coloca a todos en sus posiciones de saque, con el balón en el centro. */
export function setupKickoff(kickTeam) {
  const { HALF_L, HALF_W } = CONFIG.FIELD;
  state.kickoffTeam = kickTeam;
  for (const p of state.players) {
    const slot = CONFIG.FORMATION[p.index];
    const dir = attackDir(p.team);
    // En el saque todos quedan en su mitad.
    let ax = Math.min(slot.ax, -0.12);
    let ay = slot.ay;
    if (p.team === kickTeam && slot.role === 'FWD') {
      ax = -0.012; // el delantero saca desde el centro
      ay = 0;
    }
    if (p.team !== kickTeam && slot.role === 'FWD') {
      ax = -0.2; // fuera del círculo central
    }
    p.x = ax * HALF_L * dir;
    p.y = ay * HALF_W * 0.8;
    p.vx = p.vy = p.desVx = p.desVy = 0;
    p.fx = dir;
    p.fy = 0;
    p.kickCd = 0;
    p.tackleCd = 0;
    p.stunned = 0;
    p.diving = 0;
    p.holdTimer = 0;
    p.celebrate = 0;
    p.aiState = p.isGK ? 'GK_GUARD' : 'FORMATION';
  }
  const b = state.ball;
  b.x = b.y = 0;
  b.z = b.prevZ = CONFIG.BALL.R;
  b.prevX = b.prevY = 0;
  b.vx = b.vy = b.vz = b.spin = 0;
  b.inNet = 0;
  const kicker = state.players.find((p) => p.team === kickTeam && p.role === 'FWD');
  b.ownerId = kicker.id;
  b.lastTouchId = kicker.id;
  b.lastKickerTeam = kickTeam;
  // El humano empieza controlando al delantero si saca, o al defensa si no.
  if (kickTeam === state.humanTeam) {
    state.activeId = kicker.id;
  } else {
    state.activeId = state.players.find((p) => p.team === state.humanTeam && p.role === 'FWD').id;
  }
  state.human.charge = 0;
  state.human.over = 0;
  state.human.charging = false;
  state.human.passBuffer = state.human.loftBuffer = state.human.shotBuffer = 0;
  state.pendingReceiverId = -1;
  state.phase = PHASE.KICKOFF;
  state.phaseTimer = CONFIG.TIMING.KICKOFF_DELAY;
  pushEvent('kickoff', { team: kickTeam });
}

/** Reinicia el partido completo (marcador, reloj y posiciones). */
export function resetMatch() {
  createPlayers();
  state.score = [0, 0];
  state.timeLeft = CONFIG.MATCH_SECONDS;
  state.elapsed = 0;
  state.hitstop = state.slowmo = state.shake = 0;
  state.lastScorerTeam = -1;
  state.lastPassLine = null;
  setupKickoff(0);
}

/** Registra un gol para `team` (lo llama la física al detectar el cruce completo). */
export function registerGoal(team) {
  if (state.phase !== PHASE.PLAYING) return;
  state.score[team] += 1;
  state.lastScorerTeam = team;
  state.phase = PHASE.GOAL;
  state.phaseTimer = CONFIG.TIMING.GOAL_CELEBRATION;
  state.hitstop = CONFIG.TIMING.HITSTOP;
  state.slowmo = CONFIG.TIMING.SLOWMO_TIME;
  state.shake = 0.6;
  for (const p of state.players) {
    if (p.team === team) p.celebrate = CONFIG.TIMING.GOAL_CELEBRATION;
  }
  const scorer = state.players[state.ball.lastTouchId];
  pushEvent('goal', {
    team,
    ownGoal: scorer ? scorer.team !== team : false,
    scorerNumber: scorer ? scorer.number : 0,
  });
}

/** Pausa o reanuda. */
export function togglePause() {
  if (state.phase === PHASE.PAUSED) {
    state.phase = state.pausedFrom || PHASE.PLAYING;
    state.pausedFrom = null;
  } else if (
    state.phase === PHASE.PLAYING ||
    state.phase === PHASE.KICKOFF ||
    state.phase === PHASE.GOAL
  ) {
    state.pausedFrom = state.phase;
    state.phase = PHASE.PAUSED;
  }
}

/**
 * Avanza el flujo del partido (temporizadores de fase y reloj).
 * @param {number} dt segundos de simulación de este paso
 */
export function updateMatchFlow(dt) {
  switch (state.phase) {
    case PHASE.KICKOFF:
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) {
        state.phase = PHASE.PLAYING;
        pushEvent('whistle', { kind: 'start' });
      }
      break;
    case PHASE.PLAYING:
      state.timeLeft -= dt;
      state.elapsed += dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        state.phase = PHASE.FULLTIME;
        state.ball.ownerId = -1;
        pushEvent('whistle', { kind: 'end' });
        pushEvent('fulltime', { score: [...state.score] });
      }
      break;
    case PHASE.GOAL:
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) {
        // Si el tiempo se acabó durante la celebración, el partido termina.
        if (state.timeLeft <= 0) {
          state.phase = PHASE.FULLTIME;
          pushEvent('fulltime', { score: [...state.score] });
        } else {
          setupKickoff(1 - state.lastScorerTeam);
        }
      }
      break;
    default:
      break;
  }
}
