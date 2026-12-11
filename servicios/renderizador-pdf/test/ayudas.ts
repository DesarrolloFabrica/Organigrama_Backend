/**
 * Ayudas de prueba del renderizador: claves RSA efímeras, tokens, un modelo
 * mínimo válido (datos sintéticos) y arranque del servidor en un puerto libre.
 */
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { EMISOR_LOCAL } from '../src/autenticacion';
import type { ConfigRenderizador } from '../src/config';
import { CONTRATO, CONTRATO_DOCENTES, type PdfDocentesModel, type PdfDocumentModel } from '../src/contrato';
import { crearServidor } from '../src/servidor';

export const AUDIENCIA = 'http://renderizador.local';
export const INVOCADOR = 'organigrama-backend@local.test';

export function clavesPrueba(): { privada: KeyObject; rutaPublica: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = mkdtempSync(join(tmpdir(), 'render-claves-'));
  const rutaPublica = join(dir, 'publica.pem');
  writeFileSync(rutaPublica, publicKey.export({ type: 'spki', format: 'pem' }));
  return { privada: privateKey, rutaPublica };
}

const b64 = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

/** JWT RS256 (o alterado, para pruebas negativas). */
export function token(privada: KeyObject, cambios: Record<string, unknown> = {}, cabecera: Record<string, unknown> = { alg: 'RS256', typ: 'JWT' }): string {
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = { iss: EMISOR_LOCAL, aud: AUDIENCIA, email: INVOCADOR, iat: ahora, exp: ahora + 300, ...cambios };
  const datos = `${b64(cabecera)}.${b64(cuerpo)}`;
  const firma = createSign('RSA-SHA256').update(datos).sign(privada).toString('base64url');
  return `${datos}.${firma}`;
}

export function configPrueba(rutaPublica: string, cambios: Partial<ConfigRenderizador> = {}): ConfigRenderizador {
  return {
    puerto: 0,
    auth: { modo: 'clave-local', audiencia: AUDIENCIA, invocadores: [INVOCADOR], clavePublicaRuta: rutaPublica, jwksUrl: '' },
    chromiumPath: process.env.PDF_CHROMIUM_PATH || null,
    chromiumNoSandbox: process.env.PDF_CHROMIUM_NO_SANDBOX === 'true',
    maxActivos: 1,
    timeoutMs: 60_000,
    maxBytes: 4 * 1024 * 1024,
    maxFotos: 50,
    maxFotoBytes: 1024 * 1024,
    maxFotoLado: 4000,
    maxFotoPixeles: 16_000_000,
    maxPaginas: 50,
    navegadorInactivoMs: 30_000,
    navegadorMaxDocumentos: 25,
    ...cambios,
  };
}

const persona = (id: string, nombre: string, cargo = 'ANALISTA SINTÉTICO') => ({ id, nombre, cargo, foto: false });
const sec = (nombre: string, icono: string, color: string) => ({ nombre, corto: nombre, icono, color });

/** Modelo mínimo VÁLIDO (sintético): Dirección, CG y una coordinación. */
export function modeloMinimo(): PdfDocumentModel {
  return {
    version: 'Versión sintética · v1 (activa)',
    fecha: '2 de diciembre de 2026',
    fechaCorta: '02-dic-2026',
    total: 4,
    niveles: 3,
    equiposTotal: 0,
    direccion: { clave: 'direccion', seccion: sec('Dirección General de Operaciones', 'direccion', '#0b6e4f'), responsable: persona('1', 'Persona Sintética Uno', 'DIRECTOR'), personas: 4 },
    coordinacionGeneral: {
      clave: 'coordinacionGeneral',
      seccion: sec('Coordinación General de Operaciones', 'coordinacionGeneral', '#ef9b00'),
      responsable: persona('2', 'Persona Sintética Dos', 'COORDINADOR GENERAL'),
      equipo: [],
      directosDireccion: [],
      personas: 1,
      personasCoordinaciones: 2,
    },
    coordinaciones: [
      {
        clave: 'b2b',
        seccion: sec('B2B', 'b2b', '#aa0919'),
        area: 'B2B',
        responsable: persona('3', 'Persona Sintética Tres', 'SUPERVISOR'),
        staff: [persona('4', 'Persona Sintética Cuatro')],
        equipos: [],
        personas: 2,
        numEquipos: 0,
        niveles: 2,
      },
    ],
    anexo: null,
    textos: { direccion: { texto: 'Texto sintético.', aprobado: false } },
  };
}

/** multipart del contrato: parte `solicitud` + una parte `foto` por persona. */
export function formulario(modelo: unknown, fotos: Record<string, { bytes: Buffer; grande?: boolean }> = {}, extra?: (fd: FormData) => void): FormData {
  const fd = new FormData();
  const anuncio = Object.fromEntries(Object.entries(fotos).map(([id, f]) => [id, { grande: Boolean(f.grande) }]));
  fd.append('solicitud', JSON.stringify({ contrato: CONTRATO, modelo, fotos: anuncio }));
  for (const [id, f] of Object.entries(fotos)) fd.append('foto', new Blob([new Uint8Array(f.bytes)]), id);
  extra?.(fd);
  return fd;
}

export async function arrancar(config: ConfigRenderizador): Promise<{ url: string; cerrar: () => Promise<void> }> {
  const { servidor, motor } = crearServidor(config);
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
  const { port } = servidor.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    cerrar: async () => {
      await new Promise<void>((r) => servidor.close(() => r()));
      await motor.cerrarNavegador('fin de prueba');
    },
  };
}

/** PNG mínimo válido (1×1) para pruebas de fotos. */
export const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Modelo mínimo con un equipo de Fábrica agrupado por función (fase 7.1). */
export function modeloConGrupos(): PdfDocumentModel {
  const m = modeloMinimo();
  const p = (id: string, cargo: string) => persona(id, `Persona Sintética ${id}`, cargo);
  m.total = 9;
  m.equiposTotal = 1;
  m.coordinaciones = [
    {
      clave: 'fabrica',
      seccion: sec('Fábrica de Contenidos', 'fabrica', '#2f8f83'),
      area: 'FABRICA Y DESARROLLO',
      responsable: persona('3', 'Persona Sintética Tres', 'COORDINADOR DE FABRICA'),
      staff: [],
      equipos: [
        {
          lider: p('10', 'LIDER DE DESARROLLO'),
          nombre: 'Equipo de Persona',
          icono: 'fabricaDesarrollo',
          color: '#0e125b',
          miembros: [p('11', 'DESARROLLADOR FULLSTACK'), p('12', 'DESARROLLADOR IA'), p('13', 'EDITOR DE VIDEOS'), p('14', 'REALIZADOR AUDIOVISUAL'), p('15', 'CARGO NUEVO')],
          subequipos: [],
          total: 6,
          nivel: 1,
          grupos: [
            {
              clave: 'agrupador-1', nombre: 'Desarrollo', nombreVisible: 'Desarrollo', tipo: 'funcional', ids: ['11', '12'],
              subgrupos: [
                { clave: 'fullstack', nombre: 'Desarrollo fullstack', ids: ['11'] },
                { clave: 'ia', nombre: 'Desarrollo de inteligencia artificial', ids: ['12'] },
              ],
            },
            {
              clave: 'agrupador-4', nombre: 'Producción Audiovisual de Contenido (Editores y Presentadoras)', nombreVisible: 'Producción Audiovisual', tipo: 'funcional', ids: ['13', '14'],
              subgrupos: [
                { clave: 'edicion', nombre: 'Edición de video', ids: ['13'] },
                { clave: 'realizacion', nombre: 'Realización audiovisual', ids: ['14'] },
              ],
            },
            { clave: 'por-clasificar', nombre: 'Por clasificar', tipo: 'por-clasificar', ids: ['15'] },
          ],
        },
      ],
      personas: 7,
      numEquipos: 1,
      niveles: 3,
    },
  ];
  return m;
}

/**
 * Modelo organigrama-pdf-docentes/1 sintético: `lideres` líderes con
 * `porLider` docentes cada uno (el primero con `primero`, para forzar
 * continuaciones), más `sinLider` docentes sin líder.
 */
export function modeloDocentes(o: { lideres?: number; porLider?: number; primero?: number; sinLider?: number } = {}): PdfDocentesModel {
  const { lideres = 3, porLider = 4, primero = porLider, sinLider = 2 } = o;
  let siguiente = 1000;
  const docente = () => {
    siguiente += 1;
    return { id: String(siguiente), nombre: `Docente Sintético Número ${siguiente}`, cargo: 'Docente · Tiempo completo · Presencial' };
  };
  const lista = Array.from({ length: lideres }, (_, i) => ({
    id: String(i + 1),
    nombre: `Líder Sintético ${i + 1}`,
    cargo: 'COORDINADOR DE PROGRAMA',
    grupo: i < lideres / 4 ? 'Escuela de Negocios' : 'Escuela de Ingeniería',
    // Dos coordinaciones y un líder (el inactivo) fuera de ellas.
    coordinacion: i === 2 ? '' : i < lideres / 2 ? 'operacionAcademica' : 'especializaciones',
    // En Operación Académica, cada líder en la escuela de su grupo (ordenados por escuela, como los envía el backend).
    subcoordinacion:
      i === 2 || i >= lideres / 2 ? '' : i < lideres / 4 ? 'operacionAcademica-escuelaNegocios' : 'operacionAcademica-escuelaIngenierias',
    inactivo: i === 2,
    docentes: Array.from({ length: i === 0 ? primero : porLider }, docente),
  }));
  const sin = Array.from({ length: sinLider }, docente);
  return {
    tipo: 'docentes',
    version: 'Organigrama · Versión de prueba',
    fecha: '11 de diciembre de 2026',
    fechaCorta: '11-dic-2026',
    totalDocentes: siguiente - 1000,
    coordinaciones: [
      { clave: 'operacionAcademica', seccion: { nombre: 'Operación Académica', corto: 'Op. Académica', icono: 'operacionAcademica', color: '#7c3aed' } },
      { clave: 'especializaciones', seccion: { nombre: 'Especializaciones', corto: 'Especializaciones', icono: 'especializaciones', color: '#0891b2' } },
    ],
    subcoordinaciones: [
      {
        clave: 'operacionAcademica-escuelaIngenierias',
        coordinacion: 'operacionAcademica',
        seccion: { nombre: 'Escuela de Ingenierías', corto: 'Ingenierías', icono: 'escuelaIngenierias', color: '#bc4c00' },
      },
      {
        clave: 'operacionAcademica-escuelaNegocios',
        coordinacion: 'operacionAcademica',
        seccion: { nombre: 'Escuela de Negocios', corto: 'Negocios', icono: 'escuelaNegocios', color: '#d7502c' },
      },
    ],
    lideres: lista,
    sinLider: sin,
    textos: { docentesPortada: { texto: 'Texto de portada de prueba.', aprobado: false } },
  };
}

/** multipart del contrato de docentes (sin fotos). */
export function formularioDocentes(modelo: unknown, extra?: (fd: FormData) => void): FormData {
  const fd = new FormData();
  fd.append('solicitud', JSON.stringify({ contrato: CONTRATO_DOCENTES, modelo, fotos: {} }));
  extra?.(fd);
  return fd;
}
