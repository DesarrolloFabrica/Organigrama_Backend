import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { isOrgChartPlantaApplied } from './org-chart-version-read-plan';
import type { OrgNode } from './types/org-node.type';

const LOG_TAG = '[OrgChartSecondInCommand]';

/** Postgres: columna inexistente (base sin el parche de Orbit). */
const PG_UNDEFINED_COLUMN = '42703';

const PERSON_ID_RE = /^\d+$/;

/** Límites defensivos: el dato lo escribe Orbit, no este servicio. */
const MAX_SCOPES_PER_PERSON = 10;
const MAX_SCOPE_LENGTH = 120;

/**
 * Personas con alcance de segundo al mando. Es el mismo dato que Orbit
 * administra en Planta Activa (`core.person.second_in_command_scopes`):
 * ambos servicios comparten la base, así que se lee directo, igual que el
 * resto de la integración con Planta (overlay de jerarquía y hoja de vida).
 */
const SECOND_IN_COMMAND_SQL = `
  SELECT p.id::text AS person_id,
         p.second_in_command_scopes AS scopes
    FROM core.person p
   WHERE p.id = ANY($1::bigint[])
     AND cardinality(p.second_in_command_scopes) > 0`;

type SecondInCommandRow = {
  person_id: string;
  scopes: unknown;
};

/**
 * Limpia los alcances que llegan de Orbit: solo textos no vacíos, sin
 * duplicados (sin distinguir mayúsculas) y acotados en cantidad y largo.
 */
export function normalizeSecondInCommandScopes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const scopes: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const scope = value.trim().replace(/\s+/g, ' ');
    if (!scope || scope.length > MAX_SCOPE_LENGTH) continue;
    const key = scope.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push(scope);
    if (scopes.length >= MAX_SCOPES_PER_PERSON) break;
  }
  return scopes;
}

/**
 * Segundo al mando de cada responsable, según Planta Activa de Orbit.
 *
 * Organigrama NO escribe: el dato se asigna en Orbit. Se adjunta a los nodos
 * después de la redacción por visibilidad (como las novedades), porque es
 * información organizacional, igual que el cargo.
 *
 * Solo aplica cuando el mapa leído es el vigente compuesto con Planta: una
 * versión histórica o un borrador se leen sin Orbit, y mostrar sobre ellos el
 * segundo al mando de hoy sería anacrónico.
 *
 * Si la base no tiene la columna (QA sin el parche de Orbit) o la consulta
 * falla, los nodos salen sin segundo al mando: nunca se rompe el árbol.
 */
@Injectable()
export class OrgChartSecondInCommandService {
  private readonly log = new Logger(OrgChartSecondInCommandService.name);

  /** Pasa a false si la base no tiene la columna (se detecta una vez). */
  private columnAvailable = true;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async attachToTree(node: OrgNode): Promise<OrgNode> {
    const [attached] = await this.attachToNodes([node]);
    return attached;
  }

  /** Adjunta los alcances a cada nodo (y descendientes) sin mutar el original. */
  async attachToNodes(nodes: OrgNode[]): Promise<OrgNode[]> {
    if (nodes.length === 0) return nodes;

    let scopesByPerson = new Map<string, string[]>();
    if (isOrgChartPlantaApplied()) {
      const ids = new Set<string>();
      for (const node of nodes) collectPersonIds(node, ids);
      scopesByPerson = await this.getScopesByPersonIds([...ids]);
    }

    return nodes.map((node) => mapTreeWithScopes(node, scopesByPerson));
  }

  async getScopesByPersonIds(
    personIds: string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const ids = [...new Set(personIds.map((id) => String(id).trim()))].filter(
      (id) => PERSON_ID_RE.test(id),
    );
    if (ids.length === 0 || !this.columnAvailable) return result;

    try {
      const rows = await this.dataSource.query<SecondInCommandRow[]>(
        SECOND_IN_COMMAND_SQL,
        [ids],
      );
      for (const row of rows) {
        const scopes = normalizeSecondInCommandScopes(row.scopes);
        if (scopes.length > 0) result.set(String(row.person_id), scopes);
      }
    } catch (error) {
      if ((error as { code?: string } | null)?.code === PG_UNDEFINED_COLUMN) {
        this.columnAvailable = false;
        this.log.warn(
          `${LOG_TAG} core.person.second_in_command_scopes no existe en esta base; se omite el segundo al mando`,
        );
      } else {
        this.log.error(
          `${LOG_TAG} getScopesByPersonIds failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return result;
  }
}

function collectPersonIds(node: OrgNode, ids: Set<string>): void {
  if (node.id) ids.add(String(node.id));
  for (const child of node.children ?? []) collectPersonIds(child, ids);
}

function mapTreeWithScopes(
  node: OrgNode,
  scopesByPerson: Map<string, string[]>,
): OrgNode {
  return {
    ...node,
    // Las vacantes no tienen segundo al mando aunque el placeholder lo traiga.
    second_in_command_scopes:
      node.nodeKind === 'vacancy'
        ? []
        : [...(scopesByPerson.get(String(node.id)) ?? [])],
    children: (node.children ?? []).map((child) =>
      mapTreeWithScopes(child, scopesByPerson),
    ),
  };
}
