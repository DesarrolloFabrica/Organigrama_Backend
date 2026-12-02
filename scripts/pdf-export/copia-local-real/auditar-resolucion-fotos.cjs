/**
 * Validación con datos reales · Auditoría de resolución de las fotos de Google.
 *
 * Prueba LIMITADA: solo las personas que el PDF muestra en grande (Dirección,
 * Coordinación General y su equipo, responsables de coordinación), leídas de
 * la copia local. Para cada URL guardada (claim `picture` de Google Sign-In,
 * `…=s96-c`) pide las variantes de tamaño del MISMO recurso en el MISMO host
 * (lh3.googleusercontent.com, ya autorizado), con el mecanismo documentado de
 * Google para URLs de foto (sufijo `=s<px>-c`; `=s0` = tamaño original).
 * Sin credenciales: las mismas URL públicas que usan la app y el PDF.
 *
 * Registra estado HTTP, tipo real (firma), bytes y dimensiones REALES de cada
 * variante. Las imágenes (datos personales) se guardan solo en la carpeta
 * protegida. No modifica nada en la copia ni en producción.
 *
 * Uso: node scripts/pdf-export/copia-local-real/auditar-resolucion-fotos.cjs [--carpeta …]
 */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const i = process.argv.indexOf('--carpeta');
const CARPETA = path.resolve(i > 0 ? process.argv[i + 1] : 'C:/dev/Organigrama/_integracion/datos-reales-pdf');
const SALIDA = path.join(CARPETA, 'fotos-resolucion');
const VARIANTES = ['s96-c', 's256-c', 's512-c', 's0'];
const HOST = 'lh3.googleusercontent.com';

const psql = (sql) =>
  execFileSync('docker', ['exec', '-i', 'organigrama-copia-real', 'psql', '-U', 'copia', '-d', 'core', '-X', '-q', '-A', '-t', '-F', '|'], { input: sql, encoding: 'utf8' }).trim();

/** Dimensiones reales leyendo la cabecera (JPEG SOFn, PNG IHDR, WebP VP8/VP8L/VP8X, GIF). */
function dimensiones(b) {
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o < b.length - 9) {
      if (b[o] !== 0xff) { o += 1; continue; }
      const m = b[o + 1];
      const largo = b.readUInt16BE(o + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { tipo: 'jpeg', ancho: b.readUInt16BE(o + 7), alto: b.readUInt16BE(o + 5) };
      o += 2 + largo;
    }
  }
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { tipo: 'png', ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const f = b.toString('ascii', 12, 16);
    if (f === 'VP8X') return { tipo: 'webp', ancho: 1 + b.readUIntLE(24, 3), alto: 1 + b.readUIntLE(27, 3) };
    if (f === 'VP8 ') return { tipo: 'webp', ancho: b.readUInt16LE(26) & 0x3fff, alto: b.readUInt16LE(28) & 0x3fff };
    if (f === 'VP8L') { const v = b.readUInt32LE(21); return { tipo: 'webp', ancho: (v & 0x3fff) + 1, alto: ((v >> 14) & 0x3fff) + 1 }; }
  }
  if (/^GIF8[79]a$/.test(b.toString('ascii', 0, 6))) return { tipo: 'gif', ancho: b.readUInt16LE(6), alto: b.readUInt16LE(8) };
  return { tipo: 'desconocido', ancho: 0, alto: 0 };
}

(async () => {
  // Personas en grande: los mismos criterios que idsRetratoGrande (CG + equipo CG + cabezas).
  const ids = psql(`select string_agg(distinct x::text, ',') from (
      select 1082 x union select child_person_id from organigrama.org_visual_relation r join core.person p on p.id=r.child_person_id
        where r.parent_person_id in (1082) and r.version_id=4 and r.is_active and p.is_active) t`).split(',');
  const filas = psql(`select person_id, profile_photo_url from organigrama.person_profile_state
      where person_id in (${ids.join(',')}) and profile_photo_url like 'https://${HOST}/%' order by person_id`)
    .split(/\r?\n/).filter(Boolean).map((l) => l.split('|'));
  fs.mkdirSync(SALIDA, { recursive: true });
  const resultados = [];
  for (const [id, url] of filas) {
    const u = new URL(url);
    if (u.hostname !== HOST) continue; // solo el host ya autorizado
    const base = url.replace(/=[^=/]*$/, '');
    const fila = { persona: id, variantes: {} };
    for (const v of VARIANTES) {
      const t0 = Date.now();
      try {
        const r = await fetch(`${base}=${v}`, { redirect: 'error', signal: AbortSignal.timeout(8000) });
        const b = Buffer.from(await r.arrayBuffer());
        const d = dimensiones(b);
        fila.variantes[v] = { http: r.status, bytes: b.length, ...d, ms: Date.now() - t0 };
        if (r.ok) fs.writeFileSync(path.join(SALIDA, `${id}-${v}.${d.tipo === 'desconocido' ? 'bin' : d.tipo}`), b, { mode: 0o600 });
      } catch (e) {
        fila.variantes[v] = { error: e.name };
      }
    }
    resultados.push(fila);
  }
  fs.writeFileSync(path.join(SALIDA, 'auditoria.json'), JSON.stringify(resultados, null, 1), { mode: 0o600 });
  // Resumen sin datos personales (solo ids internos y medidas).
  for (const f of resultados) {
    console.log(f.persona, VARIANTES.map((v) => { const x = f.variantes[v]; return x.error ? `${v}:${x.error}` : `${v}:${x.http} ${x.ancho}x${x.alto} ${Math.round(x.bytes / 1024)}KB`; }).join(' | '));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
