/**
 * EXPORTADOR PDF · arranque.js  (se ejecuta DENTRO de Chromium)
 * ---------------------------------------------------------------------------
 * Equivalente a aplicacion.js del prototipo, sin visor ni laboratorio:
 *
 *   1. Lee los datos incrustados (<script type="application/json" id="pdf-datos">):
 *      modelo del documento, recursos (iconos, siluetas, logos) y fotos.
 *   2. Normaliza para el maquetador del prototipo:
 *        - foto: true/false → data URI de la foto (o '' = iniciales);
 *        - responsable ausente → marcador «Sin responsable registrado».
 *   3. Espera las tipografías incrustadas (las medidas dependen de ellas).
 *   4. Construye las páginas en el escenario (medición), las ordena en
 *      #documento y las numera.
 *   5. Espera a que todas las imágenes estén decodificadas y avisa al servidor:
 *        window.__PDF_LISTO = { paginas, avisos }   o   window.__PDF_ERROR = 'mensaje'.
 *        `avisos`: textos que no caben en su caja (control de calidad).
 *
 * El servidor bloquea cualquier petición de red de esta página: todo llega
 * incrustado.
 */
(function () {
  'use strict';
  const P = window.Proto;

  const SIN_RESPONSABLE = { id: '', nombre: 'Sin responsable registrado', cargo: '', foto: false };

  function normalizar(modelo, fotos) {
    const persona = (p) => {
      if (!p) return null;
      // La foto la decide el renderizador: hay foto si llegó y se pudo optimizar.
      p.foto = fotos[p.id] ? fotos[p.id] : '';
      return p;
    };
    const equipo = (e) => {
      persona(e.lider);
      e.miembros.forEach(persona);
      e.subequipos.forEach(equipo);
    };
    modelo.direccion.responsable = persona(modelo.direccion.responsable) || Object.assign({}, SIN_RESPONSABLE);
    const cg = modelo.coordinacionGeneral;
    if (cg) {
      persona(cg.responsable);
      cg.equipo.forEach(persona);
      (cg.directosDireccion || []).forEach(persona);
    }
    for (const c of modelo.coordinaciones.concat(modelo.anexo ? [modelo.anexo] : [])) {
      c.responsable = persona(c.responsable) || Object.assign({}, SIN_RESPONSABLE);
      c.staff.forEach(persona);
      c.equipos.forEach(equipo);
    }
    return modelo;
  }

  /**
   * Fondos decorativos como SVG EN LÍNEA con trazos simples. Como fondo CSS
   * (degradados repetidos o SVG con <pattern>) Chromium los rasterizaba o
   * creaba un patrón PDF por elemento; así son vectoriales y livianos.
   * No afectan la maquetación (posición absoluta), por eso van al final.
   */
  function dibujarFondos(raiz) {
    let lineas = '';
    for (let y = 0.125; y < 210; y += 11.64) lineas += `M0 ${y.toFixed(3)}H297`;
    for (let x = 0.125; x < 297; x += 11.64) lineas += `M${x.toFixed(3)} 0V210`;
    const reticula = `<svg viewBox="0 0 297 210" aria-hidden="true"><path d="${lineas}" fill="none" stroke="rgb(56,189,248)" stroke-opacity=".05" stroke-width=".25"/></svg>`;
    /**
     * Anillos concéntricos dibujados UNA vez en un canvas (PNG transparente) y
     * reutilizados como <img> en todas las fichas: Chromium incrusta la imagen
     * una sola vez en el PDF. Como vectores, cada círculo se emitía como un
     * polígono de cientos de puntos (≈50 KB por ficha, ≈1 MB por documento).
     * Es una decoración al 6–7 % de opacidad: a 8 px/mm no se distingue del vector.
     */
    const anillos = (ancho, alto, cx, cy, paso, grosor, opacidad) => {
      const c = document.createElement('canvas');
      c.width = Math.round(ancho);
      c.height = Math.round(alto);
      const ctx = c.getContext('2d');
      ctx.strokeStyle = `rgba(255,255,255,${opacidad})`;
      ctx.lineWidth = grosor;
      const lejos = Math.hypot(Math.max(cx, ancho - cx), Math.max(cy, alto - cy));
      for (let r = paso; r <= lejos; r += paso) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      return c.toDataURL('image/png');
    };
    // Ficha de equipo: anillos desde la esquina superior derecha (paso 3,3 mm), caja de 40 × 60 mm a 8 px/mm.
    const ficha = `<img class="anillos" alt="" aria-hidden="true" src="${anillos(320, 480, 320, 0, 3.3 * 8, 0.2 * 8, 0.06)}">`;
    // Tarjeta sin foto: anillos concéntricos proporcionales a la foto (centro 50 % / 42 %).
    const sinFoto = `<img class="anillos" alt="" aria-hidden="true" src="${anillos(400, 400, 200, 168, 56, 3.6, 0.07)}">`;
    raiz.querySelectorAll('.fondo-reticula').forEach((el) => el.insertAdjacentHTML('afterbegin', reticula));
    raiz.querySelectorAll('.grupo-titulo').forEach((el) => el.insertAdjacentHTML('afterbegin', ficha));
    raiz.querySelectorAll('.foto--vacia').forEach((el) => el.insertAdjacentHTML('afterbegin', sinFoto));
  }

  function tipografias() {
    const pedidas = [
      '800 20pt Sora', '700 20pt Sora', '600 20pt Sora', '500 20pt Sora',
      '400 10pt Inter', '500 10pt Inter', '600 10pt Inter', '700 10pt Inter',
      '500 10pt "JetBrains Mono"', '600 10pt "JetBrains Mono"', '700 10pt "JetBrains Mono"',
    ].map((f) => document.fonts.load(f, 'ÁÉÍÓÚÑáéíóúñ0123456789').catch(() => null));
    return Promise.all(pedidas).then(() => document.fonts.ready);
  }

  async function iniciar() {
    const datos = JSON.parse(document.getElementById('pdf-datos').textContent);
    P.recursos = datos.recursos;
    P.fotos = datos.fotos || {};
    P.textos = datos.modelo.textos || {};
    // organigrama-pdf-docentes/1: documento propio, sin fotos (docentes.js).
    const esDocentes = datos.modelo.tipo === 'docentes';
    const modelo = esDocentes ? datos.modelo : normalizar(datos.modelo, P.fotos);

    await tipografias();
    const faltantes = ['Sora', 'Inter', 'JetBrains Mono'].filter((f) => !document.fonts.check(`600 12px "${f}"`));
    if (faltantes.length) throw new Error(`Tipografías no disponibles: ${faltantes.join(', ')}`);

    const escenario = document.getElementById('escenario');
    const { paginas, refs } = esDocentes
      ? P.construirDocumentoDocentes(modelo, escenario)
      : P.construirDocumento(modelo, escenario);
    const documento = document.getElementById('documento');
    paginas.forEach((p) => documento.appendChild(p));
    escenario.remove();
    P.numerar(paginas, refs);
    dibujarFondos(documento);

    // Todas las imágenes decodificadas antes de imprimir (las dañadas no frenan).
    await Promise.all([...document.images].map((img) => (img.decode ? img.decode().catch(() => null) : null)));
    // Control de calidad: textos que no caben en su caja (no debería haber ninguno).
    const avisos = P.detectarDesbordes(paginas).concat(esDocentes ? P.desbordesDocentes(paginas) : []);
    window.__PDF_LISTO = { paginas: paginas.length, avisos };
  }

  iniciar().catch((error) => {
    window.__PDF_ERROR = String((error && error.stack) || error);
  });
})();
