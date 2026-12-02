'use strict';
// =============================================================
//  1) Tutorial "¿Cómo se juega?": pasos cortos, solo hay que
//     tocar "Siguiente". Pensado para gente que no lee mucho:
//     una idea por paso, con las cartas de verdad como ejemplo.
//  2) Lluvia de cartas de la pantalla de inicio.
// =============================================================

const Tutorial = (() => {
  // una carta de la baraja (imagen)
  const c = (palo, num, extra = '') => `<img class="tc ${extra}" src="baraja/${palo}-${num}.jpg" alt="${num} de ${palo}" draggable="false">`;
  const dorso = (extra = '') => `<span class="tc tc-dorso ${extra}"></span>`;
  // un grupo de cartas encimadas (como en la mesa)
  const grupo = (cartas, etiqueta = '', extra = '') =>
    `<div class="tgrupo ${extra}"><div class="tcartas">${cartas.join('')}</div>${etiqueta ? `<span class="tetq">${etiqueta}</span>` : ''}</div>`;
  const flecha = (txt = '➜') => `<span class="tflecha">${txt}</span>`;

  const PASOS = [
    {
      titulo: '¡Bienvenido al Conquián!',
      texto: 'Es un juego de cartas muy fácil. Te lo explico paso a paso. Solo toca <b>Siguiente</b>.',
      visual: () => `<div class="tabanico">${c('oros', 1)}${c('copas', 12)}${c('espadas', 7)}${c('bastos', 11)}</div>`,
      animo: '😊 ¡Vamos!',
    },
    {
      titulo: 'La meta: 9 cartas en la mesa',
      texto: 'Gana el primero que baja <b>9 cartas</b> en jugadas. Se lleva todas las monedas.',
      visual: () => `<div class="tfila">${grupo([c('oros', 5), c('copas', 5), c('espadas', 5)], '3')}${grupo([c('copas', 2), c('copas', 3), c('copas', 4)], '+3')}${grupo([c('bastos', 12), c('oros', 12), c('copas', 12)], '+3 = 9 🏆')}</div>`,
      animo: '🏆 ¡Ese es el objetivo!',
    },
    {
      titulo: 'La baraja',
      texto: 'Tiene 4 palos: <b>oros, copas, espadas y bastos</b>. Van del 1 al 7, y luego <b>sota (10), caballo (11) y rey (12)</b>.',
      visual: () => `<div class="tfila">${c('oros', 1)}${c('copas', 1)}${c('espadas', 1)}${c('bastos', 1)}</div><div class="tfila">${grupo([c('oros', 10)], 'Sota')}${grupo([c('oros', 11)], 'Caballo')}${grupo([c('oros', 12)], 'Rey')}</div>`,
      animo: '👍 ¡Fácil!',
    },
    {
      titulo: 'Al empezar',
      texto: 'Te tocan <b>8 cartas</b>. Primero le pasas <b>1 carta</b> al jugador de tu derecha. Tú también recibes una.',
      visual: () => `<div class="tfila">${dorso()}${dorso()}${dorso()}${c('bastos', 4, 'brilla')}${flecha('➜ 🙋')}</div>`,
      tip: '💡 Pasa la carta que menos te sirva.',
      animo: '👌 ¡Muy bien!',
    },
    {
      titulo: 'Tu turno',
      texto: 'Tocas el <b>mazo</b> y sale una carta. Si te sirve, la usas. Si no, tocas <b>Pasar</b>.',
      visual: () => `<div class="tfila">${grupo([dorso()], 'Mazo')}${flecha()}${grupo([c('copas', 6, 'brilla gira')], '¿Te sirve?')}</div>`,
      animo: '💪 ¡Vas muy bien!',
    },
    {
      titulo: 'Tercia',
      texto: '<b>3 o 4 cartas del mismo número.</b> El palo no importa.',
      visual: () => `<div class="tfila">${grupo([c('oros', 7), c('copas', 7), c('bastos', 7)], '✅ Tercia de 7')}</div>`,
      animo: '🎉 ¡Así de fácil!',
    },
    {
      titulo: 'Corrida',
      texto: '<b>3 o más cartas seguidas del mismo palo.</b> Ojo: después del 7 sigue la sota (10).',
      visual: () => `<div class="tfila">${grupo([c('copas', 3), c('copas', 4), c('copas', 5)], '✅ 3-4-5 de copas')}${grupo([c('bastos', 6), c('bastos', 7), c('bastos', 10)], '✅ 6-7-sota')}</div>`,
      animo: '😃 ¡Eso es!',
    },
    {
      titulo: 'Si usas una carta, tiras otra',
      texto: 'Siempre tienes 8 cartas. Si usas la que salió, <b>tiras una</b> de tu mano. A eso le decimos <b>pagar</b>.',
      visual: () => `<div class="tfila">${grupo([c('espadas', 2, 'brilla')], 'La usas')}<span class="tflecha">+</span>${grupo([c('oros', 11)], 'Tiras una')}</div>`,
      animo: '👏 ¡Ya vas a la mitad!',
    },
    {
      titulo: 'Acomodar',
      texto: 'Si una carta le queda a <b>tus jugadas</b> de la mesa, agrégala y llevas más cartas abajo.',
      visual: () => `<div class="tfila">${grupo([c('copas', 3), c('copas', 4), c('copas', 5)], 'Tu corrida')}<span class="tflecha">+</span>${grupo([c('copas', 6, 'brilla')], '¡Le queda!')}</div>`,
      animo: '🙌 ¡Muy bien!',
    },
    {
      titulo: 'Echar (la jugada pícara)',
      texto: 'Si la carta le queda a la jugada de <b>otro</b>, se la puedes <b>echar</b>. Así él tiene que tirar una carta.',
      visual: () => `<div class="tfila">${grupo([c('oros', 4), c('oros', 5), c('oros', 6)], 'De Don Chuy')}${flecha('⬅ 🎯')}${grupo([c('oros', 7, 'naranja')], '¡Échasela!')}</div>`,
      tip: '💡 Las cartas en naranja se pueden echar.',
      animo: '😎 ¡Ahora sí juegas como experto!',
    },
    {
      titulo: 'Recorte',
      texto: 'Puedes tomar cartas de <b>tus</b> jugadas para armar otra nueva, si lo que queda sigue valiendo.',
      visual: () => `<div class="tfila chica">${grupo([c('oros', 1, 'brilla'), c('copas', 1), c('espadas', 1), c('bastos', 1)], 'Cuatro 1')}${grupo([c('oros', 2, 'brilla'), c('copas', 2), c('espadas', 2), c('bastos', 2)], 'Cuatro 2')}</div><div class="tfila chica">${flecha('Sale el 3 de oros ➜')}${grupo([c('oros', 1), c('oros', 2), c('oros', 3, 'brilla')], '¡Nueva corrida!')}</div>`,
      animo: '🧠 ¡Esa es de los buenos!',
    },
    {
      titulo: '¡Ganaste!',
      texto: 'Cuando juntas <b>9 cartas</b> en la mesa, ganas las monedas. Si se acaba el mazo, es empate y las monedas se quedan para la siguiente.',
      visual: () => `<div class="tganar">🏆<div class="tmonedas">${'<i></i>'.repeat(6)}</div></div>`,
      animo: '🥳 ¡Ya casi terminas!',
    },
    {
      titulo: 'El juego te ayuda',
      texto: 'Las cartas que <b>brillan en dorado</b> te sirven. El <b>letrero amarillo</b> de arriba siempre te dice qué hacer.',
      visual: () => `<div class="tfila">${c('copas', 4)}${c('copas', 5, 'brilla')}${c('oros', 12)}${c('copas', 6, 'brilla')}</div><div class="taviso">🤔 ¡Te toca decidir! ¿Te sirve el 7 de copas?</div>`,
      tip: '💡 ☰ Menú: reglas y salir · 💬 Chat: platicar con la mesa · ✨ Ordenar: acomoda tu mano',
      animo: '⭐ ¡Lo hiciste muy bien!',
    },
    {
      titulo: '¡Listo, ya sabes jugar!',
      texto: 'Lo mejor para aprender es <b>practicar contra la computadora</b>. Sin prisa y sin presión. ¡Tú puedes!',
      visual: () => `<div class="tabanico grande">${c('oros', 7)}${c('copas', 7)}${c('espadas', 7)}</div>`,
      animo: '🎉 ¡Felicidades!',
      final: true,
    },
  ];

  let i = 0;
  let desde = 'inicio';
  const $t = (s) => document.querySelector(s);
  const avisar = (tipo, datos) => { try { window.alMetrica?.(tipo, datos); } catch { /* nada */ } };

  function pintar() {
    const p = PASOS[i];
    $t('#tuto-paso').textContent = `Paso ${i + 1} de ${PASOS.length}`;
    $t('#tuto-barra').style.width = `${((i + 1) / PASOS.length) * 100}%`;
    $t('#tuto-titulo').textContent = p.titulo;
    // los textos son nuestros (no vienen de usuarios), por eso pueden llevar <b>
    $t('#tuto-texto').innerHTML = p.texto + (p.tip ? `<span class="tuto-tip">${p.tip}</span>` : '');
    $t('#tuto-animo').textContent = p.animo || '';
    const v = $t('#tuto-visual');
    v.innerHTML = p.visual();
    v.classList.remove('entra'); void v.offsetWidth; v.classList.add('entra');
    $t('#tuto-atras').style.visibility = i === 0 ? 'hidden' : 'visible';
    const sig = $t('#tuto-sig');
    sig.textContent = p.final ? '🎯 Practicar ahora' : i === 0 ? 'Empezar ▶' : 'Siguiente ▶';
    sig.classList.toggle('latir', i === 0 || p.final);
  }

  function abrir(origen = 'inicio') {
    desde = origen;
    i = 0;
    pintar();
    $t('#tutorial').classList.remove('oculto');
    $t('#tuto-sig').focus();
    try { localStorage.setItem('conquian-tutorial', 'visto'); } catch { /* nada */ }
    document.body.classList.add('vio-tutorial');
    avisar('tutorial_abierto', { desde });
  }
  function cerrar(terminado = false) {
    $t('#tutorial').classList.add('oculto');
    if (!terminado) avisar('tutorial_cerrado', { paso: i + 1, desde });
  }
  function siguiente() {
    if (PASOS[i].final) {
      avisar('tutorial_terminado', { paso: i + 1, desde });
      cerrar(true);
      if (desde === 'inicio') window.alPracticar?.();
      return;
    }
    i = Math.min(PASOS.length - 1, i + 1);
    pintar();
  }
  function atras() { i = Math.max(0, i - 1); pintar(); }

  function preparar() {
    $t('#tuto-sig').onclick = siguiente;
    $t('#tuto-atras').onclick = atras;
    $t('#tuto-cerrar').onclick = () => cerrar(false);
    $t('#tutorial').addEventListener('click', (ev) => { if (ev.target.id === 'tutorial') cerrar(false); });
    document.addEventListener('keydown', (ev) => {
      if ($t('#tutorial').classList.contains('oculto')) return;
      if (ev.key === 'ArrowRight' || ev.key === 'Enter') { ev.preventDefault(); siguiente(); }
      if (ev.key === 'ArrowLeft') atras();
      if (ev.key === 'Escape') cerrar(false);
    });
    // deslizar con el dedo también cambia de paso
    let x0 = null;
    $t('.tuto-caja').addEventListener('touchstart', (ev) => { x0 = ev.touches[0].clientX; }, { passive: true });
    $t('.tuto-caja').addEventListener('touchend', (ev) => {
      if (x0 === null) return;
      const dx = ev.changedTouches[0].clientX - x0;
      x0 = null;
      if (dx < -60) siguiente(); else if (dx > 60) atras();
    });
    let visto = null;
    try { visto = localStorage.getItem('conquian-tutorial'); } catch { /* nada */ }
    if (visto) document.body.classList.add('vio-tutorial');
  }

  return { abrir, preparar, total: PASOS.length };
})();

// =============================================================
//  Lluvia de cartas: caen dando vueltas; cuando enseñan la cara
//  echan destellos. En PC caen por los lados del panel; en celular
//  caen de fondo, detrás del panel.
// =============================================================
const Lluvia = (() => {
  const PALOS = ['oros', 'copas', 'espadas', 'bastos'];
  const NUMS = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  const azar = (a, b) => a + Math.random() * (b - a);
  const cartaAzar = () => `baraja/${PALOS[Math.floor(Math.random() * 4)]}-${NUMS[Math.floor(Math.random() * NUMS.length)]}.jpg`;
  let actual = null;   // { capa, centro, opciones }

  // capa: donde se dibujan · centro: el elemento que queda en medio (las cartas caen a sus lados)
  // En celular (sin espacio a los lados) las cartas quedan QUIETAS de fondo: así no gasta datos ni batería.
  function iniciar(capaSel = '#lluvia', centroSel = '#inicio', { cuantas = 16, chicas = false } = {}) {
    const capa = document.querySelector(capaSel);
    const centro = document.querySelector(centroSel);
    if (!capa || !centro) return;
    actual = { capaSel, centroSel, op: { cuantas, chicas } };
    capa.textContent = '';
    const reducir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const W = window.innerWidth, H = window.innerHeight;
    const r = centro.getBoundingClientRect();
    const izq = r.left, der = W - r.right;
    const pc = Math.min(izq, der) >= 130;
    if (!pc) {
      // celular: unas cuantas cartas quietas, inclinadas, detrás del panel
      if (capaSel !== '#lluvia') return;      // en el juego la foto ocupa toda la pantalla
      const puntos = [[-4, 6, -18], [70, 3, 14], [-8, 46, 10], [74, 40, -12], [6, 82, 16], [68, 86, -20]];
      for (const [x, y, g] of puntos) {
        const el = document.createElement('div');
        el.className = 'cae quieta';
        el.style.cssText = `left:${x}%; top:${y}%; width:${azar(70, 92)}px; transform: rotate(${g}deg);`;
        el.innerHTML = `<div class="lado frente"><img src="${cartaAzar()}" alt="" draggable="false"></div>`;
        capa.appendChild(el);
      }
      return;
    }
    // Windows/Mac con "animaciones desactivadas" (o ahorro de batería): las cartas NO se mueven,
    // pero se reparten por todo el costado (antes caían tan lento que se quedaban pegadas arriba)
    if (reducir) {
      const filas = Math.max(3, Math.min(6, Math.round(H / 190)));
      for (const lado of ['izq', 'der']) {
        const banda = lado === 'izq' ? izq : der;
        for (let f = 0; f < filas; f++) {
          const ancho = Math.min(banda * 0.5, chicas ? azar(70, 100) : azar(90, 125));
          const dentro = (f % 2 ? azar(0.45, 0.85) : azar(0.1, 0.4)) * Math.max(10, banda - ancho);
          const el = document.createElement('div');
          el.className = 'cae quieta lateral';
          el.style.cssText = `left:${lado === 'izq' ? dentro : r.right + dentro}px; top:${((f + 0.15) / filas) * 100}%; width:${ancho}px; transform: rotate(${azar(-25, 25)}deg);`;
          el.innerHTML = `<div class="lado frente"><img src="${cartaAzar()}" alt="" draggable="false"></div>`;
          capa.appendChild(el);
        }
      }
      return;
    }
    const total = cuantas;
    for (let k = 0; k < total; k++) {
      const lado = k % 2 === 0 ? 'izq' : 'der';
      const banda = lado === 'izq' ? izq : der;
      const ancho = Math.min(banda * 0.55, chicas ? azar(70, 110) : azar(92, 140));
      const dentro = azar(0.04, 0.96) * Math.max(10, banda - ancho);
      const x = lado === 'izq' ? dentro : r.right + dentro;
      const caida = azar(9, 17) * (H / 900);
      const giro = azar(2.6, 4.6);
      const el = document.createElement('div');
      el.className = 'cae';
      el.style.cssText = `left:${x}px; width:${ancho}px; animation-duration:${caida}s; animation-delay:${-azar(0, caida)}s;`
        + `--meneo:${azar(-40, 40)}px; --inclina:${azar(-35, 35)}deg;`;
      el.innerHTML = `<div class="vuelta" style="animation-duration:${giro}s; animation-direction:${Math.random() < 0.5 ? 'normal' : 'reverse'}">
          <div class="lado frente" style="animation-duration:${giro}s"><img src="${cartaAzar()}" alt="" draggable="false">
            <i class="chispa" style="animation-duration:${giro}s"></i><i class="chispa dos" style="animation-duration:${giro}s"></i><i class="chispa tres" style="animation-duration:${giro}s"></i>
          </div>
          <div class="lado atras"></div>
        </div>`;
      capa.appendChild(el);
    }
    for (let k = 0; k < (reducir ? 0 : Math.round(cuantas * 2.2)); k++) {
      const p = document.createElement('i');
      p.className = 'polvo';
      const enIzq = k % 2 === 0;
      const x = enIzq ? azar(0, izq) : azar(r.right, W);
      p.style.cssText = `left:${x}px; top:${azar(0, 100)}%; animation-delay:${-azar(0, 4)}s; animation-duration:${azar(2.5, 5)}s;`;
      capa.appendChild(p);
    }
  }
  function detener(capaSel = '#lluvia') {
    const capa = document.querySelector(capaSel);
    if (capa) capa.textContent = '';
    if (actual?.capaSel === capaSel) actual = null;
  }
  let reloj = null;
  window.addEventListener('resize', () => {
    if (!actual) return;
    clearTimeout(reloj);
    reloj = setTimeout(() => actual && iniciar(actual.capaSel, actual.centroSel, actual.op), 300);
  });
  return { iniciar, detener };
})();
