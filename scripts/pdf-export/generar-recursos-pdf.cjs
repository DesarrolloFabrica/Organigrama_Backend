/**
 * Exportador PDF · Generador de recursos gráficos (iconos, siluetas y logo).
 *
 * Lee los PNG OFICIALES del frontend (no los modifica) y escribe en
 * servicios/renderizador-pdf/plantilla/iconos/:
 *   - <clave>.webp          icono a color, 288 px de lado mayor (medallas grandes; ~280 ppp en la mayor).
 *   - <clave>-chico.webp    icono a color, 144 px (medallas pequeñas: índice, leyendas,
 *                           fichas de equipo…). Chromium incrusta una copia por cada
 *                           aparición, así que el tamaño de la medalla manda.
 *   - <clave>-silueta.webp  misma forma en BLANCO con su alfa (marcas de agua).
 *                           Sustituye el `filter: brightness(0) invert(1)` del
 *                           prototipo: Chromium rasteriza los filtros CSS al
 *                           imprimir, lo que engordaba el PDF de 9,5 MB.
 *   - logo.webp / logo-claro.webp  logo de Organigrama (claro = para fondos
 *                           oscuros; antes era un filtro brightness en CSS).
 *   - iconos.json           manifiesto: archivo, origen, SHA-256 del PNG
 *                           oficial y color medido en el propio icono.
 *
 * Color medido: mismo método que coordination-emblems.config.ts del exportador
 * HTML (Chromium, icono a 300 px, píxeles con alfa ≥ 220 y saturación ≥ 0,25,
 * percentil 50 de luminosidad).
 *
 * Determinista: misma entrada → mismos archivos (Chrome del sistema, sin red).
 *
 * Uso (desde la raíz del backend):
 *   node scripts/pdf-export/generar-recursos-pdf.cjs [rutaFrontend]
 *   rutaFrontend por defecto: ../frontend-pdf (worktree hermano en _integracion)
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { chromium } = require(
  // playwright-core vive en el renderizador independiente (fase 6); el backend ya no lo declara.
  require.resolve('playwright-core', { paths: [require('node:path').resolve(__dirname, '../../servicios/renderizador-pdf')] }),
);

const RAIZ = path.resolve(__dirname, '..', '..');
const FRONTEND = path.resolve(process.argv[2] || path.join(RAIZ, '..', 'frontend-pdf'));
const ICONOS_FE = path.join(FRONTEND, 'src', 'features', 'org-chart', 'assets', 'coordination-icons');
const SALIDA = path.join(RAIZ, 'servicios', 'renderizador-pdf', 'plantilla', 'iconos');

/** clave → archivo oficial (relativo a coordination-icons). Única lista de iconos del PDF. */
const ICONOS = {
  direccion: 'DirectorOp.png',
  coordinacionGeneral: 'CoordinacionGeneral.png',
  b2b: 'B2B.png',
  especializaciones: 'Especializaciones.png',
  fabrica: 'Fabrica.png',
  homologaciones: 'Servicio.png',
  operacionAcademica: 'Operación Académica.png',
  practicas: 'Desarrollo profesional.png',
  proyeccionSocial: 'proyección social.png',
  saberPro: 'Saber Pro .png',
  escuelaIngenierias: 'Ingenierías.png',
  escuelaNegocios: 'Negocios.png',
  escuelaBellasArtes: 'Bellas Artes.png',
  escuelaTransformacion: 'Transformación Empresarial.png',
  escuelaTransversales: 'Transversales.png',
  fabricaDesarrollo: 'fabrica/FOCA_DESARROLLO.png',
  fabricaAnalistas: 'fabrica/FOCA_ANALISTAS.png',
  fabricaMarketing: 'fabrica/FOCA_MARKETING.png',
  fabricaGif: 'fabrica/FOCA_GIF.png',
  homologacionesExternas: 'Homologaciones Externas.png',
  transferenciasInternas: 'Transferencias Internas.png',
};
const LOGO = path.join(FRONTEND, 'public', 'img', 'LogoOrganigramasOp.png');
const LADO = 288;
const LADO_CHICO = 144;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

(async () => {
  if (!fs.existsSync(ICONOS_FE)) throw new Error(`No existe la carpeta de iconos del frontend: ${ICONOS_FE}`);
  fs.mkdirSync(SALIDA, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  await page.route('**/*', (r) => r.abort()); // sin red: solo canvas

  const procesar = (dataUrl, opciones) =>
    page.evaluate(
      async ({ dataUrl, lado, silueta, filtro, medir }) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const escala = Math.min(1, lado / Math.max(img.width, img.height));
        const w = Math.round(img.width * escala);
        const h = Math.round(img.height * escala);
        const lienzo = (ancho, alto) => {
          const c = document.createElement('canvas');
          c.width = ancho;
          c.height = alto;
          return c;
        };
        const c = lienzo(w, h);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        if (filtro) ctx.filter = filtro;
        ctx.drawImage(img, 0, 0, w, h);
        const salida = { ancho: w, alto: h };
        if (silueta) {
          const d = ctx.getImageData(0, 0, w, h);
          for (let i = 0; i < d.data.length; i += 4) {
            d.data[i] = 255;
            d.data[i + 1] = 255;
            d.data[i + 2] = 255;
          }
          ctx.putImageData(d, 0, 0);
        }
        salida.webp = c.toDataURL('image/webp', silueta ? 0.82 : 0.9).split(',')[1];
        if (medir) {
          // Color del icono: píxeles opacos y saturados, mediana de luminosidad (a 300 px).
          const m = lienzo(300, Math.round((300 * img.height) / img.width));
          const mc = m.getContext('2d');
          mc.drawImage(img, 0, 0, m.width, m.height);
          const px = mc.getImageData(0, 0, m.width, m.height).data;
          const lista = [];
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] < 220) continue;
            const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const l = (max + min) / 2;
            const s = max === min ? 0 : (max - min) / (l > 0.5 ? 2 - max - min : max + min);
            if (s < 0.25) continue;
            lista.push([l, px[i], px[i + 1], px[i + 2]]);
          }
          lista.sort((a, b) => a[0] - b[0]);
          const p50 = lista[Math.floor(lista.length / 2)];
          salida.color = p50 ? '#' + p50.slice(1).map((v) => v.toString(16).padStart(2, '0')).join('') : null;
        }
        return salida;
      },
      { dataUrl, ...opciones },
    );

  const manifiesto = { generadoPor: 'scripts/pdf-export/generar-recursos-pdf.cjs', lado: LADO, iconos: {}, logo: {} };
  for (const [clave, rel] of Object.entries(ICONOS)) {
    const origen = path.join(ICONOS_FE, rel);
    const bytes = fs.readFileSync(origen);
    const dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    const color = await procesar(dataUrl, { lado: LADO, silueta: false, medir: true });
    const silueta = await procesar(dataUrl, { lado: LADO, silueta: true });
    const chico = await procesar(dataUrl, { lado: LADO_CHICO, silueta: false });
    fs.writeFileSync(path.join(SALIDA, `${clave}-chico.webp`), Buffer.from(chico.webp, 'base64'));
    fs.writeFileSync(path.join(SALIDA, `${clave}.webp`), Buffer.from(color.webp, 'base64'));
    fs.writeFileSync(path.join(SALIDA, `${clave}-silueta.webp`), Buffer.from(silueta.webp, 'base64'));
    manifiesto.iconos[clave] = {
      archivo: `${clave}.webp`,
      silueta: `${clave}-silueta.webp`,
      chico: `${clave}-chico.webp`,
      origen: `src/features/org-chart/assets/coordination-icons/${rel}`,
      sha256Origen: sha256(bytes),
      ancho: color.ancho,
      alto: color.alto,
      colorMedido: color.color,
    };
    console.log(`${clave.padEnd(24)} ${color.ancho}×${color.alto}  color medido ${color.color}`);
  }

  const logoBytes = fs.readFileSync(LOGO);
  const logoUrl = `data:image/png;base64,${logoBytes.toString('base64')}`;
  const logo = await procesar(logoUrl, { lado: 320, silueta: false });
  // Equivalente al filtro del prototipo (brightness(2.2) saturate(.95)), horneado.
  const logoClaro = await procesar(logoUrl, { lado: 320, silueta: false, filtro: 'brightness(2.2) saturate(0.95)' });
  fs.writeFileSync(path.join(SALIDA, 'logo.webp'), Buffer.from(logo.webp, 'base64'));
  fs.writeFileSync(path.join(SALIDA, 'logo-claro.webp'), Buffer.from(logoClaro.webp, 'base64'));
  manifiesto.logo = {
    archivo: 'logo.webp',
    claro: 'logo-claro.webp',
    origen: 'public/img/LogoOrganigramasOp.png',
    sha256Origen: sha256(logoBytes),
    ancho: logo.ancho,
    alto: logo.alto,
  };
  fs.writeFileSync(path.join(SALIDA, 'iconos.json'), JSON.stringify(manifiesto, null, 2) + '\n');
  await browser.close();
  const total = fs.readdirSync(SALIDA).reduce((s, f) => s + fs.statSync(path.join(SALIDA, f)).size, 0);
  console.log(`\n${Object.keys(ICONOS).length} iconos + logo en ${path.relative(RAIZ, SALIDA)} (${(total / 1024).toFixed(0)} KB)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
