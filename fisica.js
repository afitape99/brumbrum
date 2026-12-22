// Fisica 2D de la pelotita del Brum Brum sobre pista_colisiones.json (coordenadas de Blender: X derecha, Y hacia el podio).
// La usan el visor (pelota interactiva y recorrido del juego) y las pruebas en Node. Sin dependencias.
// Modelo: plano inclinado (gravedad efectiva hacia -Y), rozamiento de rodadura, choque circulo-segmento contra paredes
// y contra el contorno movil de cada mecanismo (la velocidad del contorno pasa a la pelota en el choque).
// Elevador: la pelota que entra a la abertura cae sobre el octogono; si el elevador sube mientras ella todavia trae
// impulso hacia el podio, sale despedida por encima del zocalo y entra al recinto del podio.

export const BTN_IDS = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'];
const HZ = 600;
// Vuelo del elevador al podio, como reaccion al empuje: mientras el octogono sube empuja la pelota con EMPUJE (m/s2, hacia
// arriba y hacia el podio); como la acelera mas que lo que sube el octogono, se va despegando sola. Cuando el octogono deja
// de subir el empuje se corta y la pelota sigue en tiro balistico con la velocidad que junto. Gravedad del vuelo VUELO_G
// ("de cine", mas lenta que la real para que se vea). Al caer al podio rebota un par de veces (REBOTE) y se queda.
const EMPUJE = 1.6, EMPUJE_AVANCE = 0.32, VUELO_G = 0.95, REBOTE = 0.38;

export function crearPista(d) {
  const w = d.paredes.segmentos;
  // grilla de 1 cm para las paredes (la pista tiene ~2000 segmentos)
  const G = { x0: -0.3, y0: -0.3, n: 60, c: 0.01, cells: new Map() };
  const walls = new Float64Array(w.length * 4);
  w.forEach((s, i) => {
    walls.set(s, i * 4);
    const ix0 = Math.floor((Math.min(s[0], s[2]) - G.x0) / G.c) - 1, ix1 = Math.floor((Math.max(s[0], s[2]) - G.x0) / G.c) + 1;
    const iy0 = Math.floor((Math.min(s[1], s[3]) - G.y0) / G.c) - 1, iy1 = Math.floor((Math.max(s[1], s[3]) - G.y0) / G.c) + 1;
    for (let ix = ix0; ix <= ix1; ix++) for (let iy = iy0; iy <= iy1; iy++) {
      const k = ix * 1000 + iy; let a = G.cells.get(k); if (!a) G.cells.set(k, a = []); a.push(i);
    }
  });
  const mech = [];
  for (const [k, f] of Object.entries(d.flippers)) {
    let L = 0; for (const q of f.contorno_reposo) L = Math.max(L, Math.hypot(q[0] - f.pivote[0], q[1] - f.pivote[1]), Math.hypot(q[2] - f.pivote[0], q[3] - f.pivote[1]));
    mech.push({ kind: 'f', name: k, btn: f.boton, piv: f.pivote, seg: f.contorno_reposo, ang: f.angulo_apretado_deg * Math.PI / 180, L });
  }
  for (const [k, g] of Object.entries(d.golpeadores)) {
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (const q of g.contorno_reposo) { x0 = Math.min(x0, q[0], q[2]); x1 = Math.max(x1, q[0], q[2]); y0 = Math.min(y0, q[1], q[3]); y1 = Math.max(y1, q[1], q[3]); }
    mech.push({ kind: 'g', name: k, btn: g.boton, seg: g.contorno_reposo, travel: g.recorrido_Y_m, box: [x0, x1, y0, y1] });
  }
  const elev = Object.entries(d.elevadores).map(([k, e]) => ({ name: k, btn: e.boton, poly: e.region_poligono, c: e.centro, sube: e.octogono_sube_m }));
  return {
    walls, G, mech, elev, R: d.pelota.radio_m, g: d.plano.gravedad_efectiva_m_s2, fr: d.pelota.rozamiento_rodadura_1_s,
    eW: d.pelota.restitucion_paredes, eP: d.pelota.restitucion_palas, tan: Math.tan(d.plano.inclinacion_deg * Math.PI / 180),
    y0: d.plano.origen[1], lift: d.plano.plano_pelota_sobre_superficie_m, entradas: d.entradas, podioY: d.meta_podio.y_min,
  };
}

export function inPoly(x, y, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}

// choque circulo-segmento; velocidad del segmento por rotacion (om alrededor de px,py) o traslacion (tvx, tvy)
function hitSeg(b, ax, ay, bx, by, R, e, om, px, py, tvx, tvy, empuje) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((b.x - ax) * dx + (b.y - ay) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t, qy = ay + dy * t, ex = b.x - qx, ey = b.y - qy, d2 = ex * ex + ey * ey;
  if (d2 >= R * R) return false;
  let d = Math.sqrt(d2), nx, ny;
  if (d > 1e-9) { nx = ex / d; ny = ey / d; } else { const l = Math.sqrt(l2) || 1; nx = -dy / l; ny = dx / l; d = 0; }
  b.x += nx * (R - d); b.y += ny * (R - d);
  // golpeador: la cuna empuja a la pelota en la direccion en que avanza (golpe bien dado = sale derecho)
  if (empuje && ny > 0.2) { nx = 0; ny = 1; }
  const svx = tvx - om * (qy - py), svy = tvy + om * (qx - px);
  const vn = (b.vx - svx) * nx + (b.vy - svy) * ny;
  if (vn < 0) {
    // si el contorno empuja de verdad (golpe), restitucion de pala; si es un apoyo lento, sin rebote (la pelota se asienta)
    const ee = Math.abs(vn) < 0.02 ? 0 : e;
    b.vx -= (1 + ee) * vn * nx; b.vy -= (1 + ee) * vn * ny;
    return true;
  }
  return false;
}

// posicion de los segmentos de un mecanismo con el boton apretado p (0..1)
function mechSegs(m, p, fn) {
  const S = m.seg;
  if (m.kind === 'f') {
    const a = m.ang * p, c = Math.cos(a), sn = Math.sin(a), [cx, cy] = m.piv;
    for (let i = 0; i < S.length; i++) {
      const q = S[i];
      fn(cx + (q[0] - cx) * c - (q[1] - cy) * sn, cy + (q[0] - cx) * sn + (q[1] - cy) * c, cx + (q[2] - cx) * c - (q[3] - cy) * sn, cy + (q[2] - cx) * sn + (q[3] - cy) * c);
    }
  } else { const oy = m.travel * p; for (let i = 0; i < S.length; i++) { const q = S[i]; fn(q[0], q[1] + oy, q[2], q[3] + oy); } }
}

// distancia de la pelota al contorno de un mecanismo (con el boton en p)
export function distMech(D, m, x, y, p = 0) {
  let best = 1;
  mechSegs(m, p, (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
  });
  return best;
}

export function nuevaBola(x, y, vx = 0, vy = 0, modo = 'mesa') {
  return { mode: modo, cx: x < 0 ? -0.2366 : 0.2366, x, y, vx, vy, z: 0, t: 0, tm: 0, mom: 0, e: null, golpes: 0, ultimoGolpe: null, enPodio: false };
}

// altura (eje Z de Blender) del centro de la pelota
export function alturaBola(D, b) {
  const y = Math.min(b.y, 0.2676); // afuera de la caja (llegando por la ventana) sigue a la altura de la ventana
  return D.tan * (y - D.y0) + D.lift + b.z;
}

// Un paso de dt segundos. pA / pB: presion de cada boton al principio y al final del paso (objetos id -> 0..1).
export function paso(D, b, dt, pA, pB) {
  if (b.mode === 'fuera') return;
  if (b.mode === 'entra') {
    // llega desde afuera por la ventana de la caja (rampa externa) y cae en la canaleta
    const v = Math.max(0.08, -b.vy); b.y -= v * dt; b.x += (b.cx - b.x) * Math.min(1, dt / 0.15); b.t += dt;
    b.z = b.y > 0.262 ? 0.0043 : 0.0043 * Math.max(0, (b.y - 0.246) / 0.016);
    if (b.y <= 0.246) { b.mode = 'mesa'; b.z = 0; b.x = b.cx; b.vx = 0; b.vy = -v; }
    return;
  }
  const n = Math.max(1, Math.min(240, Math.ceil(dt * HZ))), h = dt / n, R = D.R;
  for (let s = 0; s < n; s++) {
    const f0 = s / n, f1 = (s + 1) / n;
    const P = (id, f) => { const a = pA[id] ?? 0, c = pB[id] ?? 0; return a + (c - a) * f; };
    b.t += h;
    if (b.mode === 'mesa' || b.mode === 'podio') {
      b.vy -= D.g * h; const damp = Math.exp(-D.fr * h); b.vx *= damp; b.vy *= damp;
      b.x += b.vx * h; b.y += b.vy * h;
      if (b.z > 0) b.z = Math.max(0, b.z - 0.03 * h * 10); // bajando de un octogono levantado
      // paredes (grilla)
      const G = D.G, ix = Math.floor((b.x - G.x0) / G.c), iy = Math.floor((b.y - G.y0) / G.c);
      const list = G.cells.get(ix * 1000 + iy);
      if (list) for (const i of list) { const W = D.walls, k = i * 4; hitSeg(b, W[k], W[k + 1], W[k + 2], W[k + 3], R, D.eW, 0, 0, 0, 0, 0); }
      if (b.mode === 'mesa') {
        for (const m of D.mech) {
          if (m.kind === 'f') { if (Math.hypot(b.x - m.piv[0], b.y - m.piv[1]) > m.L + R + 0.004) continue; }
          else if (b.x < m.box[0] - 0.01 || b.x > m.box[1] + 0.01 || b.y < m.box[2] - 0.01 || b.y > m.box[3] + m.travel + 0.01) continue;
          const p = P(m.btn, f1), pp = P(m.btn, f0);
          let golpe = false;
          if (m.kind === 'f') {
            const om = m.ang * (p - pp) / h, [cx, cy] = m.piv;
            mechSegs(m, p, (ax, ay, bx, by) => { if (hitSeg(b, ax, ay, bx, by, R, D.eP, om, cx, cy, 0, 0) && Math.abs(om) > 0.5) golpe = true; });
          } else {
            const vy = m.travel * (p - pp) / h;
            let apoyo = false;
            mechSegs(m, p, (ax, ay, bx, by) => { if (hitSeg(b, ax, ay, bx, by, R, D.eP, 0, 0, 0, 0, vy, vy > 0.02)) { apoyo = true; if (vy > 0.02) golpe = true; } });
            // apoyada en la cuna quieta: la goma y el plastico la frenan (se asienta en ~0,5 s en vez de hamacarse)
            if (apoyo && Math.abs(vy) < 1e-6) { const k = Math.exp(-6 * h); b.vx *= k; b.vy *= k; }
          }
          if (golpe && b.ultimoGolpe !== m.name + Math.floor(b.t * 4)) { b.golpes++; b.ultimoGolpe = m.name + Math.floor(b.t * 4); b.golpeador = m.name; }
        }
        // abertura del elevador: con el octogono abajo la pelota cae adentro
        for (const e of D.elev) {
          if (P(e.btn, f1) < 0.3 && b.z <= 0.001 && inPoly(b.x, b.y, e.poly)) { b.mode = 'pozo'; b.e = e; b.tm = 0; b.mom = Math.max(0, b.vy); break; }
        }
      }
      b.tq = Math.hypot(b.vx, b.vy) < 0.02 ? (b.tq || 0) + h : 0; // tiempo que lleva casi quieta
      if (Math.abs(b.x) > 0.4 || b.y < -0.4 || b.y > 0.45) b.mode = 'fuera';
    } else if (b.mode === 'pozo') {
      const e = b.e; b.tm += h;
      // cae hacia el centro del octogono y pierde el impulso en ~0,25 s
      const k = 1 - Math.exp(-h / 0.06);
      b.x += (e.c[0] - b.x) * k; b.y += (e.c[1] - b.y) * k; b.vx = b.vy = 0;
      b.mom *= Math.exp(-h / 0.22);
      const p = P(e.btn, f1), vo = e.sube * (p - P(e.btn, f0)) / h; // velocidad con que sube el octogono
      b.z = 0.0028 + e.sube * p; // apoyada sobre el octogono (su cara queda ~3 mm sobre la tabla) y el octogono la levanta
      if (vo > 0 && b.mom > 0.05) { b.mode = 'salta'; b.tm = 0; b.vz = vo; b.vx = 0; b.vy = 0; b.empuje = true; } // trae impulso: el elevador la despide
      else if (p > 0.97) { b.mode = 'mesa'; b.vx = 0; b.vy = 0; } // sin impulso: queda arriba del octogono y rueda de vuelta a la mesa
    } else if (b.mode === 'salta') {
      const e = b.e; b.tm += h;
      const p = P(e.btn, f1), vo = e.sube * (p - P(e.btn, f0)) / h, top = 0.0028 + e.sube * p;
      if (b.empuje && !(vo > 0)) b.empuje = false; // el octogono freno: desde aca vuela sola
      const a = b.empuje ? EMPUJE : 0;
      b.vz += (a - VUELO_G) * h; b.vy += a * EMPUJE_AVANCE * h; b.vx = -Math.sign(e.c[0]) * 0.22 * b.vy;
      b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
      if (b.empuje && b.z < top) { b.z = top; b.vz = Math.max(b.vz, vo); } // todavia apoyada: la lleva el octogono
      if (!b.empuje && b.z <= 0 && b.vz < 0) {
        if (b.y < D.podioY) { b.mode = 'mesa'; b.z = 0; } // no llego: cae a la mesa
        else if (-b.vz > 0.07) { b.z = 0; b.vz *= -REBOTE; b.vy *= 0.6; b.enPodio = true; } // pique en el podio
        else { b.mode = 'podio'; b.z = 0; b.vz = 0; b.enPodio = true; b.vy *= 0.6; }
      }
    }
  }
}

// ---------- recorrido del juego (para el scroll): simulacion por eventos, reproducible ----------
// Devuelve, por cuadro, la posicion de cada pelota y la presion de cada boton.
export function simularJuego(D, guion, cuadros, fps = 24) {
  const SUB = 25; // pasos por cuadro (1/600 s: la presion de cada boton es exacta en cada paso)
  const bolas = {}, salida = { bolas: {}, botones: {}, eventos: [] };
  for (const id of BTN_IDS) salida.botones[id] = new Float32Array(cuadros);
  const pulsos = []; // {id, t0, sube, mantiene, baja, amp} (amp < 1: el boton se aprieta solo hasta ahi)
  const presion = (id, t) => {
    let p = 0;
    for (const q of pulsos) {
      if (q.id !== id) continue; const u = t - q.t0;
      if (u < 0) continue;
      p = Math.max(p, q.amp * (u < q.sube ? u / q.sube : u < q.sube + q.mantiene ? 1 : Math.max(0, 1 - (u - q.sube - q.mantiene) / q.baja)));
    }
    return p;
  };
  const pasos = guion.pasos.map((s) => ({ ...s, hecho: false }));
  for (const nombre of Object.keys(guion.bolas)) salida.bolas[nombre] = new Float32Array(cuadros * 4);
  const dt = 1 / fps / SUB;
  let t = 0;
  for (let f = 0; f < cuadros; f++) {
    for (let s = 0; s < SUB; s++) {
      // pasos del guion: entra una pelota, o se aprieta un boton cuando se cumple su condicion
      for (const st of pasos) {
        if (st.hecho) continue;
        if (st.despues && !pasos[st.despues].hecho) continue;
        if (st.despues && t < pasos[st.despues].tHecho + (st.espera || 0)) continue;
        let ok = st.t == null && !st.cuando;
        if (st.t != null && t >= st.t) ok = true;
        if (st.cuando) ok = st.cuando(bolas, t, D);
        if (!ok) continue;
        st.hecho = true; st.tHecho = t;
        if (st.entra) { const g = guion.bolas[st.entra]; bolas[st.entra] = nuevaBola(g.x, g.y, g.vx, g.vy, g.modo || 'mesa'); }
        if (st.boton) pulsos.push({ id: st.boton, t0: t + (st.demora || 0), sube: st.sube ?? 4 / fps, mantiene: st.mantiene ?? 6 / fps, baja: st.baja ?? 8 / fps, amp: st.amp ?? 1 });
        salida.eventos.push([f, st.nombre || st.boton || st.entra]);
      }
      const pA = {}, pB = {};
      for (const id of BTN_IDS) { pA[id] = presion(id, t); pB[id] = presion(id, t + dt); }
      for (const b of Object.values(bolas)) paso(D, b, dt, pA, pB);
      t += dt;
    }
    for (const id of BTN_IDS) salida.botones[id][f] = presion(id, t);
    for (const [nombre, arr] of Object.entries(salida.bolas)) {
      const b = bolas[nombre];
      if (b) { arr[f * 4] = b.x; arr[f * 4 + 1] = b.y; arr[f * 4 + 2] = alturaBola(D, b); arr[f * 4 + 3] = 1; }
      else { const g = guion.bolas[nombre]; arr[f * 4] = g.x; arr[f * 4 + 1] = g.y; arr[f * 4 + 2] = alturaBola(D, nuevaBola(g.x, g.y)); arr[f * 4 + 3] = 0; }
    }
  }
  salida.estado = bolas;
  return salida;
}

// ---------- zonas de accion de cada mecanismo ----------
export function elevadorDe(D, id) { return D.elev.find((e) => e.btn === id); }
// la pelota esta en la zona que barre el flipper (apoyada sobre el bate o llegando a el)
export function zonaFlipper(m, b) {
  if (!b || b.mode !== 'mesa') return false;
  const r = Math.hypot(b.x - m.piv[0], b.y - m.piv[1]);
  if (r < 0.5 * m.L || r > m.L + 0.004) return false;
  let a = Math.atan2(b.y - m.piv[1], b.x - m.piv[0]) * 180 / Math.PI;
  if (m.ang < 0) a = 180 - a; if (a > 180) a -= 360;
  return a > -50 && a < -2 && b.vy < 0.05;
}
// la pelota esta dentro de la cuna de la medialuna (y quieta hace tq segundos, o mas lenta que vmax)
export function enCuna(m, b, tq = 0.25, vmax = 0) {
  if (!b || b.mode !== 'mesa') return false;
  if ((b.tq || 0) < tq && !(vmax > 0 && Math.hypot(b.vx, b.vy) < vmax)) return false;
  const cx = (m.box[0] + m.box[1]) / 2;
  return Math.abs(b.x - cx) < 0.02 && b.y > m.box[2] && b.y < m.box[3] + 0.006;
}

// Guion del recorrido del juego. Cada jugador mueve los mecanismos de su color (botones L azules, R rojos). Su boton 1 mueve
// a la vez el flipper de abajo de su lado y el segundo flipper (arriba, del lado contrario); el 2 la medialuna y el 3 el
// elevador, los dos del lado contrario. Cada pelota entra por su ventana, baja por la canaleta, el flipper de abajo la tira
// cruzando la mesa hasta el segundo flipper, que le da un golpecito (el mismo boton apretado a medias) para que caiga en la
// cuna de la medialuna; la medialuna la golpea al elevador y el elevador la despide al podio. Cada boton se aprieta cuando
// la pelota entra al radio de accion de su mecanismo.
// Valores por lado elegidos con una busqueda sobre esta fisica (la de choques es caotica: si se cambia la pista o la fisica
// hay que volver a buscarlos). v: velocidad de llegada por la ventana; s1/a1/d1: subida (cuadros), cuanto se aprieta (0..1: suave, para que no
// pegue contra la pared del podio) y demora (s) del primer flipper; f2: distancia extra al bate del segundo flipper a la que se dispara el golpecito; a2/s2/m2/d2: cuanto se aprieta
// (0..1), subida y mantenido (cuadros) y demora del golpecito; xG/yG/dG/sG: la medialuna golpea al vuelo cuando la pelota
// pasa sobre el centro de la cuna (xG/yG), con demora dG y subida sG (cuadros).
export const LADOS_JUEGO = {
  L: { v: 0.12, s1: 1.6, a1: 0.6, d1: 0.13, f2: -0.01, a2: 0.6, s2: 1, m2: 4, d2: 0.13, rG: 0.07, dG: 0, sG: 2 },
  // el primer flipper la tira baja: pasa por DEBAJO de la medialuna del otro color, pegada a la rampa inferior
  R: { v: 0.36, s1: 1.6, a1: 1, d1: 0.08, f2: -0.01, a2: 0.68, s2: 1.5, m2: 4, d2: 0.02, xG: 0.005, yG: 0.03, dG: 0, sG: 2 }, // la azul es su espejo (generar_recorrido)
};
export function guionJuego(D, o = {}) {
  const esperaR = o.esperaR ?? 0, lados = { L: { ...LADOS_JUEGO.L, ...(o.L || {}) }, R: { ...LADOS_JUEGO.R, ...(o.R || {}) } };
  const M = (n) => D.mech.find((m) => m.name === n);
  const lado = (s) => {
    const otro = s === 'L' ? 'R' : 'L', c = lados[s], sg = s === 'L' ? 1 : -1;
    const fl = M('flipper_' + s + '1'), fl2 = M('flipper_' + otro + '2'), gp = M('golpeador_' + otro), el = D.elev.find((e) => e.name === 'elevador_' + otro);
    // medialuna AL VUELO y CON EL CENTRO: golpea cuando la pelota, cayendo, pasa sobre el centro de la cuna (a menos de xG en x
    // y de yG por encima); con rG (valores viejos) dispara apenas entra a ese radio
    const gc = [(gp.box[0] + gp.box[1]) / 2, (gp.box[2] + gp.box[3]) / 2];
    const alVuelo = (b) => b && b.mode === 'mesa' && (c.xG != null ? Math.abs(b.x - gc[0]) < c.xG && b.y - gc[1] < c.yG : b.vy <= 0 && Math.hypot(b.x - gc[0], b.y - gc[1]) < c.rG);
    const llega2 = (b) => b && b.mode === 'mesa' && sg * b.vx > 0 && Math.hypot(b.x - fl2.piv[0], b.y - fl2.piv[1]) < fl2.L + c.f2;
    return [
      { nombre: 'flipper ' + fl.btn, boton: fl.btn, sube: c.s1 / 24, amp: c.a1 ?? 1, demora: c.d1, cuando: (B) => zonaFlipper(fl, B[s]) },
      { nombre: 'golpecito ' + fl.btn, boton: fl.btn, sube: c.s2 / 24, mantiene: c.m2 / 24, amp: c.a2, demora: c.d2, cuando: (B) => llega2(B[s]) },
      { nombre: 'golpeador ' + gp.btn, boton: gp.btn, sube: c.sG / 24, demora: c.dG, cuando: (B) => alVuelo(B[s]) },
      { nombre: 'elevador ' + el.btn, boton: el.btn, demora: 0.04, sube: 5 / 24, mantiene: 16 / 24, cuando: (B) => B[s] && B[s].mode === 'pozo' && B[s].e === el },
    ];
  };
  if (o.solo) { // una sola pelota, entrando a los 0,2 s (para armar la otra en espejo)
    const pasos = [{ nombre: 'entra ' + o.solo, entra: o.solo, t: 0.2 }];
    lado(o.solo).forEach((p) => { p.despues = pasos.length - 1; pasos.push(p); });
    const s = o.solo === 'L' ? -1 : 1;
    return { bolas: { [o.solo]: { x: s * 0.2383, y: 0.36, vx: 0, vy: -lados[o.solo].v, modo: 'entra' } }, pasos };
  }
  const pasos = [{ nombre: 'entra L', entra: 'L', t: 0.2 }];
  const L = lado('L'); L.forEach((p) => { p.despues = pasos.length - 1; pasos.push(p); });
  pasos.push({ nombre: 'entra R', entra: 'R', despues: pasos.length - 1, espera: esperaR }); // apenas el elevador azul despide a la suya
  const R = lado('R'); R.forEach((p) => { p.despues = pasos.length - 1; pasos.push(p); });
  return {
    bolas: { L: { x: -0.2383, y: 0.36, vx: 0, vy: -lados.L.v, modo: 'entra' }, R: { x: 0.2383, y: 0.36, vx: 0, vy: -lados.R.v, modo: 'entra' } },
    pasos,
  };
}

// tiro del flipper en explorar (mismos nombres que LADOS_JUEGO): aca la pelota tiene que quedarse en la cuna de la medialuna
const TIRO_EXPLORAR = {
  L: { v: 0.36, s1: 1.6, a1: 0.85, d1: 0.06, f2: -0.01, a2: 0.86, s2: 1, m2: 4, d2: 0.09 },
  R: { v: 0.36, s1: 1.6, a1: 0.75, d1: 0.07, f2: -0.025, a2: 0.52, s2: 1, m2: 4, d2: 0.13 },
};

// Modo explorar: de donde llega la pelota para cada boton y cuando acciona el mecanismo.
// flipper: sale de la canaleta, cae sobre el bate y el golpe la cruza a la medialuna del mismo color; medialuna: baja rodando desde arriba hasta la cuna;
// elevador: sube rodando desde abajo (como si la hubiera golpeado la medialuna) y el elevador acciona cuando entra a la abertura.
export function escenaBoton(D, id, o = {}) {
  const e = elevadorDe(D, id);
  if (e) {
    return {
      tipo: 'elevador', e, arranque: () => bolaCerca(D, id, () => nuevaBola(e.c[0], -0.03, 0, 0.36), (b) => b.mode === 'pozo' && b.e === e),
      reusar: (b) => b && ((b.mode === 'pozo' && b.e === e && b.mom > 0.05) || (b.mode === 'mesa' && b.vy > 0.15 && Math.abs(b.x - e.c[0]) < 0.04 && b.y < e.c[1])),
      listo: (b) => b && b.mode === 'pozo' && b.e === e, demora: 0.04, sube: 5 / 24,
    };
  }
  const m = D.mech.find((q) => q.btn === id && (q.kind === 'g' || q.name.endsWith('1')));
  if (m.kind === 'g') {
    const cx = (m.box[0] + m.box[1]) / 2;
    return {
      tipo: 'golpeador', m, arranque: () => bolaCerca(D, id, () => nuevaBola(cx, -0.09, 0, 0), (b) => enCuna(m, b, 0.12, 0.05)),
      reusar: (b) => enCuna(m, b, 0.05, 0.06), listo: (b) => enCuna(m, b, 0.12, 0.05), demora: 0.05, sube: 4 / 24,
    };
  }
  // mismo tiro que en el juego: pasa por debajo de la medialuna contraria y el segundo flipper (mismo boton) la remata
  const s = m.piv[0] < 0 ? -1 : 1, c = o.tiro || TIRO_EXPLORAR[s < 0 ? 'L' : 'R'], m2 = D.mech.find((q) => q.btn === id && q.name.endsWith('2'));
  return {
    tipo: 'flipper', m, arranque: () => bolaCerca(D, id, () => nuevaBola(s * 0.2383, 0.36, 0, -c.v, 'entra'), (b) => zonaFlipper(m, b)), // viene de la canaleta, ya sobre el bate
    reusar: (b) => zonaFlipper(m, b) || (b && b.mode === 'mesa' && (b.tq || 0) > 0.1 && distMech(null, m, b.x, b.y) < D.R + 0.002),
    listo: (b) => zonaFlipper(m, b), demora: c.d1, sube: c.s1 / 24, amp: c.a1, mantiene: 6 / 24, baja: 8 / 24,
    remate: { listo: (b) => b && b.mode === 'mesa' && s * b.vx < 0 && Math.hypot(b.x - m2.piv[0], b.y - m2.piv[1]) < m2.L + c.f2, demora: c.d2, sube: c.s2 / 24, amp: c.a2, mantiene: c.m2 / 24, baja: 8 / 24 },
  };
}

// explorar: la pelota de cada escena arranca casi encima del mecanismo. Se simula una vez su llegada desde afuera (sin
// apretar nada) y se arranca desde el estado que tenia ANTICIPO s antes de quedar lista: mismo recorrido, sin la espera.
const ANTICIPO = 0.2, _bolaCerca = new Map();
function bolaCerca(D, clave, nueva, listo) {
  if (_bolaCerca.has(clave)) return { ..._bolaCerca.get(clave) };
  const h = 1 / 600, cero = Object.fromEntries(BTN_IDS.map((id) => [id, 0])), hist = [];
  const b = nueva();
  for (let i = 0; i < 600 * 6 && !listo(b); i++) { hist.push({ ...b }); paso(D, b, h, cero, cero); }
  const st = listo(b) ? hist[Math.max(0, hist.length - Math.round(ANTICIPO * 600))] || nueva() : nueva();
  _bolaCerca.set(clave, st); return { ...st };
}

// ---------- modo explorar: una pelota, pasos fijos de 1/600 s (el resultado no depende de los cuadros por segundo) ----------
export class Explorador {
  constructor(D, opciones = {}) { this.D = D; this.o = opciones; this.b = null; this.t = 0; this.acc = 0; this.pulsos = []; this.pend = null; this.remate = null; this.hasta = 0; this.cambio = 0; }
  presion(id, t = this.t) {
    let p = 0;
    for (const q of this.pulsos) {
      if (q.id !== id) continue; const u = t - q.t0; if (u <= 0) continue;
      let v = Math.min(1, u / q.sube);
      if (q.tRel != null && t > q.tRel) v = Math.min(v, Math.max(0, 1 - (t - q.tRel) / q.baja));
      p = Math.max(p, v * (q.amp ?? 1));
    }
    return p;
  }
  presiones(t = this.t) { const o = {}; for (const id of BTN_IDS) o[id] = this.presion(id, t); return o; }
  // empieza la escena de un boton: si la pelota ya esta en el radio de accion se usa esa; si no, llega una nueva desde afuera
  pedir(id, auto = false) {
    const E = escenaBoton(this.D, id, this.o);
    this.soltarTodo(); this.remate = null; this.hasta = 0;
    if (!E.reusar(this.b)) { this.b = E.arranque(); this.cambio++; }
    this.pend = { id, E, auto };
  }
  cancelar() { this.pend = null; this.remate = null; this.soltarTodo(); }
  soltarTodo() { for (const q of this.pulsos) if (q.tRel == null) q.tRel = Math.max(this.t, q.t0 + q.sube + q.minimo); }
  activo() { return this.t < this.hasta || this.pulsos.some((q) => this.presion(q.id) > 0 || q.t0 > this.t || q.tRel == null); }
  avanzar(dt) {
    const h = 1 / 600; this.acc += dt;
    let n = 0;
    while (this.acc >= h && n < 240) {
      this.acc -= h; n++;
      if (this.pend && this.b && this.pend.E.listo(this.b)) {
        const { id, E, auto } = this.pend; this.pend = null;
        const t0 = this.t + E.demora;
        this.pulsos.push({ id, t0, sube: E.sube, baja: 0.35, minimo: 0.3, tRel: auto ? t0 + E.sube + 0.6 : null });
        if (E.remate) { Object.assign(this.pulsos[this.pulsos.length - 1], { amp: E.amp, baja: E.baja, tRel: t0 + E.sube + E.mantiene }); this.remate = { id, ...E.remate }; }
      }
      if (this.remate && this.remate.listo(this.b)) {
        const q = this.remate, t0 = this.t + q.demora; this.remate = null; this.hasta = t0 + 1.3; // tiempo para ver caer la pelota antes de repetir
        this.pulsos.push({ id: q.id, t0, sube: q.sube, amp: q.amp, baja: q.baja, minimo: 0, tRel: t0 + q.sube + q.mantiene });
      }
      if (this.b) { const pA = this.presiones(this.t), pB = this.presiones(this.t + h); paso(this.D, this.b, h, pA, pB); }
      this.t += h;
    }
    if (n === 240) this.acc = 0;
    this.pulsos = this.pulsos.filter((q) => q.tRel == null || this.t < q.tRel + q.baja + 0.05);
  }
}
