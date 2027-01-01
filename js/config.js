/**
 * config.js
 * Constantes de balance del prototipo: dimensiones de la cancha, física,
 * velocidades, IA, tiempos y colores. Todo lo "ajustable" vive aquí.
 *
 * Sistema de coordenadas lógico (el de la simulación):
 *   x = largo de la cancha (el equipo 0 ataca hacia +x)
 *   y = ancho de la cancha
 *   z = altura sobre el césped
 * El render traduce (x, y, z) lógico a (x, z, y) de Three.js (eje Y arriba).
 */
export const CONFIG = {
  // Duración del partido en segundos (tiempo de juego real, sólo corre en PLAYING).
  MATCH_SECONDS: 90,

  // Delta time máximo por frame para evitar saltos físicos al volver de otra pestaña.
  DT_MAX: 0.05,

  FIELD: {
    LENGTH: 60,
    WIDTH: 38,
    HALF_L: 30,
    HALF_W: 19,
    CENTER_R: 5,
    BOX_DEPTH: 9, // área grande
    BOX_HALF_W: 10,
    SMALL_DEPTH: 3, // área chica
    SMALL_HALF_W: 5,
    PENALTY_SPOT: 7,
    SIDE_BOARD: 1.2, // distancia de la valla lateral respecto a la línea de banda
    END_BOARD: 2.4, // distancia de la valla de fondo respecto a la línea de gol
    BOARD_HEIGHT: 0.9,
  },

  GOAL: {
    HALF_W: 3.2,
    HEIGHT: 2.3,
    DEPTH: 1.6,
    POST_R: 0.09,
  },

  BALL: {
    R: 0.2,
    GRAVITY: 12.5,
    GROUND_DECEL: 3.0, // desaceleración constante al rodar (m/s²)
    GROUND_DRAG: 0.32, // rozamiento proporcional a la velocidad al rodar
    AIR_DRAG: 0.1, // rozamiento del aire (proporcional)
    BOUNCE: 0.55, // restitución vertical contra el césped
    BOUNCE_FRICTION: 0.86, // pérdida horizontal en cada bote
    POST_RESTITUTION: 0.7,
    BOARD_RESTITUTION: 0.6,
    NET_RESTITUTION: 0.15,
    SPIN_FORCE: 2.4, // aceleración lateral por efecto (m/s² por unidad de spin)
    SPIN_DECAY: 0.9,
    MAX_SPEED: 34,
    SUBSTEP_DIST: 0.12, // distancia máxima recorrida por sub-paso (anti-tunneling)
  },

  PLAYER: {
    R: 0.42,
    HEIGHT: 1.8,
    SPEED: 6.2,
    SPRINT: 8.6,
    GK_SPEED: 6.6,
    ACCEL: 32,
    WITH_BALL_FACTOR: 0.9, // conducir el balón es un poco más lento
    TURN_RATE: 12, // rapidez con la que rota la orientación
    CONTROL_RADIUS: 0.95,
    CONTROL_MAX_Z: 1.1,
    CONTROL_MAX_SPEED: 22,
    DRIBBLE_DIST: 0.62,
    DRIBBLE_TOUCH: 0.2, // amplitud del "toque" al conducir
    KICK_COOLDOWN: 0.3,
    STAMINA_DRAIN: 0.26,
    STAMINA_REGEN: 0.13,
    STAMINA_MIN_SPRINT: 0.06,
  },

  TACKLE: {
    RANGE: 1.55,
    COOLDOWN: 0.9,
    SUCCESS: 0.55,
    RECOVER_TIME: 0.6, // tiempo "aturdido" si la entrada falla
    LUNGE: 4.5, // impulso hacia adelante al entrar
    VICTIM_STUN: 0.35,
  },

  PASS: {
    ARRIVE_SPEED: 5.5,
    MIN_SPEED: 9,
    MAX_SPEED: 24,
    LOFT_MIN_T: 0.75,
    LOFT_MAX_T: 1.55,
    BUFFER: 0.25, // ventana de buffer de input (pase/tiro pulsado justo antes de recibir)
    LEAD_AHEAD: 4.5, // metros por delante del receptor en el pase filtrado
  },

  SHOT: {
    CHARGE_TIME: 0.85, // segundos para llegar al 100 %
    OVERCHARGE_MAX: 0.6, // segundos extra que se acumulan como sobrecarga
    MIN_SPEED: 14,
    MAX_SPEED: 30,
    BASE_LIFT: 1.0,
    LIFT_PER_POWER: 3.0,
    OVER_LIFT: 7.5, // dispersión vertical máxima por sobrecarga
    SPREAD: 0.05, // dispersión lateral base (radianes)
  },

  GK: {
    REACH: 1.2,
    DIVE_REACH: 1.9,
    DIVE_SPEED: 9.5,
    DIVE_TIME: 0.55,
    RUSH_DIST: 9,
    HOLD_TIME: 0.75,
    LINE_OFFSET: 1.1,
    REACT_TIME: 0.7, // si el balón llega antes de esto, el portero se lanza
  },

  AI: {
    SHOOT_RANGE: 17,
    PRESS_TRIGGER: 2.4,
    DECIDE_INTERVAL: 0.32,
    TACKLE_CHANCE: 0.55, // probabilidad por decisión de intentar robar estando en rango
    RIVAL_SPEED_FACTOR: 0.94, // rivales un poco más lentos para que el prototipo sea jugable
    MATE_SPEED_FACTOR: 1.0,
    SPACING: 6, // distancia mínima deseada entre compañeros en ataque
  },

  TIMING: {
    KICKOFF_DELAY: 1.3,
    GOAL_CELEBRATION: 2.5,
    HITSTOP: 0.12,
    SLOWMO_TIME: 0.7,
    SLOWMO_SCALE: 0.35,
  },

  // Equipos ficticios (sin marcas ni nombres reales).
  TEAMS: [
    {
      name: 'Rayos',
      short: 'RAY',
      color: 0x1e6bff,
      css: '#1e6bff',
      shorts: 0x0c1c4a,
      number: '#ffffff',
      gk: 0x19c37d,
    },
    {
      name: 'Volcanes',
      short: 'VOL',
      color: 0xff4a2b,
      css: '#ff4a2b',
      shorts: 0x3b0f08,
      number: '#ffffff',
      gk: 0xf2c200,
    },
  ],

  // Formación en rombo (1-1-2-1). ax: -1 = propia línea de gol, +1 = línea rival.
  // ay: -1..1 sobre el ancho.
  FORMATION: [
    { role: 'GK', ax: -0.95, ay: 0, number: 1 },
    { role: 'DEF', ax: -0.58, ay: 0, number: 4 },
    { role: 'MID', ax: -0.22, ay: -0.5, number: 8 },
    { role: 'MID', ax: -0.22, ay: 0.5, number: 10 },
    { role: 'FWD', ax: 0.18, ay: 0, number: 9 },
  ],

  CAMERA: {
    MODES: ['Broadcast', 'Cercana', 'Cenital'],
    FOLLOW_LERP: 3.5,
    LOOK_AHEAD: 4,
  },

  RENDER: {
    SHADOW_SIZE_DESKTOP: 2048,
    SHADOW_SIZE_MOBILE: 1024,
    PIXEL_RATIO_MAX: 2,
    PIXEL_RATIO_MAX_MOBILE: 1.5,
  },

  COLORS: {
    GRASS_A: '#3f8f3a',
    GRASS_B: '#377f33',
    GRASS_OUT: '#2f6e2c',
    LINE: 'rgba(255,255,255,0.92)',
    ACTIVE_RING: 0xffe14a,
    RECEIVER: 0xffffff,
    SKY: 0x0d1626,
  },
};
