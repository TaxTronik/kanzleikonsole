// =============================================================================
// Zeilen, die ein Kontakt im Portal braucht: je Tabelle und Befehl die Bedingung.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Spalten der Portalrolle stehen in portalrechte.ts. Welche Zeilen ein Kontakt erreicht,
// bestimmen die Policies; `angriff-kontakt-portalrechte.test.ts` vergleicht sie in beide
// Richtungen mit dieser Liste. Sie ist eigens geschrieben und nicht aus den Policies abgeleitet.
// `app.portalprobe_mandant()` legt der Test an.
//
// r lesen, a anlegen, w ändern. Löschen darf ein Kontakt keine Zeile; das tun die Funktionen aus
// portalrechte.ts.
// =============================================================================

const ICH = 'app.current_actor_id()';
const MANDANT = '(SELECT app.portalprobe_mandant())';
const EIGENER = `client_id = ${MANDANT}`;
const ueber = (tabelle: string, bedingung: string) =>
  `EXISTS (SELECT 1 FROM public.${tabelle} oben WHERE ${bedingung})`;

/** Eigene Uploads im Formular und Ausgaben des Assistenten, die der Kontakt anlegt. */
const EIGENES_DOKUMENT = `${EIGENER} AND (form_submission_id IS NOT NULL OR origin::text = 'PORTAL_ASSISTANCE')`;
const PORTALPLAN = `${EIGENER} AND created_by_type = 'CLIENT_CONTACT'`;
/** Ein Lohnfall steht nur dem Kontakt offen, den die Kanzlei dafür benannt hat. */
const LOHNFALL = (spalte: string) => `${spalte} = ANY (app.contact_payroll_intake_ids())`;
const LOHNANLAGE = `${LOHNFALL('intake_id')} AND audience = 'EMPLOYER' AND uploaded_by = ${ICH}`;
/** Mandantenpost gibt es nur, wenn die Kanzlei sie eingeschaltet hat. */
const POST = 'client_id = (SELECT app.contact_inbox_client_id())';
const ENTWURF = 'batch_id = ANY (app.contact_open_batch_ids())';
const BESCHEID_SICHTBAR = [
  ueber('tax_filing', 'oben.id = tax_notice.filing_id AND oben.shared_with_client'),
  ueber('client_interaction', `oben.kind = 'NOTICE' AND oben.source_id = tax_notice.id`),
].join(' OR ');
const VORGANG = ueber('client_assistance_case', 'oben.id = client_assistance_revision.case_id');
const AUSGABE = ueber(
  'client_assistance_revision',
  'oben.id = client_assistance_output.revision_id',
);
const PLANZEILE = (bedingung: string) =>
  ueber(
    'bwa_plan',
    `oben.id = bwa_plan_line.plan_id AND ${bedingung.replaceAll('client_id', 'oben.client_id')}`,
  );

/** Tabellen, die hier fehlen, sind für Kontakte ganz zu. */
export const PORTALZEILEN: Record<string, Partial<Record<'r' | 'a' | 'w', string>>> = {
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
  },
  document_version: {
    r: ueber('document', 'oben.id = document_version.document_id'),
    a: ueber('document', 'oben.id = document_version.document_id'),
  },
  fibu_document_reference: { r: EIGENER, a: EIGENER },
  tcms_document_reference: { r: EIGENER, a: EIGENER, w: EIGENER },
  tcms_portal_report: { r: EIGENER, a: EIGENER, w: EIGENER },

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
  tax_notice: { r: `${EIGENER} AND (${BESCHEID_SICHTBAR})` },
  bwa_period: { r: EIGENER },
  bwa_position: { r: ueber('bwa_period', 'oben.id = bwa_position.period_id') },
  bwa_plan: { r: EIGENER, a: PORTALPLAN, w: PORTALPLAN },
  bwa_plan_line: {
    r: PLANZEILE(EIGENER),
    a: PLANZEILE(PORTALPLAN),
  },
  client_assistance_case: { r: EIGENER, a: EIGENER, w: EIGENER },
  client_assistance_revision: { r: VORGANG, a: VORGANG },
  client_assistance_output: { r: AUSGABE, a: AUSGABE, w: AUSGABE },
  client_interaction: {
    r: `${EIGENER} AND contact_id = ${ICH}`,
    w: `${EIGENER} AND contact_id = ${ICH}`,
  },
  payroll_intake: { r: LOHNFALL('id'), w: LOHNFALL('id') },
  payroll_employer_grant: { r: `${LOHNFALL('intake_id')} AND contact_id = ${ICH}` },
  payroll_employee_invite: {
    r: LOHNFALL('intake_id'),
    a: LOHNFALL('intake_id'),
    w: LOHNFALL('intake_id'),
  },
  payroll_attachment: { r: LOHNANLAGE, a: LOHNANLAGE },
  portal_inbox_thread: { r: POST, a: `${POST} AND created_by_contact_id = ${ICH}` },
  portal_inbox_message: {
    r: POST,
    a: `${POST} AND author_type = 'CLIENT_CONTACT' AND author_id = ${ICH}`,
  },
  portal_inbox_read: {
    r: `${POST} AND contact_id = ${ICH}`,
    a: `${POST} AND contact_id = ${ICH}`,
    w: `${POST} AND contact_id = ${ICH}`,
  },
  portal_inbox_upload_batch: {
    r: `${POST} AND created_by_contact_id = ${ICH}`,
    a: `${POST} AND created_by_contact_id = ${ICH}`,
    w: `${POST} AND created_by_contact_id = ${ICH}`,
  },
  portal_inbox_attachment: {
    r: `${ENTWURF} OR (${POST} AND message_id IS NOT NULL)`,
    a: `${ENTWURF} AND ${POST}`,
    w: ENTWURF,
  },
};
