/**
 * Genera un token OAuth de EDICIÓN de Drive (scope drive) para ordenar la
 * carpeta de hojas de vida. NO reemplaza el token de solo lectura del sistema:
 * se guarda aparte en secrets/google-drive-token-edicion.json.
 *
 * Usa el mismo cliente OAuth de escritorio (GOOGLE_DRIVE_CV_OAUTH_CLIENT_PATH)
 * con redirección loopback: un receptor en http://localhost:53682 captura el
 * código cuando el usuario acepta en el navegador. Espera como máximo 20 min.
 * Nunca imprime tokens.
 *
 * Ejecutar desde Organigrama_Backend:
 *   NODE_PATH=./node_modules node scripts/hv-carpetas-coordinacion/token-edicion.cjs
 */
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { google } = require('googleapis');

const PUERTO = 53682;
const SCOPE = 'https://www.googleapis.com/auth/drive';
const SALIDA = path.resolve('secrets/google-drive-token-edicion.json');

const raw = JSON.parse(fs.readFileSync(process.env.GOOGLE_DRIVE_CV_OAUTH_CLIENT_PATH, 'utf8'));
const info = raw.installed || raw.web || raw;
const redirectUri = `http://127.0.0.1:${PUERTO}`;
const oauth = new google.auth.OAuth2(info.client_id, info.client_secret, redirectUri);

const url = oauth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: [SCOPE] });

const server = http.createServer(async (req, res) => {
  const q = new URL(req.url, redirectUri).searchParams;
  const code = q.get('code');
  if (!code) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Autorización no completada: ${q.get('error') || 'sin código'}`);
    if (q.get('error')) { console.error(`[token-edicion] Rechazado: ${q.get('error')}`); server.close(); process.exit(1); }
    return;
  }
  try {
    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) console.warn('[token-edicion] ADVERTENCIA: Google no devolvió refresh_token.');
    fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
    fs.writeFileSync(SALIDA, JSON.stringify({
      client_id: info.client_id, client_secret: info.client_secret, redirect_uri: redirectUri,
      access_token: tokens.access_token, refresh_token: tokens.refresh_token,
      scope: tokens.scope, token_type: tokens.token_type, expiry_date: tokens.expiry_date,
    }, null, 2), 'utf8');
    oauth.setCredentials(tokens);
    const about = await google.drive({ version: 'v3', auth: oauth }).about.get({ fields: 'user(emailAddress)' });
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Listo. Ya puede cerrar esta pestaña y volver a Claude.');
    console.log(`[token-edicion] Token guardado en ${SALIDA}`);
    console.log(`[token-edicion] Scope: ${tokens.scope}`);
    console.log(`[token-edicion] Cuenta que autorizó: ${about.data.user && about.data.user.emailAddress}`);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error al obtener el token. Revise la consola.');
    console.error('[token-edicion] ERROR:', e.message);
    process.exitCode = 1;
  }
  server.close();
});

server.listen(PUERTO, '127.0.0.1', () => {
  console.log('[token-edicion] Abra esta dirección e inicie sesión con la cuenta dueña de la carpeta:');
  console.log(url);
});
setTimeout(() => { console.error('[token-edicion] Tiempo agotado (20 min) sin autorización.'); process.exit(1); }, 20 * 60 * 1000).unref();
