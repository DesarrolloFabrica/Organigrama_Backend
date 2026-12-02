/**
 * Recursos de la plantilla del PDF (estilos, scripts, iconos, logo y fuentes).
 *
 * Vienen de `plantilla/` (copiada a dist/ por nest-cli.json → assets). Se leen
 * UNA vez por proceso y se guardan en memoria: no hay E/S por documento.
 *
 * - Fuentes: plantilla/fuentes/fuentes.json + WOFF2 (Sora, Inter, JetBrains
 *   Mono; SIL OFL 1.1) → @font-face con data URIs. El PDF no depende de
 *   Internet ni de las fuentes del sistema.
 * - Iconos: plantilla/iconos/iconos.json + WebP (generar-recursos-pdf.cjs) →
 *   data URIs por clave. Cada imagen va UNA vez en el HTML (por clave), y
 *   Chromium la incrusta una vez en el PDF aunque aparezca en muchas páginas.
 */
import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PdfRecursos } from './pdf-document.model';

type FuenteManifiesto = {
  fuentes: Array<{
    familia: string;
    pesos: string;
    archivo: string;
    rangoUnicode: string;
  }>;
};
type IconosManifiesto = {
  iconos: Record<string, { archivo: string; silueta: string; chico: string }>;
  logo: { archivo: string; claro: string };
};

/** Orden de los scripts de la plantilla (todos cuelgan de window.Proto). */
const SCRIPTS = ['utilidades.js', 'paginas.js', 'arranque.js'];
const ESTILOS = ['base.css', 'composiciones.css'];

/** Carpeta de la plantilla: junto al código compilado (dist) o en src (pruebas). */
export function carpetaPlantilla(): string {
  const candidatos = [
    join(__dirname, 'plantilla'),
    resolve(process.cwd(), 'dist', 'org-chart', 'pdf-export', 'plantilla'),
    resolve(process.cwd(), 'src', 'org-chart', 'pdf-export', 'plantilla'),
  ];
  const encontrada = candidatos.find((c) =>
    existsSync(join(c, 'js', 'arranque.js')),
  );
  if (!encontrada) {
    throw new Error(
      `No se encontró la plantilla del PDF (probé: ${candidatos.join(' | ')})`,
    );
  }
  return encontrada;
}

const MIME: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  woff2: 'font/woff2',
};
function dataUri(ruta: string): string {
  const ext = ruta.split('.').pop()!.toLowerCase();
  return `data:${MIME[ext] ?? 'application/octet-stream'};base64,${readFileSync(ruta).toString('base64')}`;
}

export type PdfPlantilla = {
  estilos: string;
  script: string;
  recursos: PdfRecursos;
};

@Injectable()
export class PdfAssetsService {
  private cache: PdfPlantilla | null = null;

  /** Plantilla completa (lectura perezosa y en memoria). */
  plantilla(): PdfPlantilla {
    if (!this.cache) this.cache = this.cargar();
    return this.cache;
  }

  private cargar(): PdfPlantilla {
    const base = carpetaPlantilla();

    const fuentes = JSON.parse(
      readFileSync(join(base, 'fuentes', 'fuentes.json'), 'utf8'),
    ) as FuenteManifiesto;
    const fontFaces = fuentes.fuentes
      .map(
        (f) =>
          `@font-face{font-family:'${f.familia}';font-style:normal;font-weight:${f.pesos};font-display:block;` +
          `src:url(${dataUri(join(base, 'fuentes', f.archivo))}) format('woff2');unicode-range:${f.rangoUnicode};}`,
      )
      .join('\n');

    const estilos = [
      fontFaces,
      ...ESTILOS.map((e) => readFileSync(join(base, 'estilos', e), 'utf8')),
    ].join('\n');
    const script = SCRIPTS.map((s) =>
      readFileSync(join(base, 'js', s), 'utf8'),
    ).join('\n;\n');

    const iconos = JSON.parse(
      readFileSync(join(base, 'iconos', 'iconos.json'), 'utf8'),
    ) as IconosManifiesto;
    const recursos: PdfRecursos = {
      iconos: {},
      iconosChicos: {},
      siluetas: {},
      logo: '',
      logoClaro: '',
    };
    for (const [clave, icono] of Object.entries(iconos.iconos)) {
      recursos.iconos[clave] = dataUri(join(base, 'iconos', icono.archivo));
      recursos.iconosChicos[clave] = dataUri(join(base, 'iconos', icono.chico));
      recursos.siluetas[clave] = dataUri(join(base, 'iconos', icono.silueta));
    }
    recursos.logo = dataUri(join(base, 'iconos', iconos.logo.archivo));
    recursos.logoClaro = dataUri(join(base, 'iconos', iconos.logo.claro));
    return { estilos, script, recursos };
  }
}
