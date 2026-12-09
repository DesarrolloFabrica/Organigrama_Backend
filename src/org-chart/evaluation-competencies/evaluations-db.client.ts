import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, type QueryResultRow } from 'pg';

/**
 * Conexión de SOLO LECTURA a la base de Evaluaciones 360 (otro proyecto de GCP).
 *
 * - Sin `EVAL_DB_HOST` la función queda apagada (`isConfigured() === false`).
 * - Cada sesión abre con `default_transaction_read_only=on` (lo aplica el servidor
 *   al conectar) y con `statement_timeout`; el pool es de 2 conexiones como máximo.
 * - La contraseña llega por variable de entorno; en Cloud Run, desde Secret Manager.
 */
@Injectable()
export class EvaluationsDbClient implements OnModuleDestroy {
  private readonly log = new Logger(EvaluationsDbClient.name);
  private readonly pool: Pool | null;

  constructor(private readonly config: ConfigService) {
    const host = this.config.get<string>('EVAL_DB_HOST')?.trim();
    if (!host) {
      this.pool = null;
      return;
    }
    const ssl =
      (this.config.get<string>('EVAL_DB_SSL') ?? 'true') === 'true'
        ? { rejectUnauthorized: false }
        : undefined;
    this.pool = new Pool({
      host,
      port: Number(this.config.get<string>('EVAL_DB_PORT') ?? 5432),
      database: this.config.get<string>('EVAL_DB_NAME') ?? 'evaluaciones-360',
      user: this.config.get<string>('EVAL_DB_USER'),
      password: String(this.config.get<string>('EVAL_DB_PASSWORD') ?? ''),
      ssl,
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'organigrama-competencias',
      options: '-c default_transaction_read_only=on -c statement_timeout=10000',
    });
    this.pool.on('error', (error) =>
      this.log.warn(`Conexión inactiva con error: ${error.message}`),
    );
  }

  isConfigured(): boolean {
    return this.pool !== null;
  }

  async query<T extends QueryResultRow>(
    sql: string,
    params: unknown[],
  ): Promise<T[]> {
    if (!this.pool) throw new Error('EVAL_DB_NOT_CONFIGURED');
    const result = await this.pool.query<T>(sql, params);
    return result.rows;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end().catch(() => undefined);
  }
}
