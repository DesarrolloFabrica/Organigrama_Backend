/**
 * Registro estructurado (una línea JSON por evento, legible por Cloud Logging).
 *
 * Regla: NUNCA nombres, cargos, fotografías, textos del documento, tokens ni
 * el PDF. Solo identificador de solicitud, códigos, tamaños y tiempos.
 */
type Nivel = 'INFO' | 'WARNING' | 'ERROR';
type Campos = Record<string, string | number | boolean | null | undefined>;

function escribir(nivel: Nivel, evento: string, campos: Campos = {}): void {
  const linea = JSON.stringify({ severity: nivel, evento, servicio: 'renderizador-pdf', ...campos, ts: new Date().toISOString() });
  (nivel === 'ERROR' ? process.stderr : process.stdout).write(`${linea}\n`);
}

export const registro = {
  info: (evento: string, campos?: Campos) => escribir('INFO', evento, campos),
  aviso: (evento: string, campos?: Campos) => escribir('WARNING', evento, campos),
  error: (evento: string, campos?: Campos) => escribir('ERROR', evento, campos),
};
