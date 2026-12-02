/**
 * EXPORTADOR PDF · paginas.js  (trasladado del prototipo aprobado el 1-dic-2026)
 * ---------------------------------------------------------------------------
 * Construye las páginas del documento a partir de la estructura derivada.
 * Ninguna página tiene personas, cantidades ni jerarquías escritas a mano.
 *
 * Composiciones (una por nivel organizacional, con lenguaje visual común):
 *   - Portada ............ red orbital: Dirección al centro, Coordinación General
 *                          como anillo y las coordinaciones en la órbita exterior.
 *   - Índice ............. árbol de niveles N1 → N2 → N3 con enlaces internos.
 *   - Dirección (N1) ..... página oscura «centro de mando», retrato vertical grande.
 *   - Coord. General (N2)  banda oscura + equipo en claro; retratos circulares
 *                          (órbita), relación hacia arriba y hacia abajo.
 *   - Coordinación (N3) .. dos variantes elegidas POR LOS DATOS:
 *        · «Foco»  : equipos planos que caben con fotos grandes (B2B, Saber Pro…).
 *                    La rejilla se calcula para llenar el espacio disponible.
 *        · «Flujo» : coordinaciones con equipos (Operación Académica, Fábrica…).
 *                    Bloques por equipo, paginación medida en el navegador y
 *                    páginas de continuación que repiten la identidad del equipo.
 *
 * Unidades: milímetros (mm) para todo lo que depende del A4 horizontal (297×210).
 *
 * Cambios respecto del prototipo (sin alterar el diseño aprobado):
 *   - Datos reales del servidor (pdf-structure.builder.ts) en vez de sintéticos.
 *   - Recursos por clave (P.rutaIcono, P.rutaSilueta, P.recursos.logo*) en vez de archivos.
 *   - Marcas de agua con siluetas ya calculadas (sin filtro CSS): PDF más liviano.
 *   - Textos y sello «Borrador» según la configuración del servidor (pdf-texts.config.ts).
 *   - Coordinación General: muestra también a quien dependa directamente de la Dirección.
 *   - Anexo «Otras personas del organigrama» al final (si hay personas sin coordinación).
 */
(function () {
  'use strict';
  const P = window.Proto;
  const esc = P.esc;

  /* ═══ 1. Componentes reutilizables ═════════════════════════════════════ */

  /** Icono oficial dentro de un disco claro («medalla»). Sin icono → monograma. */
  /** Medallas de 20 mm o más usan el icono grande (288 px); el resto, el chico (144 px). */
  const MEDALLA_GRANDE = /medalla--(centro|cg|red|l|xl)\b/;
  function medalla(icono, clase, nombre) {
    if (icono) return `<span class="medalla ${clase || ''}"><img src="${P.rutaIcono(icono, MEDALLA_GRANDE.test(clase || ''))}" alt=""></span>`;
    return `<span class="medalla medalla--mono ${clase || ''}"><b>${esc(P.iniciales(nombre || '?'))}</b></span>`;
  }

  /**
   * Icono en gran formato de fondo. Silueta blanca YA CALCULADA (sin filtro CSS,
   * que Chromium rasteriza al imprimir); «solo-marca» conserva el icono a color.
   */
  function marcaAgua(icono, clase) {
    if (!icono) return '';
    const src = /solo-marca/.test(clase) ? P.rutaIcono(icono) : P.rutaSilueta(icono);
    return src ? `<img class="marca-agua ${clase}" src="${src}" alt="" aria-hidden="true">` : '';
  }

  /**
   * Fotografía: siempre object-fit: cover dentro de un marco con proporción fija
   * (nunca se deforma). Sin foto → representación alternativa con iniciales
   * sobre el color de su equipo o coordinación. En los retratos destacados
   * (`icono`: Dirección, Coordinación General, responsables) se agrega el
   * emblema de su sección como marca de agua y la leyenda «Fotografía no
   * disponible»: conserva la identidad sin inventar una imagen de la persona.
   */
  function foto(persona, forma, icono) {
    // .foto-recorte lleva el recorte redondeado (clip-path, vectorial); el marco
    // .foto conserva sus anillos (box-shadow), que ese recorte borraría.
    if (persona.foto) return `<span class="foto foto--${forma}"><span class="foto-recorte"><img src="${persona.foto}" alt=""></span></span>`;
    const silueta = icono ? P.rutaSilueta(icono) : '';
    const emblema = silueta ? `<img class="foto-emblema" src="${silueta}" alt="" aria-hidden="true">` : '';
    const nota = silueta ? 'Fotografía no disponible' : 'Sin foto';
    return `<span class="foto foto--${forma} foto--vacia${silueta ? ' foto--vacia-destacada' : ''}" title="Sin fotografía">${emblema}<span class="foto-ini">${esc(P.iniciales(persona.nombre))}</span><span class="foto-nota">${nota}</span></span>`;
  }

  /** Tarjeta de persona: foto + nombre + cargo. `lider` añade la insignia. */
  function tarjeta(persona, opciones) {
    const o = opciones || {};
    // Emblema del aplicativo junto a la foto del líder (fase 7.2): identifica a
    // la PERSONA responsable, no a las funciones de su equipo.
    const emblema = o.emblema ? `<span class="emblema-lider" title="${esc(o.emblemaNombre || '')}">${medalla(o.emblema, 'medalla--emblema', o.emblemaNombre)}</span>` : '';
    return `<figure class="tarjeta${o.lider ? ' tarjeta--lider' : ''}">
      ${foto(persona, o.forma || 'cuadro')}${emblema}
      ${o.lider ? '<span class="insignia">Líder</span>' : o.insignia ? `<span class="insignia">${esc(o.insignia)}</span>` : ''}
      <figcaption><b class="t-nombre">${esc(persona.nombre)}</b><span class="t-cargo">${esc(P.tipoOracion(persona.cargo))}</span></figcaption>
    </figure>`;
  }

  function kpis(lista, clase) {
    return `<div class="kpis ${clase || ''}">${lista
      .map(([etiqueta, valor]) => `<div class="kpi"><b>${esc(valor)}</b><span>${esc(etiqueta)}</span></div>`)
      .join('')}</div>`;
  }

  function migas(items) {
    return `<nav class="migas">${items
      .map((t, i) => (i === items.length - 1 ? `<b>${esc(t)}</b>` : `<span>${esc(t)}</span><i>›</i>`))
      .join('')}</nav>`;
  }

  /** Marca «Borrador · por validar» solo si el texto de esa sección no está aprobado. */
  const selloDe = (clave) =>
    P.textos[clave] && P.textos[clave].aprobado ? '' : '<span class="sello-borrador">Borrador · por validar</span>';
  P.textoDe = (clave) => (P.textos[clave] && P.textos[clave].texto) || 'Descripción pendiente de redactar y validar.';
  /** Rótulo de nivel de la sección (el anexo no es una coordinación). */
  const nivelDe = (clave) => (clave === 'anexo' ? 'Anexo' : 'Nivel 3 · Coordinación');
  const migasDe = (sec, clave) =>
    migas(clave === 'anexo' ? ['Organigrama vigente', sec.nombre] : ['Dirección General', 'Coordinación General', sec.nombre]);

  /** Pie común (todas menos la portada). Los números los pone numerar(). */
  /** «Versión 4 · v4 (activa)»; agrega «Versión» solo si la etiqueta no lo trae. */
  function etiquetaVersion(version) {
    const v = String(version || '').replace(/^Organigrama[^·]*·\s*/, '');
    return /^versi[oó]n\b/i.test(v) ? v : `Versión ${v}`;
  }

  function pie(est) {
    return `<footer class="pie">
      <span class="pie-marca"><img class="logo-normal" src="${P.recursos.logo}" alt=""><img class="logo-claro" src="${P.recursos.logoClaro}" alt="">Organigrama · Operaciones</span>
      <span class="pie-version">${esc(etiquetaVersion(est.version))} · corte ${esc(est.fechaCorta || est.fecha)}</span>
      <span class="pie-num">Página <b data-num>00</b> de <span data-total>00</span></span>
    </footer>`;
  }

  function pagina(clases, seccion, estilo, contenido) {
    return P.el(`<section class="pagina ${clases}" data-seccion="${esc(seccion)}" style="${estilo || ''}">${contenido}</section>`);
  }

  /**
   * Rejilla que LLENA un área: prueba todas las columnas posibles y se queda
   * con la que da la foto más grande (con tope), sin salirse del área.
   * Devuelve medidas en mm para las variables CSS de la rejilla.
   */
  P.ajustarRejilla = function (n, ancho, alto, o) {
    const gap = o.gap, texto = o.texto, aspecto = o.aspecto, max = o.max;
    const minCelda = o.minCelda || 0; // ancho mínimo para que nombre y cargo se lean
    let mejor = { cols: 1, filas: 1, foto: 0, celda: ancho };
    for (let c = 1; c <= Math.max(1, n); c += 1) {
      const f = Math.ceil(n / c);
      const celda = (ancho - (c - 1) * gap) / c;
      if (c > 1 && celda < minCelda) break;
      const altoCelda = (alto - (f - 1) * gap) / f;
      const fw = Math.min(celda, (altoCelda - texto) / aspecto, max);
      if (fw > mejor.foto + 0.01) mejor = { cols: c, filas: f, foto: fw, celda };
    }
    return mejor;
  };

  /**
   * Variables CSS de una rejilla. `--alto-texto` es el alto reservado para
   * nombre y cargo bajo cada foto: P.ajustarTextos ajusta la letra a ese alto.
   * `datos` (n, ancho, alto, opciones) permite recalcular la rejilla si algún
   * texto no cabe ni a la letra mínima (P.reajustarRejillas).
   */
  function varsRejilla(r, aspecto, texto) {
    const base = `--cols:${r.cols}; --celda:${r.celda.toFixed(2)}mm; --fw:${r.foto.toFixed(2)}mm; --fh:${(r.foto * aspecto).toFixed(2)}mm`;
    return texto ? `${base}; --alto-texto:${texto}mm` : base;
  }
  /** Atributo con los datos para recalcular una rejilla (ver P.reajustarRejillas). */
  const datosRejilla = (n, ancho, alto, o) =>
    `data-rejilla='${esc(JSON.stringify({ n, ancho, alto, o }))}'`;

  const enlace = (clave) => `#sec-${clave}`;

  /**
   * Legibilidad SIN recortes (regla general; ningún caso particular):
   *
   * Tarjetas de persona. El nombre y el cargo se muestran SIEMPRE completos.
   * Si no caben en el alto reservado bajo la foto (`--alto-texto`), la letra
   * se reduce en proporción, por pasos, hasta los mínimos legibles:
   *   nombre ≥ 7 pt · cargo ≥ 6 pt.
   * Si aun así no caben, la tarjeta CRECE (clase `tarjeta--extendida`):
   *   - en el flujo, crece su fila y la paginación medida pasa lo que no
   *     quepa a la página de continuación;
   *   - en las rejillas, P.reajustarRejillas reserva más alto de texto y
   *     recalcula la rejilla (fotos algo menores).
   *
   * Textos de una línea (pies, subtítulos del índice) y títulos: se reduce la
   * letra hasta que caben (mínimos indicados en cada caso).
   * Textos de varias líneas (descripciones, equipos de la lista lateral,
   * lomos): pasan a más líneas y, si hace falta, se reduce la letra.
   * Nada se oculta con «…»: lo que aun así no cabe lo registra
   * P.detectarDesbordes (control de calidad del render).
   */
  const MIN_NOMBRE_PT = 7;
  const MIN_CARGO_PT = 6;
  const PASOS_TARJETA = [1, 0.95, 0.9, 0.86, 0.82, 0.78, 0.74, 0.7, 0.66, 0.62];
  const pt = (el) => parseFloat(getComputedStyle(el).fontSize) * 0.75;
  const mmAPx = (mm) => (mm * 96) / 25.4;

  /** Alto (px) disponible para el texto de una tarjeta, o null si no hay reserva. */
  function textoDisponible(t) {
    const reserva = getComputedStyle(t).getPropertyValue('--alto-texto').trim();
    if (!reserva) return null;
    const fig = t.querySelector('figcaption');
    const margen = fig ? parseFloat(getComputedStyle(fig).marginTop) : 0;
    return mmAPx(parseFloat(reserva)) - margen;
  }

  function ajustarTarjeta(t) {
    const fig = t.querySelector('figcaption');
    const n = t.querySelector('.t-nombre');
    const c = t.querySelector('.t-cargo');
    if (!fig || !n) return;
    n.style.fontSize = '';
    if (c) c.style.fontSize = '';
    t.classList.remove('tarjeta--extendida');
    const disponible = textoDisponible(t);
    if (disponible == null) return; // sin reserva: el texto ocupa lo que necesita
    const baseN = pt(n);
    const baseC = c ? pt(c) : 0;
    for (const f of PASOS_TARJETA) {
      const tn = Math.max(baseN * f, Math.min(baseN, MIN_NOMBRE_PT));
      const tc = c ? Math.max(baseC * f, Math.min(baseC, MIN_CARGO_PT)) : 0;
      n.style.fontSize = `${tn.toFixed(2)}pt`;
      if (c) c.style.fontSize = `${tc.toFixed(2)}pt`;
      if (fig.offsetHeight <= disponible + 0.5) return;
      if (tn <= MIN_NOMBRE_PT && (!c || tc <= MIN_CARGO_PT)) break;
    }
    t.classList.add('tarjeta--extendida'); // a la letra mínima: la tarjeta crece
  }

  /** Reduce la letra hasta que el contenido cabe a lo ancho (o alto) de su caja. */
  function encoger(el, minimo, paso, eje) {
    let tam = pt(el);
    const desborda = () =>
      eje === 'alto' ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
    while (desborda() && tam > minimo) {
      tam = Math.max(minimo, tam - paso);
      el.style.fontSize = `${tam}pt`;
    }
  }

  /** Reduce la letra mientras el texto ocupe más de `maxLineas` líneas. */
  function limitarLineas(el, maxLineas, minimo, paso) {
    const lineas = () => el.getBoundingClientRect().height / (parseFloat(getComputedStyle(el).lineHeight) || pt(el) * 1.6);
    let tam = pt(el);
    while (lineas() > maxLineas + 0.2 && tam > minimo) {
      tam = Math.max(minimo, tam - paso);
      el.style.fontSize = `${tam}pt`;
    }
  }

  /**
   * Columna del responsable (páginas Foco): si «Cargos del equipo» no cabe
   * sobre el pie, se compacta por pasos (espaciado, letra ≥ 5,4 pt, barras) y,
   * solo si aún no cabe, el retrato se reduce manteniendo su proporción 4:5.
   * Todos los cargos siguen visibles y completos.
   */
  const PASOS_CARGOS = [
    { gap: 1.6, fs: 6.0, barra: 1.0, pad: 3, foto: 60 },
    { gap: 1.2, fs: 5.7, barra: 0.8, pad: 2.4, foto: 60 },
    { gap: 1.0, fs: 5.4, barra: 0.7, pad: 2, foto: 60 },
    { gap: 1.0, fs: 5.4, barra: 0.7, pad: 2, foto: 52 },
    { gap: 0.9, fs: 5.4, barra: 0.6, pad: 1.6, foto: 46 },
  ];
  function compactarCargos(fig) {
    const ul = fig.querySelector('.cargos ul');
    if (!ul) return;
    const sobra = () => fig.scrollHeight > fig.clientHeight + 1;
    for (const p of PASOS_CARGOS) {
      if (!sobra()) return;
      ul.style.gap = `${p.gap}mm`;
      fig.querySelector('.cargos').style.paddingTop = `${p.pad}mm`;
      ul.querySelectorAll('span').forEach((s) => (s.style.fontSize = `${p.fs}pt`));
      ul.querySelectorAll('i').forEach((i) => (i.style.height = `${p.barra}mm`));
      ul.querySelectorAll('li').forEach((li) => (li.style.gridTemplateRows = `auto ${p.barra}mm`));
      const foto = fig.querySelector('.foto');
      if (foto && p.foto < 60) {
        foto.style.height = `${p.foto}mm`;
        foto.style.width = `${(p.foto * 0.8).toFixed(1)}mm`;
        foto.style.setProperty('--fw', `${(p.foto * 0.8).toFixed(1)}mm`);
      }
    }
  }

  P.ajustarTextos = function (raiz) {
    raiz.querySelectorAll('.tarjeta').forEach(ajustarTarjeta);
    raiz.querySelectorAll('.foco-responsable').forEach(compactarCargos);
    raiz.querySelectorAll('.foco-panel h1, .banda-titulo h1, .cg-titulo h1, .dir-contenido h1').forEach((h) => encoger(h, 16, 1));
    // Títulos de equipo con una palabra larga («Homologaciones») dentro de su ficha.
    raiz.querySelectorAll('.grupo-titulo b').forEach((b) => encoger(b, 6.4, 0.2));
    // Lista lateral de equipos: hasta 2 líneas; si no, letra menor (mín. 6 pt).
    raiz.querySelectorAll('.equipos-leyenda span').forEach((s) => limitarLineas(s, 2, 6, 0.2));
    // Lomo vertical: en 1 o 2 columnas; si aún no cabe a lo alto, letra menor (mín. 4,4 pt).
    raiz.querySelectorAll('.grupo-lomo span').forEach((s) => encoger(s, 4.4, 0.2, 'alto'));
    // Subtítulos de subdivisión (fase 7.2): hasta 2 líneas; si no, letra menor (mín. 5 pt).
    raiz.querySelectorAll('.subgrupo-cab span').forEach((s) => limitarLineas(s, 2, 5, 0.2));
    // Agrupaciones que dirige un líder: si no caben en su ficha, letra menor (mín. 5 pt).
    raiz.querySelectorAll('.grupo-dirige').forEach((ul) => {
      const ficha = ul.closest('.grupo-titulo');
      let tam = pt(ul);
      while (ficha.scrollHeight > ficha.clientHeight + 1 && tam > 5) {
        tam = Math.max(5, tam - 0.2);
        ul.style.fontSize = `${tam}pt`;
      }
    });
    // Descripción de la banda: hasta 3 líneas; si no, letra menor (mín. 7,6 pt).
    raiz.querySelectorAll('.banda-titulo .descripcion').forEach((d) => limitarLineas(d, 3, 7.6, 0.2));
    // Una línea: subtítulos del índice y pie (mín. 5 pt).
    raiz.querySelectorAll('.fila-texto small, .pie > span').forEach((s) => encoger(s, 5, 0.2));
  };

  /**
   * Rejillas (Foco, Coordinación General): si alguna tarjeta tuvo que crecer,
   * se recalcula la rejilla reservando el alto que ese texto necesita (fotos
   * algo menores) y se vuelven a ajustar los textos. Máximo 4 intentos.
   */
  P.reajustarRejillas = function (raiz) {
    raiz.querySelectorAll('[data-rejilla]').forEach((rej) => {
      for (let intento = 0; intento < 4; intento += 1) {
        const extendidas = [...rej.querySelectorAll('.tarjeta--extendida')];
        if (!extendidas.length) return;
        const exceso = Math.max(
          ...extendidas.map((t) => t.querySelector('figcaption').offsetHeight - textoDisponible(t)),
        );
        const d = JSON.parse(rej.getAttribute('data-rejilla'));
        d.o.texto = +(d.o.texto + (exceso * 25.4) / 96 + 0.6).toFixed(2);
        const r = P.ajustarRejilla(d.n, d.ancho, d.alto, d.o);
        rej.setAttribute('data-rejilla', JSON.stringify(d));
        rej.setAttribute('style', varsRejilla(r, d.o.aspecto, d.o.texto));
        rej.querySelectorAll('.tarjeta').forEach(ajustarTarjeta);
      }
    });
  };

  /**
   * Control de calidad: textos que se salen de su caja o de la página.
   * No corrige nada; el resultado viaja en window.__PDF_LISTO.avisos.
   */
  P.detectarDesbordes = function (paginas) {
    const avisos = [];
    /** Ancestro más cercano que RECORTA su contenido (overflow distinto de visible). */
    const recortador = (el, hasta) => {
      for (let a = el.parentElement; a && a !== hasta; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return a;
      }
      return hasta;
    };
    paginas.forEach((pg, i) => {
      const pie = pg.querySelector('.pie');
      const rp = pie && pie.getBoundingClientRect();
      pg.querySelectorAll('.t-nombre, .t-cargo, .equipos-leyenda span, .grupo-lomo span, .grupo-titulo b, .grupo-dirige span, .subgrupo-cab span, .descripcion, .fila-texto b, .fila-texto small, .pie > span, .rel-lista small, .cargo, .cargos span, h1, h2').forEach((el) => {
        if (!el.textContent.trim()) return;
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) return;
        // 1. Texto que queda fuera de la caja que lo recorta (o de la página).
        const c = recortador(el, pg).getBoundingClientRect();
        const recortado = r.bottom > c.bottom + 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.left < c.left - 1;
        // 2. Elementos de una línea cuyo texto no cabe a lo ancho.
        const unaLinea = getComputedStyle(el).whiteSpace === 'nowrap' && el.scrollWidth > el.clientWidth + 1;
        // 3. Texto del contenido que invade el pie de página.
        const sobrePie = rp && !pie.contains(el) && r.bottom > rp.top + 1 && r.top < rp.bottom && r.right > rp.left && r.left < rp.right;
        if (recortado || unaLinea || sobrePie) {
          avisos.push({ pagina: i + 1, clase: String(el.className || el.tagName).slice(0, 40), texto: el.textContent.trim().slice(0, 60) });
        }
      });
    });
    return avisos;
  };

  /* ═══ 2. Portada ═══════════════════════════════════════════════════════ */

  /**
   * Geometría de la red de la portada (mm, coordenadas de la PÁGINA completa).
   *
   * Ajuste 1 (1-dic): la órbita pasa de un círculo de 70 mm a una ELIPSE
   * vertical (rx 59, ry 72) centrada en (205, 104). Así aprovecha la altura del
   * A4 horizontal y todas las coordinaciones, con su rótulo, caben dentro del
   * margen seguro (≥ 12 mm del borde) sin invadir el bloque de texto.
   * Los rótulos van hacia AFUERA: encima en los nodos superiores y debajo en
   * los demás, para que ninguna línea de conexión los atraviese.
   * Satélites: un punto por cada equipo con líder de la coordinación.
   */
  const RED = {
    cx: 205, cy: 104, rx: 59, ry: 72, // órbita de las coordinaciones
    rAnillo: 40, // anillo de la Coordinación General
    medalla: 23, // diámetro de cada coordinación
    rSatelite: 15, // distancia de los satélites al centro del nodo
  };

  function portada(est) {
    const { cx, cy, rx, ry, rAnillo } = RED;
    const rNodo = RED.medalla / 2;
    const coords = est.coordinaciones;
    const n = coords.length;
    const paso = 360 / n;
    // Con 8 coordinaciones ninguna queda en el eje vertical: el de arriba es
    // de la Coordinación General y el de abajo, de la Dirección.
    const inicio = -90 + paso / 2;
    let lineas = '';
    let satelites = '';
    let nodos = '';
    coords.forEach((c, i) => {
      const a = ((inicio + i * paso) * Math.PI) / 180;
      const x = cx + Math.cos(a) * rx;
      const y = cy + Math.sin(a) * ry;
      // Dirección real centro → nodo (en una elipse no coincide con el ángulo).
      const d = Math.hypot(x - cx, y - cy);
      const ux = (x - cx) / d;
      const uy = (y - cy) / d;
      const x0 = cx + ux * rAnillo;
      const y0 = cy + uy * rAnillo;
      const x1 = x - ux * (rNodo + 1);
      const y1 = y - uy * (rNodo + 1);
      const t = P.tonos(c.seccion.color);
      lineas += `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" stroke="${t.acento}" stroke-width=".5" stroke-opacity=".8"/>`;
      lineas += `<line x1="${(x + ux * (rNodo + 1)).toFixed(2)}" y1="${(y + uy * (rNodo + 1)).toFixed(2)}" x2="${(x + ux * 34).toFixed(2)}" y2="${(y + uy * 34).toFixed(2)}" stroke="${t.acento}" stroke-width=".25" stroke-opacity=".2" stroke-dasharray="1 2"/>`;
      lineas += `<circle cx="${x0.toFixed(2)}" cy="${y0.toFixed(2)}" r="1.15" fill="${t.acento}"/>`;
      lineas += `<circle cx="${((x0 + x1) / 2).toFixed(2)}" cy="${((y0 + y1) / 2).toFixed(2)}" r=".6" fill="#e0f2fe" fill-opacity=".85"/>`;
      const arriba = Math.sin(a) < -0.7; // nodos superiores: rótulo encima
      // Satélites: centrados en el lado libre del nodo, opuesto a la suma de
      // la dirección del rótulo (arriba/abajo) y de la línea hacia el centro.
      const k = c.numEquipos;
      const base = Math.atan2(-((arriba ? -1 : 1) - uy), -(0 - ux));
      for (let s = 0; s < k; s += 1) {
        const ang = base + ((s - (k - 1) / 2) * 15 * Math.PI) / 180;
        satelites += `<circle cx="${(x + Math.cos(ang) * RED.rSatelite).toFixed(2)}" cy="${(y + Math.sin(ang) * RED.rSatelite).toFixed(2)}" r=".95" fill="${t.acento}" stroke="#020617" stroke-width=".3"/>`;
      }
      nodos += `<a class="red-nodo${arriba ? ' red-nodo--arriba' : ''}" href="${enlace(c.clave)}" style="left:${x.toFixed(2)}mm; top:${y.toFixed(2)}mm; ${P.varsColor(c.seccion.color)}">
        ${medalla(c.seccion.icono, 'medalla--red', c.seccion.corto)}
        <span class="red-etq"><b>${esc(c.seccion.corto)}</b><i>${c.personas}</i></span>
      </a>`;
    });
    const cg = est.coordinacionGeneral;
    const cgY = cy - rAnillo;
    const elipse = (k, op) => `<ellipse cx="${cx}" cy="${cy}" rx="${(rx * k).toFixed(1)}" ry="${(ry * k).toFixed(1)}" fill="none" stroke="#67e8f9" stroke-opacity="${op}" stroke-width=".3"/>`;
    const svg = `<svg class="red-svg" viewBox="0 0 297 210" width="297mm" height="210mm" aria-hidden="true">
      <defs><radialGradient id="halo"><stop offset="0" stop-color="#22d3ee" stop-opacity=".26"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient></defs>
      <ellipse cx="${cx}" cy="${cy}" rx="70" ry="82" fill="url(#halo)"/>
      ${elipse(0.3, 0.1)}${elipse(0.78, 0.08)}${elipse(1.28, 0.08)}${elipse(1.52, 0.06)}
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#7dd3fc" stroke-opacity=".24" stroke-width=".35"/>
      <circle cx="${cx}" cy="${cy}" r="${rAnillo}" fill="none" stroke="#f5b041" stroke-opacity=".75" stroke-width=".6" stroke-dasharray="2.2 1.4"/>
      <line x1="${cx}" y1="${cy - 17}" x2="${cx}" y2="${cgY + 10}" stroke="#f5b041" stroke-width=".6"/>
      ${lineas}${satelites}
    </svg>`;

    const contenido = `
      <div class="fondo-reticula"></div>
      <div class="portada-red">
        ${svg}
        <a class="red-centro" href="${enlace('direccion')}" style="left:${cx}mm; top:${cy}mm">
          ${medalla(est.direccion.seccion.icono, 'medalla--centro', 'Dirección')}
          <span class="red-etq red-etq--centro"><b>Dirección General</b><i>${est.total}</i></span>
        </a>
        ${cg ? `<a class="red-cg" href="${enlace('coordinacionGeneral')}" style="left:${cx}mm; top:${cgY}mm">${medalla(cg.seccion.icono, 'medalla--cg', 'Coordinación General')}<span class="red-etq red-etq--cg"><b>Coordinación General</b></span></a>` : ''}
        ${nodos}
      </div>
      <header class="portada-marca">
        <img src="${P.recursos.logoClaro}" alt="">
        <div><strong>Organigrama</strong><span>Operaciones</span></div>
      </header>
      <div class="portada-titulo">
        <p class="kicker">Documento institucional · Estructura vigente</p>
        <h1>Dirección General<br>de Operaciones</h1>
        <span class="regla"></span>
        <p class="portada-sub">Estructura organizacional, coordinaciones y personas que la integran.</p>
      </div>
      <div class="portada-cifras">
        <div><b>${est.total}</b><span>Colaboradores</span></div>
        <div><b>${est.coordinaciones.length}</b><span>Coordinaciones</span></div>
        <div><b>${est.equiposTotal}</b><span>Equipos con líder</span></div>
      </div>
      <ul class="portada-leyenda">
        <li><i class="ley-centro"></i>Centro · Dirección General</li>
        <li><i class="ley-anillo"></i>Anillo · Coordinación General</li>
        <li><i class="ley-orbita"></i>Órbita · coordinaciones y su número de personas</li>
        <li><i class="ley-satelite"></i>Satélites · equipos con líder de cada coordinación</li>
      </ul>
      <div class="portada-version">
        <div><span>Versión</span><b>${esc(est.version)}</b></div>
        <div><span>Fecha de corte</span><b>${esc(est.fecha)}</b></div>
        <div><span>Clasificación</span><b>Uso interno</b></div>
      </div>`;
    return pagina('p-portada tema-oscuro', 'portada', '', contenido);
  }

  /* ═══ 3. Índice ════════════════════════════════════════════════════════ */

  function indice(est) {
    const max = Math.max(...est.coordinaciones.map((c) => c.personas));
    const fila = (nivel, clave, sec, sub, cifra, barra) => `
      <a class="indice-fila" href="${enlace(clave)}" style="${P.varsColor(sec.color)}">
        <span class="nivel-tag">${typeof nivel === 'number' ? `N${nivel}` : nivel}</span>
        ${medalla(sec.icono, 'medalla--indice', sec.corto)}
        <span class="fila-texto"><b>${esc(sec.nombre)}</b><small>${esc(sub)}</small></span>
        <span class="fila-barra">${barra == null ? '' : `<i style="width:${barra}%"></i>`}</span>
        <span class="fila-n">${cifra}</span>
        <span class="fila-pag" data-paginas="${esc(clave)}">00</span>
      </a>`;
    const cg = est.coordinacionGeneral;
    const contenido = `
      <aside class="indice-riel tema-oscuro">
        <div class="fondo-reticula"></div>
        <img class="riel-logo" src="${P.recursos.logoClaro}" alt="">
        <p class="kicker">Contenido</p>
        <h1>Índice</h1>
        <p class="riel-texto">El documento recorre la estructura de arriba hacia abajo: primero la Dirección, luego la Coordinación General y después cada coordinación con sus equipos.</p>
        <ul class="niveles-leyenda">
          <li><span class="nivel-tag">N1</span><span><b>Dirección</b><small>Encabeza la estructura</small></span></li>
          <li><span class="nivel-tag">N2</span><span><b>Coordinación General</b><small>Articula las coordinaciones</small></span></li>
          <li><span class="nivel-tag">N3</span><span><b>Coordinaciones</b><small>Equipos y personas</small></span></li>
        </ul>
        <p class="riel-nota">Cada fila es un enlace a su página. El color y el icono identifican a cada unidad en todo el documento.</p>
      </aside>
      <div class="indice-cuerpo">
        <header class="indice-cab"><span class="kicker">Estructura del documento</span><span>Personas</span><span>Pág.</span></header>
        <ol class="indice-arbol">
          <li class="nivel-1">${fila(1, 'direccion', est.direccion.seccion, `${est.direccion.responsable.cargo} · alcance total`, est.total, null)}
            <ol>
              ${cg ? `<li class="nivel-2">${fila(2, 'coordinacionGeneral', cg.seccion, `Equipo directo de ${cg.equipo.length} · ${est.coordinaciones.length} coordinaciones a cargo`, cg.personas, null)}
                <ol>${est.coordinaciones
                  .map((c) => `<li class="nivel-3">${fila(3, c.clave, c.seccion, `${c.numEquipos ? `${c.numEquipos} equipos con líder` : 'Equipo único'} · ${c.niveles} niveles`, c.personas, Math.round((c.personas / max) * 100))}</li>`)
                  .join('')}</ol>
              </li>` : ''}
            </ol>
          </li>
          ${est.anexo ? `<li class="nivel-anexo">${fila('AN', est.anexo.clave, est.anexo.seccion, 'Personas sin coordinación asignada', est.anexo.personas, null)}</li>` : ''}
        </ol>
      </div>
      ${pie(est)}`;
    return pagina('p-indice tema-claro', 'indice', '', contenido);
  }

  /* ═══ 4. Dirección General (N1) ════════════════════════════════════════ */

  function direccion(est) {
    const d = est.direccion;
    const sec = d.seccion;
    const cg = est.coordinacionGeneral;
    const contenido = `
      <div class="fondo-reticula"></div>
      <div class="radar"></div>
      ${marcaAgua(sec.icono, 'dir-marca')}
      <figure class="dir-retrato">
        ${foto(d.responsable, 'retrato', sec.icono)}
        <figcaption>
          <span class="rol-tag">Responsable de la dirección</span>
          <b>${esc(d.responsable.nombre)}</b>
          <span class="cargo">${esc(d.responsable.cargo)}</span>
        </figcaption>
      </figure>
      <div class="dir-contenido">
        <div class="dir-kicker">${medalla(sec.icono, 'medalla--s', sec.corto)}<span>Nivel 1 · Dirección</span></div>
        <h1>${esc(sec.nombre)}</h1>
        <p class="descripcion">${esc(P.textoDe('direccion'))}</p>
        ${selloDe('direccion')}
        ${kpis([
          ['Colaboradores', est.total],
          ['Coordinaciones', est.coordinaciones.length],
          ['Equipos con líder', est.equiposTotal],
          ['Niveles jerárquicos', est.niveles],
        ], 'kpis--oscuro')}
        <div class="dir-alcance">
          <p class="mini-titulo">Estructura a cargo</p>
          <div class="alcance-arbol">
            <span class="alcance-nodo alcance-nodo--dir">${medalla(sec.icono, 'medalla--xs', sec.corto)}Dirección General</span>
            ${cg ? `<span class="alcance-nodo alcance-nodo--cg" style="${P.varsColor(cg.seccion.color)}">${medalla(cg.seccion.icono, 'medalla--xs', 'CG')}Coordinación General</span>` : ''}
            <ul class="alcance-coords">
              ${est.coordinaciones
                .map((c) => `<li style="${P.varsColor(c.seccion.color)}"><a href="${enlace(c.clave)}">${medalla(c.seccion.icono, 'medalla--alcance', c.seccion.corto)}<b>${esc(c.seccion.corto)}</b><i>${c.personas}</i></a></li>`)
                .join('')}
            </ul>
          </div>
        </div>
      </div>
      ${pie(est)}`;
    return pagina('p-direccion tema-oscuro', 'direccion', P.varsColor(sec.color), contenido);
  }

  /* ═══ 5. Coordinación General (N2) ═════════════════════════════════════ */

  function coordinacionGeneral(est) {
    const cg = est.coordinacionGeneral;
    if (!cg) return null;
    const sec = cg.seccion;
    const d = est.direccion;
    // Equipo directo: retratos circulares que llenan el área (≈ 186 × 62 mm).
    // Si alguien depende directamente de la Dirección (no de la CG), aparece
    // en la misma rejilla con la insignia «Dirección».
    const directos = cg.directosDireccion || [];
    const equipoVisible = cg.equipo.concat(directos);
    const opcionesCg = { gap: 6, texto: 15, aspecto: 1, max: 40 };
    const r = P.ajustarRejilla(equipoVisible.length, 186, 66, opcionesCg);
    const contenido = `
      <div class="cg-banda tema-oscuro">
        <div class="fondo-reticula"></div>
        ${marcaAgua(sec.icono, 'cg-marca')}
        <figure class="cg-retrato">${foto(cg.responsable, 'circulo', sec.icono)}<span class="orbita"></span><span class="orbita orbita--2"></span></figure>
        <div class="cg-titulo">
          <div class="dir-kicker">${medalla(sec.icono, 'medalla--s', sec.corto)}<span>Nivel 2 · Coordinación General</span></div>
          <h1>${esc(sec.nombre)}</h1>
          <p class="cg-persona"><b>${esc(cg.responsable.nombre)}</b><span>${esc(cg.responsable.cargo)}</span></p>
          <p class="descripcion">${esc(P.textoDe('coordinacionGeneral'))}</p>
          ${selloDe('coordinacionGeneral')}
        </div>
        <aside class="cg-relacion">
          <span class="rel-etq">Depende de</span>
          <a class="rel-nodo" href="${enlace('direccion')}" style="${P.varsColor(d.seccion.color)}">${medalla(d.seccion.icono, 'medalla--xs', 'Dirección')}<span><b>Dirección General</b><small>${esc(d.responsable.nombre)}</small></span></a>
          <span class="rel-linea"></span>
          <a class="rel-nodo rel-nodo--actual">${medalla(sec.icono, 'medalla--xs', 'CG')}<span><b>Coordinación General</b><small>Esta página</small></span></a>
          <span class="rel-linea"></span>
          <span class="rel-etq">Articula ${est.coordinaciones.length} coordinaciones</span>
          <div class="rel-lista">${est.coordinaciones
            .map((c) => `<a href="${enlace(c.clave)}" style="${P.varsColor(c.seccion.color)}" title="${esc(c.seccion.nombre)}">${medalla(c.seccion.icono, 'medalla--xs', c.seccion.corto)}<small>${esc(c.seccion.corto)}</small><i>${c.personas}</i></a>`)
            .join('')}</div>
        </aside>
      </div>
      <div class="cg-equipo">
        <header class="seccion-cab"><span class="kicker">Equipo directo</span><b>${equipoVisible.length} ${equipoVisible.length === 1 ? 'persona' : 'personas'}</b><span class="linea"></span></header>
        <div class="rejilla-ajustada rejilla--circulos" style="${varsRejilla(r, 1, opcionesCg.texto)}" ${datosRejilla(equipoVisible.length, 186, 66, opcionesCg)}>
          ${cg.equipo.map((p) => tarjeta(p, { forma: 'circulo' })).join('')}
          ${directos.map((p) => tarjeta(p, { forma: 'circulo', insignia: 'Dirección' })).join('')}
        </div>
        ${kpis([
          ['Equipo directo', cg.equipo.length],
          ['Coordinaciones a cargo', est.coordinaciones.length],
          // Personas DISTINTAS (quien está en dos coordinaciones cuenta una vez): lo calcula el servidor.
          ['Personas en coordinaciones', cg.personasCoordinaciones != null ? cg.personasCoordinaciones : est.coordinaciones.reduce((s, c) => s + c.personas, 0)],
        ], 'kpis--claro cg-kpis')}
      </div>
      ${pie(est)}`;
    return pagina('p-cg tema-claro', 'coordinacionGeneral', P.varsColor(sec.color), contenido);
  }

  /* ═══ 6. Coordinación (N3): variante «Foco» ════════════════════════════ */

  // Área del equipo en la variante Foco (mm) y tope de foto: el responsable
  // siempre se ve más grande que su equipo.
  // Debe coincidir con .foco-equipo en composiciones.css (119 × 177 mm menos la cabecera).
  // Hasta 6 personas: retrato 4:5; más: foto cuadrada para dejar sitio al texto.
  // La foto del equipo queda claramente por debajo de la del responsable (48 mm).
  const FOCO = { ancho: 119, alto: 158, gap: 4, texto: 18, max: 40, minCelda: 26 };
  const aspectoFoco = (n) => (n <= 6 ? 1.25 : 1);

  /** Ancho del equipo cuando no hay columna de responsable (175 mm − márgenes). */
  const FOCO_ANCHO_COMPLETO = 175;

  function ajusteFoco(coord, ancho) {
    const n = coord.staff.length;
    return P.ajustarRejilla(n, ancho || FOCO.ancho, FOCO.alto, Object.assign({ aspecto: aspectoFoco(n) }, FOCO, { ancho: ancho || FOCO.ancho }));
  }

  /** Regla de elección: sin equipos con líder y con fotos de al menos 22 mm. */
  P.usaFoco = (coord) => coord.equipos.length === 0 && (coord.staff.length === 0 || ajusteFoco(coord).foto >= 22);

  /** Cargos del equipo con su número de personas (derivado de los datos). */
  function cargosDe(personas) {
    const conteo = new Map();
    for (const p of personas) conteo.set(p.cargo, (conteo.get(p.cargo) || 0) + 1);
    const max = Math.max(1, ...conteo.values());
    return [...conteo.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
      .map(([cargo, n]) => `<li><span>${esc(cargo)}</span><i style="width:${Math.round((n / max) * 100)}%"></i><b>${n}</b></li>`)
      .join('');
  }

  function cabeceraPanel(coord, est) {
    const sec = coord.seccion;
    return `
      ${marcaAgua(sec.icono, 'panel-marca')}
      ${migasDe(sec, coord.clave)}
      ${medalla(sec.icono, 'medalla--xl', sec.corto)}
      <p class="kicker">${nivelDe(coord.clave)}</p>
      <h1>${esc(sec.nombre)}</h1>
      <p class="descripcion">${esc(P.textoDe(coord.clave))}</p>
      ${selloDe(coord.clave)}`;
  }

  function coordinacionFoco(coord, est) {
    const sec = coord.seccion;
    // Sin responsable (anexo «Otras personas»): sin columna de responsable.
    const conResponsable = Boolean(coord.responsable && coord.responsable.id);
    const r = ajusteFoco(coord, conResponsable ? FOCO.ancho : FOCO_ANCHO_COMPLETO);
    const n = coord.staff.length;
    const contenido = `
      <aside class="foco-panel tema-oscuro">
        <div class="fondo-reticula"></div>
        ${cabeceraPanel(coord, est)}
        ${kpis([
          ['Personas', coord.personas],
          ['Equipo directo', n],
          ['Equipos con líder', coord.numEquipos],
          ['Niveles', coord.niveles],
        ], 'kpis--panel')}
      </aside>
      <div class="foco-cuerpo">
        ${conResponsable ? `<figure class="foco-responsable">
          ${foto(coord.responsable, 'retrato', sec.icono)}
          <figcaption>
            <span class="rol-tag">Responsable</span>
            <b>${esc(coord.responsable.nombre)}</b>
            <span class="cargo">${esc(coord.responsable.cargo)}</span>
            <span class="reporta">Reporta a <b>Coordinación General</b></span>
          </figcaption>
          ${n ? `<div class="cargos"><p class="mini-titulo">Cargos del equipo</p><ul>${cargosDe(coord.staff)}</ul></div>` : ''}
        </figure>` : ''}
        ${n
          ? `<div class="foco-equipo">
          <header class="seccion-cab"><span class="kicker">Equipo</span><b>${n} ${n === 1 ? 'persona' : 'personas'}</b><span class="linea"></span></header>
          <div class="rejilla-ajustada" style="${varsRejilla(r, aspectoFoco(n), FOCO.texto)}" ${datosRejilla(n, conResponsable ? FOCO.ancho : FOCO_ANCHO_COMPLETO, FOCO.alto, Object.assign({ aspecto: aspectoFoco(n) }, FOCO, { ancho: conResponsable ? FOCO.ancho : FOCO_ANCHO_COMPLETO }))}>
            ${coord.staff.map((p) => tarjeta(p, { forma: 'cuadro' })).join('')}
          </div>
        </div>`
          : `<div class="foco-solo">
          ${marcaAgua(sec.icono, 'solo-marca')}
          <p class="mini-titulo">Equipo</p>
          <p>En la versión vigente del organigrama esta coordinación no tiene personas a cargo de su responsable.</p>
        </div>`}
      </div>
      ${pie(est)}`;
    // Sin equipo: el responsable pasa a ser la figura central de la página.
    return [pagina(`p-coord p-foco${n ? '' : ' p-foco--solo'}${conResponsable ? '' : ' p-foco--sin-responsable'} tema-claro`, coord.clave, P.varsColor(sec.color), contenido)];
  }

  /* ═══ 7. Coordinación (N3): variante «Flujo» con continuación ══════════ */

  /** Equipos de la coordinación como segmentos en orden jerárquico. */
  function segmentosDe(coord) {
    const segmentos = [];
    if (coord.staff.length) {
      segmentos.push({
        id: 'staff', nivel: 1, staff: true, nombre: 'Equipo directo',
        detalle: `${coord.staff.length} ${coord.staff.length === 1 ? 'persona' : 'personas'} · sin equipo a cargo`,
        // Neutro (pizarra): se distingue de los equipos con líder de la misma coordinación.
        icono: coord.seccion.icono, color: '#475569',
        items: coord.staff.map((p) => ({ persona: p })),
      });
    }
    const personas = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
    const visitar = (eq, padre) => {
      const color = eq.color || coord.seccion.color;
      const grupos = Array.isArray(eq.grupos) && eq.grupos.length ? eq.grupos : null;
      if (grupos) {
        // Agrupación FUNCIONAL (fase 7.1): el líder abre el equipo UNA vez y
        // sus colaboradores siguen en bloques por actividad. Los bloques son
        // del mismo equipo (mismo color, sin icono propio): no son niveles
        // jerárquicos ni sub-equipos.
        const porId = new Map(eq.miembros.map((p) => [p.id, p]));
        // Denominación visual corta (fase 7.2); sin ella, el nombre oficial.
        const nombreDe = (g) => g.nombreVisible || g.nombre;
        // El emblema del aplicativo va en la tarjeta del líder (su identidad),
        // no en el título: el equipo reúne VARIAS funciones.
        segmentos.push({
          id: eq.lider.id, nivel: padre ? 2 : 1, nombre: eq.nombre, cuenta: eq.total,
          conGrupos: true,
          detalle: padre ? `Sub-equipo de ${padre.nombre}` : personas(eq.total),
          dirige: grupos.map((g) => ({ nombre: nombreDe(g), cuenta: g.ids.length, pendiente: g.tipo !== 'funcional' })),
          icono: eq.icono, color,
          items: [{ persona: eq.lider, lider: true, emblema: eq.icono, emblemaNombre: eq.nombre }],
        });
        grupos.forEach((g) => {
          // Subdivisión visual de cada persona (cargos afines): solo presentación.
          const subDe = new Map();
          (g.subgrupos || []).forEach((sg) => sg.ids.forEach((id) => subDe.set(id, { clave: sg.clave, nombre: sg.nombre, cuenta: sg.ids.length })));
          segmentos.push({
            id: `${eq.lider.id}-${g.clave}`, nivel: padre ? 2 : 1, funcional: true,
            pendiente: g.tipo !== 'funcional', nombre: nombreDe(g), cuenta: g.ids.length,
            kicker: g.tipo === 'funcional' ? 'Grupo funcional' : 'Pendiente',
            detalle: `${personas(g.ids.length)} · ${eq.nombre}`,
            icono: '', color,
            items: g.ids.map((id) => ({ persona: porId.get(id), sub: subDe.get(id) || null })),
          });
        });
      } else {
        segmentos.push({
          id: eq.lider.id, nivel: padre ? 2 : 1, nombre: eq.nombre,
          detalle: padre ? `Sub-equipo de ${padre.nombre}` : personas(eq.total),
          icono: eq.icono, color,
          items: [{ persona: eq.lider, lider: true }, ...eq.miembros.map((p) => ({ persona: p }))],
        });
      }
      eq.subequipos.forEach((s) => visitar(s, eq));
    };
    coord.equipos.forEach((e) => visitar(e, null));
    return segmentos;
  }

  /**
   * Un bloque = UNA FILA de un equipo. La primera fila del equipo en cada
   * página abre con el título (nombre, icono y personas); las filas siguientes
   * conservan el color y el borde del equipo pero no repiten el título.
   */
  function bloqueEquipo(seg, conTitulo, continua) {
    // Fila siguiente: «lomo» vertical con el nombre del equipo (identifica la fila).
    // Grupo funcional: encabezado tipográfico (sin emblema propio: no existe uno oficial).
    // Líder de un equipo con agrupaciones (fase 7.2): sin emblema en el título
    // (está en su tarjeta) y con la lista de agrupaciones que dirige.
    const cabeza = seg.funcional
      ? `<span class="grupo-kicker">${esc(seg.kicker)}</span>`
      : seg.conGrupos
        ? '<span class="grupo-kicker grupo-kicker--lider">Agrupaciones funcionales</span>'
        : medalla(seg.icono, 'medalla--grupo', seg.nombre);
    const dirige = seg.conGrupos
      ? `<ul class="grupo-dirige">${seg.dirige.map((d) => `<li${d.pendiente ? ' class="pendiente"' : ''}><span>${esc(d.nombre)}</span><i>${d.cuenta}</i></li>`).join('')}</ul>`
      : '';
    const titulo = conTitulo
      ? `<div class="grupo-titulo${seg.conGrupos ? ' grupo-titulo--dirige' : ''}">
          ${cabeza}
          <b>${esc(seg.nombre)}</b>
          <small>${esc(seg.detalle)}</small>${dirige}
          ${continua ? '<span class="grupo-continua">Continúa</span>' : ''}
        </div>`
      : `<div class="grupo-lomo"><span>${esc(seg.nombre)}</span></div>`;
    const clases = [
      'grupo', `grupo--n${seg.nivel}`,
      seg.staff ? 'grupo--staff' : '',
      seg.funcional ? 'grupo--funcional' : '',
      seg.pendiente ? 'grupo--pendiente' : '',
      seg.conGrupos ? 'grupo--dirige' : '',
      conTitulo ? '' : 'grupo--sigue',
    ].filter(Boolean).join(' ');
    return P.el(`<article class="${clases}" style="${P.varsColor(seg.color, 'e')}">
      <div class="grupo-tarjetas">${titulo}</div>
    </article>`);
  }

  /**
   * Subdivisión VISUAL de un grupo funcional (fase 7.2): subtítulo discreto
   * con el número de personas y, debajo, sus tarjetas consecutivas. No es un
   * equipo ni un nivel: sin emblema, sin líder y sin contar en indicadores.
   */
  function subgrupoEl(sub) {
    return P.el(`<div class="subgrupo" data-subgrupo="${esc(sub.clave)}">
      <p class="subgrupo-cab"><span>${esc(sub.nombre)}</span><i>${sub.cuenta}</i></p>
      <div class="subgrupo-tarjetas"></div>
    </div>`);
  }

  /** Fuerza el comienzo de una fila nueva en el área de flujo. */
  const salto = () => P.el('<div class="salto" aria-hidden="true"></div>');

  function paginaFlujo(coord, est, primera, segmentos, talla) {
    const sec = coord.seccion;
    const leyenda = segmentos
      .map((s) => `<li class="ley-n${s.nivel}${s.funcional ? ' ley-func' : ''}${s.pendiente ? ' ley-pendiente' : ''}" style="${P.varsColor(s.color, 'e')}"><a href="#eq-${coord.clave}-${s.id}">
          ${s.funcional ? '<b class="ley-marca" aria-hidden="true"></b>' : medalla(s.icono, 'medalla--ley', s.nombre)}<span>${esc(s.nombre)}</span><i>${s.cuenta ?? s.items.length}</i><em data-ref="${coord.clave}:${s.id}">p. 00</em></a></li>`)
      .join('');
    const conGrupos = segmentos.some((s) => s.funcional);
    const contenido = primera
      ? `
      <header class="flujo-banda tema-oscuro">
        <div class="fondo-reticula"></div>
        ${marcaAgua(sec.icono, 'banda-marca')}
        ${medalla(sec.icono, 'medalla--l', sec.corto)}
        <div class="banda-titulo">
          ${migasDe(sec, coord.clave)}
          <p class="kicker">${nivelDe(coord.clave)}</p>
          <h1>${esc(sec.nombre)}</h1>
          <p class="descripcion">${esc(P.textoDe(coord.clave))} ${selloDe(coord.clave)}</p>
        </div>
        ${kpis([
          ['Personas', coord.personas],
          ['Equipos con líder', coord.numEquipos],
          ['Equipo directo', coord.staff.length],
          ['Niveles', coord.niveles],
        ], 'kpis--banda')}
      </header>
      <aside class="flujo-lateral">
        ${coord.responsable && coord.responsable.id ? `<figure class="responsable-card">
          ${foto(coord.responsable, 'retrato', sec.icono)}
          <figcaption><span class="rol-tag">Responsable</span><b>${esc(coord.responsable.nombre)}</b><span class="cargo">${esc(coord.responsable.cargo)}</span></figcaption>
        </figure>` : ''}
        <div class="equipos-leyenda"><p class="mini-titulo">Equipos de la coordinación</p><ol>${leyenda}</ol></div>
        <div class="como-leer">
          <p class="mini-titulo">Cómo leer esta sección</p>
          <ul>
            <li><span class="cl-tile"></span>Cada bloque es un equipo; abre con su nombre y su número de personas.</li>
            <li><span class="cl-lider">Líder</span>Persona a cargo del equipo.</li>
            <li><span class="cl-sub"></span>Sub-equipo dentro de otro equipo.</li>${conGrupos ? `
            <li><span class="cl-func"></span>Grupo por función: personas del mismo equipo y la misma actividad; sus subtítulos reúnen cargos afines. No es un nivel jerárquico.</li>` : ''}
          </ul>
        </div>
      </aside>
      <div class="flujo-area" data-flujo data-talla="${talla}"></div>`
      : `
      <header class="flujo-banda flujo-banda--compacta tema-oscuro">
        <div class="fondo-reticula"></div>
        ${marcaAgua(sec.icono, 'banda-marca banda-marca--compacta')}
        ${medalla(sec.icono, 'medalla--s', sec.corto)}
        <h2>${esc(sec.nombre)}</h2>
        <span class="continua-tag" data-continua>Continuación</span>
        ${migasDe(sec, coord.clave)}
      </header>
      <div class="flujo-area flujo-area--completa" data-flujo data-talla="${talla}"></div>`;
    return pagina(`p-coord p-flujo${primera ? '' : ' p-continua'} tema-claro`, coord.clave, P.varsColor(sec.color), contenido + pie(est));
  }

  /**
   * Paginación medida, fila por fila:
   *  1. Cada equipo se coloca como bloques de UNA fila. Si en la fila actual
   *     queda sitio para el título y al menos una persona, el equipo empieza
   *     ahí (así no quedan medias filas vacías entre equipos).
   *  2. Cuando la fila se llena, el equipo sigue en la fila de abajo con un
   *     bloque de su mismo color.
   *  3. Cuando la página se llena, sigue en una página de continuación, donde
   *     el equipo vuelve a abrir con su título marcado «Continúa».
   * La unidad mínima es la tarjeta completa: nunca se corta una persona, ni
   * se deja un título sin al menos una persona debajo.
   */
  function flujo(coord, est, talla, escenario) {
    const segmentos = segmentosDe(coord);
    const paginas = [];
    const refs = new Map();
    const pxPorMm = 96 / 25.4;
    let area;
    let anchoUtil;
    const nueva = () => {
      // Un salto de fila sin nada detrás no debe quedar al final de la página anterior.
      if (area && area.lastElementChild && area.lastElementChild.classList.contains('salto')) area.lastElementChild.remove();
      const p = paginaFlujo(coord, est, paginas.length === 0, segmentos, talla);
      escenario.appendChild(p);
      paginas.push(p);
      area = p.querySelector('[data-flujo]');
      // El área se extiende 2,4 mm a la derecha para absorber el margen del último bloque.
      anchoUtil = area.clientWidth - 2.4 * pxPorMm;
      // La guía de lectura solo se queda si cabe en la columna lateral.
      const lateral = p.querySelector('.flujo-lateral');
      if (lateral && lateral.scrollHeight > lateral.clientHeight + 1) lateral.querySelector('.como-leer')?.remove();
      P.ajustarTextos(p);
    };

    /** Coloca en un bloque todas las tarjetas que caben en la fila. */
    function colocar(seg, items, conTitulo, continua) {
      const bloque = bloqueEquipo(seg, conTitulo, continua);
      area.appendChild(bloque);
      const cont = bloque.querySelector('.grupo-tarjetas');
      const fila0 = bloque.offsetTop;
      let puestas = 0;
      let motivo = 'fin';
      // Subdivisión visual en curso dentro de ESTE bloque (fase 7.2).
      let subActual = null;
      let contSub = null;
      for (const item of items) {
        const t = P.el(tarjeta(item.persona, { lider: item.lider, forma: 'cuadro', emblema: item.emblema, emblemaNombre: item.emblemaNombre }));
        // Primera persona de una subdivisión en este bloque: abre su subtítulo.
        const abre = item.sub && item.sub.clave !== subActual ? subgrupoEl(item.sub) : null;
        if (abre) cont.appendChild(abre);
        const destino = abre ? abre.querySelector('.subgrupo-tarjetas') : item.sub ? contSub : cont;
        destino.appendChild(t);
        P.ajustarTextos(abre || t);
        const quitar = () => {
          destino.removeChild(t);
          if (abre) cont.removeChild(abre);
        };
        const cambioDeFila = bloque.offsetTop !== fila0;
        const muyAncho = bloque.offsetLeft + bloque.offsetWidth > anchoUtil + 0.5;
        if (cambioDeFila || muyAncho) {
          quitar();
          motivo = 'fila';
          break;
        }
        if (bloque.offsetTop + bloque.offsetHeight > area.clientHeight + 0.5) {
          quitar();
          motivo = 'pagina';
          break;
        }
        if (abre) {
          subActual = item.sub.clave;
          contSub = destino;
        }
        puestas += 1;
      }
      if (puestas === 0) area.removeChild(bloque);
      return { puestas, motivo, bloque };
    }

    nueva();
    for (const seg of segmentos) {
      let pendientes = seg.items.slice();
      let conTitulo = true;
      let colocadas = 0;
      let guardia = 0;
      while (pendientes.length && guardia++ < 200) {
        const r = colocar(seg, pendientes, conTitulo, colocadas > 0);
        if (r.puestas === 0) {
          const filaVacia = !area.lastElementChild || area.lastElementChild.classList.contains('salto');
          if (r.motivo === 'fila' && !filaVacia) {
            area.appendChild(salto()); // no cabe en lo que queda de fila: fila nueva
          } else if (area.children.length > 0) {
            nueva(); // no cabe en la página: continuación
            conTitulo = true;
          } else {
            throw new Error('Una tarjeta no cabe en una página vacía');
          }
          continue;
        }
        if (colocadas === 0) r.bloque.id = `eq-${coord.clave}-${seg.id}`;
        if (!refs.has(seg.id)) refs.set(seg.id, paginas[paginas.length - 1]);
        colocadas += r.puestas;
        pendientes = pendientes.slice(r.puestas);
        if (!pendientes.length) break;
        if (r.motivo === 'fila') {
          area.appendChild(salto());
          conTitulo = false;
        } else {
          nueva();
          conTitulo = true;
        }
      }
    }
    return { paginas, refs };
  }

  function coordinacionFlujo(coord, est, escenario) {
    // Talla L (fotos 31 mm) si TODA la coordinación cabe en una página;
    // si no, talla M (26 mm) con páginas de continuación. Nunca más pequeña.
    const intentoL = flujo(coord, est, 'L', escenario);
    if (intentoL.paginas.length === 1) return intentoL;
    intentoL.paginas.forEach((p) => p.remove());
    return flujo(coord, est, 'M', escenario);
  }

  /* ═══ 8. Documento completo ════════════════════════════════════════════ */

  /**
   * Construye todas las páginas en `escenario` (visible para poder medir) y
   * devuelve la lista en orden de lectura, con los enlaces de equipos.
   */
  P.construirDocumento = function (est, escenario) {
    const refs = [];
    const contenidoPaginas = [];
    const d = direccion(est);
    contenidoPaginas.push(d);
    const cg = coordinacionGeneral(est);
    if (cg) contenidoPaginas.push(cg);
    for (const c of [...est.coordinaciones, ...(est.anexo ? [est.anexo] : [])]) {
      if (P.usaFoco(c)) {
        const ps = coordinacionFoco(c, est);
        ps.forEach((p) => escenario.appendChild(p));
        contenidoPaginas.push(...ps);
      } else {
        const r = coordinacionFlujo(c, est, escenario);
        contenidoPaginas.push(...r.paginas);
        for (const [segId, pag] of r.refs) refs.push({ clave: `${c.clave}:${segId}`, pagina: pag });
      }
    }
    const paginas = [portada(est), indice(est), ...contenidoPaginas];
    // Todas en el escenario para medir y ajustar textos largos antes de mostrarlas.
    paginas.forEach((p) => {
      if (!p.isConnected) escenario.appendChild(p);
      P.ajustarTextos(p);
      P.reajustarRejillas(p);
    });
    return { paginas, refs };
  };

  /** Numeración, anclas de sección, rangos del índice y «x de y» de continuación. */
  P.numerar = function (paginas, refs) {
    const total = paginas.length;
    const rangos = new Map();
    paginas.forEach((p, i) => {
      const num = i + 1;
      p.id = `pag-${P.dosDigitos(num)}`;
      p.querySelectorAll('[data-num]').forEach((e) => (e.textContent = P.dosDigitos(num)));
      p.querySelectorAll('[data-total]').forEach((e) => (e.textContent = P.dosDigitos(total)));
      const sec = p.dataset.seccion;
      if (!rangos.has(sec)) {
        rangos.set(sec, { desde: num, hasta: num, paginas: [p] });
        // Ancla de sección en la primera página de cada unidad.
        const ancla = document.createElement('a');
        ancla.id = `sec-${sec}`;
        ancla.className = 'ancla';
        p.prepend(ancla);
      } else {
        const r = rangos.get(sec);
        r.hasta = num;
        r.paginas.push(p);
      }
    });
    // Índice: «07» o «10–12».
    document.querySelectorAll('[data-paginas]').forEach((e) => {
      const r = rangos.get(e.dataset.paginas);
      if (r) e.textContent = r.desde === r.hasta ? P.dosDigitos(r.desde) : `${P.dosDigitos(r.desde)}–${P.dosDigitos(r.hasta)}`;
    });
    // Continuaciones: «Continuación · 2 de 3».
    for (const r of rangos.values()) {
      r.paginas.forEach((p, i) => {
        const tag = p.querySelector('[data-continua]');
        if (tag) tag.textContent = `Continuación · ${i + 1} de ${r.paginas.length}`;
      });
    }
    // Leyenda de equipos: página donde empieza cada equipo.
    for (const { clave, pagina: pag } of refs) {
      const num = paginas.indexOf(pag) + 1;
      document.querySelectorAll(`[data-ref="${clave}"]`).forEach((e) => (e.textContent = `p. ${P.dosDigitos(num)}`));
    }
    return rangos;
  };
})();
