// =============================================================================
// Rechte, die ein Kontakt im Portal in der Datenbank braucht, und eine Probe damit.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Probe legt zu jeder Tabelle RESTRICTIVE-Policies an, die einem Kontakt nur diese
// Rechte lassen. Eine Suite, die darunter grün bleibt, belegt: Der Portalweg braucht
// nichts darüber hinaus. Für Kanzlei und Systemprozess ändert sich nichts.
//
// Aufruf in einer Suite: `beforeAll(portalprobeAn)`, `afterAll(portalprobeAus)`. Die
// Policies stehen in der Datenbank des Testprozesses, die nacheinander mehrere Suiten
// nutzen; bleiben sie liegen, scheitern fremde Tests.
// =============================================================================

import { mitAdminVerbindung } from './admin-verbindung';

/**
 * r lesen, a anlegen, w ändern, d löschen, je mit der Bedingung an die Zeile.
 * `sperre` erlaubt FOR UPDATE und FOR SHARE, aber keine Änderung.
 */
export type Portalrecht = Partial<Record<'r' | 'a' | 'w' | 'd' | 'sperre', string>>;

const ICH = 'app.current_actor_id()';
const MANDANT = '(SELECT app.portalprobe_mandant())';
const EIGENER = `client_id = ${MANDANT}`;
const ueber = (tabelle: string, bedingung: string) =>
  `EXISTS (SELECT 1 FROM public.${tabelle} oben WHERE ${bedingung})`;

/** Eigene Uploads im Formular und Ausgaben des Assistenten, die der Kontakt anlegt. */
const EIGENES_DOKUMENT = `${EIGENER} AND (form_submission_id IS NOT NULL OR origin::text = 'PORTAL_ASSISTANCE')`;
const PORTALPLAN = `${EIGENER} AND created_by_type = 'CLIENT_CONTACT'`;
const PLANZEILE = (bedingung: string) =>
  ueber(
    'bwa_plan',
    `oben.id = bwa_plan_line.plan_id AND ${bedingung.replaceAll('client_id', 'oben.client_id')}`,
  );

/** Tabellen, die hier fehlen, sind für Kontakte ganz zu. */
export const PORTALRECHTE: Record<string, Portalrecht> = {
  client: { r: `id = ${MANDANT}` },
  client_contact: { r: EIGENER, w: `id = ${ICH}` },
  client_consent: { r: EIGENER, a: EIGENER },
  client_handover: { r: EIGENER },
  client_master_change_request: { r: EIGENER, a: EIGENER },
  client_tax_registration: { r: EIGENER },
  tenant: { r: 'id = app.current_tenant_id()' },
  audit_log: {
    r: `actor_id = ${ICH} AND actor_type = 'CLIENT_CONTACT'`,
    a: `actor_id = ${ICH} AND actor_type = 'CLIENT_CONTACT'`,
  },

  document: {
    r: `${EIGENER} AND NOT requires_payroll_access AND (shared_with_client_at IS NOT NULL
        OR form_submission_id IS NOT NULL OR origin::text = 'PORTAL_ASSISTANCE')`,
    a: EIGENER,
    w: EIGENES_DOKUMENT,
    d: `${EIGENER} AND form_submission_id IS NOT NULL`,
  },
  document_version: {
    r: ueber('document', 'oben.id = document_version.document_id'),
    a: ueber('document', 'oben.id = document_version.document_id'),
    w: `created_by_id = ${ICH}`,
  },
  fibu_document_reference: { r: EIGENER, a: EIGENER },
  tcms_document_reference: { r: EIGENER, a: EIGENER, w: EIGENER },
  tcms_portal_report: { r: EIGENER, a: EIGENER, w: EIGENER, d: EIGENER },

  appointment: { r: EIGENER },
  appointment_request: { r: EIGENER, a: EIGENER, w: EIGENER },
  request: { r: EIGENER, w: EIGENER },
  request_response: {
    r: ueber('request', 'oben.id = request_response.request_id'),
    a: ueber('request', 'oben.id = request_response.request_id'),
  },
  form_submission: { r: EIGENER, w: EIGENER },
  form_submission_revision: {
    r: ueber('form_submission', 'oben.id = form_submission_revision.submission_id'),
  },
  form_submission_revision_file: {
    r: ueber('form_submission_revision', 'oben.id = form_submission_revision_file.revision_id'),
  },
  invoice: { r: `${EIGENER} AND status <> 'DRAFT'` },
  tax_filing: { r: `${EIGENER} AND shared_with_client` },
  tax_notice: { r: EIGENER },
  bwa_period: { r: EIGENER },
  bwa_position: { r: ueber('bwa_period', 'oben.id = bwa_position.period_id') },
  bwa_plan: { r: EIGENER, a: PORTALPLAN, w: PORTALPLAN, d: PORTALPLAN },
  bwa_plan_line: {
    r: PLANZEILE(EIGENER),
    a: PLANZEILE(PORTALPLAN),
    d: PLANZEILE(PORTALPLAN),
  },
  // Unterschrift über den Signaturlink, auch bei beendetem Portalzugang.
  power_of_attorney: { r: `signer_contact_id = ${ICH}`, w: `signer_contact_id = ${ICH}` },
};

/** Tabellen, deren Policies den Kontakt schon selbst prüfen; die Probe lässt sie unberührt. */
export const PORTALPOLICY_VORHANDEN = [
  'client_assistance_case',
  'client_assistance_output',
  'client_assistance_revision',
  'client_interaction',
  'payroll_attachment',
  'payroll_employee_invite',
  'payroll_employer_grant',
  'payroll_intake',
  'portal_inbox_attachment',
  'portal_inbox_message',
  'portal_inbox_read',
  'portal_inbox_thread',
  'portal_inbox_upload_batch',
] as const;

const BEFEHL = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE' } as const;

function policies(tabelle: string): string[] {
  const recht = PORTALRECHTE[tabelle] ?? {};
  return (Object.keys(BEFEHL) as Array<keyof typeof BEFEHL>).map((art) => {
    const nur = (bedingung: string | undefined) =>
      `(app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' OR (${bedingung ?? 'false'}))`;
    const using = nur(recht[art] ?? (art === 'w' ? recht.sperre : undefined));
    const pruefung = { r: '', d: '', a: ` WITH CHECK ${using}`, w: ` WITH CHECK ${nur(recht.w)}` }[
      art
    ];
    return `CREATE POLICY portalprobe_${art} ON public."${tabelle}" AS RESTRICTIVE
      FOR ${BEFEHL[art]} TO taxtronik_app${art === 'a' ? '' : ` USING ${using}`}${pruefung}`;
  });
}

/** Mandant des Kontakts, solange Zugang und Mandat bestehen (wie die Sitzungsprüfung). */
const MANDANT_SQL = `
  CREATE FUNCTION app.portalprobe_mandant() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
  AS $f$
    SELECT c.client_id
      FROM public.client_contact c JOIN public.client m ON m.id = c.client_id
     WHERE c.id = app.current_actor_id() AND c.tenant_id = app.current_tenant_id()
       AND app.current_actor_type() = 'CLIENT_CONTACT' AND c.active
       AND m.allow_active AND m.anonymized_at IS NULL AND m.mandate_ended_at IS NULL
  $f$`;

const TABELLEN_SQL = `
  SELECT relname AS name FROM pg_class
   WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND relrowsecurity
   ORDER BY relname`;

/** Lässt jedem Kontakt nur noch die Rechte aus PORTALRECHTE. */
export async function portalprobeAn(): Promise<void> {
  await mitAdminVerbindung((admin) =>
    admin.$transaction(
      async (tx) => {
        const tabellen = (await tx.$queryRawUnsafe<Array<{ name: string }>>(TABELLEN_SQL)).map(
          (t) => t.name,
        );
        const unbekannt = Object.keys(PORTALRECHTE).filter((t) => !tabellen.includes(t));
        if (unbekannt.length > 0) throw new Error(`Portalrechte ohne Tabelle: ${unbekannt}`);
        await tx.$executeRawUnsafe(MANDANT_SQL);
        for (const tabelle of tabellen) {
          if ((PORTALPOLICY_VORHANDEN as readonly string[]).includes(tabelle)) continue;
          for (const sql of policies(tabelle)) await tx.$executeRawUnsafe(sql);
        }
      },
      { timeout: 60_000 },
    ),
  );
}

/** Entfernt die Probe; auch nach einem abgebrochenen Aufbau. */
export async function portalprobeAus(): Promise<void> {
  await mitAdminVerbindung((admin) =>
    admin.$executeRawUnsafe(`DO $d$
      DECLARE p record;
      BEGIN
        FOR p IN SELECT policyname, tablename FROM pg_policies
                  WHERE schemaname = 'public' AND policyname LIKE 'portalprobe\\_%'
        LOOP
          EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
        END LOOP;
        DROP FUNCTION IF EXISTS app.portalprobe_mandant();
      END $d$`),
  );
}
