'use strict';
// =============================================================
//  Servidor del juego: sirve la página y maneja las salas
//  en tiempo real con Socket.IO.
//
//  SEGURIDAD (resumen):
//   - Cada jugador tiene una LLAVE SECRETA (solo la conoce su navegador) y un
//     ID PÚBLICO (el que ven los demás). Nadie puede hacerse pasar por otro.
//   - Todo lo que llega del navegador se revisa (tipos, tamaños, valores).
//   - Límites contra abuso: acciones por segundo, mesas por persona, intentos
//     de adivinar códigos, mesas abiertas en total.
//   - Encabezados de seguridad (CSP, anti-iframe, etc.) y HTTPS cuando hay proxy.
// =============================================================
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const { Server } = require('socket.io');
const { Mano } = require('./game/conquian');
const { hacerCuentas } = require('./game/cuentas');
const metricas = require('./game/metricas');
const { jugarBot, jugadaSegura, NOMBRES_BOT } = require('./game/bot');

const PUERTO = process.env.PORT || 3000;
const PRODUCCION = process.env.NODE_ENV === 'production';
const MONEDAS_INICIALES = 200;
const MAX_JUGADORES = 4;
const MAX_SALAS = Number(process.env.MAX_SALAS) || 300;          // mesas abiertas a la vez
const LARGO_CODIGO = 5;
// Dominios extra que pueden conectarse (ej. "https://conquian.midominio.com"), separados por coma
const ORIGENES_EXTRA = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

// ---------- Errores que sí se le pueden mostrar al jugador ----------
// (cualquier otro error se reporta como genérico, sin detalles internos)
class ErrorJuego extends Error {}
const falla = (msg) => { throw new ErrorJuego(msg); };

// ---------- Límite de velocidad (cubeta de fichas) ----------
function limitador(capacidad, porSegundo) {
  const cubetas = new Map();
  return (clave) => {
    const ahora = Date.now();
    let c = cubetas.get(clave);
    if (!c) { c = { fichas: capacidad, t: ahora }; cubetas.set(clave, c); }
    c.fichas = Math.min(capacidad, c.fichas + ((ahora - c.t) / 1000) * porSegundo);
    c.t = ahora;
    if (c.fichas < 1) return false;
    c.fichas -= 1;
    return true;
  };
}
const limiteAcciones = limitador(25, 8);          // por conexión: ráfagas de 25, 8 por segundo
const limiteCrearSala = limitador(5, 1 / 60);     // por IP: 5 mesas seguidas, luego 1 por minuto
const limiteIntentosCodigo = limitador(10, 1 / 30); // por IP: 10 códigos fallidos, luego 1 cada 30 s
const limiteFotos = limitador(5, 1 / 20);         // por conexión: cambios de selfie
const limiteConexiones = limitador(30, 1);         // por IP: conexiones nuevas
const limiteChat = limitador(6, 0.5);              // por conexión: 6 mensajes seguidos, luego 1 cada 2 s
const MAX_HISTORIAL_CHAT = 50;

const app = express();
app.disable('x-powered-by');
if (PRODUCCION) app.set('trust proxy', 1);       // Render / Railway / Cloudflare ponen HTTPS adelante

// ---------- Encabezados de seguridad ----------
app.use((req, res, next) => {
  // En producción todo va por HTTPS
  if (PRODUCCION && req.headers['x-forwarded-proto'] === 'http') {
    return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
  }
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",          // la página usa estilos en línea para acomodar cartas
    "img-src 'self' data: blob:",                 // selfies (data:) y vista previa (blob:)
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (PRODUCCION) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

const server = http.createServer(app);

// Solo la propia página (o los dominios de ALLOWED_ORIGINS) puede conectarse al juego
function origenPermitido(req) {
  const origen = req.headers.origin;
  // Sin Origin: el navegador no lo manda en peticiones a la misma página. Si dice que viene
  // de otro sitio (sec-fetch-site), se rechaza. (Un programa fuera del navegador podría inventar
  // el Origin de todos modos; esto protege contra OTRAS PÁGINAS usando el navegador del visitante.)
  if (!origen) return !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
  try {
    const u = new URL(origen);
    if (u.host === req.headers.host) return true;
    if (ORIGENES_EXTRA.includes(origen)) return true;
    if (!PRODUCCION && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  } catch { /* origen raro */ }
  return false;
}

const io = new Server(server, {
  maxHttpBufferSize: 200 * 1024,                // nada de mensajes gigantes (la selfie pesa ~10 KB)
  allowRequest: (req, cb) => {
    const ip = ipDe(req);
    if (!origenPermitido(req)) return cb('Origen no permitido', false);
    if (!limiteConexiones(ip)) return cb('Demasiadas conexiones', false);
    cb(null, true);
  },
});

function ipDe(req) {
  // detrás de un proxy de confianza, la IP real viene en x-forwarded-for
  const reenviada = PRODUCCION && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return reenviada || req.socket?.remoteAddress || 'desconocida';
}

// no-cache = el navegador puede guardar los archivos, pero SIEMPRE revisa si hay versión nueva
app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'deny',
  setHeaders: (res, archivo) => {
    if (/\.(html|js|css|json)$/.test(archivo)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get('/salud', (_req, res) => res.send('ok'));

// Escenarios: cada carpeta de public/escenarios/ con un datos.json (se leen una vez al arrancar)
function leerEscenarios() {
  const carpeta = path.join(__dirname, 'public', 'escenarios');
  const lista = [];
  for (const nombre of fs.readdirSync(carpeta)) {
    if (!/^[a-z0-9-]{1,30}$/.test(nombre)) continue;
    try {
      const datos = JSON.parse(fs.readFileSync(path.join(carpeta, nombre, 'datos.json'), 'utf8'));
      lista.push({ id: nombre, ...datos });
    } catch { /* no es un escenario */ }
  }
  return lista.sort((a, b) => (a.orden || 9) - (b.orden || 9));
}
const ESCENARIOS = leerEscenarios();
const ESCENARIOS_IDS = new Set(ESCENARIOS.map((e) => e.id));
app.get('/api/escenarios', (_req, res) => res.json(ESCENARIOS));

// Cualquier otra ruta: 404 sin detalles
app.use((_req, res) => res.status(404).send('No encontrado'));

const salas = new Map();

// Códigos de mesa con números aleatorios seguros (no Math.random)
function nuevoCodigo() {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do {
    c = Array.from({ length: LARGO_CODIGO }, () => letras[crypto.randomInt(letras.length)]).join('');
  } while (salas.has(c));
  return c;
}
const idPublico = () => 'p' + crypto.randomBytes(9).toString('base64url');

// ---------- Validación de lo que manda el navegador ----------
const limpiarNombre = (n) => String(n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16) || 'Jugador';
const esLlave = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(k);
const esCartaId = (c) => typeof c === 'string' && /^(oros|copas|espadas|bastos)-(1|2|3|4|5|6|7|10|11|12)$/.test(c);
const listaCartas = (x) => {
  if (x == null) return [];
  if (!Array.isArray(x) || x.length > 9 || !x.every(esCartaId)) falla('Cartas no válidas');
  return x;
};
const destinoValido = (d) => {
  if (d == null || d === 'nueva') return d == null ? 'nueva' : d;
  const n = Number(d);
  if (!Number.isInteger(n) || n < 0 || n > 1e6) falla('Jugada no válida');
  return n;
};
const listaRecorte = (x) => {
  if (x == null) return [];
  if (!Array.isArray(x) || x.length > 9) falla('Recorte no válido');
  return x.map((d) => {
    if (!d || typeof d !== 'object' || !esCartaId(d.cartaId)) falla('Recorte no válido');
    return { jugada: destinoValido(d.jugada), cartaId: d.cartaId };
  });
};

const jugadorDe = (sala, id) => sala.jugadores.find((j) => j.id === id);
const jugadorPorLlave = (sala, llave) => sala.jugadores.find((j) => j.llave === llave);

// La selfie llega ya recortada y chiquita (jpg ~10 KB) desde el navegador
const fotoValida = (f) => typeof f === 'string' && f.length < 150000 && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(f);

// Las fotos se mandan aparte (solo cuando cambian), no en cada jugada
function emitirFotos(sala) {
  const fotos = {};
  for (const j of sala.jugadores) if (j.foto) fotos[j.id] = j.foto;
  io.to(sala.codigo).emit('fotos', fotos);
}

function cobrar(sala, id) {
  const j = jugadorDe(sala, id);
  if (!j) return;
  const pago = Math.min(j.monedas, sala.apuesta);
  j.monedas -= pago;
  sala.bote += pago;
  sala.aportes[id] = (sala.aportes[id] || 0) + pago;   // para regresarlo si se cierra la mesa con bote
}

// Cerrar la mesa: si quedó bote (por empates), se le regresa a cada quien lo que puso
function finalizar(sala) {
  manoAbandonada(sala, 'mesa_cerrada');
  if (sala.mano && sala.mano.fase !== 'fin') sala.mano.anular();
  for (const [id, monto] of Object.entries(sala.aportes)) {
    const j = jugadorDe(sala, id);
    if (j) j.monedas += monto;
  }
  sala.aportes = {};
  sala.bote = 0;
  sala.propuesta = null;
  const { resumen, pagos } = hacerCuentas([
    ...sala.jugadores.filter((j) => !j.bot || sala.practica).map((j) => ({ id: j.id, nombre: j.nombre, inicial: j.inicial, final: j.monedas })),
    ...(sala.retirados || []).filter((j) => !j.bot),   // los que el anfitrión sacó también entran a las cuentas
  ]);
  sala.final = { resumen, pagos, valorCredito: sala.valorCredito, manos: sala.numMano, cuando: Date.now() };
  // las selfies ya no hacen falta: se borran de la memoria del servidor
  for (const j of sala.jugadores) j.foto = null;
  emitirFotos(sala);
  metricaJugadores(sala, sala.jugadores.map((j) => j.id), 'mesa_cerrada', {
    manos: sala.numMano,
    en_mesa: sala.jugadores.length,
    duracion_min: Math.round((Date.now() - sala.creada) / 60000),
  });
  programarBorrado(sala, 30 * 60 * 1000);
}

// Regresa el bote (de empates o de la mano en juego) a quien lo puso
function regresarBote(sala) {
  for (const [id, monto] of Object.entries(sala.aportes)) {
    const j = jugadorDe(sala, id);
    if (j) j.monedas += monto;
  }
  sala.aportes = {};
  sala.bote = 0;
}

// Mensaje de la mesa en el chat (no lo escribe nadie)
function avisoChat(sala, texto) {
  const msg = { id: crypto.randomBytes(6).toString('base64url'), de: null, nombre: 'Mesa', texto, t: Date.now(), sistema: true };
  sala.chat = [...(sala.chat || []), msg].slice(-MAX_HISTORIAL_CHAT);
  io.to(sala.codigo).emit('chat', msg);
}

// El anfitrión saca a alguien de la mesa: si hay mano en juego se anula y el bote regresa a quien lo puso.
// Sus créditos (lo que ganó o perdió) se guardan para las cuentas finales y ya no puede volver a entrar.
function sacarJugador(sala, id) {
  const j = jugadorDe(sala, id);
  if (!j) falla('Ese jugador ya no está en la mesa');
  if (id === sala.hostId) falla('No te puedes sacar a ti; usa "Cerrar mesa"');
  const enJuego = sala.mano && sala.mano.fase !== 'fin';
  if (enJuego) manoAbandonada(sala, 'jugador_sacado');
  regresarBote(sala);
  sala.mano = null;
  sala.resultado = null;
  sala.propuesta = null;
  sala.jugadores = sala.jugadores.filter((x) => x !== j);
  sala.retirados = [...(sala.retirados || []), { id: j.id, nombre: j.nombre, inicial: j.inicial, final: j.monedas, bot: Boolean(j.bot) }];
  if (!j.bot) (sala.vetados ||= new Set()).add(j.llave);
  if (j.visitante) metricas.capturar(j.visitante, 'jugador_sacado', { manos: sala.numMano, en_mesa: sala.jugadores.length });
  // se le avisa y se le saca del cuarto (ya no recibe nada de esta mesa)
  const s = j.socketId && io.sockets.sockets.get(j.socketId);
  if (s) {
    s.emit('sacado', { mensaje: 'El anfitrión te sacó de la mesa. Gracias por jugar 👋' });
    s.leave(sala.codigo);
    s.data.sala = null;
    s.data.id = null;
  }
  emitirFotos(sala);
  avisoChat(sala, `🚪 ${j.nombre} salió de la mesa${enJuego ? '. La mano se anuló y el bote regresó a quien lo puso' : ''}.`);
}

// ---------- Métricas (anónimas: solo el id de visitante, nunca nombres) ----------
function metricaJugadores(sala, ids, evento, props) {
  for (const id of ids) {
    const j = jugadorDe(sala, id);
    if (j?.visitante) metricas.capturar(j.visitante, evento, typeof props === 'function' ? props(id) : props);
  }
}
function datosMano(sala) {
  return {
    jugadores: sala.mano?.activos?.size ?? sala.mano?.activos?.length ?? 0,
    en_mesa: sala.jugadores.length,
    mano_num: sala.numMano,
    modo: sala.practica ? 'practica' : 'amigos',
    escenario: sala.escenario,
    apuesta: sala.apuesta,
    duracion_seg: sala.inicioMano ? Math.round((Date.now() - sala.inicioMano) / 1000) : null,
    // cuánto jugó de verdad antes de irse (la mesa se borra 30 min después, eso no cuenta)
    seg_jugados: sala.inicioMano ? Math.max(0, Math.round(((sala.ultimaAccion || sala.inicioMano) - sala.inicioMano) / 1000)) : null,
    fase: sala.mano?.fase || null,
    turnos_mano: sala.mano ? Object.values(sala.mano.turnosDe || {}).reduce((a, b) => a + b, 0) : null,
  };
}
// La mano se quedó a medias (la anularon, cerraron la mesa o todos se fueron)
function manoAbandonada(sala, motivo) {
  if (!sala.mano || sala.mano.fase === 'fin' || sala.reporteMano === sala.numMano) return;
  sala.reporteMano = sala.numMano;
  metricaJugadores(sala, sala.mano.activos, 'partida_abandonada', { ...datosMano(sala), motivo });
}

function procesarEventos(sala) {
  for (const e of sala.mano.eventos.splice(0)) {
    if (e.tipo === 'entra') cobrar(sala, e.id);
    if (e.tipo === 'gana') {
      const j = jugadorDe(sala, e.id);
      const monto = sala.bote;
      if (j) j.monedas += monto;
      sala.bote = 0;
      sala.aportes = {};
      sala.resultado = { tipo: 'gana', id: e.id, monto };
      if (sala.practica) chatBot(sala, j?.bot ? '😎 ¡Gané! ¿Otra?' : '👏 Bien jugado');
    }
    if (e.tipo === 'empate') { sala.resultado = { tipo: 'empate', bote: sala.bote }; sala.propuesta = null; }
    if (e.tipo === 'gana') sala.propuesta = null;
    if (e.tipo === 'gana' || e.tipo === 'empate') sala.guiadaHecha = sala.guiada;   // la guía es solo la 1a mano
    if ((e.tipo === 'gana' || e.tipo === 'empate') && sala.reporteMano !== sala.numMano) {
      sala.reporteMano = sala.numMano;
      metricaJugadores(sala, sala.mano.activos, 'partida_terminada', (id) => ({
        ...datosMano(sala),
        resultado: e.tipo === 'empate' ? 'empate' : e.id === id ? 'gano' : 'perdio',
      }));
    }
    // Regla opcional: tercia de 1 o de 12 -> se vota si se sube la apuesta
    if (e.tipo === 'figuras' && sala.reglas.subirConFiguras && !sala.propuesta && sala.mano.fase !== 'fin') {
      const quien = jugadorDe(sala, e.id)?.nombre || '¿?';
      sala.propuesta = {
        texto: `${quien} bajó tercia de ${e.num === 1 ? 'ases (1)' : 'reyes (12)'}`,
        monto: sala.apuesta,
        votos: {},
        votantes: [...sala.mano.activos],
      };
    }
  }
}

// Todos los que juegan la mano votan; si TODOS dicen que sí, cada quien pone otra apuesta al bote
function votar(sala, id, si) {
  const p = sala.propuesta;
  if (!p) falla('No hay nada que votar');
  if (!p.votantes.includes(id)) falla('No estás jugando esta mano');
  if (p.votos[id] !== undefined) falla('Ya votaste');
  p.votos[id] = si === true;
  const nombre = jugadorDe(sala, id)?.nombre || '¿?';
  if (si !== true) {
    sala.propuesta = null;
    sala.aviso = `${nombre} no quiso subir la apuesta. Se queda igual.`;
  } else if (p.votantes.every((v) => p.votos[v])) {
    for (const v of p.votantes) cobrar(sala, v);
    sala.propuesta = null;
    sala.aviso = `¡Todos aceptaron! La apuesta subió ${p.monto} por jugador.`;
  }
}

function repartir(sala) {
  if (sala.guiadaHecha) sala.guiada = false;      // a partir de la 2a mano los bots juegan normal
  const ids = sala.jugadores.map((j) => j.id);
  if (ids.length < 2) falla('Se necesitan al menos 2 jugadores');
  // Con 4 jugadores, el que espera los descartes va rotando cada mano
  const esperando = ids.length === 4 ? ids[(sala.numMano + 3) % 4] : null;
  const activos = ids.filter((i) => i !== esperando);
  const repartidor = activos[sala.numMano % activos.length];
  sala.mano = new Mano({
    asientos: ids,
    esperando,
    repartidor,
    nombre: (id) => jugadorDe(sala, id)?.nombre || '¿?',
    rng: () => crypto.randomInt(1 << 30) / (1 << 30),   // barajeo con números aleatorios seguros
  });
  sala.numMano++;
  sala.inicioMano = Date.now();
  sala.resultado = null;
  sala.propuesta = null;
  for (const id of activos) cobrar(sala, id);
  metricaJugadores(sala, activos, 'partida_iniciada', datosMano(sala));
}

// ---------- Bots (rivales de la computadora) ----------
function agregarBots(sala, cuantos, creditos) {
  const usados = new Set(sala.jugadores.filter((x) => x.bot).map((x) => x.pareja));
  const libres = NOMBRES_BOT.map((_, i) => i).filter((i) => !usados.has(i)).sort(() => crypto.randomInt(3) - 1);
  for (let i = 0; i < cuantos && sala.jugadores.length < 4 && libres.length; i++) {
    const pareja = libres.shift();
    sala.jugadores.push({ id: idPublico(), llave: crypto.randomBytes(24).toString('base64url'), nombre: NOMBRES_BOT[pareja][0], pareja, bot: true,
      monedas: creditos, inicial: creditos, socketId: null, conectado: true, foto: null });
  }
}
// El nombre del bot va con la persona de la foto donde se sienta (hombre o mujer).
// Los lugares se calculan como los ve el anfitrión: el de su derecha es la persona de la derecha de la foto.
function nombrarBots(sala) {
  if (!sala.jugadores.some((x) => x.bot)) return;
  const e = ESCENARIOS.find((x) => x.id === sala.escenario);
  if (!e) return;
  const ids = sala.jugadores.map((x) => x.id);
  const yo = ids.indexOf(sala.hostId);
  const espera = sala.mano && sala.mano.fase !== 'fin' ? sala.mano.esperando : null;
  const otros = [...ids.slice(yo + 1), ...ids.slice(0, yo)].filter((id) => id !== espera);
  const imagen = { 1: [1], 2: [1, 0], 3: [1, 0, 0] }[Math.min(otros.length, 3)] || [];
  otros.forEach((id, k) => {
    const j = jugadorDe(sala, id);
    if (!j?.bot || j.pareja === undefined) return;
    const mujer = e.jugadores[imagen[k] ?? 0]?.genero === 'm';
    j.nombre = NOMBRES_BOT[j.pareja][mujer ? 1 : 0];
  });
}

// ---------- Los bots juegan solos, con pausas para que se vea ----------
const PAUSA_BOT = { cambio: 700, voltear: 900, decidir: 1400, descartar: 1100 };
function moverBots(sala) {
  if (!sala.jugadores.some((x) => x.bot) || sala.final || sala.relojBot || !salas.has(sala.codigo)) return;
  const m = sala.mano;
  const votosPendientes = sala.propuesta ? sala.propuesta.votantes.filter((v) => jugadorDe(sala, v)?.bot && sala.propuesta.votos[v] === undefined) : [];
  let quienes = [];
  if (m && m.fase === 'cambio') quienes = m.ordenActivos().filter((id) => jugadorDe(sala, id)?.bot && !m.cambios[id]);
  else if (m && m.fase !== 'fin' && jugadorDe(sala, m.turno)?.bot) quienes = [m.turno];
  if (!quienes.length && !votosPendientes.length) return;
  const pausa = ((PAUSA_BOT[m?.fase] || 900) + crypto.randomInt(400)) * (sala.guiada ? 1.5 : 1);
  sala.relojBot = setTimeout(() => {
    sala.relojBot = null;
    if (sala.final || !salas.has(sala.codigo)) return;
    for (const v of votosPendientes) if (sala.propuesta) votar(sala, v, crypto.randomInt(10) < 7);
    if (sala.mano === m && m.fase !== 'fin') {
      for (const id of quienes) {
        try { jugarBot(m, id, { suave: sala.guiada }); } catch (err) {
          console.error('El bot se equivocó, juega lo seguro:', err.message);
          try { jugadaSegura(m, id); } catch (e2) { console.error('Bot sin salida:', e2.message); }
        }
      }
      procesarEventos(sala);
    }
    emitirEstado(sala);
    moverBots(sala);
  }, pausa);
}

// Un bot dice algo en el chat (para que la práctica se sienta viva)
function chatBot(sala, texto) {
  const bots = sala.jugadores.filter((j) => j.bot);
  if (!bots.length) return;
  const b = bots[crypto.randomInt(bots.length)];
  setTimeout(() => {
    if (!salas.has(sala.codigo)) return;
    const msg = { id: crypto.randomBytes(6).toString('base64url'), de: b.id, nombre: b.nombre, texto, t: Date.now() };
    sala.chat = [...(sala.chat || []), msg].slice(-MAX_HISTORIAL_CHAT);
    io.to(sala.codigo).emit('chat', msg);
  }, 900);
}

// Lo que ve cada jugador: SOLO ids públicos y SOLO sus propias cartas
function vista(sala, id) {
  return {
    yo: id,
    sala: {
      codigo: sala.codigo,
      hostId: sala.hostId,
      apuesta: sala.apuesta,
      valorCredito: sala.valorCredito,
      final: sala.final,
      escenario: sala.escenario,
      bote: sala.bote,
      numMano: sala.numMano,
      reglas: sala.reglas,
      practica: Boolean(sala.practica),
      guiada: Boolean(sala.guiada),
      propuesta: sala.propuesta && { texto: sala.propuesta.texto, monto: sala.propuesta.monto, votos: sala.propuesta.votos, votantes: sala.propuesta.votantes },
      aviso: sala.aviso,
    },
    jugadores: sala.jugadores.map(({ id, nombre, monedas, inicial, conectado, bot }) => ({ id, nombre, monedas, inicial, conectado, bot: Boolean(bot) })),
    mano: sala.mano ? sala.mano.vistaPara(id) : null,
    resultado: sala.resultado,
  };
}

function emitirEstado(sala) {
  nombrarBots(sala);
  for (const j of sala.jugadores) if (j.socketId) io.to(j.socketId).emit('estado', vista(sala, j.id));
}

function programarBorrado(sala, ms) {
  clearTimeout(sala.borrar);
  sala.borrar = setTimeout(() => { manoAbandonada(sala, 'se_fueron'); salas.delete(sala.codigo); }, ms);
}

// Sienta al jugador: si su LLAVE ya está en la mesa, recupera su lugar; si no, entra nuevo
function sentar(socket, sala, { nombre, llave, foto, creditos }) {
  if (!esLlave(llave)) falla('Recarga la página e intenta de nuevo');
  let j = jugadorPorLlave(sala, llave);
  if (j) {
    // si ese lugar estaba abierto en otra pestaña, esa pestaña lo pierde
    if (j.socketId && j.socketId !== socket.id) io.sockets.sockets.get(j.socketId)?.leave(sala.codigo);
    j.socketId = socket.id;
    j.conectado = true;
    if (nombre) j.nombre = limpiarNombre(nombre);
    if (fotoValida(foto) && !sala.final) j.foto = foto;
  } else {
    if (sala.final) falla('Esa mesa ya se cerró');
    // si la mesa está llena pero hay un bot y no hay mano en juego, el bot le deja su lugar a la persona
    const botLibre = sala.jugadores.findLast((x) => x.bot);
    if (sala.jugadores.length >= MAX_JUGADORES && botLibre && !sala.practica && (!sala.mano || sala.mano.fase === 'fin')) {
      sala.jugadores = sala.jugadores.filter((x) => x !== botLibre);
    }
    if (sala.jugadores.length >= MAX_JUGADORES) falla('La mesa ya está llena (4 jugadores)');
    const n = Math.round(Number(creditos));
    const inicial = Number.isFinite(n) && n >= 10 ? Math.min(n, 100000) : MONEDAS_INICIALES;
    j = { id: idPublico(), llave, nombre: limpiarNombre(nombre), monedas: inicial, inicial, socketId: socket.id, conectado: true, foto: fotoValida(foto) ? foto : null };
    sala.jugadores.push(j);
  }
  // una conexión solo puede estar en una mesa
  if (socket.data.sala && socket.data.sala !== sala.codigo) socket.leave(socket.data.sala);
  socket.data.sala = sala.codigo;
  socket.data.id = j.id;
  if (socket.data.visitante) j.visitante = socket.data.visitante;
  clearTimeout(sala.borrar);
  socket.join(sala.codigo);
  emitirFotos(sala);
  socket.emit('chatHistorial', sala.chat || []);
  return j;
}

io.on('connection', (socket) => {
  const ip = ipDe(socket.request);

  // Métricas: el navegador manda un id de visitante al azar (no es la llave ni dice quién eres).
  // Si el navegador pide "no rastrear", no se manda nada.
  const auth = socket.handshake.auth && typeof socket.handshake.auth === 'object' ? socket.handshake.auth : {};
  socket.data.visitante = auth.nt !== true && metricas.esVisitante(auth.v) ? auth.v : null;
  if (socket.data.visitante && auth.nueva === true) {   // solo al abrir la página, no al reconectar
    metricas.capturar(socket.data.visitante, 'visita', {
      por_invitacion: auth.inv === true,
      pantalla: auth.pantalla === 'pc' ? 'pc' : 'celular',
    });
    const dias = Number(auth.regreso);
    if (Number.isInteger(dias) && dias >= 1 && dias <= 3650) {
      metricas.capturar(socket.data.visitante, 'jugador_regresa', { dias, dia_1: dias === 1, dia_7: dias === 7 });
    }
  }

  // Corre la acción; los errores del juego se le muestran al jugador, los demás se esconden
  const responder = (cb, fn) => {
    if (!limiteAcciones(socket.id)) {
      if (typeof cb === 'function') cb({ error: 'Vas muy rápido, espera un momento' });
      return;
    }
    try {
      const r = fn();
      if (typeof cb === 'function') cb(r || { ok: true });
    } catch (err) {
      if (!(err instanceof ErrorJuego) && !(err && err.constructor === Error)) console.error('Error interno:', err);
      const mensaje = err instanceof ErrorJuego || (err && err.constructor === Error) ? err.message : 'Algo salió mal, intenta de nuevo';
      if (typeof cb === 'function') cb({ error: String(mensaje).slice(0, 200) });
    }
  };
  const objeto = (d) => (d && typeof d === 'object' && !Array.isArray(d) ? d : {});

  socket.on('crearSala', (datos, cb) =>
    responder(cb, () => {
      datos = objeto(datos);
      if (!limiteCrearSala(ip)) falla('Creaste muchas mesas seguidas; espera un minuto');
      if (salas.size >= MAX_SALAS) falla('El servidor está lleno, intenta más tarde');
      const apuesta = [5, 10, 20, 50].includes(Number(datos.apuesta)) ? Number(datos.apuesta) : 10;
      const sala = {
        codigo: nuevoCodigo(),
        hostId: null,
        apuesta,
        reglas: { subirConFiguras: datos.subirConFiguras === true },
        valorCredito: 1,   // 1 crédito = $1
        aportes: {},
        final: null,
        propuesta: null,
        aviso: null,
        // el que elijas en el inicio; si dejas "Sorpresa", uno al azar (así se conocen todos)
        escenario: ESCENARIOS_IDS.has(datos.escenario) ? datos.escenario : ESCENARIOS[crypto.randomInt(ESCENARIOS.length)]?.id,
        bote: 0,
        numMano: 0,
        jugadores: [],
        mano: null,
        resultado: null,
        chat: [],
        creada: Date.now(),
      };
      const j = sentar(socket, sala, datos);
      sala.hostId = j.id;
      // Modo práctica: 1 a 3 rivales de la computadora, con los mismos créditos que tú
      if (datos.practica === true) {
        sala.practica = true;
        sala.guiada = datos.guiada === true;     // su primera vez: bots tranquilos
        agregarBots(sala, Math.min(3, Math.max(1, Math.round(Number(datos.rivales)) || 1)), j.inicial);
      }
      salas.set(sala.codigo, sala);
      metricas.capturar(socket.data.visitante, 'sala_creada', { apuesta, regla_subir: sala.reglas.subirConFiguras, creditos: j.inicial, modo: sala.practica ? 'practica' : 'amigos', rivales: sala.jugadores.length - 1,
        escenario: sala.escenario, escenario_elegido: ESCENARIOS_IDS.has(datos.escenario) });
      programarBorrado(sala, 12 * 60 * 60 * 1000);   // ninguna mesa vive más de 12 horas
      emitirEstado(sala);
      return { codigo: sala.codigo };
    })
  );

  socket.on('unirse', (datos, cb) =>
    responder(cb, () => {
      datos = objeto(datos);
      const codigo = String(datos.codigo || '').trim().toUpperCase().slice(0, 10);
      const sala = salas.get(codigo);
      if (!sala) {
        // cada código equivocado cuenta: así nadie puede probar códigos al azar
        if (!limiteIntentosCodigo(ip)) falla('Demasiados intentos; espera un momento');
        falla('No existe una mesa con ese código');
      }
      if (sala.practica && !jugadorPorLlave(sala, datos.llave)) falla('Esa es una mesa de práctica de otra persona');
      if (sala.vetados?.has(datos.llave)) falla('El anfitrión te sacó de esta mesa');
      const antes = sala.jugadores.length;
      sentar(socket, sala, datos);
      moverBots(sala);
      if (sala.jugadores.length > antes) {
        metricas.capturar(socket.data.visitante, 'se_unio_a_mesa', { en_mesa: sala.jugadores.length, por_link: datos.porLink === true });
      }
      emitirEstado(sala);
      return { codigo: sala.codigo };
    })
  );

  socket.on('accion', (datos, cb) =>
    responder(cb, () => {
      datos = objeto(datos);
      const sala = salas.get(socket.data.sala);
      const id = socket.data.id;
      if (!sala || !jugadorDe(sala, id)) falla('No estás en una mesa');
      sala.ultimaAccion = Date.now();
      const esHost = sala.hostId === id;
      const m = sala.mano;
      const conMano = () => { if (!m) falla('Todavía no se reparte'); return m; };

      if (sala.final) falla('La mesa ya se cerró');
      sala.aviso = null;
      switch (datos.tipo) {
        case 'finalizar':
          if (!esHost) falla('Solo el anfitrión puede cerrar la mesa');
          finalizar(sala);
          emitirEstado(sala);
          return;
        case 'repartir':
          if (!esHost) falla('Solo el anfitrión reparte');
          if (m && m.fase !== 'fin') falla('La mano sigue en juego');
          repartir(sala);
          break;
        case 'bots': {
          if (!esHost) falla('Solo el anfitrión');
          if (m && m.fase !== 'fin') falla('Espera a que termine la mano');
          if (sala.jugadores.length >= 4) falla('La mesa ya está llena');
          const cuantos = Math.min(4 - sala.jugadores.length, Math.max(1, Math.round(Number(datos.cuantos)) || 1));
          agregarBots(sala, cuantos, jugadorDe(sala, id).inicial);
          avisoChat(sala, `🤖 Se sentaron ${cuantos === 1 ? 'un rival' : cuantos + ' rivales'} de la computadora mientras llegan tus amigos. Si llega alguien, puedes sacar a un bot en el menú ☰.`);
          metricas.capturar(socket.data.visitante, 'bots_agregados', { cuantos, en_mesa: sala.jugadores.length });
          break;
        }
        case 'sacar':
          if (!esHost) falla('Solo el anfitrión puede sacar jugadores');
          if (typeof datos.jugador !== 'string') falla('Jugador no válido');
          sacarJugador(sala, datos.jugador);
          emitirEstado(sala);
          moverBots(sala);
          return;
        case 'anular':
          if (!esHost) falla('Solo el anfitrión puede anular');
          if (!m || m.fase === 'fin') falla('No hay mano en juego');
          manoAbandonada(sala, 'anulada');
          m.anular();
          break;
        case 'cambio':
          if (!esCartaId(datos.cartaId)) falla('Carta no válida');
          conMano().elegirCambio(id, datos.cartaId);
          break;
        case 'voltear':
          conMano().voltear(id);
          break;
        case 'pasar':
          conMano().pasar(id);
          break;
        case 'usar':
          conMano().usar(id, { manoIds: listaCartas(datos.manoIds), destino: destinoValido(datos.destino), deJugadas: listaRecorte(datos.deJugadas) });
          break;
        case 'votar':
          votar(sala, id, datos.si === true);
          break;
        case 'bajar':
          conMano().bajarDeMano(id, { manoIds: listaCartas(datos.manoIds), destino: destinoValido(datos.destino), deJugadas: listaRecorte(datos.deJugadas) });
          break;
        case 'descartar': {
          if (!esCartaId(datos.cartaId)) falla('Carta no válida');
          const d = datos.destino == null ? null : destinoValido(datos.destino);
          conMano().descartar(id, datos.cartaId, d === 'nueva' ? null : d);
          break;
        }
        default:
          falla('Acción desconocida');
      }
      if (sala.mano) procesarEventos(sala);
      emitirEstado(sala);
      moverBots(sala);
    })
  );

  socket.on('foto', (foto) => {
    if (!limiteFotos(socket.id)) return;
    const sala = salas.get(socket.data.sala);
    const j = sala && jugadorDe(sala, socket.data.id);
    if (!j || sala.final) return;
    j.foto = fotoValida(foto) ? foto : null;
    emitirFotos(sala);
  });

  // ---------- Chat de la mesa ----------
  // Solo texto (se muestra con textContent en el navegador, nunca como HTML), máximo 200 letras,
  // con límite de velocidad. Solo lo reciben los de la mesa y se borra al borrarse la mesa.
  socket.on('chat', (texto, cb) => {
    const responderChat = (r) => { if (typeof cb === 'function') cb(r); };
    const sala = salas.get(socket.data.sala);
    const j = sala && jugadorDe(sala, socket.data.id);
    if (!j) return responderChat({ error: 'No estás en una mesa' });
    if (!limiteChat(socket.id)) return responderChat({ error: 'Espera un poquito antes de mandar otro mensaje' });
    const limpio = String(typeof texto === 'string' ? texto : '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!limpio) return responderChat({ error: 'Mensaje vacío' });
    const msg = { id: crypto.randomBytes(6).toString('base64url'), de: j.id, nombre: j.nombre, texto: limpio, t: Date.now() };
    sala.chat = [...(sala.chat || []), msg].slice(-MAX_HISTORIAL_CHAT);
    io.to(sala.codigo).emit('chat', msg);
    responderChat({ ok: true });
  });

  // Lo único que el navegador puede reportar por su cuenta: que compartió la invitación
  socket.on('metrica', (tipo, extra) => {
    if (!limiteAcciones(socket.id)) return;
    // tutorial: cuántos lo abren y cuántos lo terminan (y en qué paso se quedan)
    if (tipo === 'tutorial_abierto' || tipo === 'tutorial_terminado' || tipo === 'tutorial_cerrado') {
      const paso = Number(extra?.paso);
      metricas.capturar(socket.data.visitante, tipo, { paso: Number.isInteger(paso) && paso >= 0 && paso < 50 ? paso : null, desde: extra?.desde === 'juego' ? 'juego' : 'inicio' });
      return;
    }
    if (tipo === 'patrocinio_click') return metricas.capturar(socket.data.visitante, 'patrocinio_click', {});
    if (tipo !== 'invitacion_enviada') return;
    const sala = salas.get(socket.data.sala);
    if (!sala || !jugadorDe(sala, socket.data.id)) return;
    const medio = extra && ['compartir', 'copiar'].includes(extra.medio) ? extra.medio : 'otro';
    metricas.capturar(socket.data.visitante, 'invitacion_enviada', { medio, en_mesa: sala.jugadores.length, ya_jugando: Boolean(sala.mano) });
  });

  socket.on('escenario', (nombre) => {
    if (!limiteAcciones(socket.id)) return;
    const sala = salas.get(socket.data.sala);
    if (!sala || !jugadorDe(sala, socket.data.id) || !ESCENARIOS_IDS.has(nombre)) return;
    sala.escenario = nombre;
    emitirEstado(sala);
  });

  socket.on('disconnect', () => {
    const sala = salas.get(socket.data.sala);
    if (!sala) return;
    const j = jugadorDe(sala, socket.data.id);
    if (j && j.socketId === socket.id) {
      j.conectado = false;
      j.socketId = null;
      // Antes de repartir, quien se va libera su lugar (y su selfie se borra)
      // (en práctica no: si recargas la página vuelves a tu mesa con tus bots)
      if (!sala.mano && !sala.final && !sala.practica) sala.jugadores = sala.jugadores.filter((x) => x !== j);
      const personas = sala.jugadores.filter((x) => !x.bot);
      if (sala.hostId === j.id && personas.length && !sala.mano && !sala.practica) sala.hostId = personas[0].id;
    }
    if (sala.jugadores.filter((x) => !x.bot).every((x) => !x.conectado)) programarBorrado(sala, 30 * 60 * 1000);
    emitirEstado(sala);
    emitirFotos(sala);
  });
});

// Que un error inesperado no tumbe el servidor completo
process.on('uncaughtException', (err) => console.error('Error no controlado:', err));
process.on('unhandledRejection', (err) => console.error('Promesa rechazada:', err));

if (require.main === module) {
  server.listen(PUERTO, () => console.log(`🃏 Conquián listo en http://localhost:${PUERTO}`));
  // Al publicar una versión nueva, Render apaga el servidor (SIGTERM) y las mesas se pierden
  // (viven en memoria). Se avisa a todos para que no se queden con la pantalla congelada.
  for (const senal of ['SIGTERM', 'SIGINT']) {
    process.once(senal, () => {
      io.emit('reinicio', { mensaje: 'Estamos actualizando el juego. En un minuto vuelve a entrar 🙏' });
      metricas.vaciar().finally(() => setTimeout(() => process.exit(0), 800));
    });
  }
}

module.exports = { server, _prueba: { votar, procesarEventos, cobrar, finalizar, origenPermitido } };
