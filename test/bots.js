'use strict';
// Los bots de práctica juegan miles de manos entre ellos: nunca se traban ni rompen reglas.
const { Mano } = require('../game/conquian');
const { jugarBot } = require('../game/bot');

const r = { manos: 0, ganadas: 0, empates: 0, pasos: 0 };
for (let p = 0; p < 1500; p++) {
  const n = 2 + (p % 3);
  const ids = ['A', 'B', 'C', 'D'].slice(0, n);
  const esperando = n === 4 ? ids[(p + 3) % 4] : null;
  const m = new Mano({ asientos: ids, esperando, repartidor: ids.filter((i) => i !== esperando)[0] });
  let pasos = 0;
  while (m.fase !== 'fin') {
    if (++pasos > 3000) throw new Error('Los bots se trabaron');
    const id = m.fase === 'cambio' ? m.ordenActivos().find((i) => !m.cambios[i]) : m.turno;
    if (!jugarBot(m, id)) throw new Error(`El bot ${id} no supo qué hacer en ${m.fase}`);
    const total = m.mazo.length + m.descartes.length + (m.arriba ? 1 : 0)
      + Object.values(m.manos).reduce((s, x) => s + x.length, 0) + m.jugadas.reduce((s, j) => s + j.cartas.length, 0);
    if (total !== 40) throw new Error('Se perdieron cartas');
  }
  r.manos++; r.pasos += pasos;
  if (m.ganador) r.ganadas++; else r.empates++;
}
console.log(`✅ Bots de práctica: ${r.manos} manos, ${Math.round((100 * r.ganadas) / r.manos)}% con ganador, ${Math.round(r.pasos / r.manos)} pasos por mano`);
