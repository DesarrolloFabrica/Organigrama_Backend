/**
 * EXPORTADOR PDF · docentes.js  (contrato organigrama-pdf-docentes/1, 11-dic-2026)
 * ---------------------------------------------------------------------------
 * Documento «Docentes por líder»: cada líder con la lista de sus docentes
 * directos en la versión vigente del organigrama. Sin fotos (decisión
 * institucional): nombre y cargo derivado del contrato.
 *
 *   - Portada ...... oscura, con las cifras del documento.
 *   - Índice ....... líderes agrupados por coordinación y escuela/área, con
 *                    enlace y página.
 *   - Listas ....... bloques por líder en 3 columnas; un líder puede continuar
 *                    en la página siguiente («Continuación»). Al final, los
 *                    docentes sin líder en la versión vigente.
 *
 * Identidad por coordinación (la misma del PDF del organigrama: emblema y
 * color oficiales que envía el backend en `modelo.coordinaciones`):
 *   - cada coordinación empieza en una página nueva, con su emblema como
 *     marca de agua y su color en las cabeceras de los líderes;
 *   - en el índice y en la portada, cada coordinación con su emblema.
 * Subcoordinaciones (`modelo.subcoordinaciones`: las escuelas de Operación
 * Académica, con el icono y el color de su equipo en el PDF del organigrama):
 * cuando un líder tiene una, su icono y su color sustituyen a los de la
 * coordinación (marca de agua, cabeceras, índice) y cada escuela empieza en
 * una página nueva; la coordinación sigue nombrada en el texto.
 *
 * Paginación determinista por unidades en mm (cada fila tiene altura fija):
 * no depende de medir el texto. Los nombres largos se ajustan reduciendo la
 * letra (nunca «…»); lo que aun así no quepa se informa como aviso.
 *
 * Reutiliza de paginas.js solo P.numerar (numeración y referencias) y
 * P.detectarDesbordes; la página y el pie son propios (otra marca de pie).
 */
(function () {
  'use strict';
  const P = window.Proto;
  const esc = P.esc;

  /* ═══ Medidas (mm) ═════════════════════════════════════════════════════ */
  const M = {
    contenido: 164, // alto útil de las páginas de lista (24 mm → 188 mm)
    cabLider: 14, // cabecera de un líder
    cabContinua: 9, // cabecera de continuación
    fila: 9.2, // fila de docentes (3 por fila)
    separacion: 4.5, // entre bloques de líderes
    columnas: 3,
    indiceAlto: 150, // alto útil de cada columna del índice
    indiceFila: 6.4,
    indiceGrupo: 8.4,
  };

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const selloDe = (clave) =>
    P.textos[clave] && P.textos[clave].aprobado ? '' : '<span class="sello-borrador">Borrador · por validar</span>';
  const textoDe = (clave, defecto) => (P.textos[clave] && P.textos[clave].texto) || defecto;
  // Siglas propias de los cargos de líderes académicos (solo este documento).
  const SIGLAS_LIDER = /\b(Lite)\b/g;
  const cargoLider = (c) =>
    c ? P.tipoOracion(c).replace(SIGLAS_LIDER, (x) => x.toUpperCase()) : 'Cargo sin registrar';

  /* ═══ Identidad por coordinación ═══════════════════════════════════════ */
  let COORDS = new Map();
  let SUBS = new Map();
  const SIN_COORDINACION = 'Sin coordinación';
  const coordDe = (clave) => (clave && COORDS.get(clave)) || null;
  /** Subcoordinación (p. ej. escuela de Operación Académica): icono y color propios. */
  const subDe = (clave) => (clave && SUBS.get(clave)) || null;
  const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const repiteSeccion = (grupo, sec) => !!sec && (normal(grupo) === normal(sec.nombre) || normal(grupo) === normal(sec.corto));
  /** El grupo (escuela/área) repite el nombre de la coordinación o de la subcoordinación: se muestra una sola vez. */
  const repiteCoordinacion = (grupo, sec, sub) => repiteSeccion(grupo, sec) || repiteSeccion(grupo, sub);
  const estiloDe = (sec) => (sec ? P.varsColor(sec.color) : '');
  /** Emblema circular de la coordinación (o monograma si no tiene icono). */
  function emblema(sec, clase) {
    if (!sec) return '';
    if (sec.icono && P.rutaIcono(sec.icono)) {
      return `<span class="medalla ${clase}" style="${estiloDe(sec)}"><img src="${P.rutaIcono(sec.icono, /dc-medalla-(lider|marca)/.test(clase))}" alt=""></span>`;
    }
    return `<span class="medalla medalla--mono ${clase}" style="${estiloDe(sec)}"><b>${esc(P.iniciales(sec.corto || sec.nombre))}</b></span>`;
  }
  /** Emblema grande de fondo (a color, muy tenue: el fondo de las listas es claro). */
  function marcaAgua(sec) {
    const src = sec && sec.icono ? P.rutaIcono(sec.icono, true) : '';
    return src ? `<img class="dc-marca" src="${src}" alt="" aria-hidden="true">` : '';
  }

  function etiquetaVersion(version) {
    const v = String(version || '').replace(/^Organigrama[^·]*·\s*/, '');
    return /^versi[oó]n\b/i.test(v) ? v : `Versión ${v}`;
  }

  function pie(m) {
    return `<footer class="pie">
      <span class="pie-marca"><img class="logo-normal" src="${P.recursos.logo}" alt=""><img class="logo-claro" src="${P.recursos.logoClaro}" alt="">Organigrama · Docentes por líder</span>
      <span class="pie-version">${esc(etiquetaVersion(m.version))} · corte ${esc(m.fechaCorta || m.fecha)}</span>
      <span class="pie-num">Página <b data-num>00</b> de <span data-total>00</span></span>
    </footer>`;
  }

  function pagina(clases, seccion, contenido, estilo) {
    return P.el(`<section class="pagina ${clases}" data-seccion="${esc(seccion)}"${estilo ? ` style="${estilo}"` : ''}>${contenido}</section>`);
  }

  /* ═══ Portada ══════════════════════════════════════════════════════════ */

  function portada(m) {
    const lideres = m.lideres.length;
    const contenido = `
      <div class="fondo-reticula"></div>
      <header class="portada-marca">
        <img src="${P.recursos.logoClaro}" alt="">
        <div><strong>Organigrama</strong><span>Docentes</span></div>
      </header>
      <div class="dc-portada-titulo">
        <p class="kicker">Documento institucional · Estructura vigente</p>
        <h1>Docentes<br>por líder</h1>
        <span class="regla"></span>
        <p class="dc-portada-sub">${esc(textoDe('docentesPortada', 'Líderes académicos y los docentes que dependen directamente de cada uno en la versión vigente del organigrama.'))}</p>
        ${selloDe('docentesPortada')}
      </div>
      ${fichasCoordinacion(m)}
      <div class="dc-portada-cifras">
        <div><b>${m.totalDocentes}</b><span>Docentes</span></div>
        <div><b>${lideres}</b><span>${lideres === 1 ? 'Líder' : 'Líderes'}</span></div>
        <div><b>${m.sinLider.length}</b><span>Sin líder asignado</span></div>
      </div>
      <div class="portada-version">
        <div><span>Versión</span><b>${esc(m.version)}</b></div>
        <div><span>Fecha de corte</span><b>${esc(m.fecha)}</b></div>
        <div><span>Clasificación</span><b>Uso interno</b></div>
      </div>`;
    return pagina('p-portada dc-portada tema-oscuro', 'portada', contenido);
  }

  /** Líderes y docentes distintos de los líderes que cumplen `filtro`. */
  function cifras(m, filtro) {
    const ids = new Set();
    let lideres = 0;
    for (const l of m.lideres) {
      if (!filtro(l)) continue;
      lideres += 1;
      for (const d of l.docentes) ids.add(d.id);
    }
    return `${plural(lideres, 'líder', 'líderes')} · ${plural(ids.size, 'docente', 'docentes')}`;
  }

  /**
   * Portada: una ficha por coordinación con su emblema y sus docentes
   * distintos; debajo, las subcoordinaciones (escuelas) de cada una.
   */
  function fichasCoordinacion(m) {
    if (!m.coordinaciones.length) return '';
    const fichas = m.coordinaciones.map(
      (c) =>
        `<li style="${estiloDe(c.seccion)}">${emblema(c.seccion, 'medalla--s')}<span><b class="dc-ajusta">${esc(c.seccion.nombre)}</b><small>${cifras(m, (l) => l.coordinacion === c.clave)}</small></span></li>`,
    );
    const subs = m.coordinaciones
      .map((c) => {
        const propias = (m.subcoordinaciones || []).filter((s) => s.coordinacion === c.clave);
        if (!propias.length) return '';
        const lista = propias.map(
          (s) =>
            `<li style="${estiloDe(s.seccion)}">${emblema(s.seccion, 'medalla--xs')}<span><b class="dc-ajusta">${esc(s.seccion.corto || s.seccion.nombre)}</b><small>${cifras(m, (l) => l.subcoordinacion === s.clave)}</small></span></li>`,
        );
        return `<p class="kicker">${esc(c.seccion.nombre)} · Escuelas</p><ul class="dc-portada-subs">${lista.join('')}</ul>`;
      })
      .join('');
    return `<div class="dc-portada-coords"><p class="kicker">Coordinaciones</p><ul>${fichas.join('')}</ul>${subs}</div>`;
  }

  /* ═══ Índice ═══════════════════════════════════════════════════════════ */

  /** Entradas del índice en orden: cabeceras de grupo y líderes. */
  function entradasIndice(m) {
    const entradas = [];
    let grupo = null;
    for (const l of m.lideres) {
      const sec = coordDe(l.coordinacion);
      const sub = subDe(l.subcoordinacion);
      const g = l.grupo || 'Sin escuela registrada';
      const clave = `${l.coordinacion}|${l.subcoordinacion || ''}|${g}`;
      if (clave !== grupo) {
        grupo = clave;
        entradas.push({ tipo: 'grupo', nombre: g, sec, sub, sinCoord: !sec });
      }
      entradas.push({ tipo: 'lider', lider: l, sec, sub });
    }
    if (m.sinLider.length) {
      entradas.push({ tipo: 'grupo', nombre: 'Sin líder asignado' });
      entradas.push({ tipo: 'sinLider', n: m.sinLider.length });
    }
    return entradas;
  }

  function filaIndice(e) {
    if (e.tipo === 'grupo') {
      const prefijo = e.sec ? e.sec.corto : e.sinCoord ? SIN_COORDINACION : '';
      const base = e.nombre.replace(/ · continuación$/, '');
      const resto = repiteCoordinacion(base, e.sec, e.sub) ? e.nombre.slice(base.length).replace(/^ · /, '') : e.nombre;
      // Con subcoordinación: «Op. Académica · Escuela de X · <grupo>», con el icono y el color de la escuela.
      const partes = [e.sub ? e.sub.nombre : '', resto].filter(Boolean).map(esc);
      const ident = e.sub || e.sec;
      return `<li class="dc-ind-grupo" style="${estiloDe(ident)}">${emblema(ident, 'dc-medalla-ind')}<span>${prefijo ? `<em>${esc(prefijo)}</em>${partes.length ? ' · ' : ''}` : ''}${partes.join(' · ')}</span></li>`;
    }
    if (e.tipo === 'sinLider') {
      return `<li class="dc-ind-fila"><a href="#dc-sin-lider"><b class="dc-ajusta">Docentes sin líder en la versión vigente</b><small></small><i>${e.n}</i><em data-ref="dc:sin-lider">p. 00</em></a></li>`;
    }
    const l = e.lider;
    return `<li class="dc-ind-fila" style="${estiloDe(e.sub || e.sec)}"><a href="#dc-lider-${esc(l.id)}"><b class="dc-ajusta">${esc(l.nombre)}${l.inactivo ? ' <span class="dc-inactivo">(inactivo)</span>' : ''}</b><small class="dc-recorta" title="${esc(cargoLider(l.cargo))}">${esc(cargoLider(l.cargo))}</small><i>${l.docentes.length}</i><em data-ref="dc:${esc(l.id)}">p. 00</em></a></li>`;
  }

  /** Reparte las entradas en columnas de alto fijo (2 por página). */
  function indice(m) {
    const columnas = [];
    let actual = [];
    let alto = 0;
    let grupoActual = null;
    const cerrar = () => {
      columnas.push(actual);
      actual = [];
      alto = 0;
    };
    for (const e of entradasIndice(m)) {
      const h = e.tipo === 'grupo' ? M.indiceGrupo : M.indiceFila;
      // Una cabecera de grupo nunca queda sola al pie de la columna.
      const necesario = e.tipo === 'grupo' ? h + M.indiceFila : h;
      if (alto + necesario > M.indiceAlto && actual.length) {
        cerrar();
        if (e.tipo !== 'grupo' && grupoActual) {
          actual.push({ ...grupoActual, nombre: `${grupoActual.nombre} · continuación` });
          alto += M.indiceGrupo;
        }
      }
      if (e.tipo === 'grupo') grupoActual = e;
      actual.push(e);
      alto += h;
    }
    if (actual.length) cerrar();

    const paginas = [];
    for (let i = 0; i < columnas.length; i += 2) {
      const par = columnas.slice(i, i + 2);
      const contenido = `
        <header class="dc-cab">
          <p class="kicker">Índice · Líderes académicos</p>
          <h2>Líderes y número de docentes directos</h2>
        </header>
        <div class="dc-indice">
          ${par.map((col) => `<ol>${col.map(filaIndice).join('')}</ol>`).join('')}
        </div>
        ${pie(m)}`;
      paginas.push(pagina('dc-p-indice tema-claro', 'indice', contenido));
    }
    return paginas;
  }

  /* ═══ Listas ═══════════════════════════════════════════════════════════ */

  function celdaDocente(d) {
    return `<li class="dc-docente"><b class="dc-ajusta">${esc(d.nombre)}</b><small class="dc-ajusta">${esc(d.cargo || 'Docente')}</small></li>`;
  }

  /**
   * Bloques de un líder (o de «Sin líder asignado») partidos en trozos que
   * caben; devuelve las páginas de lista y las referencias para el índice.
   */
  function listas(m) {
    const unidades = m.lideres.map((l) => ({
      clave: `dc:${l.id}`,
      ancla: `dc-lider-${l.id}`,
      titulo: l.nombre,
      inactivo: l.inactivo,
      cargo: cargoLider(l.cargo),
      grupo: l.grupo || 'Sin escuela registrada',
      coord: `${l.coordinacion || ''}|${l.subcoordinacion || ''}`,
      sec: coordDe(l.coordinacion),
      sub: subDe(l.subcoordinacion),
      docentes: l.docentes,
    }));
    if (m.sinLider.length) {
      unidades.push({
        clave: 'dc:sin-lider',
        ancla: 'dc-sin-lider',
        titulo: 'Docentes sin líder asignado',
        inactivo: false,
        cargo: textoDe('docentesSinLider', 'No dependen de ningún líder en la versión vigente del organigrama.'),
        grupo: 'Sin líder asignado',
        coord: '#sin-lider',
        sec: null,
        sub: null,
        docentes: m.sinLider,
      });
    }

    const paginas = [];
    const refs = [];
    let bloques = [];
    let usado = 0;
    const cerrarPagina = () => {
      if (!bloques.length) return;
      // Cada página es de UNA coordinación y UNA subcoordinación (el corte se fuerza abajo).
      const u0 = bloques[0].u;
      const sec = u0.sec;
      const sub = u0.sub;
      const ident = sub || sec;
      const grupos = [...new Set(bloques.map((b) => b.u.grupo))].filter((g) => !repiteCoordinacion(g, sec, sub));
      const titulo = sec ? sec.nombre : u0.coord === '#sin-lider' ? '' : SIN_COORDINACION;
      const detalle = [sub ? sub.nombre : '', ...grupos].filter(Boolean);
      const contenido = `
        ${marcaAgua(ident)}
        <header class="dc-cab dc-cab--lista">
          <p class="kicker">Docentes por líder</p>
          <span class="dc-cab-grupo">${emblema(ident, 'medalla--xs')}<span>${titulo ? `<b>${esc(titulo)}</b>${detalle.length ? ' · ' : ''}` : ''}${sub ? `<i class="dc-cab-sub">${esc(sub.nombre)}</i>${grupos.length ? ' · ' : ''}` : ''}${esc(grupos.join(' · '))}</span></span>
        </header>
        <div class="dc-lista">${bloques.map(bloqueHtml).join('')}</div>
        ${pie(m)}`;
      const pg = pagina(`dc-p-lista tema-claro${ident ? ' dc-p-coord' : ''}${sub ? ' dc-p-sub' : ''}`, 'listas', contenido, estiloDe(ident));
      paginas.push(pg);
      for (const b of bloques) if (!b.continua) refs.push({ clave: b.u.clave, pagina: pg });
      bloques = [];
      usado = 0;
    };

    let coordActual = null;
    for (const u of unidades) {
      // Cada coordinación empieza en una página nueva (su marca de agua y su color).
      if (usado && u.coord !== coordActual) cerrarPagina();
      coordActual = u.coord;
      const filas = Math.ceil(u.docentes.length / M.columnas);
      // Nueva página si no caben la cabecera y al menos una fila.
      const sep = usado ? M.separacion : 0;
      if (usado && usado + sep + M.cabLider + M.fila > M.contenido) cerrarPagina();
      let hechas = 0;
      let continua = false;
      while (hechas < filas) {
        const cab = continua ? M.cabContinua : M.cabLider;
        const sepActual = usado ? M.separacion : 0;
        const caben = Math.floor((M.contenido - usado - sepActual - cab) / M.fila);
        if (caben < 1) {
          cerrarPagina();
          continue;
        }
        const n = Math.min(caben, filas - hechas);
        const desde = hechas * M.columnas;
        bloques.push({
          u,
          continua,
          docentes: u.docentes.slice(desde, desde + n * M.columnas),
          desde,
          ultimo: hechas + n >= filas,
        });
        usado += sepActual + cab + n * M.fila;
        hechas += n;
        if (hechas < filas) {
          cerrarPagina();
          continua = true;
        }
      }
    }
    cerrarPagina();
    return { paginas, refs };
  }

  function bloqueHtml(b) {
    const u = b.u;
    const total = u.docentes.length;
    const cabecera = b.continua
      ? `<header class="dc-lider dc-lider--continua">
          <b class="dc-ajusta">${esc(u.titulo)}</b>
          <span class="dc-continua">Continuación · docentes ${b.desde + 1}–${b.desde + b.docentes.length} de ${total}</span>
        </header>`
      : `<header class="dc-lider" id="${esc(u.ancla)}">
          ${emblema(u.sub || u.sec, 'dc-medalla-lider')}
          <div class="dc-lider-texto">
            <b class="dc-ajusta">${esc(u.titulo)}${u.inactivo ? ' <span class="dc-inactivo">(inactivo)</span>' : ''}</b>
            <small class="dc-ajusta">${esc(u.cargo)}${u.sec ? ` · <span class="dc-coord-nombre">${esc(u.sub ? u.sec.corto : u.sec.nombre)}${u.sub ? ` · ${esc(u.sub.nombre)}` : ''}</span>` : ''}</small>
          </div>
          <span class="dc-cuenta"><b>${total}</b>${total === 1 ? 'docente' : 'docentes'}</span>
        </header>`;
    return `<section class="dc-bloque${b.continua ? ' dc-bloque--continua' : ''}">
      ${cabecera}
      <ol class="dc-docentes" start="${b.desde + 1}">${b.docentes.map(celdaDocente).join('')}</ol>
    </section>`;
  }

  /* ═══ Ajuste de textos y control de calidad ════════════════════════════ */

  /** Reduce la letra de los textos de una línea que no caben (mínimo 70 %). */
  function ajustar(raiz) {
    raiz.querySelectorAll('.dc-ajusta').forEach((el) => {
      const base = parseFloat(getComputedStyle(el).fontSize);
      let tam = base;
      while (el.scrollWidth > el.clientWidth + 1 && tam > base * 0.7) {
        tam -= base * 0.04;
        el.style.fontSize = `${tam}px`;
      }
    });
  }

  /** Avisos propios: textos de una línea que no caben aun reducidos. */
  P.desbordesDocentes = function (paginas) {
    const avisos = [];
    paginas.forEach((pg, i) => {
      pg.querySelectorAll('.dc-ajusta').forEach((el) => {
        if (el.textContent.trim() && el.scrollWidth > el.clientWidth + 1) {
          avisos.push({ pagina: i + 1, clase: 'dc-ajusta', texto: el.textContent.trim().slice(0, 60) });
        }
      });
      const lista = pg.querySelector('.dc-lista');
      const pie = pg.querySelector('.pie');
      if (lista && pie && lista.getBoundingClientRect().bottom > pie.getBoundingClientRect().top + 1) {
        avisos.push({ pagina: i + 1, clase: 'dc-lista', texto: 'la lista invade el pie' });
      }
    });
    return avisos;
  };

  P.construirDocumentoDocentes = function (m, escenario) {
    COORDS = new Map((m.coordinaciones || []).map((c) => [c.clave, c.seccion]));
    SUBS = new Map((m.subcoordinaciones || []).map((s) => [s.clave, s.seccion]));
    const l = listas(m);
    const paginas = [portada(m), ...indice(m), ...l.paginas];
    paginas.forEach((p) => {
      escenario.appendChild(p);
      ajustar(p);
    });
    return { paginas, refs: l.refs };
  };
})();
