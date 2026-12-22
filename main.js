// Visor Brum Brum: animacion 3D que arranca con el primer gesto de scroll y sigue sola + modo explorar. three.js r160 local, sin build.
// Tramos: armado (vista explotada que se junta) -> funcionamiento boton por boton -> juego (recorrido fisico de las dos
// pelotitas, precalculado en assets/juego_recorrido.json) -> modo explorar (cada boton trae su pelotita y la fisica corre en vivo).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { crearPista, Explorador } from './fisica.js';

const params = new URLSearchParams(location.search);
const WANT_SHADOWS = params.get('sombras') !== '0';
if (params.get('debug') === '1') document.body.classList.add('debug');
const MODEL_URL = params.get('modelo') || './assets/brumbrum.glb';
const FALLBACK_URL = './assets/brumbrum_sin_draco.glb';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FPS_CLIP = 24;
const FRAME_MIN = 1, FRAME_MAX = 1050; // juego_fin: el clip nunca se pasa de aca, queda ensamblado
const F_ARMADO_FIN = 250, F_FUNC_FIN = 546, F_JUEGO = 570; // markers v5
// El recorrido pasa del armado directo al juego, sin el tramo de funcionamiento boton por boton (280-522): en ese hueco
// todo queda en reposo, la camara va de la vista del armado a la del juego y la tabla se vuelve solida.
const SIN_FUNC = true;
const enHueco = (f) => SIN_FUNC && f > F_ARMADO_FIN && f < F_JUEGO;
const F_REPOSO = F_ARMADO_FIN + 8; // todo ensamblado y en reposo
const BTN_IDS = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'];
const BALL_SCALE_JUEGO = 2.2, BALL_SCALE_EXPLORAR = 2.2; // agrandado solo visual (la pelota real mide 6 mm)

const $ = (id) => document.getElementById(id);
const canvas = $('gl'), stageEl = $('stage');

// ---------- renderer / escena ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.setClearColor(0x000000, 0); // el fondo es el degradado de #stage (style.css)
if (WANT_SHADOWS) { renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; }

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8d8a82, 0.35));
const key = new THREE.DirectionalLight(0xfff4e6, 2.9);
key.position.set(-1.1, 2.4, 0.9);
scene.add(key);
const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
fill.position.set(1.5, -1.2, 1.2);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xcfe0ff, 1.1); // contraluz frio: despega los bordes negros del fondo
rim.position.set(1.4, 1.0, -1.8);
scene.add(rim);
if (WANT_SHADOWS) {
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0.1, far: 6 });
  key.shadow.radius = 4; key.shadow.normalBias = 0.0015; key.shadow.bias = -0.0004;
}

// ---------- piso: sombra proyectada + sombra de contacto difusa (solo se ven desde arriba) ----------
const piso = new THREE.Group(); piso.visible = false; scene.add(piso);
const pisoSombra = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: 0x1a1612, opacity: 0.24, depthWrite: false }));
pisoSombra.receiveShadow = true; pisoSombra.renderOrder = -2; piso.add(pisoSombra);
let pisoContacto = null, pisoY = 0;
function setupPiso(box) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), im = g.createImageData(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { // rectangulo de bordes muy difusos
    const e = (v) => { const t = Math.min(1, (1 - Math.abs(v / 127.5 - 1)) / 0.55); return t * t * (3 - 2 * t); };
    const i = (y * 256 + x) * 4; im.data[i] = 26; im.data[i + 1] = 22; im.data[i + 2] = 18; im.data[i + 3] = 255 * e(x) * e(y);
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = box.getSize(new THREE.Vector3()), m = box.getCenter(new THREE.Vector3());
  pisoContacto = new THREE.Mesh(new THREE.PlaneGeometry(s.x * 1.5, s.z * 1.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
  pisoContacto.position.set(m.x, 0.0005, m.z); pisoContacto.renderOrder = -1; piso.add(pisoContacto);
  pisoY = box.min.y - 0.002; piso.visible = true;
}
function updatePiso(frame) { // baja con la pila explotada y sube cuando se junta
  if (!pisoContacto) return;
  const d = frame < F_ARMADO_FIN ? explodeOffset('abajo_bloque', frame) : 0;
  piso.position.y = pisoY + d;
  const f = state.macroId ? 0.35 : 1, k = 1 + d / 0.3;
  pisoContacto.material.opacity = 0.5 * k * f; pisoSombra.material.opacity = 0.24 * f;
}
// si el equipo no llega, se baja la resolucion y despues se apagan las sombras (por debajo de 5 fps la pestana esta en segundo plano)
let lento = 0, calidad = 0;
function cuidarFps() {
  if (document.hidden || state.fps < 5 || state.fps >= 28) { lento = 0; return; }
  if (++lento < 3 || calidad > 1) return;
  lento = 0; calidad++;
  if (calidad === 1) { renderer.setPixelRatio(1); resize(); } else key.castShadow = false;
}

const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 30);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.7;
function setControlsMode(explore) {
  controls.enableZoom = explore; controls.enablePan = explore;
  controls.minDistance = explore ? 0.1 : 0.18; controls.maxDistance = explore ? 6 : 3.2;
  controls.touches = explore ? { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN } : { ONE: THREE.TOUCH.ROTATE };
  controls.zoomSpeed = 0.8;
  canvas.classList.toggle('explore', explore);
}
setControlsMode(false);

// ---------- estado ----------
const state = {
  loaded: false, mixer: null, actions: {}, time: 0, targetTime: 0, frame: 1, fps: 0,
  userHold: 0, userBlend: 0, userPose: null, dragging: false, debugFrame: null, snap: false,
  explore: false, hoverId: null, macroId: null, tween: null, saved: null,
  btnPoses: {}, follow: new THREE.Vector3(), followZoom: 1, solid: 0, semi: 1, press: {},
};
window.__bb = state; state.renderer = renderer; state.scene = scene; state.camera = camera; state.controls = controls;

// ---------- recorrido: armado con el scroll, despues automatico ----------
// El primer gesto hacia abajo (rueda, trackpad, swipe, flechas / AvPag / espacio) arranca el recorrido y sigue SOLO hasta el
// final (armado, vista del juego, juego) y entra a explorar; mientras corre, el scroll no hace nada. Al principio, una flechita abajo indica que hay que scrollear (hacer click en ella tambien arranca). En explorar la rueda / los dos dedos
// del trackpad giran la vista; el boton de arriba a la derecha (o flecha arriba) vuelve al principio.
let STOPS = []; // [cuadro, segundos para llegar desde el anterior]: el ritmo de cada tramo
let STOP_T = []; // segundo del recorrido en que se pasa por cada cuadro de STOPS
let T_ARMADO = 1; // segundo del recorrido en que termina el armado (hasta aca va con el scroll)
const GAME_RATE = 40, MIN_SEG = 1.4; // juego: cuadros por segundo (el recorrido esta a 24, se ve a ~1,7x)
const RAMP = 0.9, END_HOLD = 0.8; // segundos de arranque / frenado suave, y pausa en el ultimo cuadro antes de explorar
const ARMADO_PX = 1400; // pixeles de scroll para armar todo (rueda: ~14 muescas; trackpad: un par de deslizadas)
const SCRUB_MAX = 1.5, SCRUB_K = 5; // armado: velocidad maxima (x la del recorrido) y rapidez con que sigue al scroll
function buildStops(m) {
  const b = m.botones, G = rec ? rec.G0 : F_JUEGO, fin = rec ? rec.fin : 437;
  const S = [[FRAME_MIN, 0], [95, 2.0], [140, 1.5], [195, 1.6], [F_ARMADO_FIN, 1.7]]; // armado: grupo por grupo
  if (!SIN_FUNC) BTN_IDS.forEach((id, i) => S.push([b[id].frame_end + 2, i === 0 ? 2.6 : 2.0])); // funcionamiento: boton por boton
  S.push([F_JUEGO, SIN_FUNC ? 2.2 : 2.0]); // tabla solida, vista del juego
  // juego. Los tramos con el vuelo del elevador van casi a velocidad real para que se vea volar la pelota.
  for (const [g, seg] of (rec && rec.paradas) || [[80, 0], [160, 0], [216, 2.4], [280, 0], [362, 0], [fin, 2.8]]) S.push([G + g, seg]);
  S.push([FRAME_MAX, 1.8]); // la camara se aleja
  for (let i = 1; i < S.length; i++) if (!S[i][1]) S[i][1] = Math.max(MIN_SEG, (S[i][0] - S[i - 1][0]) / GAME_RATE);
  STOPS = S;
  STOP_T = [0]; for (let i = 1; i < S.length; i++) STOP_T.push(STOP_T[i - 1] + S[i][1]);
  T_ARMADO = STOP_T[S.findIndex((s) => s[0] === F_ARMADO_FIN)];
}
const guide = { p: FRAME_MIN, tau: 0, target: 0, el: 0, hold: 0, playing: false, explore: false, skip: 0 };
state.guide = guide;
const totalT = () => STOP_T[STOP_T.length - 1] || 1;
function frameAtT(t) {
  let i = 1;
  while (i < STOPS.length - 1 && t > STOP_T[i]) i++;
  const w = Math.min(1, Math.max(0, (t - STOP_T[i - 1]) / (STOP_T[i] - STOP_T[i - 1])));
  return lerp(STOPS[i - 1][0], STOPS[i][0], w);
}
function updateGuide(dt) {
  if (guide.skip > 0 && --guide.skip === 0) { guide.explore = guide.skipTo === 'end'; state.snap = false; canvas.classList.remove('fade'); }
  if (guide.explore || guide.skip) return;
  if (!guide.playing) { // armado: sigue al scroll
    const d = guide.target - guide.tau;
    if (Math.abs(d) > 1e-5) {
      const max = dt * SCRUB_MAX;
      guide.tau += reduceMotion ? d : Math.max(-max, Math.min(max, d * (1 - Math.exp(-dt * SCRUB_K))));
      if (Math.abs(guide.target - guide.tau) < 1e-4) guide.tau = guide.target;
    }
    if (guide.target >= T_ARMADO && guide.tau >= T_ARMADO - 0.004) { // armado completo: desde aca sigue solo
      guide.tau = T_ARMADO; guide.playing = true; guide.el = 0; guide.hold = 0;
      if (reduceMotion) { skipToEnd(); return; }
    }
    guide.p = frameAtT(guide.tau);
    return;
  }
  const T = totalT();
  if (guide.tau >= T) { // ultimo cuadro: una pausa corta y a explorar
    guide.hold += dt;
    if (guide.hold >= END_HOLD) { guide.playing = false; guide.explore = true; }
    return;
  }
  guide.el += dt;
  // velocidad 0..1: sube suave al arrancar y baja suave al llegar al final
  const vIn = Math.min(1, 0.12 + guide.el / RAMP), vOut = Math.min(1, 0.12 + 0.88 * (T - guide.tau) / RAMP);
  guide.tau = Math.min(T, guide.tau + dt * Math.min(vIn, vOut));
  guide.p = frameAtT(guide.tau);
}
const guideProgress = () => (guide.explore ? 1 : guide.tau / totalT());
// fundido corto y salto: 'end' = ultimo cuadro y explorar, 'start' = principio quieto
function jumpTo(where) {
  if (!state.loaded || guide.skip) return;
  guide.skip = -1; guide.skipTo = where;
  canvas.classList.add('fade');
  setTimeout(() => {
    guide.playing = false; guide.explore = false; guide.hold = 0;
    guide.tau = guide.target = where === 'end' ? totalT() : 0; guide.p = where === 'end' ? FRAME_MAX : FRAME_MIN;
    state.follow.set(0, 0, 0); state.followZoom = 1; state.userPose = null; state.userBlend = 0;
    state.snap = true; guide.skip = 2; // dos cuadros para dejar la camara en su lugar antes de seguir
  }, reduceMotion ? 0 : 260);
}
const skipToEnd = () => { if (!guide.explore) jumpTo('end'); };
const backToStart = () => { if (guide.explore) jumpTo('start'); };
// el primer scroll / swipe / tecla hacia abajo arranca el recorrido y desde ahi sigue SOLO (armado incluido) hasta explorar.
// true = se consume (la pagina contenedora no scrollea)
function scrub(px) {
  if (!state.loaded || state.debugFrame != null) return false;
  if (guide.explore || guide.playing || guide.skip) return true;
  if (px <= 0) return false; // en el principio hacia arriba: deja pasar el scroll
  state.userHold = 0;
  if (reduceMotion) { skipToEnd(); return true; }
  guide.playing = true; guide.el = 0; guide.hold = 0;
  return true;
}
// explorar: la rueda o los dos dedos del trackpad giran la camara alrededor del modelo (como arrastrar)
const _sph = new THREE.Spherical(), _off = new THREE.Vector3();
function orbitBy(dx, dy) {
  if (!state.explore || state.tween || state.dragging) return;
  _off.subVectors(camera.position, controls.target); _sph.setFromVector3(_off);
  _sph.theta += dx * 0.0045; _sph.phi = Math.max(0.08, Math.min(Math.PI - 0.08, _sph.phi + dy * 0.0045));
  _off.setFromSpherical(_sph); camera.position.copy(controls.target).add(_off);
}

addEventListener('wheel', (ev) => {
  if (ev.ctrlKey || ev.metaKey) return; // pellizco / ctrl+rueda: zoom de explorar (o del navegador)
  const k = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? innerHeight : 1, dx = ev.deltaX * k, dy = ev.deltaY * k;
  if (guide.explore) { if (state.explore) { orbitBy(dx, dy); ev.preventDefault(); } return; }
  if (Math.abs(dy) < Math.abs(dx) || !dy) return;
  if (scrub(dy)) ev.preventDefault();
}, { passive: false, capture: true });
let touchY = null;
addEventListener('touchstart', (ev) => { touchY = ev.touches.length === 1 ? ev.touches[0].clientY : null; }, { passive: true });
addEventListener('touchmove', (ev) => {
  if (touchY == null || state.explore || ev.touches.length !== 1) return; // en explorar un dedo gira la camara
  const y = ev.touches[0].clientY; scrub((touchY - y) * 2.2); touchY = y;
}, { passive: true });
addEventListener('touchend', () => { touchY = null; }, { passive: true });
addEventListener('keydown', (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || /input|textarea|select|button/i.test(ev.target.tagName)) return;
  const k = ev.key;
  const dir = (k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !ev.shiftKey)) ? 1 : (k === 'ArrowUp' || k === 'PageUp') ? -1 : 0;
  if (!dir) return;
  if (guide.explore) { if (dir < 0 && !ev.repeat) { backToStart(); ev.preventDefault(); } return; }
  if (scrub(dir * ARMADO_PX / 7)) ev.preventDefault();
});
$('exit').addEventListener('click', backToStart);
$('next').addEventListener('click', () => scrub(1)); // la flechita del principio: lo mismo que el primer scroll
// cartel del final: indica que los botones se pueden tocar. Queda hasta que se hace clic en un boton.
const tipEl = $('tip');
let tipDone = false;
function tipSeen() { if (state.explore && !tipDone) { tipDone = true; tipEl.classList.add('off'); } }
tipEl.textContent = matchMedia('(pointer: coarse)').matches ? 'Tocá los botones para ver cómo funcionan' : 'Hacé click en los botones para ver cómo funcionan';


const clampF = (f) => Math.min(FRAME_MAX, Math.max(FRAME_MIN, f));
const frameToTime = (f) => (clampF(f) - 1) / FPS_CLIP;
const smooth01 = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const lerp = (a, b, w) => a + (b - a) * w;

// ---------- camaras (orbitas: azimut, elevacion, distancia, objetivo) ----------
const DEG = Math.PI / 180;
const orb = (az, el, dist, x = 0, y = 0, z = 0, fov = 28) => ({ az, el, dist, target: new THREE.Vector3(x, y, z), fov });
function orbToPos(o, out) {
  out.set(Math.sin(o.az * DEG) * Math.cos(o.el * DEG), Math.sin(o.el * DEG), Math.cos(o.az * DEG) * Math.cos(o.el * DEG)).multiplyScalar(o.dist).add(o.target);
  return out;
}
// CAMARA QUIETA: una sola vista durante todo el armado; un paso suave a la vista del juego; en el juego queda quieta del
// lado de la pelota azul y cuando sale la roja cambia, suave, a la vista en espejo. La distancia la pone el encuadre
// automatico con cajas fijas por tramo (no cambia cuadro a cuadro), asi que entre esos movimientos no se mueve nada.
const POSE_ARMADO = orb(24, 46, 1, 0, -0.03, 0);
const AZ_JUEGO = 14, POSE_AZUL = orb(AZ_JUEGO, 64, 1, 0, -0.03, 0), POSE_ROJA = orb(-AZ_JUEGO, 64, 1, 0, -0.03, 0);
const CAMBIO_LADO = 50; // cuadros que tarda en cambiar de lado
const CAM_KEYS_SRC = [[1, POSE_ARMADO], [F_ARMADO_FIN, POSE_ARMADO]];
let camKeys = [];
function buildCamKeys(m) {
  const k = CAM_KEYS_SRC.slice();
  const b = m.botones;
  if (!SIN_FUNC) {
    for (const id of BTN_IDS) { k.push([b[id].frame_start, state.btnPoses[id]]); k.push([b[id].frame_end, state.btnPoses[id]]); }
    k.push([F_FUNC_FIN, orb(30, 40, 1.7)]);
  }
  const G = rec ? rec.G0 : F_JUEGO, cam = rec ? Math.min(rec.cambio, rec.fin) : 200;
  k.push([F_JUEGO + 4, POSE_AZUL], [G + cam, POSE_AZUL], [G + cam + CAMBIO_LADO, POSE_ROJA], [FRAME_MAX, POSE_ROJA]);
  k.sort((a, c) => a[0] - c[0]);
  camKeys = k;
}
const cur = { az: 0, el: 0, dist: 1, target: new THREE.Vector3(), fov: 28, pos: new THREE.Vector3() };
function poseAtFrame(frame, out) {
  let i = 0;
  while (i < camKeys.length - 2 && frame >= camKeys[i + 1][0]) i++;
  const [fa, A] = camKeys[i], [fb, B] = camKeys[i + 1];
  const w = fb > fa ? smooth01((frame - fa) / (fb - fa)) : 1;
  out.az = lerp(A.az, B.az, w); out.el = lerp(A.el, B.el, w); out.dist = lerp(A.dist, B.dist, w); out.fov = lerp(A.fov, B.fov, w);
  out.target.lerpVectors(A.target, B.target, w);
}

let viewW = 1, viewH = 1;
function applyFov(fovDeg) {
  const aspect = viewW / viewH;
  let f = fovDeg * DEG;
  if (aspect < 16 / 9) f = 2 * Math.atan(Math.tan(f / 2) * (16 / 9 / aspect) * (aspect < 1.1 ? 0.8 : 1));
  camera.fov = Math.min(80, f / DEG);
}
function resize() {
  viewW = Math.max(1, stageEl.clientWidth); viewH = Math.max(1, stageEl.clientHeight);
  renderer.setSize(viewW, viewH, false);
  camera.aspect = viewW / viewH;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stageEl);
addEventListener('resize', resize);

controls.addEventListener('start', () => { state.dragging = true; if (!state.explore) { state.userBlend = 1; state.userPose = null; } if (state.hoverId) setHover(null); });
controls.addEventListener('end', () => {
  state.dragging = false;
  if (!state.explore) { state.userHold = performance.now() + 1500; state.userPose = { pos: camera.position.clone(), target: controls.target.clone() }; }
});

// ---------- materiales: atenuar / resaltar / fantasma ----------
const fx = [];
const GRAY = new THREE.Color(0.62, 0.63, 0.64);
const TABLA_SEMI_OP = 0.28, DECAL_SEMI_OP = 0.45; // tabla durante el armado
const TABLE_SOLID = new THREE.Color().setRGB(0.03, 0.03, 0.036, THREE.SRGBColorSpace); // tablero_solido de markers (negro mate), apenas aclarado para que se lea
const btnMeshes = {}; // id -> mallas del boton (para el raycast)
const btnColor = {};
function setupFx(model, markers) {
  const btnSets = {};
  for (const id of BTN_IDS) { btnSets[id] = new Set(markers.botones[id].nodes); btnMeshes[id] = []; }
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false; // hilos/gomas se deforman por morph targets
    if (WANT_SHADOWS) { o.castShadow = true; o.receiveShadow = true; }
    const m = o.material.clone();
    o.material = m;
    m.envMapIntensity = 1;
    if (o.name === 'recogedor') { m.color.set('#29292c'); if (m.roughness !== undefined) m.roughness = 0.6; } // asoma afuera de la caja, abajo del logo: negro como la caja
    // colores del juego real (fotos): azul y rojo saturados, negros profundos
    if (/^mat_L\d/.test(m.name)) { m.color.set('#0d49d8'); m.roughness = 0.38; }
    else if (/^mat_R\d/.test(m.name)) { m.color.set('#d20a1c'); m.roughness = 0.38; }
    else if (m.name === 'caja_negra') { m.color.set('#1c1c1f'); m.roughness = 0.58; }
    else if (m.name === 'plastico_negro') { m.color.set('#242427'); m.roughness = 0.5; }
    else if (m.name === 'metal') m.roughness = 0.26;
    const isAcrylic = m.name === 'acrilico';
    if (isAcrylic) { m.side = THREE.FrontSide; m.depthWrite = false; o.renderOrder = 10; m.color.setRGB(0.22, 0.5, 0.72); m.opacity = 0.55; } // sin bordes ni caras traseras: se ve como UNA placa
    const isDecal = /^decal_/.test(o.name); // stickers y vinilos: planos finos pegados a una pieza
    if (isDecal) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; if (m.map) m.map.anisotropy = renderer.capabilities.getMaxAnisotropy(); o.castShadow = false; }
    const inBtn = {}; let anyBtn = false;
    for (const id of BTN_IDS) { inBtn[id] = btnSets[id].has(o.name) || (o.parent && btnSets[id].has(o.parent.name)); anyBtn ||= inBtn[id]; if (new RegExp('^boton_' + id + '_').test(o.name) || (inBtn[id] && /palanca_abajo|bloque_golpeador|octogono/.test(o.name))) btnMeshes[id].push(o); }
    for (const id of BTN_IDS) if (m.name === 'mat_' + id && !btnColor[id]) btnColor[id] = m.color.clone();
    let up = false; for (let p = o; p; p = p.parent) if (p.name === 'Arriba' || p.name === 'Tabla') up = true;
    const isBall = /pelota/i.test(o.name) || (o.parent && /pelota/i.test(o.parent.name));
    fx.push({
      mesh: o, mat: m, up: up && !anyBtn && !isBall, isBall, isTabla: isAcrylic, isDecal, decalTabla: o.name === 'decal_tabla', inBtn, d: 0, g: 0, hl: 0, lastKey: '',
      base: { color: m.color.clone(), opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite },
      tint: /^mat_/.test(m.name),
    });
  });
}
function applyFx(r) {
  const { mat, base } = r;
  const sol = r.isTabla ? state.solid : 0;
  // armado (semi): la tabla con su color real (negra + vinilo del circuito) pero semitransparente, para ver lo de abajo.
  // funcionamiento: acrilico translucido. Juego: solida, con el vinilo.
  const semi = (r.isTabla || r.decalTabla) ? state.semi * (1 - state.solid) : 0;
  let op = base.opacity + (1 - base.opacity) * sol;
  if (r.isTabla) op += (TABLA_SEMI_OP - op) * semi;
  if (r.decalTabla) op = Math.max(state.solid, DECAL_SEMI_OP * semi);
  op *= (1 - (r.isTabla ? 0.55 : 0.82) * r.g) * (1 - 0.72 * r.d);
  const dark = Math.max(sol, r.isTabla ? state.semi : 0); // negra todo el paso semitransparente -> solida (antes a mitad de camino asomaba el celeste del acrilico)
  const k = op.toFixed(3) + '|' + r.d.toFixed(3) + '|' + r.hl.toFixed(3) + '|' + sol.toFixed(3) + '|' + semi.toFixed(3);
  if (k === r.lastKey) return;
  r.lastKey = k;
  mat.opacity = op;
  const faded = r.g > 0.01 || r.d > 0.01;
  const transparent = base.transparent || op < 0.999;
  if (mat.transparent !== transparent) { mat.transparent = transparent; mat.needsUpdate = true; }
  if (WANT_SHADOWS) r.mesh.castShadow = !r.isDecal && !/^(metal|hilo)$/.test(mat.name) && op > 0.6; // lo translucido y lo fantasma no hacen sombra
  mat.depthWrite = (base.depthWrite || sol > 0.5) && !faded;
  mat.color.copy(base.color);
  if (dark > 0) mat.color.lerp(TABLE_SOLID, dark);
  mat.color.lerp(GRAY, 0.7 * r.d);
  if (r.isTabla) { r.mesh.renderOrder = sol > 0.5 ? 0 : 10; if (mat.roughness !== undefined) mat.roughness = 1 * (1 - dark) + 0.5 * dark; }
  if (r.tint) mat.emissive.copy(base.color).multiplyScalar(0.22 * r.hl);
  if (!r.isTabla) r.mesh.renderOrder = r.decalTabla && semi > 0.01 && sol < 0.5 ? 11 : r.g > 0.01 ? 5 : r.d > 0.01 ? 4 : 0; // el vinilo se dibuja despues de la tabla
}
function updateFx(activeId, ghost, dt) {
  const k = (reduceMotion || state.snap) ? 1 : 1 - Math.exp(-dt / 0.1); // ~300 ms
  for (const r of fx) {
    const gT = ghost && r.up ? 1 : 0;
    const dT = activeId && !state.keepAll && !r.inBtn[activeId] && !r.isBall ? 1 : 0;
    const hT = activeId && r.inBtn[activeId] ? 1 : 0;
    r.g += (gT - r.g) * k; r.d += (dT - r.d) * k; r.hl += (hT - r.hl) * k;
    if (Math.abs(r.g - gT) < 0.002) r.g = gT;
    if (Math.abs(r.d - dT) < 0.002) r.d = dT;
    if (Math.abs(r.hl - hT) < 0.002) r.hl = hT;
    applyFx(r);
  }
}

// ---------- animacion: un clip base + uno por boton (cada mecanismo se puede mover por su cuenta) ----------
function setupActions(model, clip, markers) {
  const owner = new Map();
  for (const id of BTN_IDS) for (const n of [...markers.botones[id].nodes, ...markers.botones[id].empties]) owner.set(n, id);
  const groups = { base: [] }; for (const id of BTN_IDS) groups[id] = [];
  for (const tr of clip.tracks) groups[owner.get(THREE.PropertyBinding.parseTrackName(tr.name).nodeName) || 'base'].push(tr);
  state.mixer = new THREE.AnimationMixer(model);
  for (const k of Object.keys(groups)) { const a = state.mixer.clipAction(new THREE.AnimationClip(k, clip.duration, groups[k])); a.play(); state.actions[k] = a; }
}
// cuadro del clip para el mecanismo base y para cada boton (null: el mismo cuadro)
function applyPose(baseFrame, btnFrames) {
  state.actions.base.time = frameToTime(baseFrame);
  for (const id of BTN_IDS) state.actions[id].time = frameToTime(btnFrames ? btnFrames[id] : baseFrame);
  state.mixer.update(0);
}
// presion (0..1) -> cuadro del tramo de funcionamiento donde el boton esta asi de apretado (medido sobre el giro del boton)
const pressTable = {}, btnNode = {}, btnRest = {};
function setupPress(model, markers) {
  applyPose(F_REPOSO);
  for (const id of BTN_IDS) { btnNode[id] = model.getObjectByName('boton_' + id); btnRest[id] = btnNode[id].quaternion.clone(); }
  for (const id of BTN_IDS) {
    const fs = markers.botones[id].frame_start, rows = [];
    for (let f = fs; f <= fs + 12.001; f += 0.25) {
      const fr = {}; for (const j of BTN_IDS) fr[j] = j === id ? f : F_REPOSO;
      applyPose(F_REPOSO, fr);
      rows.push([f, btnNode[id].quaternion.angleTo(btnRest[id])]);
    }
    let mx = 0; for (const r of rows) { mx = Math.max(mx, r[1]); r[1] = mx; }
    for (const r of rows) r[1] /= mx || 1;
    pressTable[id] = { rows, full: mx };
  }
  applyPose(F_REPOSO);
}
function frameForPress(id, p) {
  const { rows } = pressTable[id];
  if (p <= 0) return rows[0][0];
  for (let i = 1; i < rows.length; i++) if (rows[i][1] >= p) { const a = rows[i - 1], b = rows[i]; return a[0] + (b[0] - a[0]) * ((p - a[1]) / Math.max(1e-6, b[1] - a[1])); }
  return rows[rows.length - 1][0];
}
function measurePress() { for (const id of BTN_IDS) state.press[id] = Math.min(1, btnNode[id].quaternion.angleTo(btnRest[id]) / (pressTable[id].full || 1)); }

// ---------- armado: vista explotada (todo esta siempre, separado en altura, y se junta con el scroll) ----------
// desde arriba: infraestructura, mecanismos de arriba, tabla (centro), mecanismos de abajo, caja contenedora.
const EXPLODE = { arriba_infra: 0.42, arriba_moviles: 0.2, tabla: 0, abajo_bloque: -0.22, lateral: 0 };
const STAGES = { arriba_moviles: [30, 95], arriba_infra: [70, 140], abajo_bloque: [125, 195], tabla: [0, 1], lateral: [0, 1] };
// la canaleta blanca y la bandejita negra (con los dos tacos que la sostienen) no estan al principio: entran juntas deslizandose
// desde el costado derecho justo antes que las paredes de la caja, ya a su altura final
const LATERALES = ['canaleta', 'recogedor', 'liston_L3', 'liston_R3'], LATERAL = [146, 180], LATERAL_DESLIZ = 0.4;
// la CAJA no esta al principio: al final del armado entra pared por pared, cada una deslizandose desde su costado
// (el piso, si tiene, sube desde abajo). [lado, cuadro en que aparece, cuadro en que llega]. El frente (logo de F1) es el ultimo.
const CAJA_PAREDES = [['piso', 180, 196], ['-z', 180, 206], ['-x', 190, 216], ['+x', 200, 226], ['+z', 212, 244]];
const CAJA_DESLIZ = 0.32; // metros desde donde entra cada pared
const cajaPartes = [];
const explodeNodes = [];
function setupExplode(model, markers) {
  applyPose(F_REPOSO); model.updateMatrixWorld(true);
  // desplazamiento de cada pared de la caja en el espacio de la caja, con la caja en reposo (la animacion le cambia la escala)
  for (const p of cajaPartes) { const c = p.o.parent, p0 = c.getWorldPosition(new THREE.Vector3()); p.dir.copy(c.worldToLocal(p0.clone().add(p.W))).sub(c.worldToLocal(p0.clone())); }
  const groupOf = new Map();
  for (const c of markers.conjuntos) if (c.name in EXPLODE) for (const n of c.nodes) groupOf.set(n, LATERALES.includes(n) ? 'lateral' : c.name);
  for (const [n, g] of groupOf) {
    const o = model.getObjectByName(n); if (!o || !o.parent) continue;
    let anc = null; for (let p = o.parent; p; p = p.parent) if (groupOf.has(p.name)) { anc = groupOf.get(p.name); break; }
    const wp = o.getWorldPosition(new THREE.Vector3());
    const a = o.parent.worldToLocal(wp.clone()), b = o.parent.worldToLocal(wp.clone().add(new THREE.Vector3(0, 1, 0)));
    const lado = g === 'lateral' ? o.parent.worldToLocal(wp.clone().add(new THREE.Vector3(LATERAL_DESLIZ, 0, 0))).sub(a) : null;
    explodeNodes.push({ o, g, anc, base: o.position.clone(), dir: b.sub(a), lado });
  }
}
let tablaBorde = null;
function setupTablaBorde(model) {
  const t = model.getObjectByName('tablero'); if (!t || !t.geometry) return;
  const m = new THREE.LineBasicMaterial({ color: 0x5f7f99, transparent: true, opacity: 0.9, depthWrite: false });
  tablaBorde = new THREE.LineSegments(new THREE.EdgesGeometry(t.geometry, 25), m);
  tablaBorde.renderOrder = 11; tablaBorde.raycast = () => {};
  t.add(tablaBorde);
}
function explodeOffset(g, frame) {
  const [a, b] = STAGES[g];
  return EXPLODE[g] * (1 - smooth01((frame - a) / (b - a)));
}
// corta la malla de la caja en paredes (por la posicion y la normal de cada triangulo) y le pasa a cada pared sus stickers
function splitCaja(model) {
  const caja = model.getObjectByName('caja'); if (!caja || !caja.isMesh) return;
  const g0 = caja.geometry.index ? caja.geometry.toNonIndexed() : caja.geometry.clone();
  g0.computeBoundingBox(); const bb = g0.boundingBox, ctr = bb.getCenter(new THREE.Vector3()), half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const ax = ['x', 'y', 'z'], v = ax.reduce((p, q) => (half[q] < half[p] ? q : p)); // el eje corto es el vertical
  const [ha, hb] = ax.filter((q) => q !== v);
  const pos = g0.attributes.position, nor = g0.attributes.normal, n = pos.count / 3, lado = new Array(n);
  const P = new THREE.Vector3(), N = new THREE.Vector3(), t = new THREE.Vector3();
  const sideOf = (q, s) => (s > 0 ? '+' : '-') + q;
  for (let i = 0; i < n; i++) {
    P.set(0, 0, 0); N.set(0, 0, 0);
    for (let j = 0; j < 3; j++) { P.add(t.fromBufferAttribute(pos, i * 3 + j)); if (nor) N.add(t.fromBufferAttribute(nor, i * 3 + j)); }
    P.multiplyScalar(1 / 3); N.normalize();
    const ua = (P[ha] - ctr[ha]) / half[ha], ub = (P[hb] - ctr[hb]) / half[hb];
    lado[i] = Math.abs(N[v]) > 0.9 && Math.max(Math.abs(ua), Math.abs(ub)) < 0.85 ? 'piso' : Math.abs(ua) >= Math.abs(ub) ? sideOf(ha, ua) : sideOf(hb, ub);
  }
  caja.updateWorldMatrix(true, false);
  // los lados se nombran en coordenadas del mundo (x / z de three) para que coincidan con CAJA_PAREDES
  const mundo = (s) => { if (s === 'piso') return s; const d = new THREE.Vector3(); d[s[1]] = s[0] === '+' ? 1 : -1; d.transformDirection(caja.matrixWorld); return Math.abs(d.x) > Math.abs(d.z) ? (d.x > 0 ? '+x' : '-x') : (d.z > 0 ? '+z' : '-z'); };
  const grupos = new Map();
  for (let i = 0; i < n; i++) { const k = lado[i]; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(i); }
  for (const [k, tris] of grupos) {
    const g = new THREE.BufferGeometry();
    for (const [name, at] of Object.entries(g0.attributes)) {
      const it = at.itemSize, arr = new at.array.constructor(tris.length * 3 * it);
      tris.forEach((tIdx, o) => arr.set(at.array.subarray(tIdx * 3 * it, tIdx * 3 * it + 3 * it), o * 3 * it));
      g.setAttribute(name, new THREE.BufferAttribute(arr, it, at.normalized));
    }
    const mesh = new THREE.Mesh(g, caja.material); mesh.name = 'caja_' + k;
    caja.add(mesh);
    const lw = mundo(k), W = lw === 'piso' ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(lw[1] === 'x' ? (lw[0] === '+' ? 1 : -1) : 0, 0, lw[1] === 'z' ? (lw[0] === '+' ? 1 : -1) : 0);
    const spec = CAJA_PAREDES.find((c) => c[0] === lw) || CAJA_PAREDES[0];
    cajaPartes.push({ o: mesh, lado: lw, W: W.multiplyScalar(CAJA_DESLIZ), dir: new THREE.Vector3(), a: spec[1], b: spec[2] }); // dir: en setupExplode
  }
  // stickers: cada uno va con la pared en la que esta pegado
  for (const ch of caja.children.slice()) {
    if (!/^decal_/.test(ch.name)) continue;
    ch.geometry.computeBoundingBox(); const c = ch.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(ch.matrix);
    const ua = (c[ha] - ctr[ha]) / half[ha], ub = (c[hb] - ctr[hb]) / half[hb];
    const k = Math.abs(ua) >= Math.abs(ub) ? sideOf(ha, ua) : sideOf(hb, ub);
    const wall = cajaPartes.find((p) => p.o.name === 'caja_' + k); if (wall) wall.o.add(ch);
  }
  // la malla original queda vacia (el nodo sigue, por si la animacion lo mueve)
  const vacia = new THREE.BufferGeometry(); vacia.setAttribute('position', new THREE.Float32BufferAttribute([], 3)); caja.geometry = vacia;
  state.cajaPartes = cajaPartes.map((p) => p.lado + ' ' + p.a + '-' + p.b + ' tris ' + grupos.get(p.o.name.slice(5)).length);
}
function applyExplode(frame) {
  for (const p of cajaPartes) {
    const w = smooth01((frame - p.a) / (p.b - p.a)), on = frame >= p.a;
    p.o.visible = on; p.o.position.copy(p.dir).multiplyScalar(on ? 1 - w : 0); // escondida espera en su lugar (no agranda el encuadre)
  }
  for (const e of explodeNodes) {
    const d = explodeOffset(e.g, frame) - (e.anc ? explodeOffset(e.anc, frame) : 0);
    e.o.position.copy(e.base).addScaledVector(e.dir, d);
    if (e.lado) { const on = frame >= LATERAL[0]; e.o.visible = on; if (on) e.o.position.addScaledVector(e.lado, 1 - smooth01((frame - LATERAL[0]) / (LATERAL[1] - LATERAL[0]))); }
  }
}

// ---------- hilos: marcas que corren a lo largo de todo el hilo cuando el boton tira ----------
const hilos = []; state.hilos = hilos;
function arcLength(mesh) {
  const geo = mesh.geometry, pos = geo.attributes.position, n = pos.count;
  const keys = new Map(), weld = new Int32Array(n), P = [];
  for (let i = 0; i < n; i++) {
    const k = Math.round(pos.getX(i) * 2e4) + ',' + Math.round(pos.getY(i) * 2e4) + ',' + Math.round(pos.getZ(i) * 2e4);
    let w = keys.get(k); if (w === undefined) { w = P.length / 3; keys.set(k, w); P.push(pos.getX(i), pos.getY(i), pos.getZ(i)); }
    weld[i] = w;
  }
  const m = P.length / 3, adj = Array.from({ length: m }, () => new Set());
  const idx = geo.index ? geo.index.array : null, cnt = idx ? idx.length : n;
  for (let t = 0; t + 2 < cnt; t += 3) {
    const v = [0, 1, 2].map((j) => weld[idx ? idx[t + j] : t + j]);
    for (let j = 0; j < 3; j++) { adj[v[j]].add(v[(j + 1) % 3]); adj[v[(j + 1) % 3]].add(v[j]); }
  }
  const len = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
  const dijkstra = (src) => { // monticulo binario simple
    const d = new Float64Array(m).fill(Infinity), heap = [[0, src]]; d[src] = 0;
    while (heap.length) {
      const top = heap[0], last = heap.pop();
      if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === i) break; [heap[i], heap[s]] = [heap[s], heap[i]]; i = s; } }
      const [du, u] = top; if (du > d[u]) continue;
      for (const v of adj[u]) { const nd = du + len(u, v); if (nd < d[v]) { d[v] = nd; heap.push([nd, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } } }
    }
    return d;
  };
  const far = (d) => { let b = 0; for (let i = 0; i < m; i++) if (d[i] !== Infinity && d[i] > d[b]) b = i; return b; };
  const A = far(dijkstra(0)), dA = dijkstra(A), B = far(dA);
  const pt = (i) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
  return { s: Float32Array.from({ length: n }, (_, i) => (dA[weld[i]] === Infinity ? 0 : dA[weld[i]])), A: pt(A), B: pt(B), L: dA[B] };
}
function setupHilos(model, markers) {
  applyPose(F_REPOSO); model.updateMatrixWorld(true);
  const tornillo = {};
  for (const id of BTN_IDS) tornillo[id] = model.getObjectByName('boton_' + id + '_tornillo').getWorldPosition(new THREE.Vector3());
  for (const r of fx) {
    const o = r.mesh; if (!/^hilo_/.test(o.name)) continue;
    const id = BTN_IDS.find((j) => markers.botones[j].nodes.includes(o.name)); if (!id) continue;
    const a = arcLength(o), sc = o.getWorldScale(new THREE.Vector3()).x;
    const nearA = o.localToWorld(a.A.clone()).distanceTo(tornillo[id]) < o.localToWorld(a.B.clone()).distanceTo(tornillo[id]);
    const s = a.s.map((v) => (nearA ? v : a.L - v) * sc); // distancia medida desde la punta del boton
    o.geometry.setAttribute('aS', new THREE.BufferAttribute(s, 1));
    // cuanto tira el boton: lo que se mueve la punta del hilo del lado del boton entre reposo y boton a fondo
    let i0 = 0; for (let i = 1; i < s.length; i++) if (s[i] < s[i0]) i0 = i;
    const v0 = o.localToWorld(o.getVertexPosition(i0, new THREE.Vector3()));
    const fr = {}; for (const j of BTN_IDS) fr[j] = j === id ? frameForPress(id, 1) : F_REPOSO;
    applyPose(F_REPOSO, fr); model.updateMatrixWorld(true);
    const v1 = o.localToWorld(o.getVertexPosition(i0, new THREE.Vector3()));
    applyPose(F_REPOSO); model.updateMatrixWorld(true);
    const travel = Math.max(0.006, v0.distanceTo(v1));
    const u = { uShift: { value: 0 }, uMark: { value: 0.25 }, uPeriod: { value: 0.008 }, uMarkColor: { value: new THREE.Color(0.78, 0.78, 0.8) } };
    const m = r.mat;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute float aS;\nvarying float vS;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vS = aS;');
      sh.fragmentShader = 'uniform float uShift;\nuniform float uMark;\nuniform float uPeriod;\nuniform vec3 uMarkColor;\nvarying float vS;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  { float ph = fract((vS + uShift) / uPeriod);
    float band = smoothstep(0.0, 0.07, ph) * (1.0 - smoothstep(0.43, 0.5, ph));
    diffuseColor.rgb = mix(diffuseColor.rgb, uMarkColor, band * uMark);
    totalEmissiveRadiance += uMarkColor * band * uMark * 0.45; }`);
    };
    m.customProgramCacheKey = () => 'hilo-marcas';
    m.needsUpdate = true;
    hilos.push({ r, id, u, travel });
  }
}
const _mc = new THREE.Color();
function updateHilos() {
  for (const h of hilos) {
    h.u.uShift.value = h.travel * (state.press[h.id] || 0); // al tirar, cada punto del hilo avanza hacia el boton
    h.u.uMark.value = 0.25 + 0.6 * h.r.hl;
    h.u.uMarkColor.value.setRGB(0.78, 0.78, 0.8).lerp(btnColor[h.id] ? _mc.copy(btnColor[h.id]).multiplyScalar(1.6) : _mc.setRGB(1, 1, 1), h.r.hl);
  }
}

// ---------- pelotitas ----------
// Coordenadas de Blender (X, Y hacia el podio, Z arriba); en el GLB x=X, y=Z, z=-Y.
const balls = { L: null, R: null, X: null, Xv: null }; // juego L y R; X: la del modo explorar; Xv: la anterior que se desvanece
function makeXray(ballMesh) {
  // siempre visible: si una pieza la tapa (tapa de la canaleta, tabla, podio) se dibuja su silueta por encima
  const m = new THREE.MeshBasicMaterial({ color: 0xf4f4f6, transparent: true, opacity: 0.75, depthFunc: THREE.GreaterDepth, depthWrite: false });
  const x = new THREE.Mesh(ballMesh.geometry, m); x.renderOrder = 20; x.frustumCulled = false; x.raycast = () => {};
  ballMesh.add(x);
}
function setupBalls(model) {
  for (const k of ['L', 'R']) {
    const o = model.getObjectByName('pelota_' + k); if (!o) continue;
    balls[k] = { obj: o, s0: new THREE.Vector3(1, 1, 1) }; makeXray(o); // en el GLB la escala de reposo es casi 0 (las ocultaba el clip)
  }
  if (balls.L) for (const k of ['X', 'Xv']) {
    const o = balls.L.obj.clone(false); o.material = balls.L.obj.material.clone(); o.name = 'pelota_explorar_' + k;
    balls.L.obj.parent.add(o); makeXray(o); balls[k] = { obj: o, s0: balls.L.s0.clone() };
  }
}
const _bw = new THREE.Vector3();
function placeBall(k, x, y, z, scale) {
  const B = balls[k]; if (!B) return;
  if (scale <= 0.001) { B.obj.visible = false; return; }
  B.obj.visible = true;
  _bw.set(x, z, -y); if (B.obj.parent) B.obj.parent.worldToLocal(_bw);
  B.obj.position.copy(_bw);
  B.obj.scale.copy(B.s0).multiplyScalar(scale);
}
// recorrido del juego precalculado
let rec = null;
const recP = fetch('./assets/juego_recorrido.json').then((r) => r.json()).then((d) => {
  rec = d; rec.entra = {};
  for (const k of Object.keys(d.bolas)) { const a = d.bolas[k]; let f = 0; while (f < d.cuadros && !a[f * 4 + 3]) f++; rec.entra[k] = f; }
  // la camara cambia de lado (a la vista de la roja) cuando despega la azul
  const ev = d.eventos.find((e) => e[1] === 'entra R'), evE = d.eventos.find((e) => /^elevador/.test(e[1]));
  rec.cambio = ev ? Math.max(ev[0], evE ? evE[0] + 12 : 0) : d.cuadros; // cambio de lado: apenas despega la azul, termina antes del flipper rojo
  rec.fin = Math.min(d.cuadros - 30, d.eventos[d.eventos.length - 1][0] + 45); // la ultima pelota ya entro al podio
  // ritmo del juego: GAME_RATE salvo el golpecito del segundo flipper y el vuelo del elevador, que van mas lentos (cerca de
  // la velocidad real) para que se vean. [cuadro del juego, segundos para llegar desde el anterior]
  const lentos = [];
  for (const [f, n] of d.eventos) {
    if (/^golpecito/.test(n)) lentos.push([f - 4, f + 22, 26]);
    if (/^elevador/.test(n)) lentos.push([f - 2, f + 26, 26]);
  }
  lentos.sort((a, b) => a[0] - b[0]);
  const P = []; let ult = 0;
  for (const [a, b, fps] of lentos) {
    if (b <= ult || a >= rec.fin) continue;
    if (a > ult) P.push([a, (a - ult) / GAME_RATE]);
    const fin = Math.min(b, rec.fin); P.push([fin, (fin - Math.max(a, ult)) / fps]); ult = fin;
  }
  if (rec.fin > ult) P.push([rec.fin, (rec.fin - ult) / GAME_RATE]);
  rec.paradas = P;
}).catch((e) => console.warn('sin recorrido del juego', e));
function recBall(k, gi, out) {
  const a = rec.bolas[k], n = rec.cuadros, f0 = Math.max(0, Math.min(n - 1, Math.floor(gi))), f1 = Math.min(n - 1, f0 + 1), w = Math.max(0, Math.min(1, gi - f0));
  for (let j = 0; j < 3; j++) out[j] = lerp(a[f0 * 4 + j], a[f1 * 4 + j], w);
  out[3] = smooth01((gi - rec.entra[k]) / 8); // aparece afuera de la caja, antes de entrar por la ventana
  return out;
}
const recPress = (id, gi) => { const a = rec.botones[id], n = rec.cuadros, f0 = Math.max(0, Math.min(n - 1, Math.floor(gi))), f1 = Math.min(n - 1, f0 + 1); return lerp(a[f0], a[f1], Math.max(0, Math.min(1, gi - f0))); };

// fisica en vivo del modo explorar
let pista = null, explorador = null;
const exState = { want: null, idle: 0, cambio: 0, vis: 0, viejo: null, viejoT: 0 };
fetch('./assets/pista_colisiones.json').then((r) => r.json()).then((d) => { pista = crearPista(d); explorador = new Explorador(pista); }).catch((e) => console.warn('sin pista_colisiones', e));

// ---------- encuadre de cada boton ----------
function computeBtnPoses(model) {
  applyPose(F_REPOSO); model.updateMatrixWorld(true);
  for (const id of BTN_IDS) {
    const box = new THREE.Box3();
    for (const r of fx) if (r.inBtn[id] && !/^(piton|tornillo_madera|hilo)/.test(r.mesh.name)) box.expandByObject(r.mesh);
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const dist = Math.min(1.25, Math.max(0.75, size.length() * 1.7));
    // funcionamiento: desde abajo, casi perpendicular a la tabla y con la tabla entera en cuadro (apenas corrida hacia el mecanismo)
    state.btnPoses[id] = orb(id[0] === 'L' ? -15 : 15, -48, 1.3, c.x * 0.25, -0.03, c.z * 0.25);
    state.btnPoses[id + 'macro'] = orb(id[0] === 'L' ? -38 : 38, -22, Math.max(0.5, dist * 0.7), c.x, c.y, c.z);
  }
}

// ---------- modo explorar: hover / clic ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  let best = null, bd = Infinity;
  for (const id of BTN_IDS) {
    const hit = raycaster.intersectObjects(btnMeshes[id], false)[0];
    if (hit && hit.distance < bd) { bd = hit.distance; best = id; }
  }
  return best;
}
function setHover(id) {
  state.hoverId = id;
  canvas.style.cursor = id ? 'pointer' : '';
}
let down = null;
canvas.addEventListener('pointermove', (ev) => {
  if (!state.explore || state.dragging || ev.pointerType === 'touch' || state.macroId) { if (state.macroId && state.explore && ev.pointerType !== 'touch') canvas.style.cursor = pick(ev) ? 'pointer' : ''; return; }
  setHover(pick(ev));
});
canvas.addEventListener('pointerleave', () => { if (!state.macroId) setHover(null); });
canvas.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (ev) => {
  if (!state.explore || !down) return;
  const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y), dtms = performance.now() - down.t;
  down = null;
  if (moved > 6 || dtms > 600) return;
  const id = pick(ev);
  if (id) enterMacro(id); else if (state.macroId) exitMacro();
});
addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && state.macroId) exitMacro(); });
function startTween(toPos, toTarget, dur) {
  state.tween = { t: 0, dur: reduceMotion ? 0.01 : dur, fp: camera.position.clone(), ft: controls.target.clone(), tp: toPos.clone(), tt: toTarget.clone() };
}
// clic en un boton: se repite su escena (mas lenta y con el resto en fantasma para ver los hilos). Si no habia ningun
// boton elegido, la camara se acerca al mecanismo (zoom y cambio de perspectiva); pasar de un boton a otro no la mueve.
// Al soltar (clic afuera / Esc) vuelve a donde estaba el usuario.
function enterMacro(id) {
  tipSeen();
  if (!state.macroId) {
    state.saved = { pos: camera.position.clone(), target: controls.target.clone() };
    const p = state.btnPoses[id + 'macro'];
    startTween(orbToPos(p, new THREE.Vector3()), p.target, 0.9);
  }
  state.macroId = id; setHover(null);
}
function exitMacro() {
  state.macroId = null;
  if (state.saved) { startTween(state.saved.pos, state.saved.target, 0.9); state.saved = null; }
}
function setExplore(on) {
  if (on === state.explore) return;
  state.explore = on;
  setControlsMode(on);
  exState.want = null;
  if (explorador) explorador.cancelar();
  if (on) { state.userPose = null; state.userBlend = 0; tipDone = false; tipEl.classList.remove('off'); }
  else {
    if (state.macroId) { state.macroId = null; state.saved = null; }
    setHover(null); state.tween = null;
    state.userPose = { pos: camera.position.clone(), target: controls.target.clone() }; state.userBlend = 1; state.userHold = 0;
  }
}

// ---------- botones de zoom (+ / -) ----------
// En el recorrido escalan la distancia de la camara guionada; en explorar acercan/alejan la camara del usuario.
const zoom = { k: 1, cur: 1, anim: null };
function zoomBy(f) {
  if (state.explore) {
    const dist = camera.position.distanceTo(controls.target), base = zoom.anim ? zoom.anim.to : dist; // clics seguidos se acumulan
    state.tween = null;
    zoom.anim = { from: dist, to: THREE.MathUtils.clamp(base * f, controls.minDistance, controls.maxDistance), t: 0 };
  } else zoom.k = THREE.MathUtils.clamp(zoom.k * f, 0.45, 2.5);
}
$('zoom-in').addEventListener('click', () => zoomBy(1 / 1.25));
$('zoom-out').addEventListener('click', () => zoomBy(1.25));
addEventListener('keydown', (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || /input|textarea/i.test(ev.target.tagName)) return;
  if (ev.key === '+' || ev.key === '=') zoomBy(1 / 1.25); else if (ev.key === '-') zoomBy(1.25);
});

// Pellizco del trackpad (llega como ctrl+rueda) o ctrl+rueda: zoom propio, fuerte y directo (el de OrbitControls casi no se
// movia con el trackpad). En explorar acerca/aleja la camara del usuario; en el recorrido escala la distancia guionada.
// La rueda / los dos dedos sin pellizco giran la vista en explorar (ver orbitBy), asi que OrbitControls no recibe la rueda.
const PINCH_K = 0.012; // un pellizco entero (~100-150 de deltaY) aleja o acerca unas 3-6 veces
canvas.addEventListener('wheel', (ev) => {
  ev.stopImmediatePropagation();
  if (!(ev.ctrlKey || ev.metaKey) || !state.loaded) return;
  ev.preventDefault(); // sin esto el navegador hace zoom de la pagina
  const d = (ev.deltaMode === 1 ? 16 : 1) * ev.deltaY, f = Math.exp(Math.max(-40, Math.min(40, d)) * PINCH_K);
  if (state.explore) {
    zoom.anim = null; state.tween = null;
    _zv.subVectors(camera.position, controls.target);
    _zv.setLength(THREE.MathUtils.clamp(_zv.length() * f, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(_zv);
  } else zoom.k = THREE.MathUtils.clamp(zoom.k * f, 0.45, 2.5);
}, { capture: true, passive: false });
const _zv = new THREE.Vector3();

// ---------- carga ----------
const loaderEl = $('loader'), loaderBar = $('loader-bar'), loaderText = $('loader-text');
function setProgress(f, text) { loaderBar.style.width = Math.round(f * 100) + '%'; if (text) loaderText.textContent = text; }
function showError(msg) { const e = $('error'); e.hidden = false; e.textContent = msg; loaderEl.classList.add('done'); }

const draco = new DRACOLoader().setDecoderPath('./vendor/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);
const t0 = performance.now();
const markersP = fetch('./assets/brumbrum_markers.json').then((r) => r.json());

async function onLoaded(gltf, markers) {
  state.markers = markers;
  const model = gltf.scene;
  scene.add(model);
  state.model = model;
  splitCaja(model);
  setupFx(model, markers);
  if (!gltf.animations.length) { showError('El modelo no trae animacion.'); return; }
  setupActions(model, gltf.animations[0], markers);
  setupPress(model, markers);
  setupExplode(model, markers);
  setupHilos(model, markers);
  setupTablaBorde(model);
  setupBalls(model);
  computeBtnPoses(model);
  measureBoxes(model);
  await recP;
  buildCamKeys(markers);
  measureBallBox();
  buildStops(markers);
  state.loaded = true;
  state.loadMs = Math.round(performance.now() - t0);
  setProgress(1, 'Listo');
  resize();
  const f0 = state.debugFrame ?? guide.p;
  state.time = state.targetTime = frameToTime(f0);
  poseAtFrame(f0, cur);
  camera.position.copy(orbToPos(cur, cur.pos)); controls.target.copy(cur.target); applyFov(cur.fov); camera.updateProjectionMatrix();
  controls.update();
  requestAnimationFrame(() => loaderEl.classList.add('done'));
  state.tick = tick;
  renderer.setAnimationLoop(tick);
}
function load(url, isFallback) {
  loader.load(url, async (gltf) => onLoaded(gltf, await markersP), (ev) => {
    if (ev.lengthComputable) setProgress(ev.loaded / ev.total * 0.95, 'Cargando ' + (ev.loaded / 1048576).toFixed(1) + ' MB');
    else setProgress(0.5, 'Cargando');
  }, (err) => {
    console.error(err);
    if (!isFallback) { setProgress(0.1, 'Probando versión sin compresión'); load(FALLBACK_URL, true); } else showError('No se pudo cargar el modelo 3D.');
  });
}
load(MODEL_URL, false);

// ---------- encuadre automatico ----------
// Cajas del modelo medidas al cargar en varios cuadros del armado (la pila explotada es mas alta) y armado. En cada cuadro
// del recorrido la camara se aleja lo justo para que entren la caja del modelo y las pelotas visibles, con margen para la
// barra de arriba y los botones de abajo. Nunca acerca: solo corrige si algo quedaria cortado.
const BOX_FRAMES = [1, 30, 70, 105, 140, 146, 175, 210, 242, F_ARMADO_FIN];
function measureBoxes(model) {
  const nube = [], fin = [], c = new THREE.Vector3();
  for (const f of BOX_FRAMES) {
    applyPose(F_ARMADO_FIN); applyExplode(f); model.updateMatrixWorld(true);
    for (const r of fx) {
      const g = r.mesh.geometry; if (r.isBall || !g.attributes.position.count) continue;
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      for (let i = 0; i < 8; i++) { c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(r.mesh.matrixWorld); nube.push(c.clone()); if (f === F_ARMADO_FIN) fin.push(c.clone()); }
    }
  }
  nubeArmado = extremos(nube); nubeJuego = fin;
  setupPiso(new THREE.Box3().setFromPoints(fin));
  applyExplode(F_ARMADO_FIN); model.updateMatrixWorld(true);
}
// puntos mas salidos de una nube en 400 direcciones: alcanza para encuadrar sin recorrer todo en cada cuadro
let nubeArmado = null, nubeJuego = null;
function extremos(pts) {
  const out = new Set();
  for (let i = 0; i < 400; i++) {
    const y = 1 - 2 * (i + 0.5) / 400, q = Math.sqrt(1 - y * y), a = i * 2.399963, x = Math.cos(a) * q, z = Math.sin(a) * q;
    let best = null, bd = -Infinity;
    for (const p of pts) { const d = p.x * x + p.y * y + p.z * z; if (d > bd) { bd = d; best = p; } }
    out.add(best);
  }
  return [...out];
}
const _dir = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3(), _up2 = new THREE.Vector3(), _p = new THREE.Vector3();
const FIT_MH = 0.9, FIT_MV = 0.82; // fraccion de la pantalla que puede ocupar (ancho / alto)
// nubes fijas: ARMADO = todas las piezas en todo el armado, JUEGO = modelo armado + todo el recorrido de las pelotas.
// Entre el armado y el juego se pasa de una a otra junto con la camara. Se centra lo que se ve y se acerca lo justo.
function measureBallBox() {
  if (!nubeJuego) return;
  const pts = nubeJuego;
  if (rec) for (const k of ['L', 'R']) for (let f = 0; f < rec.cuadros; f++) { recBall(k, f, _q); if (_q[3] > 0.5) pts.push(new THREE.Vector3(_q[0], _q[2], -_q[1])); }
  nubeJuego = extremos(pts);
}
function fitNube(pts, target, th, tv, out) { // distancia y centro para que entren todos los puntos
  out.target.copy(target);
  for (let it = 0; it < 4; it++) {
    let need = 0;
    for (const q of pts) {
      _p.subVectors(q, out.target); const pd = _p.dot(_dir);
      need = Math.max(need, pd + Math.abs(_p.dot(_rt)) / (th * FIT_MH), pd + Math.abs(_p.dot(_up2)) / (tv * FIT_MV), pd + 0.05);
    }
    out.dist = need;
    if (it === 3) break;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of pts) {
      _p.subVectors(q, out.target); const d = need - _p.dot(_dir), x = _p.dot(_rt) / d, y = _p.dot(_up2) / d;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    out.target.addScaledVector(_rt, (x0 + x1) / 2 * need).addScaledVector(_up2, (y0 + y1) / 2 * need);
  }
  return out;
}
const _fa = { target: new THREE.Vector3(), dist: 1 }, _fj = { target: new THREE.Vector3(), dist: 1 };
function fitCamera(o, frame) {
  if (!nubeArmado || state.override) return;
  applyFov(o.fov);
  const tv = Math.tan(camera.fov * DEG / 2), th = tv * camera.aspect;
  orbToPos({ ...o, dist: 1 }, _dir).sub(o.target).normalize();
  _fw.copy(_dir).negate(); _rt.crossVectors(_fw, camera.up).normalize(); _up2.crossVectors(_rt, _fw);
  const w = smooth01((frame - F_ARMADO_FIN) / (F_JUEGO + 4 - F_ARMADO_FIN));
  if (w < 1) fitNube(nubeArmado, o.target, th, tv, _fa);
  if (w > 0) fitNube(nubeJuego, o.target, th, tv, _fj);
  const A = w < 1 ? _fa : _fj, B = w > 0 ? _fj : _fa;
  o.dist = lerp(A.dist, B.dist, w); o.target.lerpVectors(A.target, B.target, w);
}

// ---------- bucle ----------
const progFill = $('progress-fill'), nextBtn = $('next'), hud = $('hud'), exitBtn = $('exit');
let lastNow = performance.now(), fpsN = 0, fpsWin = performance.now();
const tmp = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
const _v = new THREE.Vector3(), _q = [0, 0, 0, 0], _q2 = [0, 0, 0, 0];
const btnFr = {};
function tick(now) {
  const dt = Math.max(0, Math.min(0.1, (now - lastNow) / 1000)); lastNow = now;
  fpsN++; if (now - fpsWin > 1000) { state.fps = Math.round(fpsN * 1000 / (now - fpsWin)); fpsN = 0; fpsWin = now; cuidarFps(); }
  const instant = reduceMotion || state.snap;

  updateGuide(dt);
  const wantExplore = state.debugFrame == null ? guide.explore : state.debugExplore === true;
  setExplore(wantExplore);

  // --- cuadro a mostrar y pose de cada mecanismo ---
  let frame;
  if (state.explore) {
    frame = FRAME_MAX;
    const X = explorador;
    if (X) {
      const want = state.macroId || state.hoverId;
      if (want !== exState.want) { if (want) X.pedir(want, !!state.macroId); else X.cancelar(); exState.want = want; exState.idle = 0; }
      if (state.macroId) { // en el macro la escena se repite sola
        if (!X.pend && !X.activo()) { exState.idle += dt; if (exState.idle > 0.6) { X.pedir(state.macroId, true); exState.idle = 0; } } else exState.idle = 0;
      }
      X.avanzar(dt * (state.macroId && !X.pend ? 0.5 : 1)); // clic: la pelota llega a velocidad real; el golpe se ve en camara lenta
      for (const id of BTN_IDS) btnFr[id] = frameForPress(id, X.presion(id));
    } else for (const id of BTN_IDS) btnFr[id] = F_REPOSO;
    applyPose(FRAME_MAX, btnFr);
  } else {
    state.targetTime = frameToTime(state.debugFrame ?? guide.p); // la transicion guiada ya viene suavizada
    state.time += (state.targetTime - state.time) * (instant || state.debugFrame == null ? 1 : 1 - Math.exp(-dt * 7));
    if (Math.abs(state.targetTime - state.time) < 1e-4) state.time = state.targetTime;
    frame = state.time * FPS_CLIP + 1;
    if (frame < F_ARMADO_FIN) { // armado: todo en su pose final, separado en altura
      applyPose(F_ARMADO_FIN); applyExplode(frame); state.exploded = true;
    } else {
      if (state.exploded) { applyExplode(F_ARMADO_FIN); state.exploded = false; } // por si se scrolleo muy rapido
      if (frame >= F_JUEGO && rec) { // juego: cada boton segun el recorrido precalculado
        const gi = frame - rec.G0;
        for (const id of BTN_IDS) btnFr[id] = frameForPress(id, recPress(id, gi));
        applyPose(frame, btnFr);
      } else applyPose(enHueco(frame) ? F_REPOSO : frame);
    }
  }
  state.frame = frame;
  measurePress();

  // --- pelotitas ---
  if (rec && frame >= F_JUEGO - 0.5) {
    const gi = state.explore ? rec.cuadros - 1 : frame - rec.G0;
    for (const k of ['L', 'R']) { recBall(k, gi, _q); placeBall(k, _q[0], _q[1], _q[2], BALL_SCALE_JUEGO * _q[3]); }
  } else { placeBall('L', 0, 0, 0, 0); placeBall('R', 0, 0, 0, 0); }
  if (state.explore && explorador && pista) {
    const X = explorador, b = X.b;
    if (X.cambio !== exState.cambio) { // llega una pelota nueva: la anterior se desvanece donde estaba
      if (exState.vis > 0.05 && exState.last) { exState.viejo = exState.last.slice(); exState.viejoT = 0.25 * exState.vis; }
      exState.cambio = X.cambio; exState.vis = 0;
    }
    const gone = !b || b.mode === 'fuera';
    exState.vis = instant ? (gone ? 0 : 1) : Math.max(0, Math.min(1, exState.vis + (gone ? -dt : dt) / (gone ? 0.25 : 0.12)));
    if (b) { const z = (pista.tan * (Math.min(b.y, 0.2676) - pista.y0)) + pista.lift + b.z; exState.last = [b.x, b.y, z]; }
    if (exState.last) placeBall('X', exState.last[0], exState.last[1], exState.last[2], BALL_SCALE_EXPLORAR * smooth01(exState.vis)); else placeBall('X', 0, 0, 0, 0);
    if (exState.viejo && exState.viejoT > 0) { exState.viejoT -= dt; placeBall('Xv', exState.viejo[0], exState.viejo[1], exState.viejo[2], BALL_SCALE_EXPLORAR * Math.max(0, exState.viejoT / 0.25)); }
    else placeBall('Xv', 0, 0, 0, 0);
  } else { placeBall('X', 0, 0, 0, 0); placeBall('Xv', 0, 0, 0, 0); }

  // --- resaltado ---
  let activeId = null, ghost = false;
  if (state.explore) { activeId = state.macroId || state.hoverId; ghost = !!state.macroId; state.keepAll = !state.macroId; } // hover: todo visible, en contexto; clic (macro): fantasma para ver hilos
  else {
    state.keepAll = false;
    if (!enHueco(frame)) for (const id of BTN_IDS) { const b = state.markers.botones[id]; if (frame >= b.frame_start - 4 && frame <= b.frame_end + 6) activeId = id; }
    ghost = !SIN_FUNC && frame >= F_ARMADO_FIN + 8 && frame <= F_FUNC_FIN + 2;
  }
  state.activeBtn = activeId;
  { const a = SIN_FUNC ? F_ARMADO_FIN : F_FUNC_FIN - 10, b2 = F_JUEGO + 4; const target = state.explore ? 1 : smooth01((frame - a) / (b2 - a));
    state.solid += (target - state.solid) * (instant ? 1 : 1 - Math.exp(-dt * 8)); if (Math.abs(target - state.solid) < 0.002) state.solid = target;
    // al pasar al funcionamiento vuelve a ser acrilico (celeste translucido). Sin ese tramo, la tabla va directo de
    // semitransparente (armado) a solida (juego), sin pasar por el acrilico.
    const tSemi = state.explore ? 0 : SIN_FUNC ? 1 : 1 - smooth01((frame - F_ARMADO_FIN) / 20);
    state.semi += (tSemi - state.semi) * (instant ? 1 : 1 - Math.exp(-dt * 8)); if (Math.abs(tSemi - state.semi) < 0.002) state.semi = tSemi; }
  updateFx(activeId, ghost, dt);
  updateHilos();
  updatePiso(frame);
  if (tablaBorde) { tablaBorde.visible = state.solid < 0.98; tablaBorde.material.opacity = 0.9 * (1 - state.solid) * (ghost ? 0.5 : 1) * (1 - 0.6 * state.semi); }

  // --- camara ---
  poseAtFrame(frame, cur);
  { // durante el juego la camara acompana a la pelota que esta jugando, sin perder de vista la tabla
    let wF = 0; // la camara ya no sigue a la pelota
    if (false) {
      const gi = frame - rec.G0, fin = rec.fin;
      wF = smooth01((gi - 6) / 20) * (1 - smooth01((gi - fin) / 30)) * (viewW / viewH < 1 ? 0.5 : 1); // en pantallas verticales acompana menos
    }
    let tgt = null;
    if (wF > 0) {
      const gi = frame - rec.G0, k2 = gi < rec.cambio ? 'L' : 'R';
      recBall(k2, gi, _q2); tgt = _v.set(_q2[0], _q2[2], -Math.min(_q2[1], 0.3));
      tgt.sub(cur.target).multiplyScalar(0.3 * wF);
    }
    const k = instant ? 1 : 1 - Math.exp(-dt * 2.5);
    state.follow.lerp(tgt || _v.set(0, 0, 0), k);
    state.followZoom = 1; cur.target.add(state.follow);
    if (!state.explore) fitCamera(cur, frame); // que entre todo: modelo y recorrido de las pelotas, nada cortado
    zoom.cur += (zoom.k - zoom.cur) * (instant ? 1 : 1 - Math.exp(-dt * 8));
    cur.dist *= zoom.cur;
  }
  orbToPos(cur, cur.pos);
  if (state.override) { cur.pos.fromArray(state.override.pos); cur.target.fromArray(state.override.target); cur.fov = state.override.fov || 28; }

  if (state.explore) {
    if (state.tween) {
      const tw = state.tween; tw.t += dt; const w = smooth01(tw.t / tw.dur);
      camera.position.lerpVectors(tw.fp, tw.tp, w); controls.target.lerpVectors(tw.ft, tw.tt, w);
      if (tw.t >= tw.dur) state.tween = null;
    } else if (zoom.anim) {
      const za = zoom.anim; za.t += dt; const w = instant ? 1 : smooth01(za.t / 0.3);
      _v.subVectors(camera.position, controls.target).setLength(lerp(za.from, za.to, w));
      camera.position.copy(controls.target).add(_v);
      if (w >= 1) zoom.anim = null;
    }
    controls.update();
  } else if (state.dragging) {
    controls.update();
  } else {
    if (state.userPose && performance.now() > state.userHold) {
      state.userBlend = Math.max(0, state.userBlend - dt / (reduceMotion ? 0.01 : 1.2));
      if (state.userBlend === 0) state.userPose = null;
    }
    if (state.userPose) {
      const w = smooth01(state.userBlend);
      tmp.pos.lerpVectors(cur.pos, state.userPose.pos, w); tmp.target.lerpVectors(cur.target, state.userPose.target, w);
    } else { tmp.pos.copy(cur.pos); tmp.target.copy(cur.target); }
    camera.position.copy(tmp.pos); controls.target.copy(tmp.target);
    controls.update();
  }
  applyFov(state.explore ? 28 : cur.fov);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);

  progFill.style.width = (guideProgress() * 100).toFixed(2) + '%';
  nextBtn.classList.toggle('off', !state.loaded || guide.playing || guide.explore || !!guide.skip || state.debugFrame != null);
  exitBtn.hidden = !state.explore;
  tipEl.classList.toggle('on', state.explore && !tipDone && !state.macroId);
  if (document.body.classList.contains('debug')) hud.textContent = 'cuadro ' + Math.round(frame) + ' / ' + FRAME_MAX + (state.explore ? ' explorar' : ' ' + guide.tau.toFixed(1) + ' / ' + totalT().toFixed(1) + ' s' + (guide.playing ? '' : ' (quieto)')) + (activeId ? ' ' + activeId : '');
}
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
