/**
 * QA EXPORTADOR PDF · retratos-sinteticos.js (copia del prototipo aprobado)
 * ---------------------------------------------------------------------------
 * Retratos SINTÉTICOS: ilustraciones vectoriales generadas con semilla. No se
 * usa ninguna fotografía real ni servicios externos (funciona sin conexión).
 *
 * Simulan una foto de perfil de estudio (fondo degradado, busto, luz lateral)
 * para evaluar tamaños, encuadres y recortes. Varían tono de piel, peinado,
 * color de pelo, ropa, gafas y barba.
 *
 * El lienzo es 400×500 (4:5). Las tarjetas lo recortan con object-fit:cover,
 * así que también sirve para marcos cuadrados o circulares SIN deformarse:
 * es la misma regla que se aplicará a las fotos reales.
 */
(function () {
  'use strict';
  const P = window.Proto;

  const PIELES = ['#f3cfb3', '#e8b892', '#d9a074', '#c68a5f', '#a96f48', '#8c5a3a', '#6e432b', '#f6d9c4'];
  const PELOS = ['#1d1714', '#2e211a', '#3f2a1d', '#5b3a24', '#7a4e2c', '#9a6a3c', '#b9b4ad', '#26221f', '#4a2e22'];
  const ROPAS = ['#1e293b', '#0f3b4a', '#3b2f4a', '#4b1f2a', '#24403a', '#2c3440', '#5a4632', '#203a5c', '#e5e7eb', '#384152'];
  const FONDOS = [
    ['#dfe7ef', '#a9b9c9'],
    ['#e9e4dc', '#bfb3a2'],
    ['#dbe8e6', '#9fbdb8'],
    ['#e4e1ec', '#b1abc4'],
    ['#ece6e1', '#c4b2a6'],
    ['#dde5ea', '#8fa3b1'],
  ];

  function rizos(color) {
    // Contorno de rizos: círculos sobre un arco alrededor de la cabeza.
    let s = '';
    for (let a = 195; a <= 345; a += 15) {
      const rad = (a * Math.PI) / 180;
      const x = 200 + Math.cos(rad) * 78;
      const y = 214 + Math.sin(rad) * 92;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${26 + (a % 30 === 0 ? 3 : 0)}" fill="${color}"/>`;
    }
    return s + `<path d="M124 220 C122 160 160 128 200 128 C240 128 278 160 276 220 C262 186 236 172 200 172 C164 172 138 186 124 220Z" fill="${color}"/>`;
  }

  /**
   * @param {number} semilla  determina el retrato.
   * @param {'F'|'M'} genero  solo orienta el peinado (no se muestra en el documento).
   * @returns {string} data URI SVG.
   */
  P.retrato = function (semilla, genero) {
    const r = P.azar(semilla);
    const elegir = (lista) => lista[Math.floor(r() * lista.length)];
    const piel = elegir(PIELES);
    const pelo = elegir(PELOS);
    const ropa = elegir(ROPAS);
    const fondo = elegir(FONDOS);
    const estilos = genero === 'F' ? ['largo', 'largo', 'recogido', 'rizado', 'lateral', 'melena'] : ['corto', 'corto', 'lateral', 'rapado', 'rizado'];
    const estilo = elegir(estilos);
    const gafas = r() < 0.24;
    const barba = genero === 'M' && r() < 0.3;
    const cuello = elegir(['v', 'camisa', 'saco', 'redondo']);
    const sombra = P.mezclar(piel, '#3a2418', 0.22);
    const luzPiel = P.mezclar(piel, '#ffffff', 0.18);
    const ropaLuz = P.mezclar(ropa, '#ffffff', 0.14);
    const ropaOsc = P.mezclar(ropa, '#000000', 0.25);
    const id = 'r' + semilla.toString(36);

    const peloDetras =
      estilo === 'largo'
        ? `<path d="M116 232 C106 140 158 102 200 102 C242 102 294 140 284 232 C292 300 300 360 292 410 L108 410 C100 360 108 300 116 232Z" fill="${pelo}"/>`
        : estilo === 'melena'
          ? `<path d="M116 232 C108 146 158 106 200 106 C242 106 292 146 284 232 C288 270 290 300 282 322 L118 322 C110 300 112 270 116 232Z" fill="${pelo}"/>`
          : '';

    let peloArriba = '';
    switch (estilo) {
      case 'largo':
      case 'melena':
        peloArriba = `<path d="M122 238 C116 150 160 116 204 116 C248 116 288 152 280 238 C272 186 246 156 212 152 C196 176 160 196 122 238Z" fill="${pelo}"/>`;
        break;
      case 'recogido':
        peloArriba = `<circle cx="200" cy="108" r="32" fill="${pelo}"/><path d="M122 226 C116 152 158 120 202 120 C248 120 288 152 278 226 C268 184 244 160 202 158 C164 158 134 180 122 226Z" fill="${pelo}"/>`;
        break;
      case 'rizado':
        peloArriba = rizos(pelo);
        break;
      case 'lateral':
        peloArriba = `<path d="M122 230 C112 150 160 114 206 116 C256 118 292 160 278 230 C270 190 252 168 232 160 C204 184 160 190 122 230Z" fill="${pelo}"/>`;
        break;
      case 'rapado':
        peloArriba = `<path d="M124 214 C120 150 160 126 202 126 C246 126 282 152 276 214 C266 182 240 166 202 166 C166 166 136 182 124 214Z" fill="${pelo}" opacity=".62"/>`;
        break;
      default: // corto
        peloArriba = `<path d="M122 222 C114 148 158 118 202 118 C250 118 288 150 278 222 C270 184 246 158 204 156 C166 156 136 176 122 222Z" fill="${pelo}"/>`;
    }

    const cuellos = {
      v: `<path d="M164 366 L200 428 L236 366 C224 378 176 378 164 366Z" fill="${sombra}"/>`,
      camisa: `<path d="M166 366 L200 420 L234 366 C224 376 176 376 166 366Z" fill="${sombra}"/><path d="M160 364 L200 420 L176 438 L150 380Z M240 364 L200 420 L224 438 L250 380Z" fill="#f8fafc"/>`,
      saco: `<path d="M168 366 L200 414 L232 366Z" fill="#f1f5f9"/><path d="M150 372 L200 470 L176 500 L120 500 L128 410Z M250 372 L200 470 L224 500 L280 500 L272 410Z" fill="${ropaOsc}"/>`,
      redondo: `<path d="M168 364 C176 386 224 386 232 364 C226 372 174 372 168 364Z" fill="${sombra}"/>`,
    };

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500">
<defs>
<radialGradient id="${id}f" cx="42%" cy="34%" r="80%"><stop offset="0" stop-color="${fondo[0]}"/><stop offset="1" stop-color="${fondo[1]}"/></radialGradient>
<linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ropaLuz}"/><stop offset="1" stop-color="${ropa}"/></linearGradient>
<radialGradient id="${id}c" cx="40%" cy="38%" r="70%"><stop offset="0" stop-color="${luzPiel}"/><stop offset="1" stop-color="${piel}"/></radialGradient>
<linearGradient id="${id}l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></linearGradient>
</defs>
<rect width="400" height="500" fill="url(#${id}f)"/>
<ellipse cx="200" cy="470" rx="190" ry="60" fill="#000" opacity=".08"/>
${peloDetras}
<path d="M36 500 C42 408 110 370 200 364 C290 370 358 408 364 500Z" fill="url(#${id}r)"/>
<path d="M168 296 L168 370 C182 392 218 392 232 370 L232 296Z" fill="${sombra}"/>
${cuellos[cuello]}
<ellipse cx="125" cy="238" rx="13" ry="21" fill="${piel}"/><ellipse cx="275" cy="238" rx="13" ry="21" fill="${piel}"/>
<ellipse cx="200" cy="228" rx="76" ry="92" fill="url(#${id}c)"/>
${barba ? `<path d="M128 246 C134 318 168 336 200 336 C232 336 266 318 272 246 C262 296 240 306 200 308 C160 306 138 296 128 246Z" fill="${pelo}" opacity=".9"/>` : ''}
<path d="M160 206 Q175 198 190 205" stroke="${pelo}" stroke-width="5" fill="none" stroke-linecap="round"/>
<path d="M210 205 Q225 198 240 206" stroke="${pelo}" stroke-width="5" fill="none" stroke-linecap="round"/>
<ellipse cx="176" cy="228" rx="6" ry="7" fill="#1c1917"/><ellipse cx="224" cy="228" rx="6" ry="7" fill="#1c1917"/>
<circle cx="178" cy="226" r="1.8" fill="#fff" opacity=".8"/><circle cx="226" cy="226" r="1.8" fill="#fff" opacity=".8"/>
<path d="M200 236 Q193 262 200 268 Q206 270 211 265" stroke="${sombra}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
<circle cx="160" cy="262" r="14" fill="#ff7a7a" opacity=".10"/><circle cx="240" cy="262" r="14" fill="#ff7a7a" opacity=".10"/>
<path d="M180 288 Q200 303 220 288" stroke="#8a3b34" stroke-width="5" fill="none" stroke-linecap="round"/>
${gafas ? `<g fill="none" stroke="#1f2937" stroke-width="4"><rect x="150" y="210" width="44" height="34" rx="12"/><rect x="206" y="210" width="44" height="34" rx="12"/><path d="M194 224 L206 224"/></g>` : ''}
${peloArriba}
<rect width="400" height="500" fill="url(#${id}l)"/>
</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  };
})();
