// =============================================================================
// Wer soll welche Zeile sehen? Das Soll für pnpm verify:client-access.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Der Mandant allein entscheidet nicht: Ein Kontakt sieht Rechnungen seines Mandanten,
// aber keine Entwürfe. Jede solche Ausnahme steht hier als benannte Regel mit Bedingung
// an die Zeile und Quelle. Die Bedingungen folgen dem Fachkatalog, der Anwendung und
// testing/portalzeilen.ts, nicht den Policies; deshalb fällt eine Policy auf, die zu viel
// oder zu wenig zeigt. Aus den Policies abgeschrieben, prüften sie nichts.
//
// Ganze Tabellen, die Kontakte oder Systemprozesse nie lesen, stehen in schutzklassen.ts.
// =============================================================================

import { mandantentabellen, ziel } from '../src/testing/schutzziel';

export type Konto = 'STAFF' | 'FIBU_AUDITOR' | 'CLIENT_CONTACT' | 'SYSTEM';

export interface Zugang {
  id: string;
  konto: Konto;
  /** Mandanten, an die er nach der Regel der Anwendung herankommt; null: alle. */
  erlaubt: ReadonlySet<string> | null;
  /** ADMIN oder PARTNER. */
  leitung: boolean;
  /** Einzelrechte (staff_permission). */
  rechte: ReadonlySet<string>;
  /** Kontakte: Mandat läuft und das Portal ist freigegeben. */
  portalOffen: boolean;
}

/** `z` ist der Name der Zeile in der Abfrage. */
type Ausdruck = (z: string) => string;

export interface Regel {
  id: string;
  /** Welche Zeilen verborgen bleiben, für die Ausgabe. */
  zeilen: string;
  tabellen: readonly string[];
  fuer: readonly Konto[];
  /** Ohne Angabe jede Zeile der Tabelle. */
  wenn?: Ausdruck;
  /** Personen der Zeile (uuid[]), für die die Regel nicht gilt. */
  ausserPersonen?: Ausdruck;
  ausserLeitung?: true;
  /** Einzelrecht, mit dem sie nicht gilt; die Leitung hat jedes. */
  ausserRecht?: string;
  quelle: string;
}

const PORTALPOST = [
  'portal_inbox_attachment',
  'portal_inbox_message',
  'portal_inbox_read',
  'portal_inbox_thread',
  'portal_inbox_upload_batch',
] as const;

const PORTAL = 'apps/web/src/app/portal/(protected)';

/** Zeilen, die trotz zugänglichem Mandanten verborgen bleiben. Kinder erben sie. */
export const REGELN: readonly Regel[] = [
  // Portal ---------------------------------------------------------------------
  {
    id: 'termin-intern',
    zeilen: 'interne und private Termine',
    tabellen: ['appointment'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `${z}.kind::text <> 'CLIENT_MEETING'`,
    quelle: 'apps/web/src/lib/appointment-visibility.ts',
  },
  {
    id: 'dokument-nicht-freigegeben',
    zeilen: 'Dokumente, die nicht für das Portal freigegeben sind',
    tabellen: ['document'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `${z}.shared_with_client_at IS NULL AND ${z}.form_submission_id IS NULL
      AND ${z}.origin::text <> 'PORTAL_ASSISTANCE'`,
    quelle: 'DOC-PORTAL-SHARING-001; packages/db/src/testing/portalzeilen.ts',
  },
  {
    id: 'dokument-ohne-mandant',
    zeilen: 'kanzleiinterne Dokumente',
    tabellen: ['document'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `${z}.client_id IS NULL`,
    quelle: 'ACCESS-INTERNAL-DOCUMENT-001',
  },
  {
    id: 'erklaerung-nicht-freigegeben',
    zeilen: 'Steuererklärungen, die nicht für das Portal freigegeben sind',
    tabellen: ['tax_filing'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `NOT ${z}.shared_with_client`,
    quelle: `packages/db/src/testing/portalzeilen.ts; ${PORTAL}/steuer/page.tsx`,
  },
  {
    id: 'bescheid-nicht-mitgeteilt',
    zeilen: 'Bescheide ohne freigegebene Erklärung und ohne Rückfrage dazu',
    tabellen: ['tax_notice'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `NOT EXISTS (SELECT 1 FROM public.tax_filing f
        WHERE f.id = ${z}.filing_id AND f.shared_with_client)
      AND NOT EXISTS (SELECT 1 FROM public.client_interaction i
        WHERE i.kind = 'NOTICE' AND i.source_id = ${z}.id)`,
    quelle: `packages/db/src/testing/portalzeilen.ts; ${PORTAL}/steuer/page.tsx`,
  },
  {
    id: 'rechnung-entwurf',
    zeilen: 'Rechnungsentwürfe',
    tabellen: ['invoice'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `${z}.status::text = 'DRAFT'`,
    quelle: 'INV-PORTAL-SHARING-001; packages/db/src/testing/portalzeilen.ts',
  },
  {
    id: 'rueckfrage-anderer-kontakt',
    zeilen: 'Rückfragen an einen anderen Ansprechpartner',
    tabellen: ['client_interaction'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (z) => `ARRAY[${z}.contact_id]`,
    quelle: `${PORTAL}/interactions/page.tsx`,
  },
  {
    id: 'lohn-ohne-freigabe',
    zeilen: 'Personalfragebögen ohne laufende Freigabe für diesen Ansprechpartner',
    tabellen: ['payroll_intake'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (
      z,
    ) => `CASE WHEN ${z}.revoked_at IS NULL AND ${z}.expires_at > CURRENT_TIMESTAMP
      THEN ARRAY(SELECT g.contact_id FROM public.payroll_employer_grant g
                  WHERE g.intake_id = ${z}.id AND g.active ORDER BY 1) END`,
    quelle: 'PAYROLL-INTAKE-001',
  },
  {
    id: 'lohn-freigabe-anderer',
    zeilen: 'Lohnfreigaben für einen anderen Ansprechpartner',
    tabellen: ['payroll_employer_grant'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (z) => `ARRAY[${z}.contact_id]`,
    quelle: 'PAYROLL-INTAKE-001',
  },
  {
    id: 'lohn-anlage-anderer',
    zeilen: 'Lohnanlagen der beschäftigten Person oder eines anderen Ansprechpartners',
    tabellen: ['payroll_attachment'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (z) => `CASE WHEN ${z}.audience = 'EMPLOYER' THEN ARRAY[${z}.uploaded_by] END`,
    quelle: 'PAYROLL-INTAKE-001',
  },
  {
    id: 'lohn-anlage-kanzlei',
    zeilen: 'Lohnanlagen der Kanzlei; Hintergrundprozesse prüfen nur, was von außen kommt',
    tabellen: ['payroll_attachment'],
    fuer: ['SYSTEM'],
    wenn: (z) => `${z}.audience = 'STAFF'`,
    quelle: 'PAYROLL-INTAKE-001',
  },
  {
    id: 'portalpost-abgeschaltet',
    zeilen: 'Portalpost, solange die Kanzlei sie abgeschaltet hat',
    tabellen: PORTALPOST,
    fuer: ['CLIENT_CONTACT'],
    wenn: (
      z,
    ) => `NOT EXISTS (SELECT 1 FROM public.tenant_setting s WHERE s.tenant_id = ${z}.tenant_id
      AND s.key = 'portal.features' AND s.value ->> 'clientInbox' = 'true')`,
    quelle: 'PORTAL-INBOX-SUBMISSION-001; apps/web/src/server/inbox/access.ts',
  },
  {
    id: 'portalpost-lesestand',
    zeilen: 'Lesebestätigungen anderer Ansprechpartner',
    tabellen: ['portal_inbox_read'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (z) => `ARRAY[${z}.contact_id]`,
    quelle: 'PORTAL-INBOX-SUBMISSION-001',
  },
  {
    id: 'portalpost-upload-anderer',
    zeilen: 'Uploads anderer Ansprechpartner',
    tabellen: ['portal_inbox_upload_batch'],
    fuer: ['CLIENT_CONTACT'],
    ausserPersonen: (z) => `ARRAY[${z}.created_by_contact_id]`,
    quelle: 'PORTAL-INBOX-SUBMISSION-001',
  },
  {
    id: 'portalpost-anlage-in-pruefung',
    zeilen: 'Anlagen der Portalpost, die noch nicht gesendet, ungeprüft oder abgelehnt sind',
    tabellen: ['portal_inbox_attachment'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `NOT (${z}.message_id IS NOT NULL AND ${z}.scan_status::text = 'CLEAN'
      AND ${z}.decision::text IN ('PENDING_REVIEW', 'ACCEPTED')
      AND EXISTS (SELECT 1 FROM public.portal_inbox_upload_batch b
                   WHERE b.id = ${z}.batch_id AND b.status::text = 'CONSUMED'))`,
    ausserPersonen: (
      z,
    ) => `ARRAY(SELECT b.created_by_contact_id FROM public.portal_inbox_upload_batch b
      WHERE b.id = ${z}.batch_id AND b.status::text = 'OPEN' AND b.expires_at > CURRENT_TIMESTAMP)`,
    quelle: 'PORTAL-INBOX-SUBMISSION-001',
  },
  {
    id: 'dossier-im-portal',
    zeilen: 'Strukturdossiers und Übergabepakete',
    tabellen: ['document'],
    fuer: ['CLIENT_CONTACT'],
    wenn: (z) => `EXISTS (SELECT 1 FROM public.mandate_artifact d WHERE d.document_id = ${z}.id)`,
    quelle: 'MANDATE-STRUCTURE-001, CLIENT-OFFBOARDING-001',
  },

  // Einzelrechte und Leitung ---------------------------------------------------
  {
    id: 'lohn-recht',
    zeilen: 'Lohnunterlagen ohne das Recht PAYROLL_MANAGE',
    tabellen: ['document', 'mandate_artifact'],
    fuer: ['STAFF', 'CLIENT_CONTACT'],
    wenn: (z) => `${z}.requires_payroll_access`,
    ausserRecht: 'PAYROLL_MANAGE',
    quelle: 'PAYROLL-INTAKE-001, ACCESS-STAFF-PERMISSION-001',
  },
  {
    id: 'lohn-vorgang-recht',
    zeilen: 'Personalfragebögen ohne das Recht PAYROLL_MANAGE',
    tabellen: ['payroll_intake'],
    fuer: ['STAFF'],
    ausserRecht: 'PAYROLL_MANAGE',
    quelle: 'PAYROLL-INTAKE-001, ACCESS-STAFF-PERMISSION-001',
  },
  {
    id: 'mailkorb-recht',
    zeilen: 'E-Mail-Eingang ohne das Recht INBOUND_MAIL_MANAGE',
    tabellen: ['inbound_message'],
    fuer: ['STAFF'],
    ausserRecht: 'INBOUND_MAIL_MANAGE',
    quelle: 'MAIL-INBOX-001, ACCESS-STAFF-PERMISSION-001',
  },
  {
    id: 'portalpost-recht',
    zeilen: 'Portalpost ohne das Recht PORTAL_INBOX_MANAGE',
    tabellen: PORTALPOST,
    fuer: ['STAFF'],
    ausserRecht: 'PORTAL_INBOX_MANAGE',
    quelle: 'PORTAL-INBOX-SUBMISSION-001, ACCESS-STAFF-PERMISSION-001',
  },
  {
    id: 'dokument-vertraulich',
    zeilen: 'vertrauliche Kanzleidokumente',
    tabellen: ['document'],
    fuer: ['STAFF', 'CLIENT_CONTACT'],
    wenn: (z) => `${z}.vertraulich`,
    ausserLeitung: true,
    quelle: 'ACCESS-INTERNAL-DOCUMENT-001',
  },
  {
    id: 'analyse-vertraulich',
    zeilen:
      'Unterlagen vertraulicher Subsumtionen, für die die Person nicht zuständig ist, oder solcher ohne Mandant',
    tabellen: ['document'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.analysis_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.risk_analysis a
      WHERE a.id = ${z}.analysis_id AND (a.vertraulich OR a.client_id IS NULL))`,
    ausserPersonen: (z) => `ARRAY(SELECT DISTINCT r.staff_id FROM public.risk_analysis a
      JOIN public.client_responsibility r ON r.client_id = a.client_id
       AND r.role::text IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
      WHERE a.id = ${z}.analysis_id ORDER BY 1)`,
    ausserLeitung: true,
    quelle: 'RISK-CONFIDENTIAL-ANALYSIS-001',
  },
  {
    id: 'uebergabe-nur-leitung',
    zeilen: 'Übergabepakete beendeter Mandate',
    tabellen: ['mandate_artifact'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.kind = 'OFFBOARDING'`,
    ausserLeitung: true,
    quelle: 'CLIENT-OFFBOARDING-001',
  },

  // Zeilen ohne Mandant --------------------------------------------------------
  {
    id: 'aufgabe-intern',
    zeilen: 'interne Aufgaben, die die Person weder angelegt hat noch bearbeitet',
    tabellen: ['client_reminder'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.client_id IS NULL`,
    ausserPersonen: (z) => `ARRAY(SELECT ${z}.created_by_staff UNION
      SELECT x.staff_id FROM public.client_reminder_assignee x WHERE x.reminder_id = ${z}.id ORDER BY 1)`,
    ausserLeitung: true,
    quelle: 'REMINDER-TICKET-001; apps/web/src/server/reminders/access.ts',
  },
  {
    id: 'zeit-intern',
    zeilen: 'interne Zeiten anderer Personen',
    tabellen: ['time_entry'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.client_id IS NULL`,
    ausserPersonen: (z) => `ARRAY[${z}.staff_id]`,
    ausserLeitung: true,
    quelle: 'packages/db/src/testing/schutzklassen.ts (von der Kanzlei noch zu bestätigen)',
  },
  {
    id: 'analyse-ohne-mandant',
    zeilen: 'Risikoanalysen ohne Mandant',
    tabellen: ['risk_analysis'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.client_id IS NULL`,
    ausserLeitung: true,
    quelle: 'packages/db/src/testing/schutzklassen.ts (von der Kanzlei noch zu bestätigen)',
  },
  {
    id: 'recherche-ohne-zuordnung',
    zeilen: 'Rechercheergebnisse, die keiner Analyse zugeordnet sind',
    tabellen: ['risk_research_result'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.research_request_id IS NULL AND ${z}.marking_id IS NULL`,
    ausserLeitung: true,
    quelle: 'packages/db/src/testing/schutzklassen.ts (von der Kanzlei noch zu bestätigen)',
  },

  // Anonymisiert und vernichtet ------------------------------------------------
  {
    id: 'dossier-anonymisiert',
    zeilen: 'Dossiers und GwG-Verknüpfungen anonymisierter Mandanten',
    tabellen: ['mandate_artifact', 'gwg_structure_binding'],
    fuer: ['STAFF', 'SYSTEM'],
    wenn: (z) => `EXISTS (SELECT 1 FROM public.client m
      WHERE m.id = ${z}.client_id AND m.anonymized_at IS NOT NULL)`,
    quelle: 'MANDATE-STRUCTURE-001',
  },
  {
    id: 'struktur-anonymisiert',
    zeilen: 'Strukturdossiers mit einem anonymisierten verbundenen Mandanten',
    tabellen: ['mandate_artifact'],
    fuer: ['STAFF'],
    wenn: (z) => `EXISTS (SELECT 1 FROM public.mandate_structure_node n
      JOIN public.client m ON m.id = n.linked_client_id
      WHERE n.version_id = ${z}.structure_version_id AND m.anonymized_at IS NOT NULL)`,
    quelle: 'MANDATE-STRUCTURE-001',
  },
  {
    id: 'dossier-veraendert',
    zeilen: 'Übergabepakete, deren Unterlagen sich seither geändert haben',
    tabellen: ['document'],
    fuer: ['STAFF', 'SYSTEM'],
    // Die Funktion fragt nicht nach der Person, sondern vergleicht Prüfsummen.
    wenn: (z) => `EXISTS (SELECT 1 FROM public.mandate_artifact d
      WHERE d.document_id = ${z}.id AND NOT app.mandate_artifact_sources_valid(d.id))`,
    quelle: 'CLIENT-OFFBOARDING-001',
  },
  {
    id: 'gwg-verknuepfung-vernichtet',
    zeilen: 'GwG-Verknüpfungen nach der Vernichtung',
    tabellen: ['gwg_structure_binding'],
    fuer: ['STAFF'],
    wenn: (z) => `${z}.structure_version_id IS NULL OR EXISTS (SELECT 1 FROM public.gwg_check g
      WHERE g.id = ${z}.gwg_check_id AND g.destroyed_at IS NOT NULL)`,
    quelle: 'GWG-RETENTION-DESTRUCTION-001, MANDATE-STRUCTURE-001',
  },
];

/** Zeilen, die eine Person auch ohne Zugriff auf den Mandanten sieht. */
export const EIGENE_ZEILEN: ReadonlyArray<{
  id: string;
  zeilen: string;
  tabelle: string;
  person: Ausdruck;
  quelle: string;
}> = [
  {
    id: 'eigene-zeit',
    zeilen: 'eigene Zeiten, auch wenn der Zugriff auf den Mandanten entfallen ist',
    tabelle: 'time_entry',
    person: (z) => `${z}.staff_id`,
    quelle: 'ACCESS-CLIENT-MODE-001; apps/web/src/app/staff/(protected)/time/access.ts',
  },
];

/** Tabellen, die das Portal nur für selbst angelegte Zeilen öffnet (PAYROLL-INTAKE-001). */
export const IM_PORTAL_NUR_EIGENE: readonly string[] = ['payroll_attachment'];

/**
 * Zeilen ohne Mandant sind hier für alle Mitarbeitenden da
 * (apps/web/src/server/auth/client-access-filter.ts, ACCESS-INTERNAL-DOCUMENT-001, MAIL-INBOX-001).
 * Jede andere Tabelle, deren Mandant fehlen darf, braucht eine Regel.
 */
export const OHNE_MANDANT_FUER_ALLE: readonly string[] = [
  'appointment',
  'document',
  'document_folder',
  'inbound_attachment',
  'phone_note',
];

/** Gründe, die nicht vom Inhalt der Zeile abhängen. */
export const GRUNDREGELN = {
  'andere-kanzlei': { zeilen: 'Zeilen einer anderen Kanzlei', quelle: 'ACCESS-TENANT-RLS-001' },
  mandant: {
    zeilen: 'Zeilen von Mandanten, auf die die Person keinen Zugriff hat',
    quelle: 'ACCESS-CLIENT-MODE-001',
  },
  'fremder-mandant': {
    zeilen: 'Zeilen anderer Mandanten der Kanzlei',
    quelle: 'ACCESS-TENANT-RLS-001',
  },
  kanzleiintern: {
    zeilen: 'Kanzleiinternes ohne Mandant',
    quelle: 'ACCESS-TENANT-RLS-001, ACCESS-INTERNAL-DOCUMENT-001',
  },
  'portal-ruht': {
    zeilen: 'alle Zeilen, solange der Portalzugang gesperrt oder das Mandat beendet ist',
    quelle: 'apps/web/src/server/auth/portal.ts',
  },
  'nicht-im-portal': {
    zeilen: 'Angaben, die das Portal nicht zeigt',
    quelle: 'packages/db/src/testing/schutzklassen.ts',
  },
  'nicht-fuer-hintergrundprozesse': {
    zeilen: 'Angaben, die Hintergrundprozesse nicht lesen',
    quelle: 'packages/db/src/testing/schutzklassen.ts',
  },
  prueferkonto: {
    zeilen: 'alle Mandantendaten für Prüferkonten',
    quelle: 'ACCESS-CLIENT-MODE-001',
  },
} as const;

export function beschreibung(id: string): { zeilen: string; quelle: string } {
  const regel = REGELN.find((r) => r.id === id) ?? GRUNDREGELN[id as keyof typeof GRUNDREGELN];
  if (!regel) throw new Error(`Unbekannte Regel: ${id}`);
  return regel;
}

/** Eine Regel, die an der Zeile zutrifft, mit den Personen, für die sie nicht gilt. */
export interface Treffer {
  id: string;
  personen: ReadonlySet<string>;
}

/** Gleichartige Zeilen: dieselben Mandanten, dieselben zutreffenden Regeln. */
export interface Zeilenart {
  /** Einer davon genügt. */
  eine: readonly string[];
  /** Jeder davon muss zugänglich sein. */
  alle: readonly string[];
  treffer: readonly Treffer[];
}

const NACH_ID = new Map(REGELN.map((r) => [r.id, r]));
const EIGENE = new Set(EIGENE_ZEILEN.map((e) => e.id));

function gilt(regel: Regel, zugang: Zugang, treffer: Treffer): boolean {
  if (!regel.fuer.includes(zugang.konto) || treffer.personen.has(zugang.id)) return false;
  if (zugang.konto !== 'STAFF') return true;
  if (regel.ausserLeitung && zugang.leitung) return false;
  return !(regel.ausserRecht && (zugang.leitung || zugang.rechte.has(regel.ausserRecht)));
}

const zugaenglich = ({ eine, alle }: Zeilenart, erlaubt: ReadonlySet<string>): boolean =>
  (eine.length === 0 || eine.some((m) => erlaubt.has(m))) && alle.every((m) => erlaubt.has(m));

/** Wer außer der Kanzlei die Tabelle liest; einmal berechnet, gefragt wird millionenfach. */
const LESER = new Map(
  mandantentabellen().map((tabelle) => {
    const { kontakt, system } = ziel(tabelle);
    const imPortal = kontakt.includes('r') || IM_PORTAL_NUR_EIGENE.includes(tabelle);
    return [tabelle, { imPortal, system: system.includes('r') }] as const;
  }),
);

/** Der Grund, wenn das Konto die Tabelle unabhängig von der Zeile nie liest. */
export function geschlossen(konto: Konto, tabelle: string): keyof typeof GRUNDREGELN | null {
  if (konto === 'STAFF') return null;
  if (konto === 'FIBU_AUDITOR') return 'prueferkonto';
  const leser = LESER.get(tabelle);
  if (!leser) throw new Error(`Ohne Mandantenbezug: ${tabelle}`);
  if (konto === 'CLIENT_CONTACT') return leser.imPortal ? null : 'nicht-im-portal';
  return leser.system ? null : 'nicht-fuer-hintergrundprozesse';
}

function nachMandant(zugang: Zugang, tabelle: string, art: Zeilenart): string | null {
  if (!zugang.erlaubt) return null;
  const ohneMandant = art.eine.length + art.alle.length === 0;
  if (zugang.konto === 'STAFF') {
    return ohneMandant || zugaenglich(art, zugang.erlaubt) ? null : 'mandant';
  }
  if (ohneMandant) return 'kanzleiintern';
  if (!zugaenglich(art, zugang.erlaubt)) return 'fremder-mandant';
  return zugang.portalOffen ? null : 'portal-ruht';
}

/** null: Der Zugang soll die Zeile sehen. Sonst die Regel, die sie verbirgt. */
export function verborgenDurch(zugang: Zugang, tabelle: string, art: Zeilenart): string | null {
  const zu = geschlossen(zugang.konto, tabelle);
  if (zu) return zu;
  if (art.treffer.some((t) => EIGENE.has(t.id) && t.personen.has(zugang.id))) return null;
  const mandant = nachMandant(zugang, tabelle, art);
  if (mandant) return mandant;
  return (
    art.treffer.find((t) => !EIGENE.has(t.id) && gilt(NACH_ID.get(t.id)!, zugang, t))?.id ?? null
  );
}
