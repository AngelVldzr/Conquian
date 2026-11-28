'use strict';
// El anfitrión saca a un jugador: la mano se anula, el bote regresa, el que salió entra a las cuentas y no puede volver.
const assert = require('assert');
const { server } = require('../server');
const { io } = require('socket.io-client');

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const pedir = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
const llave = () => require('crypto').randomBytes(18).toString('base64url');

process.on('unhandledRejection', (e) => { console.error('❌', e.message); process.exit(1); });
server.listen(0, async () => {
  const url = `http://localhost:${server.address().port}`;
  const cliente = () => { const s = io(url, { extraHeaders: { origin: url } }); s.on('estado', (e) => { s.e = e; }); return s; };
  const [a, b, c] = [cliente(), cliente(), cliente()];
  let sacado = null;
  c.on('sacado', (d) => { sacado = d; });
  await espera(300);
  const llaveC = llave();
  const { codigo } = await pedir(a, 'crearSala', { nombre: 'Isaac', llave: llave(), apuesta: 10, creditos: 100 });
  await pedir(b, 'unirse', { codigo, nombre: 'Ana', llave: llave(), creditos: 100 });
  await pedir(c, 'unirse', { codigo, nombre: 'Beto', llave: llaveC, creditos: 100 });
  await pedir(a, 'accion', { tipo: 'repartir' });
  await espera(150);
  assert.strictEqual(a.e.sala.bote, 30);
  const idC = a.e.jugadores.find((j) => j.nombre === 'Beto').id;

  assert.ok((await pedir(b, 'accion', { tipo: 'sacar', jugador: idC })).error, 'solo el anfitrión saca');
  assert.ok((await pedir(a, 'accion', { tipo: 'sacar', jugador: a.e.yo })).error, 'no se saca a sí mismo');
  assert.ok((await pedir(a, 'accion', { tipo: 'sacar', jugador: 'inventado' })).error);

  const r = await pedir(a, 'accion', { tipo: 'sacar', jugador: idC });
  assert.ok(!r.error, r.error);
  await espera(200);
  assert.ok(sacado, 'al que sacan se le avisa');
  assert.strictEqual(a.e.jugadores.length, 2);
  assert.strictEqual(a.e.mano, null, 'la mano en juego se anuló');
  assert.strictEqual(a.e.sala.bote, 0);
  assert.ok(a.e.jugadores.every((j) => j.monedas === 100), 'el bote regresó a quien lo puso');
  assert.ok((await pedir(c, 'unirse', { codigo, nombre: 'Beto', llave: llaveC })).error, 'no puede volver a entrar');
  assert.ok((await pedir(c, 'unirse', { codigo, nombre: 'Beto2', llave: llave() })).error === undefined, 'con otra llave sería un jugador nuevo');

  // se sigue jugando en la misma mesa
  await pedir(a, 'accion', { tipo: 'sacar', jugador: a.e.jugadores.find((j) => j.nombre === 'Beto2').id });
  assert.ok(!(await pedir(a, 'accion', { tipo: 'repartir' })).error);
  await espera(150);
  assert.ok(a.e.mano && a.e.mano.fase !== 'fin' && a.e.mano.miMano.length === 8, 'nueva mano con los que quedan');
  assert.strictEqual(a.e.sala.bote, 20);
  await pedir(a, 'accion', { tipo: 'finalizar' });
  await espera(150);
  const nombres = a.e.sala.final.resumen.map((x) => x.nombre);
  assert.ok(nombres.includes('Beto'), 'el que salió aparece en las cuentas');
  console.log('✅ Sacar jugadores: bien');
  process.exit(0);
});
