/**
 * QA del exportador PDF · Servidor local de fotografías SINTÉTICAS.
 *
 * Simula el origen de las fotos subidas (rutas /qa-fotos/… que el backend QA
 * resuelve contra PUBLIC_ASSET_BASE_URL=http://127.0.0.1:5199) con casos de
 * error controlados:
 *
 *   /qa-fotos/<id>.jpg              → retrato sintético (generar-fotos-qa.cjs)
 *   /qa-fotos/lenta-<id>.jpg        → responde a los 12 s (supera el tiempo por foto)
 *   /qa-fotos/danada-<id>.jpg       → firma JPEG válida + bytes basura (no decodifica)
 *   /qa-fotos/inexistente-<id>.jpg  → 404
 *   /qa-fotos/grande-<id>.jpg       → 6 MB con firma JPEG (supera PDF_PHOTO_MAX_BYTES)
 *   GET /__estadisticas             → conteo de solicitudes por tipo (para las pruebas)
 *
 * Solo escucha en 127.0.0.1. Uso: node servidor-fotos-qa.cjs [carpetaFotos] [puerto]
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const CARPETA = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', '..', '..', 'qa-pdf', 'fotos'));
const PUERTO = Number(process.argv[3] || 5199);
const estadisticas = {};
const contar = (tipo) => (estadisticas[tipo] = (estadisticas[tipo] ?? 0) + 1);

const servidor = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PUERTO}`);
  if (url.pathname === '/__estadisticas') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(estadisticas));
  }
  const m = /^\/qa-fotos\/(?:(lenta|danada|inexistente|grande)-)?(\d+)\.jpg$/.exec(url.pathname);
  if (!m) {
    contar('desconocida');
    res.writeHead(404);
    return res.end();
  }
  const [, caso, id] = m;
  contar(caso || 'ok');
  if (caso === 'inexistente') {
    res.writeHead(404);
    return res.end();
  }
  if (caso === 'danada') {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    return res.end(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('esto no es una imagen '.repeat(200))]));
  }
  if (caso === 'grande') {
    const b = Buffer.alloc(6 * 1024 * 1024, 0x41);
    b[0] = 0xff;
    b[1] = 0xd8;
    b[2] = 0xff;
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    return res.end(b);
  }
  const archivo = path.join(CARPETA, `${id}.jpg`);
  const enviar = () => {
    if (!fs.existsSync(archivo)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    fs.createReadStream(archivo).pipe(res);
  };
  if (caso === 'lenta') setTimeout(enviar, 12_000);
  else enviar();
});

servidor.listen(PUERTO, '127.0.0.1', () => console.log(`Fotos sintéticas QA en http://127.0.0.1:${PUERTO}/qa-fotos/ (carpeta ${CARPETA})`));
