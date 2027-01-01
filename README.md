# Fut Arc 3D · prototipo

Prototipo jugable de **fútbol arcade 3D, 5 contra 5**, hecho como prueba técnica del bucle central de un juego de fútbol: conducir, pasar, tirar, robar y marcar, contra una IA con portero. Corre directamente en el navegador con **Three.js** cargado por CDN (versión fija `0.170.0`), sin build step, y está listo para publicarse en **GitHub Pages**.

Los equipos (Rayos y Volcanes), los textos y todos los gráficos son originales y se generan por código: no hay marcas, nombres reales ni imágenes externas.

## Cómo se juega

Partido de 90 segundos (configurable en `js/config.js`). Controlas a los **Rayos** (azules), que atacan hacia la derecha en la cámara broadcast. El anillo amarillo marca a tu jugador y el cono blanco al receptor de pase sugerido.

### Teclado

| Tecla | Acción |
| --- | --- |
| `WASD` / Flechas | Mover (relativo a la cámara) |
| `Espacio` / `J` | Pase raso inteligente (elige el mejor compañero según hacia dónde apuntas; tiene buffer de input) |
| `U` | Pase filtrado elevado al espacio delante del compañero |
| `K` / `Enter` | Tiro: mantén para cargar la barra de potencia; si te pasas del máximo, el tiro sale más alto y disperso |
| `Shift` / `L` | Sprint (gasta stamina; se recupera al trotar) |
| `Q` / `Tab` | Cambiar al compañero más cercano al balón |
| `E` | Entrada / robo (con cooldown; si fallas, tu jugador tarda en recuperarse) |
| `C` | Cambiar cámara: Broadcast, Cercana, Cenital |
| `P` / `Esc` | Pausa |
| `R` | Reiniciar partido |
| `F1` | Overlay de depuración (FPS, vectores de velocidad, estado de IA por jugador, línea de pase elegida) |
| `M` | Silenciar o activar el sonido |

### Móvil (pantalla táctil)

- **Pulgar izquierdo:** joystick virtual flotante para moverte.
- **PASE:** toque corto para pase raso; mantener y soltar para pase filtrado elevado.
- **TIRO:** mantener para cargar y soltar para tirar.
- **SPRINT:** mantener.
- **CAMBIO / ROBO:** si un rival tiene el balón cerca, entra a robar; si no, cambia de jugador.
- **CAM** y **II** (arriba a la derecha): cambiar cámara y pausar.

Se juega mejor con el teléfono en horizontal.

## Estructura de archivos

```
fut-arc-3d-proto/
├── index.html        Estructura base: canvas, HUD, controles táctiles, pantallas, importmap de Three.js
├── .nojekyll         Evita que GitHub Pages procese el sitio con Jekyll
├── README.md
├── css/
│   └── styles.css    HUD estilo transmisión deportiva, responsive
└── js/
    ├── config.js     Constantes: cancha, física, velocidades, IA, tiempos, colores, formación
    ├── state.js      Estado global (fases, marcador, jugadores, balón, cámara, input) y flujo del partido
    ├── physics.js    Movimiento con dt clampeado, balón 3D (gravedad, efecto, botes), colisiones, postes, red, gol sin tunneling, pases, tiros y entradas
    ├── ai.js         Máquina de estados por jugador (portero, presión, coberturas, apoyos, desmarques) y control humano
    ├── render.js     Escena Three.js: césped procedural, arcos con red, estadio, jugadores, sombras, cámaras y debug
    ├── input.js      Teclado + joystick virtual y botones táctiles
    ├── ui.js         Marcador, reloj, potencia, stamina, minimapa, banner de gol, pausa, final y sonido sintetizado
    └── main.js       Game loop con requestAnimationFrame, inicialización y reinicio
```

### Decisiones técnicas

- **Sin build step:** módulos ES nativos con rutas relativas `./` y un `importmap` que apunta a `three@0.170.0` en jsDelivr.
- **Simulación separada del render:** `state.js`, `physics.js` y `ai.js` no tocan el DOM ni Three.js, así que se pueden probar en Node. El render traduce las coordenadas lógicas `(x, y, z)` (z = altura) a las de Three.js `(x, z, y)`.
- **Delta time clampeado** a 0,05 s para evitar saltos al cambiar de pestaña, y pausa automática si la pestaña se oculta.
- **Balón con sub-pasos** (máximo 12 cm por sub-paso) para no atravesar postes, y gol detectado con el segmento anterior → actual: sólo cuenta si el balón cruza entero la línea, entre los postes y bajo el travesaño.
- **Vallas perimetrales estilo arcade:** el balón rebota y el juego no se corta con saques de banda.
- **Sombra de profundidad** pegada al suelo bajo el balón que crece y se difumina con la altura, además de sombras suaves del sol para los jugadores.
- **Sonido sintetizado** con Web Audio (sin archivos), que arranca con el primer toque o tecla.

## Probarlo en tu computador

Los módulos ES no cargan desde `file://`, así que hay que servir la carpeta con cualquier servidor estático:

```bash
cd fut-arc-3d-proto
python3 -m http.server 8080
# abre http://localhost:8080
```

## Despliegue en GitHub Pages

Necesitas [Git](https://git-scm.com/) y la [GitHub CLI](https://cli.github.com/) (`gh auth login` una vez).

### 1. Crear el repositorio y subir el código

```bash
cd fut-arc-3d-proto
git init
git checkout -b main
git add .
git commit -m "Prototipo Fut Arc 3D"
gh repo create fut-arc-3d-proto --public --source . --remote origin --push
```

Si el repositorio ya existe (por ejemplo, creado como privado), cámbialo a público desde **Settings → General → Danger Zone → Change visibility**, o con:

```bash
gh repo edit <usuario>/fut-arc-3d-proto --visibility public --accept-visibility-change-consequences
```

### 2. Activar GitHub Pages desde `main` y la raíz `/`

Desde la web: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save**.

O con la CLI:

```bash
gh api -X POST repos/<usuario>/fut-arc-3d-proto/pages \
  -f "source[branch]=main" -f "source[path]=/"
```

En uno o dos minutos el juego queda en:

```
https://<usuario>.github.io/fut-arc-3d-proto/
```

### Opción: despliegue automático con GitHub Actions

Si prefieres Actions en vez de "Deploy from a branch", crea `.github/workflows/pages.yml` con este contenido y elige **Source: GitHub Actions** en Settings → Pages:

```yaml
name: Deploy Pages
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: .
      - id: deployment
        uses: actions/deploy-pages@v4
```

## Ajustar el juego

Todo el balance está en `js/config.js`: duración (`MATCH_SECONDS`), velocidades, fuerza de tiro, rozamiento del balón, alcance del portero, probabilidad de robo, colores y nombres de los equipos.
