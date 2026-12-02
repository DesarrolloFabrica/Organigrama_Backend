/**
 * EXPORTADOR PDF · utilidades.js  (trasladado del prototipo aprobado el 1-dic-2026)
 * ---------------------------------------------------------------------------
 * Se ejecuta DENTRO de Chromium (no en Node). Todo cuelga de window.Proto, igual
 * que en el prototipo, para que paginas.js se conserve casi sin cambios.
 *
 * Contenido:
 *   1. Texto: escape HTML, normalización, iniciales y cargos en tipo oración.
 *   2. Color: misma regla de contraste del exportador HTML aprobado
 *      (coordination-palette.ts): se conserva el TONO y la SATURACIÓN del
 *      color oficial y solo se mueve la LUZ hasta cumplir el contraste.
 *   3. Recursos: iconos, siluetas, logo y fotos llegan del servidor como data
 *      URIs (P.recursos, P.fotos). La identidad de secciones y equipos también
 *      llega del servidor (pdf-sections.config.ts): aquí no hay tablas fijas.
 */
(function () {
  'use strict';
  const P = (window.Proto = window.Proto || {});
  /* ── 1. Texto ────────────────────────────────────────────────────────── */

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  P.esc = (valor) => String(valor ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

  /** Igual que normalizeAreaName del backend: sin tildes, mayúsculas, espacios simples. */
  P.normalizar = (texto) =>
    String(texto ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();

  P.iniciales = function (nombre) {
    const partes = String(nombre).trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return '?';
    if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
    // Primer nombre + primer apellido (penúltima palabra si hay 4 o más).
    const apellido = partes.length >= 4 ? partes[partes.length - 2] : partes[partes.length - 1];
    return (partes[0][0] + apellido[0]).toUpperCase();
  };

  /** Crea un elemento DOM a partir de HTML (un solo nodo raíz). */
  P.el = function (html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  P.dosDigitos = (n) => String(n).padStart(2, '0');

  /* ── 2. Color ────────────────────────────────────────────────────────── */

  const hexARgb = (hex) => {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
    return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  };
  const rgbAHex = (rgb) =>
    '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const lineal = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminancia = ([r, g, b]) => 0.2126 * lineal(r) + 0.7152 * lineal(g) + 0.0722 * lineal(b);
  P.contraste = (a, b) => {
    const la = luminancia(hexARgb(a));
    const lb = luminancia(hexARgb(b));
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const rgbAHsl = ([r, g, b]) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h / 6, s, l];
  };
  const hslARgb = (h, s, l) => {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const canal = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [canal(h + 1 / 3) * 255, canal(h) * 255, canal(h - 1 / 3) * 255];
  };

  /**
   * Mueve SOLO la luz del color hasta alcanzar `minimo` de contraste contra
   * `fondo`. sentido 'subir' aclara (para fondos oscuros) y 'bajar' oscurece
   * (para papel claro). Si ya cumple, devuelve el color oficial intacto.
   */
  P.ajustarLuz = function (hex, minimo, fondo, sentido) {
    if (P.contraste(hex, fondo) >= minimo) return hex.toLowerCase();
    const [h, s, l0] = rgbAHsl(hexARgb(hex));
    let l = l0;
    for (let i = 0; i < 200; i += 1) {
      l = sentido === 'subir' ? Math.min(1, l + 0.005) : Math.max(0, l - 0.005);
      const c = rgbAHex(hslARgb(h, s, l));
      if (P.contraste(c, fondo) >= minimo || l === 0 || l === 1) return c;
    }
    return rgbAHex(hslARgb(h, s, l));
  };

  P.mezclar = function (a, b, peso) {
    const x = hexARgb(a), y = hexARgb(b);
    return rgbAHex(x.map((v, i) => v * (1 - peso) + y[i] * peso));
  };

  P.canales = (hex) => hexARgb(hex).join(' ');

  /** Fondos de referencia (los mismos tokens del CSS). */
  P.FONDO_OSCURO = '#020617';
  P.PAPEL = '#f4f6fa';

  /**
   * Variantes de un color oficial:
   *  - oficial:      el medido en el icono (no se altera).
   *  - acento:       sobre fondo oscuro, ≥ 4,5:1 (igual que el HTML).
   *  - textoOscuro:  texto sobre fondo oscuro, ≥ 7:1 (igual que el HTML).
   *  - tinta:        texto/acento sobre papel claro, ≥ 4,5:1.
   *  - panel:        fondo profundo del color, con texto blanco ≥ 9:1.
   *  - panel2:       el panel mezclado con el azul noche del documento.
   */
  P.tonos = function (oficial) {
    const panel = P.ajustarLuz(oficial, 9, '#ffffff', 'bajar');
    return {
      oficial,
      acento: P.ajustarLuz(oficial, 4.5, P.FONDO_OSCURO, 'subir'),
      textoOscuro: P.ajustarLuz(oficial, 7, P.FONDO_OSCURO, 'subir'),
      tinta: P.ajustarLuz(oficial, 4.5, P.PAPEL, 'bajar'),
      panel,
      panel2: P.mezclar(panel, '#01060f', 0.55),
    };
  };

  /** Variables CSS de un color, para el atributo style de una página o bloque. */
  P.varsColor = function (oficial, prefijo) {
    const t = P.tonos(oficial);
    const p = prefijo || 'c';
    return [
      `--${p}: ${t.oficial}`,
      `--${p}-rgb: ${P.canales(t.oficial)}`,
      `--${p}-acento: ${t.acento}`,
      `--${p}-acento-rgb: ${P.canales(t.acento)}`,
      `--${p}-texto: ${t.textoOscuro}`,
      `--${p}-tinta: ${t.tinta}`,
      `--${p}-panel: ${t.panel}`,
      `--${p}-panel2: ${t.panel2}`,
    ].join('; ');
  };


  /**
   * «ANALISTA DE PROGRAMACIÓN ACADÉMICA» → «Analista de programación académica».
   * Conserva siglas de una lista explícita (B2B, UX/UI, GIF…) y tokens con
   * dígitos. Igual que el prototipo aprobado (estructura.js).
   */
  const SIGLAS = new Set(['B2B', 'UX', 'UI', 'GIF', 'TI', 'TIC', 'SST', 'CV', 'IA']);
  P.tipoOracion = function (texto) {
    const palabras = String(texto || '').trim().split(/\s+/).filter(Boolean);
    return palabras
      .map((palabra, i) => {
        if (palabra.split('/').every((t) => SIGLAS.has(t.toUpperCase()) || /\d/.test(t))) return palabra.toUpperCase();
        const baja = palabra.toLocaleLowerCase('es');
        return i === 0 ? baja.charAt(0).toLocaleUpperCase('es') + baja.slice(1) : baja;
      })
      .join(' ');
  };

  /* ── 3. Recursos (llegan del servidor) ───────────────────────────────── */
  P.recursos = { iconos: {}, iconosChicos: {}, siluetas: {}, logo: '', logoClaro: '' };
  P.fotos = {};
  P.textos = {};
  /**
   * Icono por clave. `grande` = variante de 288 px (medallas de 20 mm o más);
   * si no, la de 144 px: Chromium incrusta una copia por aparición, así que
   * una medalla pequeña no debe cargar el icono grande.
   */
  P.rutaIcono = (clave, grande) =>
    (clave && ((grande ? P.recursos.iconos[clave] : P.recursos.iconosChicos[clave]) || P.recursos.iconos[clave])) || '';
  P.rutaSilueta = (clave) => (clave && P.recursos.siluetas[clave]) || '';
})();
