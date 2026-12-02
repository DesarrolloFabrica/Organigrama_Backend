/**
 * HTML del documento: los datos no pueden romper el <script> que los contiene
 * ni inyectar marcado; la CSP deja la página sin red.
 */
import {
  construirHtmlPdf,
  jsonSeguroParaScript,
  PDF_CSP,
} from './pdf-html.builder';
import type { PdfDocumentModel, PdfRecursos } from './pdf-document.model';

const RECURSOS: PdfRecursos = {
  iconos: {},
  iconosChicos: {},
  siluetas: {},
  logo: '',
  logoClaro: '',
};

function modelo(nombre: string): PdfDocumentModel {
  return {
    version: 'v1',
    fecha: '1 de diciembre de 2026',
    fechaCorta: '01-dic-2026',
    total: 1,
    niveles: 1,
    equiposTotal: 0,
    direccion: {
      clave: 'direccion',
      seccion: {
        nombre: 'Dirección',
        corto: 'Dirección',
        icono: 'direccion',
        color: '#0b6e4f',
      },
      responsable: { id: '1', nombre, cargo: 'CARGO', foto: false },
      personas: 1,
    },
    coordinacionGeneral: null,
    coordinaciones: [],
    anexo: null,
    textos: {},
  };
}

describe('jsonSeguroParaScript', () => {
  it('escapa < y los separadores U+2028/U+2029, y sigue siendo JSON equivalente', () => {
    const valor = {
      a: '</script><img src=x onerror=alert(1)>',
      b: `x${String.fromCharCode(0x2028)}y${String.fromCharCode(0x2029)}z`,
    };
    const json = jsonSeguroParaScript(valor);
    expect(json).not.toContain('<');
    expect(json).not.toContain(String.fromCharCode(0x2028));
    expect(json).not.toContain(String.fromCharCode(0x2029));
    expect(JSON.parse(json)).toEqual(valor);
  });
});

describe('construirHtmlPdf', () => {
  const html = construirHtmlPdf({
    estilos: '.x{}',
    script: 'window.__PRUEBA = 1;',
    modelo: modelo('Ana </script><script>alert(1)</script> «Ñandú»'),
    recursos: RECURSOS,
    fotos: { '1': 'data:image/jpeg;base64,AAAA' },
  });

  it('un nombre malicioso no cierra la etiqueta de datos ni agrega scripts', () => {
    expect(html.match(/<script/g)).toHaveLength(2); // datos JSON + plantilla
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    const datos =
      /<script type="application\/json" id="pdf-datos">([\s\S]*?)<\/script>/.exec(
        html,
      )![1];
    const parsed = JSON.parse(datos) as {
      modelo: PdfDocumentModel;
      fotos: Record<string, string>;
    };
    expect(parsed.modelo.direccion.responsable?.nombre).toBe(
      'Ana </script><script>alert(1)</script> «Ñandú»',
    );
    expect(parsed.fotos['1']).toMatch(/^data:image\/jpeg/);
  });

  it('CSP sin red: solo data: para imágenes y fuentes, sin conexiones', () => {
    expect(html).toContain(`content="${PDF_CSP}"`);
    expect(PDF_CSP).toContain("default-src 'none'");
    expect(PDF_CSP).toContain("connect-src 'none'");
    expect(PDF_CSP).toContain('img-src data:');
    expect(PDF_CSP).not.toMatch(/https?:/);
  });

  it('título del documento desde el modelo, escapado', () => {
    const m = modelo('Ana');
    m.direccion.seccion = {
      ...m.direccion.seccion,
      nombre: 'Dirección <b>&</b>',
    };
    const h = construirHtmlPdf({
      estilos: '',
      script: '',
      modelo: m,
      recursos: RECURSOS,
      fotos: {},
    });
    expect(h).toContain(
      '<title>Organigrama · Dirección &lt;b&gt;&amp;&lt;/b&gt;</title>',
    );
  });

  it('sin referencias a recursos externos', () => {
    expect(html).not.toMatch(/(src|href)=["']https?:/i);
  });
});
