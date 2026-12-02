/**
 * QA del exportador PDF · Aislamiento de Chromium en contenedor (imagen local).
 *
 * Responde, con la imagen QA y sin privilegios extra:
 *  1. ¿Puede Chromium arrancar CON su sandbox (PDF_CHROMIUM_NO_SANDBOX=false)
 *     bajo el seccomp por defecto de Docker, como usuario no root?
 *  2. ¿Genera el PDF en un contenedor endurecido: sistema de archivos de solo
 *     lectura (+ tmpfs en /tmp), sin capacidades (cap-drop ALL),
 *     no-new-privileges y límite de procesos?
 * Usa el motor directamente (dist/ dentro de la imagen) con un documento mínimo:
 * no necesita base de datos ni red.
 *
 * Uso: node test/qa/pdf-export/probar-aislamiento-chromium.cjs [--imagen organigrama-backend:qa-pdf-local]
 */
'use strict';
const { spawnSync } = require('node:child_process');

const i = process.argv.indexOf('--imagen');
const IMAGEN = i > 0 ? process.argv[i + 1] : 'organigrama-backend:qa-pdf-local';

// Script que corre DENTRO del contenedor: lanza el motor y genera un PDF mínimo.
const DENTRO = `
const { PdfRendererService } = require('/app/dist/org-chart/pdf-export/pdf-renderer.service.js');
const m = new PdfRendererService();
const t0 = Date.now();
m.conTurno(() => m.generar({ fotos: new Map(), grandes: new Set(),
  construirHtml: () => '<!doctype html><p>sandbox</p><script>window.__PDF_LISTO={paginas:1}</script>' }))
 .then(async (r) => { console.log(JSON.stringify({ ok: true, bytes: r.pdf.length, ms: Date.now() - t0 })); await m.onModuleDestroy(); })
 .catch(async (e) => { console.log(JSON.stringify({ ok: false, codigo: e.codigoAuditoria || e.message })); await m.onModuleDestroy(); process.exitCode = 1; });
`;

function caso(nombre, args, env) {
  const r = spawnSync(
    'docker',
    ['run', '--rm', '--memory', '1g', '--cpus', '1', ...args, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--entrypoint', 'node', IMAGEN, '-e', DENTRO],
    { encoding: 'utf8', timeout: 120000 },
  );
  const linea = (r.stdout || '').trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
  const res = linea ? JSON.parse(linea) : { ok: false, codigo: 'sin salida' };
  const pista = /No usable sandbox|setuid sandbox|namespace|Operation not permitted|zygote/i.exec(r.stderr || '')?.[0];
  console.log(`${res.ok ? 'OK ' : 'NO '} ${nombre}${res.ok ? ` — ${res.ms} ms` : ` — ${res.codigo}${pista ? ` (${pista})` : ''}`}`);
  return res.ok;
}

const ENDURECIDO = ['--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256', '--user', 'node'];

console.log(`Imagen: ${IMAGEN}`);
caso('sin sandbox (configuración actual de la imagen)', [], { PDF_CHROMIUM_NO_SANDBOX: 'true' });
caso('CON sandbox, seccomp por defecto de Docker', [], { PDF_CHROMIUM_NO_SANDBOX: 'false' });
caso('sin sandbox + contenedor endurecido (read-only, cap-drop ALL, no-new-privileges, pids 256)', ENDURECIDO, { PDF_CHROMIUM_NO_SANDBOX: 'true' });
caso('CON sandbox + contenedor endurecido', ENDURECIDO, { PDF_CHROMIUM_NO_SANDBOX: 'false' });
