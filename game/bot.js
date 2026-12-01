'use strict';
// =============================================================
//  Rivales de práctica (bots). Juegan con las MISMAS reglas que
//  una persona: el bot solo elige qué hacer; la clase Mano valida.
//
//  Cómo piensa (sencillo, como un jugador de barrio):
//   - Guarda las cartas que "tienen pareja" (mismo número o seguidas
//     del mismo palo) y tira la que menos le sirve.
//   - Baja las tercias/corridas que ya trae en la mano.
//   - Usa la carta que sale si le entra a sus jugadas o arma una nueva.
//   - A veces se la echa a otro para que pague (nunca si eso lo hace ganar).
// =============================================================
const { tipoJugada, NUMEROS } = require('./conquian');

const pos = (n) => NUMEROS.indexOf(n);

function combinaciones(arr, k, inicio = 0, actual = [], salida = []) {
  if (actual.length === k) { salida.push([...actual]); return salida; }
  for (let i = inicio; i < arr.length; i++) { actual.push(arr[i]); combinaciones(arr, k, i + 1, actual, salida); actual.pop(); }
  return salida;
}

// Qué tanto le sirve una carta al bot (más alto = la guarda)
function valor(c, mano, m, id) {
  let v = 0;
  for (const o of mano) {
    if (o.id === c.id) continue;
    if (o.num === c.num) v += 2;
    if (o.palo === c.palo) {
      const d = Math.abs(pos(o.num) - pos(c.num));
      if (d === 1) v += 2;
      else if (d === 2) v += 1;
    }
  }
  for (const j of m.jugadas) {
    if (tipoJugada([...j.cartas, c]) !== j.tipo) continue;
    v += j.duenio === id ? 5 : 2;   // le entra a una suya: se acomoda; a la de otro: no regalarla
  }
  return v + Math.random() * 0.5;   // un poquito de azar para que no sea predecible
}

const peor = (mano, m, id) => [...mano].sort((a, b) => valor(a, mano, m, id) - valor(b, mano, m, id))[0];

// Jugadas completas que ya trae en la mano (o cartas que entran en sus jugadas)
function bajadaDeMano(m, id) {
  const mano = m.manos[id] || [];
  for (const k of [4, 3]) {
    for (const combo of combinaciones(mano, k)) if (tipoJugada(combo)) return { manoIds: combo.map((c) => c.id) };
  }
  for (const c of mano) {
    const j = m.jugadas.find((x) => x.duenio === id && tipoJugada([...x.cartas, c]) === x.tipo);
    if (j) return { manoIds: [c.id], destino: j.id };
  }
  return null;
}

// Qué hace con la carta que está boca arriba
function usarCarta(m, id, suave) {
  const c = m.arriba.carta;
  const mano = m.manos[id] || [];
  const mias = m.jugadas.filter((j) => j.duenio === id);
  const suya = mias.find((j) => tipoJugada([...j.cartas, c]) === j.tipo);
  if (suya) return { manoIds: [], destino: suya.id };
  // armar una jugada nueva con 2 (o 3) de su mano
  for (const k of [2, 3]) {
    const opciones = combinaciones(mano, k).filter((combo) => tipoJugada([c, ...combo]));
    if (opciones.length) return { manoIds: opciones[0].map((x) => x.id), destino: 'nueva' };
  }
  // echársela a otro (para que pague), nunca si con eso junta sus 9
  if (!suave && Math.random() < 0.6) {
    const ajena = m.jugadas.find((j) => j.duenio !== id && m.activos.has(j.duenio)
      && (m.manos[j.duenio] || []).length >= 2 && tipoJugada([...j.cartas, c]) === j.tipo);
    if (ajena) return { manoIds: [], destino: ajena.id };
  }
  return null;
}

// Juega UN paso del bot (lo que le toque ahora). Devuelve true si hizo algo.
// suave = primera partida guiada: el bot no le echa cartas a nadie (más fácil para aprender)
function jugarBot(m, id, { suave = false } = {}) {
  if (m.fase === 'cambio') {
    if (m.activos.has(id) && !m.cambios[id]) { m.elegirCambio(id, peor(m.manos[id], m, id).id); return true; }
    return false;
  }
  if (m.turno !== id) return false;

  if (m.fase === 'voltear') {
    const b = bajadaDeMano(m, id);
    if (b) { m.bajarDeMano(id, b); return true; }
    m.voltear(id);
    return true;
  }
  if (m.fase === 'decidir') {
    const u = usarCarta(m, id, suave);
    if (u) m.usar(id, u);
    else m.pasar(id);
    return true;
  }
  if (m.fase === 'descartar') {
    const b = bajadaDeMano(m, id);
    // antes de pagar baja lo que pueda (si con eso junta 9, gana sin pagar)
    if (b && (m.manos[id].length > b.manoIds.length || m.cartasEnMesa(id) + b.manoIds.length >= 9)) { m.bajarDeMano(id, b); return true; }
    const mano = m.manos[id];
    const tira = peor(mano, m, id);
    // a veces paga echándosela a otro
    const ajena = !suave && Math.random() < 0.5 && m.jugadas.find((j) => j.duenio !== id && m.activos.has(j.duenio)
      && (m.manos[j.duenio] || []).length >= 2 && tipoJugada([...j.cartas, tira]) === j.tipo);
    m.descartar(id, tira.id, ajena ? ajena.id : null);
    return true;
  }
  return false;
}

// Si algo sale mal, la salida segura para que la mano nunca se trabe
function jugadaSegura(m, id) {
  if (m.fase === 'cambio' && !m.cambios[id]) return m.elegirCambio(id, m.manos[id][0].id);
  if (m.turno !== id) return;
  if (m.fase === 'voltear') return m.voltear(id);
  if (m.fase === 'decidir') return m.pasar(id);
  if (m.fase === 'descartar') return m.descartar(id, m.manos[id][0].id);
}

// Cada bot es una "pareja" de nombres: se usa el de hombre o el de mujer según la persona
// de la foto en la que le toca sentarse.
const NOMBRES_BOT = [
  ['Don Chuy', 'Doña Cuca'],
  ['El Profe', 'La Maestra Chona'],
  ['Tío Beto', 'Tía Chela'],
  ['El Güero', 'La Güera'],
  ['El Compadre', 'La Comadre'],
  ['Don Goyo', 'Doña Lupe'],
  ['El Inge', 'La Licenciada'],
];

module.exports = { jugarBot, jugadaSegura, NOMBRES_BOT };
