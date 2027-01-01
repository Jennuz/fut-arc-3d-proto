/**
 * input.js
 * Teclado + controles táctiles (joystick virtual y botones) para móvil.
 * Escribe en state.input: ejes de movimiento relativos a la cámara,
 * botones mantenidos y flancos de un frame (pase, cambio, pausa...).
 */
import { state, PHASE } from './state.js';

export const isTouchDevice =
  (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) ||
  'ontouchstart' in window;

const keys = new Set();
// Teclas cuyo comportamiento por defecto del navegador hay que bloquear.
const PREVENT = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F1', 'Enter']);

const touch = {
  stickId: null,
  cx: 0,
  cy: 0,
  moveX: 0,
  moveY: 0,
  radius: 56,
  sprint: false,
  shoot: false,
  passDownAt: 0,
};

// El tiro sólo se "arma" con una pulsación hecha durante el partido,
// así el Enter usado para empezar no dispara una carga de tiro.
let shootArmed = false;

function inMenu() {
  return state.phase === PHASE.TITLE || state.phase === PHASE.FULLTIME;
}

function onKeyDown(e) {
  if (PREVENT.has(e.code)) e.preventDefault();
  const first = !keys.has(e.code) && !e.repeat;
  keys.add(e.code);
  if (!first) return;
  const i = state.input;
  switch (e.code) {
    case 'Space':
    case 'KeyJ':
      if (inMenu()) i.start = true;
      else i.pass = true;
      break;
    case 'KeyU':
      i.loft = true;
      break;
    case 'KeyK':
    case 'Enter':
      if (inMenu() || state.phase === PHASE.PAUSED) i.start = true;
      else shootArmed = true;
      break;
    case 'KeyQ':
    case 'Tab':
      i.switchPlayer = true;
      break;
    case 'KeyE':
      i.tackle = true;
      break;
    case 'KeyC':
      i.camera = true;
      break;
    case 'KeyP':
    case 'Escape':
      i.pause = true;
      break;
    case 'KeyR':
      i.restart = true;
      break;
    case 'F1':
      i.debug = true;
      break;
    case 'KeyM':
      i.mute = true;
      break;
    default:
      break;
  }
}

function onKeyUp(e) {
  keys.delete(e.code);
  if ((e.code === 'KeyK' || e.code === 'Enter') && !keys.has('KeyK') && !keys.has('Enter')) {
    if (shootArmed) state.input.shootRelease = true;
    shootArmed = false;
  }
}

function onBlur() {
  keys.clear();
  if (shootArmed) state.input.shootRelease = true;
  shootArmed = false;
  touch.sprint = false;
  touch.shoot = false;
  resetStick();
}

/* ------------------------------------------------------------------ */
/* Táctil                                                               */
/* ------------------------------------------------------------------ */

let stickBase;
let stickKnob;

function resetStick() {
  touch.stickId = null;
  touch.moveX = 0;
  touch.moveY = 0;
  if (stickBase) stickBase.classList.remove('on');
  if (stickKnob) stickKnob.style.transform = 'translate(-50%, -50%)';
}

function setupTouch() {
  const root = document.getElementById('touch');
  if (!root || !isTouchDevice) return;
  document.body.classList.add('is-touch');
  const zone = document.getElementById('stickZone');
  stickBase = document.getElementById('stickBase');
  stickKnob = document.getElementById('stickKnob');

  // Joystick flotante: aparece donde se apoya el pulgar.
  zone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (touch.stickId !== null) return;
    touch.stickId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    const r = zone.getBoundingClientRect();
    touch.cx = e.clientX;
    touch.cy = e.clientY;
    stickBase.style.left = `${e.clientX - r.left}px`;
    stickBase.style.top = `${e.clientY - r.top}px`;
    stickBase.classList.add('on');
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== touch.stickId) return;
    e.preventDefault();
    let dx = e.clientX - touch.cx;
    let dy = e.clientY - touch.cy;
    const d = Math.hypot(dx, dy);
    if (d > touch.radius) {
      dx *= touch.radius / d;
      dy *= touch.radius / d;
    }
    touch.moveX = dx / touch.radius;
    touch.moveY = -dy / touch.radius;
    stickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const end = (e) => {
    if (e.pointerId !== touch.stickId) return;
    resetStick();
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);

  // Botones de acción.
  const bind = (id, down, up) => {
    const el = document.getElementById(id);
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('down');
      down();
    });
    const release = (e) => {
      e.preventDefault();
      el.classList.remove('down');
      if (up) up();
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  };
  // PASE: toque corto = pase raso; mantener > 0.3 s = pase elevado/filtrado.
  bind(
    'btnPass',
    () => {
      touch.passDownAt = performance.now();
    },
    () => {
      const held = (performance.now() - touch.passDownAt) / 1000;
      if (held < 0.3) state.input.pass = true;
      else state.input.loft = true;
    }
  );
  bind(
    'btnShoot',
    () => {
      if (!inMenu()) {
        shootArmed = true;
        touch.shoot = true;
      }
    },
    () => {
      touch.shoot = false;
      if (shootArmed) state.input.shootRelease = true;
      shootArmed = false;
    }
  );
  bind(
    'btnSprint',
    () => {
      touch.sprint = true;
    },
    () => {
      touch.sprint = false;
    }
  );
  bind('btnSwitch', () => {
    state.input.switchOrTackle = true;
  });
  bind('btnPause', () => {
    state.input.pause = true;
  });
  bind('btnCam', () => {
    state.input.camera = true;
  });
}

/** Registra todos los listeners. */
export function initInput() {
  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  setupTouch();
}

/** Consolida teclado + táctil en state.input (se llama una vez por frame). */
export function readInput() {
  const i = state.input;
  let x = 0;
  let y = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  x += touch.moveX;
  y += touch.moveY;
  const l = Math.hypot(x, y);
  if (l > 1) {
    x /= l;
    y /= l;
  }
  i.moveX = x;
  i.moveY = y;
  i.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyL') || touch.sprint;
  i.shootHeld = shootArmed && (keys.has('KeyK') || keys.has('Enter') || touch.shoot);
}
