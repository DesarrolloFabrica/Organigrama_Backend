/** Identidad del servicio que llama: solo el backend autorizado, con token vigente y bien firmado. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ErrorAutenticacion, VerificadorIdentidad } from '../src/autenticacion';
import { AUDIENCIA, clavesPrueba, configPrueba, INVOCADOR, token } from './ayudas';

const { privada, rutaPublica } = clavesPrueba();
const v = new VerificadorIdentidad(configPrueba(rutaPublica).auth);
const falla = async (autorizacion: string | undefined, estado: 401 | 403) =>
  assert.rejects(v.verificar(autorizacion), (e: unknown) => e instanceof ErrorAutenticacion && e.estado === estado);

test('token válido del invocador autorizado', async () => {
  assert.deepEqual(await v.verificar(`Bearer ${token(privada)}`), { correo: INVOCADOR });
});
test('sin token → 401', () => falla(undefined, 401));
test('esquema distinto de Bearer → 401', () => falla(`Basic ${Buffer.from('a:b').toString('base64')}`, 401));
test('alg none → 401', async () => {
  const t = token(privada, {}, { alg: 'none' });
  await falla(`Bearer ${t.split('.').slice(0, 2).join('.')}.AAAAAAAAAAAAAAAAAAAAAAAA`, 401);
});
test('alg HS256 (confusión de algoritmo) → 401', () => falla(`Bearer ${token(privada, {}, { alg: 'HS256' })}`, 401));
test('firmado con otra clave → 401', () => falla(`Bearer ${token(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey)}`, 401));
test('audiencia de otro servicio → 401', () => falla(`Bearer ${token(privada, { aud: 'https://otro-servicio' })}`, 401));
test('emisor distinto → 401', () => falla(`Bearer ${token(privada, { iss: 'https://accounts.google.com' })}`, 401));
test('vencido → 401', () => falla(`Bearer ${token(privada, { iat: 1000, exp: 2000 })}`, 401));
test('vida demasiado larga → 401', () => falla(`Bearer ${token(privada, { exp: Math.floor(Date.now() / 1000) + 86400 })}`, 401));
test('identidad de servicio no autorizada → 403', () => falla(`Bearer ${token(privada, { email: 'otra-cuenta@local.test' })}`, 403));
test('token alterado (carga modificada) → 401', async () => {
  const [c, , f] = token(privada).split('.');
  const carga = Buffer.from(JSON.stringify({ iss: 'organigrama-backend-local', aud: AUDIENCIA, email: INVOCADOR, iat: 1, exp: 9999999999 })).toString('base64url');
  await falla(`Bearer ${c}.${carga}.${f}`, 401);
});

test('modo google: verifica con el JWKS y exige email_verified', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'k1', alg: 'RS256', use: 'sig' };
  const descargar = (async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=3600' } })) as unknown as typeof fetch;
  const g = new VerificadorIdentidad({ ...configPrueba(rutaPublica).auth, modo: 'google', jwksUrl: 'https://jwks.test/certs' }, descargar);
  const google = (c: Record<string, unknown>) => token(privateKey, { iss: 'https://accounts.google.com', email_verified: true, ...c }, { alg: 'RS256', kid: 'k1' });
  assert.deepEqual(await g.verificar(`Bearer ${google({})}`), { correo: INVOCADOR });
  await assert.rejects(g.verificar(`Bearer ${google({ email_verified: false })}`), (e: unknown) => e instanceof ErrorAutenticacion && e.estado === 403);
  await assert.rejects(g.verificar(`Bearer ${token(privateKey, { iss: 'https://accounts.google.com', email_verified: true }, { alg: 'RS256', kid: 'otro' })}`), (e: unknown) => e instanceof ErrorAutenticacion && e.estado === 401);
});
