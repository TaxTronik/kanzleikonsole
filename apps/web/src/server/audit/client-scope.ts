// =============================================================================
// Fachkatalog: ACCESS-CLIENT-MODE-001
// Mandantenbezug eines Audit-Ereignisses.
//
// `audit_log` nennt nur Akteur und Ressource; RLS trennt nach Kanzlei. Ansichten
// außerhalb der Leitung (Dashboard) dürfen deshalb nur Ereignisse zeigen, deren
// Mandant die Person öffnen darf. Der Bezug kommt aus drei Quellen: dem Kontakt
// als Akteur, der Ressource und `clientId` im protokollierten Stand. Lässt sich zu
// einer mandantenbezogenen Ressource kein Mandant feststellen (Zeile gelöscht oder
// für die Person per RLS gesperrt), entfällt das Ereignis.
//
// Eine neue Ressourcenart gehört in genau eine der Listen unten; der Guard
// `audit-client-scope-coverage.test.ts` meldet fehlende. Unbekannte Arten bleiben verborgen.
// =============================================================================

import { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { clientsAmong, type ClientAccessWhere } from '@/server/auth/client-access-filter';
import { isUuid } from '@/lib/uuid';

/** Ressourcenarten, die wie ihre Tabelle heißen und dort `client_id` führen. */
const MIT_CLIENT_ID = [
  'appointment',
  'appointment_request',
  'bwa_period',
  'bwa_plan',
  'client_assistance_case',
  'client_consent',
  'client_contact',
  'client_handover',
  'client_interaction',
  'client_master_change_request',
  'client_reminder',
  'document',
  'document_folder',
  'elster_kontoabfrage',
  'elster_uebermittlung',
  'fibu_document_reference',
  'form_submission',
  'gwg_check',
  'gwg_onboarding_invite',
  'gwg_person_anchor',
  'inbound_attachment',
  'invoice',
  'mail_outbox',
  'payroll_intake',
  'pending_binder',
  'phone_note',
  'portal_inbox_attachment',
  'portal_inbox_message',
  'portal_inbox_thread',
  'portal_inbox_upload_batch',
  'power_of_attorney',
  'request',
  'risk_analysis',
  'screening_run',
  'stbvv_quote',
  'tax_deadline',
  'tax_filing',
  'tax_notice',
  'tax_schedule_config',
  'tcms_document_reference',
  'time_entry',
  'workflow_instance',
] as const;

/** Ressourcenarten, deren Mandant über eine andere Tabelle feststeht: Zeilen (id, client_id). */
const UEBER_BEZUG: Record<string, Prisma.Sql> = {
  client: Prisma.sql`SELECT id, id AS client_id FROM client`,
  client_reminder_note: Prisma.sql`SELECT n.id, r.client_id FROM client_reminder_note n
    JOIN client_reminder r ON r.id = n.reminder_id`,
  document_version: Prisma.sql`SELECT v.id, d.client_id FROM document_version v
    JOIN document d ON d.id = v.document_id`,
  gwg_beneficial_owner: Prisma.sql`SELECT o.id, c.client_id FROM gwg_beneficial_owner o
    JOIN gwg_check c ON c.id = o.gwg_check_id`,
  gwg_id_document: Prisma.sql`SELECT i.id, c.client_id FROM gwg_id_document i
    JOIN gwg_check c ON c.id = i.gwg_check_id`,
  gwg_id_document_set: Prisma.sql`SELECT i.document_set_id AS id, c.client_id FROM gwg_id_document i
    JOIN gwg_check c ON c.id = i.gwg_check_id`,
  gwg_person: Prisma.sql`SELECT p.id, c.client_id FROM (
      SELECT id, gwg_check_id FROM gwg_beneficial_owner
      UNION ALL SELECT id, gwg_check_id FROM gwg_representative
    ) p JOIN gwg_check c ON c.id = p.gwg_check_id`,
  payroll_attachment: Prisma.sql`SELECT a.id, i.client_id FROM payroll_attachment a
    JOIN payroll_intake i ON i.id = a.intake_id`,
  request_internal_comment: Prisma.sql`SELECT k.id, r.client_id FROM request_internal_comment k
    JOIN request r ON r.id = k.request_id`,
  request_response: Prisma.sql`SELECT a.id, r.client_id FROM request_response a
    JOIN request r ON r.id = a.request_id`,
  risk_marking: Prisma.sql`SELECT m.id, a.client_id FROM risk_marking m
    JOIN risk_analysis a ON a.id = m.analysis_id`,
  risk_research_request: Prisma.sql`SELECT q.id, a.client_id FROM risk_research_request q
    JOIN risk_analysis a ON a.id = q.analysis_id`,
  // Auftrag, Markierung oder Ablage; ein Ergebnis ohne sichtbaren Bezug bleibt verborgen.
  risk_research_result: Prisma.sql`SELECT e.id, a.client_id FROM risk_research_result e
      JOIN risk_research_request q ON q.id = e.research_request_id
      JOIN risk_analysis a ON a.id = q.analysis_id
    UNION ALL SELECT e.id, a.client_id FROM risk_research_result e
      JOIN risk_marking m ON m.id = e.marking_id JOIN risk_analysis a ON a.id = m.analysis_id
    UNION ALL SELECT e.id, d.client_id FROM risk_research_result e
      JOIN document d ON d.id = e.shelf_document_id`,
  workflow_item: Prisma.sql`SELECT s.id, w.client_id FROM workflow_item s
    JOIN workflow_instance w ON w.id = s.instance_id`,
};

/** Alle Arten mit feststellbarem Mandanten (Nachweis gegen das Schema). */
export const MANDANTENBEZOGENE_ARTEN: readonly string[] = [
  ...MIT_CLIENT_ID,
  ...Object.keys(UEBER_BEZUG),
];

/** Kanzleiweite Ressourcen ohne Mandantenbezug: für alle Mitarbeitenden sichtbar. */
const OHNE_MANDANT: ReadonlySet<string> = new Set([
  'absence',
  'audit_archive',
  'audit_log',
  'backup',
  'backup_drill',
  'backup_record',
  'client_custom_field_def',
  'deadline_daily_review',
  'document_type',
  'elster_privacy_acknowledgement',
  'email_template',
  'form_template',
  'gwg_control_list',
  'inbound_mailbox',
  'invoice_category',
  'kb_article',
  'kb_attachment',
  'kb_category',
  'n8n_connection',
  'n8n_webhook_endpoint',
  'quantenlos',
  'request_template',
  'risk_catalog',
  'risk_prompt_template',
  'rss_feed',
  'sanctions_snapshot',
  'service_provider',
  'sick_leave',
  'signal_embedding',
  'staff_skill',
  'staff_step_up_grant',
  'staff_user',
  'staff_webauthn_credential',
  'state_machine',
  'tax_news_item',
  'tenant',
  'tenant_setting',
  'vacation_request',
  'workflow_step',
  'workflow_template',
  'year_end_campaign',
]);

/**
 * Betroffenenanfragen nennen eine Person, n8n-Zustellungen eine Nachricht, aber
 * keinen Mandanten. Sichtbar nur, wenn das Ereignis selbst einen zugänglichen
 * Mandanten nennt.
 */
const NICHT_FESTSTELLBAR: ReadonlySet<string> = new Set([
  'dsgvo_request',
  'n8n_delivery',
  'n8n_outbox',
]);

/**
 * Alle Ressourcenarten für die Auswahl der Protokollseite. Nicht aus den Einträgen gelesen: Deren Art
 * wählt ein übernommenes Portal frei, und löschen lässt sich keiner (docs/adr/0027).
 */
export const RESSOURCENARTEN: readonly string[] = [
  ...MANDANTENBEZOGENE_ARTEN,
  ...OHNE_MANDANT,
  ...NICHT_FESTSTELLBAR,
].sort();

/** Zuordnung einer Ressourcenart; `null` = in keiner Liste (Guard-Test). */
export function auditClientScopeKind(
  resourceType: string,
): 'mandant' | 'ohne' | 'nicht_feststellbar' | null {
  if (mandantenQuelle(resourceType)) return 'mandant';
  if (OHNE_MANDANT.has(resourceType)) return 'ohne';
  return NICHT_FESTSTELLBAR.has(resourceType) ? 'nicht_feststellbar' : null;
}

function mandantenQuelle(resourceType: string): Prisma.Sql | undefined {
  if ((MIT_CLIENT_ID as readonly string[]).includes(resourceType)) {
    // Bezeichner aus der festen Liste oben, nie aus dem Ereignis.
    return Prisma.sql`SELECT id, client_id FROM ${Prisma.raw(resourceType)}`;
  }
  return Object.hasOwn(UEBER_BEZUG, resourceType) ? UEBER_BEZUG[resourceType] : undefined;
}

export interface AuditScopeRow {
  id: bigint;
  actorType: string;
  actorId: string | null;
  resourceType: string;
  resourceId: string | null;
}

/** Mandant je Ressource: Schlüssel `art:id`, Wert `null` = vorhanden, aber ohne Mandant. */
async function mandantenDerRessourcen(
  tx: TxClient,
  rows: readonly AuditScopeRow[],
): Promise<Map<string, Array<string | null>>> {
  const idsJeArt = new Map<string, Set<string>>();
  const merken = (art: string, id: string | null) => {
    if (!id || !isUuid(id) || !mandantenQuelle(art)) return;
    idsJeArt.set(art, (idsJeArt.get(art) ?? new Set()).add(id.toLowerCase()));
  };
  for (const row of rows) {
    merken(row.resourceType, row.resourceId);
    if (row.actorType === 'CLIENT_CONTACT') merken('client_contact', row.actorId);
  }
  const result = new Map<string, Array<string | null>>();
  if (idsJeArt.size === 0) return result;
  const teile = [...idsJeArt].map(
    ([
      art,
      ids,
    ]) => Prisma.sql`SELECT ${art}::text AS art, q.id::text AS id, q.client_id::text AS client_id
      FROM (${mandantenQuelle(art)!}) q WHERE q.id = ANY(${[...ids]}::uuid[])`,
  );
  const treffer = await tx.$queryRaw<Array<{ art: string; id: string; client_id: string | null }>>(
    Prisma.join(teile, ' UNION ALL '),
  );
  for (const { art, id, client_id } of treffer) {
    const key = `${art}:${id}`;
    result.set(key, [...(result.get(key) ?? []), client_id]);
  }
  return result;
}

/** `clientId` aus dem protokollierten Stand; bleibt auch nach dem Löschen der Ressource. */
async function mandantenImEreignis(
  tx: TxClient,
  rows: readonly AuditScopeRow[],
): Promise<Map<bigint, string[]>> {
  const treffer = await tx.$queryRaw<
    Array<{ id: bigint; vorher: string | null; nachher: string | null }>
  >`
    SELECT id, before->>'clientId' AS vorher, after->>'clientId' AS nachher
      FROM audit_log WHERE id = ANY(${rows.map((row) => row.id)}::bigint[])
  `;
  return new Map(
    treffer.map((row) => [
      row.id,
      [row.vorher, row.nachher].flatMap((id) => (id && isUuid(id) ? [id.toLowerCase()] : [])),
    ]),
  );
}

/**
 * IDs der Ereignisse, die eine Person mit der Sichtbarkeitsregel `access`
 * (`accessibleClientsWhereFor`) sehen darf. Jeder genannte Mandant muss
 * zugänglich sein.
 */
export async function visibleAuditIdsTx(
  tx: TxClient,
  rows: readonly AuditScopeRow[],
  access: ClientAccessWhere,
): Promise<Set<bigint>> {
  if (rows.length === 0) return new Set();
  const ressourcen = await mandantenDerRessourcen(tx, rows);
  const ereignisse = await mandantenImEreignis(tx, rows);

  const bezuege = new Map<bigint, string[]>();
  for (const row of rows) {
    const genannt = ereignisse.get(row.id) ?? [];
    const ressource = ressourcen.get(`${row.resourceType}:${row.resourceId?.toLowerCase()}`);
    const kontakt =
      row.actorType === 'CLIENT_CONTACT'
        ? ressourcen.get(`client_contact:${row.actorId?.toLowerCase()}`)
        : [];
    const bekannt =
      ressource !== undefined || genannt.length > 0 || OHNE_MANDANT.has(row.resourceType);
    if (!bekannt || !kontakt) continue;
    bezuege.set(
      row.id,
      [...genannt, ...(ressource ?? []), ...kontakt].filter((id): id is string => id !== null),
    );
  }

  const clientIds = [...new Set([...bezuege.values()].flat())];
  const zugaenglich = new Set(
    clientIds.length === 0
      ? []
      : (
          await tx.client.findMany({
            where: clientsAmong(clientIds, access),
            select: { id: true },
          })
        ).map((client) => client.id),
  );
  return new Set(
    [...bezuege].flatMap(([id, ids]) => (ids.every((c) => zugaenglich.has(c)) ? [id] : [])),
  );
}

const RECENT_SELECT = {
  id: true,
  occurredAt: true,
  action: true,
  actorType: true,
  actorId: true,
  resourceType: true,
  resourceId: true,
} satisfies Prisma.AuditLogSelect;

export type RecentAuditRow = Prisma.AuditLogGetPayload<{ select: typeof RECENT_SELECT }>;

/**
 * Leseabschnitte für Personen mit eingeschränkter Sicht. Wer nur wenige Mandanten
 * sieht, bekommt so auch ältere eigene Ereignisse, ohne dass jeder Aufruf den
 * ganzen Bestand liest.
 */
const LESE_ABSCHNITTE = [100, 300, 600];

/** Die jüngsten Audit-Ereignisse, die eine Person sehen darf, höchstens `take`. */
export async function recentVisibleAuditTx(
  tx: TxClient,
  access: ClientAccessWhere | undefined,
  take: number,
): Promise<RecentAuditRow[]> {
  const seite = (limit: number, vor?: bigint) =>
    tx.auditLog.findMany({
      where: vor === undefined ? {} : { id: { lt: vor } },
      orderBy: { id: 'desc' },
      take: limit,
      select: RECENT_SELECT,
    });
  if (!access || Object.keys(access).length === 0) return seite(take);

  const sichtbar: RecentAuditRow[] = [];
  let vor: bigint | undefined;
  for (const limit of LESE_ABSCHNITTE) {
    const rows = await seite(limit, vor);
    const erlaubt = await visibleAuditIdsTx(tx, rows, access);
    sichtbar.push(...rows.filter((row) => erlaubt.has(row.id)));
    if (sichtbar.length >= take || rows.length < limit) break;
    vor = rows.at(-1)!.id;
  }
  return sichtbar.slice(0, take);
}
