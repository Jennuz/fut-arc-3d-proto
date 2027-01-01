/**
 * ui.js
 * HUD estilo transmisión: marcador, cronómetro, barra de potencia sobre el
 * jugador, stamina, radar/minimapa, banner de gol, pantallas de título,
 * pausa y final, overlay de depuración y efectos de sonido sintetizados.
 */
import { CONFIG } from './config.js';
import { state, PHASE } from './state.js';
import { projectToScreen, renderInfo } from './render.js';

const F = CONFIG.FIELD;
const el = {};
const last = { s0: -1, s1: -1, clock: '', phase: '' };
let bannerTimer = 0;
let toastTimer = 0;
let debugTimer = 0;

/* ------------------------------------------------------------------ */
/* Sonido (Web Audio sintetizado, sin archivos externos)               */
/* ------------------------------------------------------------------ */
let ac = null;
let muted = false;

/** Crea/reanuda el contexto de audio; sólo se llama desde un gesto del usuario. */
function unlockAudio() {
  if (!ac) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ac = new Ctx();
  }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
}

function tone(freq, dur, type = 'sine', vol = 0.12, slideTo = 0) {
  if (!ac || muted || ac.state !== 'running') return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, vol = 0.1, freq = 1200, attack = 0.005) {
  if (!ac || muted || ac.state !== 'running') return;
  const t = ac.currentTime;
  const len = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t);
}

const sfx = {
  kick(power) {
    tone(140, 0.09, 'sine', 0.18 + power * 0.15, 60);
    noise(0.05, 0.08 + power * 0.1, 2500);
  },
  whistle(long) {
    tone(2900, long ? 0.6 : 0.3, 'triangle', 0.07, 2700);
    if (long) setTimeout(() => tone(2900, 0.8, 'triangle', 0.07, 2650), 700);
  },
  goal() {
    noise(2.2, 0.16, 900, 0.35);
    [523, 659, 784, 1046].forEach((f, k) => setTimeout(() => tone(f, 0.25, 'square', 0.05), k * 110));
  },
  post() {
    tone(1250, 0.4, 'triangle', 0.1, 900);
    tone(2400, 0.2, 'sine', 0.05);
  },
  tackle() {
    noise(0.12, 0.08, 600);
  },
  save() {
    noise(0.15, 0.12, 900);
  },
};

/* ------------------------------------------------------------------ */
/* Inicialización                                                       */
/* ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);

export function initUI() {
  [
    'name0', 'name1', 'score0', 'score1', 'clock', 'staminaFill', 'power', 'powerFill', 'powerOver',
    'banner', 'bannerTitle', 'bannerSub', 'toast', 'debug', 'minimap', 'overlayTitle', 'overlayPause',
    'overlayFull', 'fullScore', 'fullText', 'centerMsg',
  ].forEach((id) => {
    el[id] = $(id);
  });
  const root = document.documentElement;
  root.style.setProperty('--team0', CONFIG.TEAMS[0].css);
  root.style.setProperty('--team1', CONFIG.TEAMS[1].css);
  el.name0.textContent = CONFIG.TEAMS[0].short;
  el.name1.textContent = CONFIG.TEAMS[1].short;
  el.mm = el.minimap.getContext('2d');
  const len = $('matchLen');
  if (len) len.textContent = String(CONFIG.MATCH_SECONDS);

  // Tocar/hacer clic en las pantallas de menú equivale a "empezar/reanudar".
  for (const id of ['overlayTitle', 'overlayPause', 'overlayFull']) {
    el[id].addEventListener('pointerup', (e) => {
      e.preventDefault();
      state.input.start = true;
    });
  }
  // El audio sólo puede arrancar tras un gesto del usuario.
  const unlock = () => unlockAudio();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/* ------------------------------------------------------------------ */
/* Helpers de HUD                                                       */
/* ------------------------------------------------------------------ */

function fmtClock(t) {
  const s = Math.ceil(Math.max(0, t));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function showBanner(title, sub, seconds = 2.2) {
  el.bannerTitle.textContent = title;
  el.bannerSub.textContent = sub;
  el.banner.classList.remove('show');
  // Forzar reflow para reiniciar la animación CSS.
  void el.banner.offsetWidth;
  el.banner.classList.add('show');
  bannerTimer = seconds;
}

function showToast(text, seconds = 1.2) {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  toastTimer = seconds;
}

function drawMinimap() {
  const c = el.minimap;
  const ctx = el.mm;
  const w = c.width;
  const h = c.height;
  const pad = 6;
  const sx = (w - pad * 2) / F.LENGTH;
  const sy = (h - pad * 2) / F.WIDTH;
  const mx = (x) => pad + (x + F.HALF_L) * sx;
  const my = (y) => pad + (y + F.HALF_W) * sy;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(20,60,30,0.75)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(mx(-F.HALF_L), my(-F.HALF_W), F.LENGTH * sx, F.WIDTH * sy);
  ctx.beginPath();
  ctx.moveTo(mx(0), my(-F.HALF_W));
  ctx.lineTo(mx(0), my(F.HALF_W));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(mx(0), my(0), F.CENTER_R * sx, 0, Math.PI * 2);
  ctx.stroke();
  for (const s of [-1, 1]) {
    const x0 = mx(s * F.HALF_L);
    const x1 = mx(s * (F.HALF_L - F.BOX_DEPTH));
    ctx.strokeRect(Math.min(x0, x1), my(-F.BOX_HALF_W), Math.abs(x1 - x0), F.BOX_HALF_W * 2 * sy);
  }
  for (const p of state.players) {
    ctx.fillStyle = p.isGK ? (p.team === 0 ? '#7dffc0' : '#ffe680') : CONFIG.TEAMS[p.team].css;
    ctx.beginPath();
    ctx.arc(mx(p.x), my(p.y), p.id === state.activeId && !state.autopilot ? 4.2 : 3.2, 0, Math.PI * 2);
    ctx.fill();
    if (p.id === state.activeId && !state.autopilot) {
      ctx.strokeStyle = '#ffe14a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  const b = state.ball;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(mx(b.x), my(b.y), 2.6, 0, Math.PI * 2);
  ctx.fill();
}

function updatePowerBar() {
  const H = state.human;
  if (!H.charging || state.autopilot) {
    el.power.classList.remove('show');
    return;
  }
  const a = state.players[state.activeId];
  const sp = projectToScreen(a.x, a.y, 2.45);
  el.power.classList.add('show');
  el.power.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
  el.powerFill.style.width = `${Math.round(H.charge * 100)}%`;
  el.powerOver.style.width = `${Math.round(H.over * 100)}%`;
}

function updateDebug(fps) {
  el.debug.classList.toggle('show', state.debug);
  if (!state.debug) return;
  const b = state.ball;
  const ri = renderInfo();
  const lines = [
    `FPS ${fps.toFixed(0)} | draw calls ${ri.calls} | tris ${ri.triangles}`,
    `Fase ${state.phase} | reloj ${state.timeLeft.toFixed(1)} s`,
    `Balón x ${b.x.toFixed(1)} y ${b.y.toFixed(1)} z ${b.z.toFixed(2)} | v ${Math.hypot(b.vx, b.vy, b.vz).toFixed(1)} m/s | spin ${b.spin.toFixed(2)}`,
    `Dueño ${b.ownerId} | último toque ${b.lastTouchId} | receptor sugerido ${state.suggestedReceiverId}`,
    '',
    'id eq rol  estado          stam  cd',
  ];
  for (const p of state.players) {
    lines.push(
      `${String(p.id).padStart(2)} ${p.team}  ${p.role.padEnd(4)} ${p.aiState.padEnd(15)} ${p.stamina.toFixed(2)}  ${p.tackleCd.toFixed(1)}`
    );
  }
  el.debug.textContent = lines.join('\n');
}

function handleEvents() {
  for (const e of state.events) {
    switch (e.type) {
      case 'goal': {
        const team = CONFIG.TEAMS[e.team];
        showBanner('¡GOOOL!', e.ownGoal ? `Autogol · ${team.name}` : `${team.name} · dorsal ${e.scorerNumber}`, 2.4);
        sfx.goal();
        break;
      }
      case 'kick':
        sfx.kick(e.power);
        break;
      case 'whistle':
        sfx.whistle(e.kind === 'end');
        break;
      case 'post':
        sfx.post();
        showToast('¡Al palo!', 1);
        break;
      case 'steal':
      case 'tackleFail':
        sfx.tackle();
        break;
      case 'save':
        sfx.save();
        if (e.kind === 'catch') showToast('¡Atajada!', 1);
        else showToast('¡Despeje del portero!', 1);
        break;
      case 'camera':
        showToast(`Cámara: ${CONFIG.CAMERA.MODES[e.mode]}`, 1.2);
        break;
      case 'debug':
        showToast(e.on ? 'Depuración activada' : 'Depuración desactivada', 1);
        break;
      case 'mute':
        muted = e.on;
        showToast(e.on ? 'Sonido apagado' : 'Sonido encendido', 1);
        break;
      default:
        break;
    }
  }
}

/** Actualiza todo el HUD. `dt` es tiempo real. */
export function updateUI(dt, fps) {
  handleEvents();

  if (state.score[0] !== last.s0) {
    el.score0.textContent = String(state.score[0]);
    last.s0 = state.score[0];
  }
  if (state.score[1] !== last.s1) {
    el.score1.textContent = String(state.score[1]);
    last.s1 = state.score[1];
  }
  const clock = fmtClock(state.timeLeft);
  if (clock !== last.clock) {
    el.clock.textContent = clock;
    el.clock.classList.toggle('low', state.timeLeft <= 10);
    last.clock = clock;
  }

  // Pantallas según la fase.
  if (state.phase !== last.phase) {
    el.overlayTitle.classList.toggle('show', state.phase === PHASE.TITLE);
    el.overlayPause.classList.toggle('show', state.phase === PHASE.PAUSED);
    el.overlayFull.classList.toggle('show', state.phase === PHASE.FULLTIME);
    document.body.classList.toggle('in-menu', state.phase === PHASE.TITLE || state.phase === PHASE.FULLTIME);
    if (state.phase === PHASE.FULLTIME) {
      const [a, b] = state.score;
      el.fullScore.textContent = `${CONFIG.TEAMS[0].short} ${a} - ${b} ${CONFIG.TEAMS[1].short}`;
      el.fullText.textContent =
        a > b ? `¡Ganaste con ${CONFIG.TEAMS[0].name}!` : a < b ? `Ganó ${CONFIG.TEAMS[1].name}` : 'Empate';
    }
    last.phase = state.phase;
  }
  el.centerMsg.classList.toggle('show', state.phase === PHASE.KICKOFF);

  const a = state.players[state.activeId];
  el.staminaFill.style.width = `${Math.round(a.stamina * 100)}%`;
  el.staminaFill.classList.toggle('low', a.stamina < 0.2);

  updatePowerBar();
  drawMinimap();

  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0) el.banner.classList.remove('show');
  }
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) el.toast.classList.remove('show');
  }
  debugTimer -= dt;
  if (debugTimer <= 0 || !state.debug) {
    updateDebug(fps);
    debugTimer = 0.1;
  }
}
