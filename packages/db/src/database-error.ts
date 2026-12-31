// =============================================================================
// Einordnung von Postgres-/Prisma-Fehlern (Review-Befund F-03) für Web und Worker.
//
// Prisma 7 mit @prisma/adapter-pg liefert Postgres-Fehler als
// PrismaClientKnownRequestError: Unique/FK als P2002/P2003, Trigger-Ausnahmen
// (RAISE EXCEPTION) als P2039 bzw. bei Raw-Queries jeden Fehler als P2010. Der
// SQLSTATE und die Trigger-Meldung stehen in `meta.driverAdapterError.cause`
// (`originalCode`/`originalMessage`). Eingeordnet wird über Prisma-Code und
// SQLSTATE; Trigger-Ablehnungen zusätzlich über den stabilen Meldungsmarker der
// Migration — nie über den Prisma-Meldungstext (der enthält Quellpfade).
// =============================================================================

import { Prisma } from './prisma-client';

export type DatabaseErrorKind =
  /** P2025: Datensatz für update/delete nicht gefunden (oder Cross-Tenant). */
  | 'NOT_FOUND'
  /** P2002 bzw. SQLSTATE 23505. */
  | 'UNIQUE_VIOLATION'
  /** P2003 bzw. SQLSTATE 23503. */
  | 'FOREIGN_KEY_VIOLATION'
  /** Ein anderer Vorgang schrieb nach dem eigenen Snapshot; siehe isSnapshotConflict. */
  | 'SNAPSHOT_CONFLICT'
  /** GwG-Schranke: Dokument/Anforderung/Rechnung für nicht aktiven Mandanten. */
  | 'GWG_CLIENT_INACTIVE'
  /**
   * TCMS-NACHWEIS-001: Dokument im Tax-CMS verknüpft (Löschen, Umklassifizieren,
   * neue Version, GwG-Vernichtung gesperrt).
   */
  | 'TCMS_EVIDENCE_LOCKED'
  /**
   * FIBU-NACHWEIS-001: Dokument in fibu verknüpft (Beleg oder abgeholte Datei;
   * Löschen, Umklassifizieren, Mandantenwechsel, neue Version gesperrt).
   */
  | 'FIBU_DOCUMENT_LOCKED'
  /** ACCESS-TENANT-RLS-001: Zeile aus dem Portal über der Größengrenze. */
  | 'ROW_TOO_LARGE'
  | 'OTHER';

/** Eindeutiger Index der Audit-Kette (Migration 20261201120000). */
export const AUDIT_CHAIN_LINEAR_INDEX = 'audit_log_tenant_id_prev_hash_key';

export interface DatabaseErrorInfo {
  kind: DatabaseErrorKind;
  prismaCode: string;
  sqlState: string | null;
  modelName: string | null;
  /** Felder oder Index der verletzten Bedingung, soweit Prisma sie liefert. */
  constraint: string | string[] | null;
}

/**
 * Bekannte Trigger-Ablehnungen: SQLSTATE plus Marker aus der Trigger-Meldung.
 * Der Marker ist der stabile Vertrag der Migrationen (init, iter2, iter5,
 * iter88: `app.enforce_client_active_for_{document,request,invoice}`;
 * TCMS-NACHWEIS-001: `app.guard_tcms_referenced_document*` und der Claim
 * `app.assert_gwg_document_destruction_due`, restrict_violation;
 * FIBU-NACHWEIS-001: `app.guard_fibu_referenced_document*`, restrict_violation;
 * ACCESS-TENANT-RLS-001: `app.guard_portalzeile_groesse`, program_limit_exceeded).
 */
const KNOWN_TRIGGER_REJECTIONS: ReadonlyArray<{
  kind: DatabaseErrorKind;
  sqlStates: readonly string[];
  marker: RegExp;
}> = [
  { kind: 'GWG_CLIENT_INACTIVE', sqlStates: ['23514'], marker: /\(GwG-Schranke\)/ },
  {
    kind: 'TCMS_EVIDENCE_LOCKED',
    sqlStates: ['23001'],
    marker: /als Nachweis im Tax-CMS verknüpft/,
  },
  { kind: 'FIBU_DOCUMENT_LOCKED', sqlStates: ['23001'], marker: /: in fibu verknüpft, / },
  { kind: 'ROW_TOO_LARGE', sqlStates: ['54000'], marker: /Die Angaben sind zu umfangreich/ },
];

function stringOrStringList(value: unknown): string | string[] | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value;
  return undefined;
}

function objectField(source: unknown, key: string): Record<string, unknown> | undefined {
  if (source === null || typeof source !== 'object') return undefined;
  const value = (source as Record<string, unknown>)[key];
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringField(source: Record<string, unknown> | undefined, key: string): string | null {
  const value = source?.[key];
  return typeof value === 'string' ? value : null;
}

function mentionsAuditChainIndex(value: unknown): boolean {
  if (typeof value === 'string') return value.includes(AUDIT_CHAIN_LINEAR_INDEX);
  if (Array.isArray(value)) {
    return (
      value.some(mentionsAuditChainIndex) ||
      (value.length === 2 && value.includes('tenant_id') && value.includes('prev_hash'))
    );
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some(mentionsAuditChainIndex);
  }
  return false;
}

function classify(
  prismaCode: string,
  sqlState: string | null,
  databaseMessage: string | null,
  meta: unknown,
): DatabaseErrorKind {
  if (prismaCode === 'P2025') return 'NOT_FOUND';
  if (prismaCode === 'P2034' || sqlState === '40001') return 'SNAPSHOT_CONFLICT';
  if (prismaCode === 'P2002' || sqlState === '23505') {
    // Den Platz in der Audit-Kette vergibt kein Vorgang: Hier war nur ein anderer schneller.
    return mentionsAuditChainIndex(meta) ? 'SNAPSHOT_CONFLICT' : 'UNIQUE_VIOLATION';
  }
  if (prismaCode === 'P2003' || sqlState === '23503') return 'FOREIGN_KEY_VIOLATION';
  if (sqlState !== null && databaseMessage !== null) {
    const known = KNOWN_TRIGGER_REJECTIONS.find(
      (rejection) =>
        rejection.sqlStates.includes(sqlState) && rejection.marker.test(databaseMessage),
    );
    if (known) return known.kind;
  }
  return 'OTHER';
}

/**
 * Mit Zeilenrechten (RLS) unterdrückt Postgres die Angabe der Felder; der
 * Indexname steht weiterhin in der Meldung des Eindeutigkeitskonflikts.
 */
function uniqueIndexFromMessage(sqlState: string | null, message: string | null) {
  return sqlState === '23505' ? /constraint "([^"]+)"/.exec(message ?? '')?.[1] : undefined;
}

/** Prisma-/Postgres-Fehler einordnen; `null` für alles andere. */
export function databaseErrorInfo(error: unknown): DatabaseErrorInfo | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const cause = objectField(objectField(error.meta, 'driverAdapterError'), 'cause');
  const sqlState = stringField(cause, 'originalCode');
  const message = stringField(cause, 'originalMessage');
  const constraint = objectField(cause, 'constraint');
  const modelName = error.meta?.['modelName'];
  return {
    kind: classify(error.code, sqlState, message, error.meta),
    prismaCode: error.code,
    sqlState,
    modelName: typeof modelName === 'string' ? modelName : null,
    constraint:
      stringOrStringList(constraint?.['fields']) ??
      stringOrStringList(constraint?.['index']) ??
      stringOrStringList(error.meta?.['target']) ??
      uniqueIndexFromMessage(sqlState, message) ??
      null,
  };
}

export function isDatabaseError(error: unknown, kind: DatabaseErrorKind): boolean {
  return databaseErrorInfo(error)?.kind === kind;
}

/**
 * AUDIT-HASH-CHAIN-001: Konflikt einer Transaktion mit festem Snapshot, den eine
 * Wiederholung mit frischem Snapshot auflöst. Das ist ein Serialisierungsfehler
 * (P2034 bzw. SQLSTATE 40001) oder die Verletzung des eindeutigen Kettenindex:
 * Ein zweiter Schreiber hat nach dem Snapshot ein Audit-Ereignis committet.
 * Andere Eindeutigkeitskonflikte zählen nicht dazu.
 */
export function isSnapshotConflict(error: unknown): boolean {
  return isDatabaseError(error, 'SNAPSHOT_CONFLICT');
}

/**
 * Eindeutigkeitskonflikt aus Prisma-Query (P2002) oder Raw-SQL (SQLSTATE 23505), ohne den
 * der Audit-Kette (isSnapshotConflict): Er sagt nichts über einen vorhandenen Eintrag.
 */
export function isUniqueViolation(error: unknown): boolean {
  return isDatabaseError(error, 'UNIQUE_VIOLATION');
}
