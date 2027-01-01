/**
 * main.js
 * Punto de entrada: inicializa render, input y HUD, y corre el game loop
 * con requestAnimationFrame y delta time clampeado.
 *
 * Orden de cada frame:
 *   input -> acciones globales -> simulación (humano, IA, física, flujo) -> render -> HUD
 */
import { CONFIG } from './config.js';
import {
  state,
  PHASE,
  resetMatch,
  updateMatchFlow,
  togglePause,
  clearInputEdges,
  pushEvent,
} from './state.js';
import { stepPhysics } from './physics.js';
import { updateAI, updateHuman } from './ai.js';
import { initRender, updateRender } from './render.js';
import { initInput, readInput } from './input.js';
import { initUI, updateUI } from './ui.js';

let lastTime = 0;
let fps = 60;
let fpsAcc = 0;
let fpsFrames = 0;
let muted = false;

/** Muestra un mensaje de error legible si el navegador no puede correr el juego. */
function showFatal(message) {
  const box = document.getElementById('fatal');
  box.querySelector('p').textContent = message;
  // Oculta la pantalla de título para que el aviso se lea limpio.
  document.getElementById('overlayTitle').classList.remove('show');
  box.classList.add('show');
}

/** Acciones que funcionan en cualquier fase: pausa, reinicio, cámara, debug. */
function handleGlobalInput() {
  const i = state.input;
  if (i.debug) {
    state.debug = !state.debug;
    pushEvent('debug', { on: state.debug });
  }
  if (i.mute) {
    muted = !muted;
    pushEvent('mute', { on: muted });
  }
  if (i.camera) {
    state.camera.mode = (state.camera.mode + 1) % CONFIG.CAMERA.MODES.length;
    pushEvent('camera', { mode: state.camera.mode });
  }
  if (i.restart && state.phase !== PHASE.TITLE) {
    resetMatch();
    return;
  }
  if (i.pause) {
    togglePause();
    return;
  }
  if (i.start) {
    if (state.phase === PHASE.TITLE || state.phase === PHASE.FULLTIME) resetMatch();
    else if (state.phase === PHASE.PAUSED) togglePause();
  }
}

/** Un paso de simulación, con hitstop y cámara lenta tras un gol. */
function simulate(dt) {
  if (state.hitstop > 0) {
    state.hitstop -= dt;
    return;
  }
  let sdt = dt;
  if (state.slowmo > 0) {
    state.slowmo -= dt;
    sdt *= CONFIG.TIMING.SLOWMO_SCALE;
  }
  updateHuman(sdt);
  updateAI(sdt);
  stepPhysics(sdt);
  updateMatchFlow(sdt);
}

function loop(now) {
  // Delta time clampeado: evita saltos físicos al volver de otra pestaña.
  const dt = Math.max(0, Math.min((now - lastTime) / 1000, CONFIG.DT_MAX));
  lastTime = now;

  fpsAcc += dt;
  fpsFrames += 1;
  if (fpsAcc >= 0.5) {
    fps = fpsFrames / fpsAcc;
    fpsAcc = 0;
    fpsFrames = 0;
  }

  readInput();
  handleGlobalInput();

  const p = state.phase;
  if (p === PHASE.KICKOFF || p === PHASE.PLAYING || p === PHASE.GOAL || p === PHASE.FULLTIME) {
    simulate(dt);
  }

  updateRender(dt);
  updateUI(dt, fps);

  state.events.length = 0;
  clearInputEdges();
  requestAnimationFrame(loop);
}

function boot() {
  resetMatch();
  state.phase = PHASE.TITLE;
  state.events.length = 0;
  try {
    initRender(document.getElementById('game'));
  } catch {
    showFatal('Tu navegador no pudo iniciar WebGL. Prueba con otro navegador o activa la aceleración por hardware.');
    return;
  }
  initInput();
  initUI();
  // Pausa automática si la pestaña se oculta en mitad del partido.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (state.phase === PHASE.PLAYING || state.phase === PHASE.KICKOFF)) togglePause();
  });
  lastTime = performance.now();
  requestAnimationFrame(loop);
}

boot();
