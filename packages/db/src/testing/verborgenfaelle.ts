// =============================================================================
// Fälle zu ./verborgen: je Trigger, der fremde Zeilen liest, sperrt oder ändert, ein
// Vorgang, bei dem diese Zeilen verborgen sind. Fachkatalog-Regeln: verborgene-zeilen.test.ts.
// =============================================================================

import { speicherort, text, uuid, type Welt } from './probewelt';
import type { Verborgenfall } from './verborgen';

export type Fall = Verborgenfall & {
  /** Erwartete Ablehnung; ohne sie muss der Vorgang gelingen. */
  ablehnung?: RegExp;
};

const id = (tabelle: string, welt: Welt = 'vertraulich') => text(uuid(welt, tabelle));
const aendern = (tabelle: string, werte: string) =>
  `UPDATE public."${tabelle}" SET ${werte} WHERE id = ${id(tabelle)}`;
const loeschen = (tabelle: string) => `DELETE FROM public."${tabelle}" WHERE id = ${id(tabelle)}`;
/** Weitere Zeile derselben Tabelle: Kopie der Zeile des Mandanten mit anderen Werten. */
const kopie = (tabelle: string, werte: Record<string, string | null>) =>
  `INSERT INTO public."${tabelle}" SELECT (jsonb_populate_record(t, ${text(JSON.stringify(werte))}::jsonb)).*
     FROM public."${tabelle}" t WHERE id = ${id(tabelle)}`;
/** Nimmt die Zeile heraus und legt sie als Vorgang neu an; so läuft der INSERT-Trigger. */
const auslagern = (tabelle: string) => [
  `CREATE TEMP TABLE probe_zeile ON COMMIT DROP AS SELECT * FROM public."${tabelle}" WHERE id = ${id(tabelle)}`,
  'GRANT SELECT ON probe_zeile TO taxtronik_app',
  loeschen(tabelle),
];
const anlegen = (tabelle: string) =>
  `INSERT INTO public."${tabelle}" SELECT * FROM pg_temp.probe_zeile`;

const ALLE = 'true';
const ZWEITE = text(uuid('zweite', 'zeile'));
const nur = (kennung: string) => `id = ${kennung}`;

const FASSUNG = ['document_version', 'document_version_block_gwg_destruction'] as const;
const DOKUMENT = ['document', 'document_gwg_invite_scope_and_claim'] as const;
const AUSWEIS = ['gwg_id_document', 'gwg_id_document_scope_and_claim'] as const;
const EINLADUNG = ['gwg_onboarding_invite', 'gwg_invite_check_scope_and_claim'] as const;
const BERECHTIGTER = [
  'gwg_beneficial_owner',
  'gwg_beneficial_owner_verified_snapshot_immutable',
] as const;
const VERTRETER = ['gwg_representative', 'gwg_representative_verified_snapshot_immutable'] as const;
const VERIFIZIERUNG = ['gwg_check', '00_gwg_check_identity_verification_guard'] as const;

const VORMERKUNG = 'gwg_destruction_requested_at = now()';
const VERIFIZIERT = "status = 'VERIFIED', verified_at = now()";
/** Ausweis, der die Identität einer natürlichen Person bestätigt. */
const BESTAETIGT = [
  aendern('client', "kind = 'NATPERS'"),
  aendern('document', "classification = 'GWG_EVIDENCE', deleted_at = NULL"),
  aendern('document_version', "scan_status = 'CLEAN', scan_completed_at = now()"),
  aendern('gwg_check', "status = 'IN_REVIEW'"),
  aendern(
    'gwg_id_document',
    `type = 'PERSONALAUSWEIS', number = 'Probe', issued_by = 'Beispielstadt',
     issue_date = '2020-01-15', expiry_date = '2099-01-15', verified_at = '2026-01-15',
     identity_assignment_confirmed_at = '2026-01-15',
     identity_assignment_confirmed_by = ${id('staff_user')},
     natural_client_subject_id = ${id('client')}, beneficial_owner_subject_id = NULL,
     representative_subject_id = NULL, superseded_at = NULL`,
  ),
];

/** Zweite Ausweiszeile mit eigenem Beleg, sonst wie die erste. */
const zweiterAusweis = (werte: Record<string, string>) => [
  kopie('document', { id: uuid('zweite', 'zeile') }),
  kopie('document_version', {
    id: uuid('zweite', 'zeile'),
    document_id: uuid('zweite', 'zeile'),
    storage_key: speicherort('vertraulich', 'zweite', 'gobd'),
  }),
  kopie('gwg_id_document', {
    id: uuid('zweite', 'zeile'),
    document_id: uuid('zweite', 'zeile'),
    ...werte,
  }),
];

/** Zwei Prüfungen teilen einen Ausweissatz; die zweite ist verifiziert und verborgen. */
const andereVerifiziertePruefung = (person: string): Fall => ({
  trigger: [[person, `${person}_identity_assignment_invalidate`], AUSWEIS],
  vorher: [
    aendern('gwg_id_document', 'verified_at = now(), document_id = NULL'),
    `UPDATE public.gwg_check SET ${VERIFIZIERT} WHERE id = ${id('gwg_check', 'offen')}`,
    `UPDATE public.gwg_id_document a SET verified_at = now(), document_set_id = b.document_set_id
       FROM public.gwg_id_document b
      WHERE a.id = ${id('gwg_id_document', 'offen')} AND b.id = ${id('gwg_id_document')}`,
  ],
  verborgen: { gwg_id_document: nur(id('gwg_id_document', 'offen')) },
  vorgang: [
    // Die Kennung kann jede Sitzung der Anwendung setzen.
    `SELECT set_config('app.gwg_destroy_check_id', ${id('gwg_check', 'offen')}, true)`,
    aendern(person, "full_name = 'Muster'"),
  ],
  danach: `(SELECT a.verified_at IS NULL AND b.verified_at IS NOT NULL
              FROM public.gwg_id_document a, public.gwg_id_document b
             WHERE a.id = ${id('gwg_id_document')} AND b.id = ${id('gwg_id_document', 'offen')})`,
});

const GWG: Record<string, Fall> = {
  'neue Fassung eines zugeordneten GwG-Belegs': {
    trigger: [FASSUNG],
    vorher: auslagern('document_version'),
    verborgen: { gwg_id_document: ALLE },
    person: 'kontakt',
    vorgang: anlegen('document_version'),
    ablehnung: /^Zugeordneter GwG-Beweisinhalt ist unveraenderlich/,
  },
  'neue Fassung während der Vernichtung': {
    trigger: [FASSUNG],
    vorher: [
      aendern('gwg_id_document', 'document_id = NULL'),
      aendern('document', VORMERKUNG),
      ...auslagern('document_version'),
    ],
    verborgen: { document: ALLE },
    offen: ['document_version'],
    vorgang: anlegen('document_version'),
    ablehnung: /^GwG-Dokument befindet sich in Vernichtung/,
  },
  'neue Fassung sperrt das Dokument': {
    trigger: [FASSUNG],
    vorher: [aendern('gwg_id_document', 'document_id = NULL'), ...auslagern('document_version')],
    verborgen: { document: ALLE },
    offen: ['document_version'],
    vorgang: anlegen('document_version'),
    sperrt: 'document',
  },
  'zugeordneter Beleg wird umklassifiziert': {
    trigger: [DOKUMENT],
    vorher: [
      aendern('document', "classification = 'GWG_EVIDENCE', gwg_onboarding_invite_id = NULL"),
    ],
    verborgen: { gwg_id_document: ALLE },
    vorgang: aendern('document', "classification = 'GENERAL'"),
    ablehnung: /^Verknüpfter GwG-Beleg darf Klassifikation/,
  },
  'zugeordneter Beleg wechselt den Mandanten': {
    trigger: [DOKUMENT],
    vorher: [
      aendern('document', "classification = 'GWG_EVIDENCE', gwg_onboarding_invite_id = NULL"),
    ],
    verborgen: { gwg_id_document: ALLE },
    vorgang: aendern('document', `client_id = ${id('client', 'offen')}`),
    ablehnung: /^Verknüpfter GwG-Beleg darf Klassifikation/,
  },
  'zugeordneter Beleg wird ausgeblendet': {
    trigger: [DOKUMENT],
    vorher: [
      aendern('document', "classification = 'GWG_EVIDENCE', gwg_onboarding_invite_id = NULL"),
    ],
    verborgen: { gwg_id_document: ALLE },
    person: 'kontakt',
    vorgang: aendern('document', 'deleted_at = now()'),
    ablehnung: /^Zugeordneter GwG-Beleg darf nicht ausgeblendet werden/,
  },
  'verifizierter Ausweis': {
    trigger: [AUSWEIS],
    vorher: [aendern('gwg_check', VERIFIZIERT)],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_id_document'],
    vorgang: aendern('gwg_id_document', "notes = 'Probe'"),
    ablehnung: /^Verifizierter GwG-Ausweis-Snapshot ist unveränderlich/,
  },
  'Ausweis eines vorgemerkten Belegs': {
    trigger: [AUSWEIS],
    vorher: [aendern('document', VORMERKUNG)],
    verborgen: { document: ALLE },
    vorgang: aendern('gwg_id_document', 'document_id = NULL'),
    ablehnung: /Verknüpfung ist eingefroren/,
  },
  'Ausweis sperrt die Prüfung': {
    trigger: [AUSWEIS],
    vorher: [aendern('gwg_id_document', 'document_id = NULL')],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_id_document'],
    vorgang: aendern('gwg_id_document', "notes = 'Probe'"),
    sperrt: 'gwg_check',
  },
  'Ausweis sperrt den Beleg': {
    trigger: [AUSWEIS],
    verborgen: { document: ALLE },
    vorgang: aendern('gwg_id_document', 'document_id = NULL'),
    sperrt: 'document',
  },
  'Ausweis für eine Person eines anderen Mandanten': {
    trigger: [['gwg_id_document', 'gwg_id_document_subject_and_set_guard']],
    vorher: [
      aendern(
        'gwg_id_document',
        'natural_client_subject_id = NULL, beneficial_owner_subject_id = NULL, representative_subject_id = NULL',
      ),
    ],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_id_document'],
    vorgang: aendern('gwg_id_document', `natural_client_subject_id = ${id('client', 'offen')}`),
    ablehnung: /^Natural-Client-Subject gehoert nicht|verweist auf keine gueltige Pruefung/,
  },
  'Einladung während der Vernichtung': {
    trigger: [EINLADUNG],
    vorher: [aendern('document', VORMERKUNG)],
    verborgen: { document: ALLE },
    vorgang: aendern('gwg_onboarding_invite', "expires_at = '2098-01-15'"),
    ablehnung: /^GwG-Invite ist durch einen Vernichtungsclaim eingefroren/,
  },
  'Einladung einer vernichteten Prüfung': {
    trigger: [EINLADUNG],
    vorher: [aendern('gwg_check', 'destroyed_at = now()')],
    verborgen: { gwg_check: ALLE },
    vorgang: aendern('gwg_onboarding_invite', 'gwg_check_id = NULL'),
    ablehnung: /^Invite eines vernichteten GwG-Checks/,
  },
  'verifizierter Berechtigter': {
    trigger: [BERECHTIGTER],
    vorher: [aendern('gwg_check', VERIFIZIERT)],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_beneficial_owner'],
    vorgang: aendern('gwg_beneficial_owner', "full_name = 'Muster'"),
    ablehnung: /^Einmal verifizierter GwG-Berechtigten-Snapshot/,
  },
  'Berechtigter sperrt die Prüfung': {
    trigger: [BERECHTIGTER],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_beneficial_owner'],
    vorgang: aendern('gwg_beneficial_owner', "full_name = 'Muster'"),
    sperrt: 'gwg_check',
  },
  'verifizierter Vertreter': {
    trigger: [VERTRETER],
    vorher: [aendern('gwg_check', VERIFIZIERT)],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_representative'],
    vorgang: loeschen('gwg_representative'),
    ablehnung: /^Einmal verifizierter GwG-Vertreter-Snapshot/,
  },
  'Vertreter einer natürlichen Person': {
    trigger: [VERTRETER],
    vorher: [aendern('client', "kind = 'NATPERS'")],
    verborgen: { gwg_check: ALLE },
    offen: ['gwg_representative'],
    vorgang: aendern('gwg_representative', "full_name = 'Muster'"),
    ablehnung: /^Vertreter-Subjects sind nur|^GwG-Vertreter verweist auf keine gueltige Pruefung/,
  },
  'Mandatsende während der Vernichtung': {
    trigger: [['client', 'client_freeze_gwg_claim']],
    vorher: [aendern('document', VORMERKUNG), aendern('client', 'mandate_ended_at = NULL')],
    verborgen: { document: ALLE },
    vorgang: aendern('client', "mandate_ended_at = '2020-01-15'"),
    ablehnung: /^Mandant ist durch einen laufenden GwG-Vernichtungsclaim eingefroren/,
  },
  'Prüfung während der Vernichtung eines Ausweises': {
    trigger: [['gwg_check', 'gwg_check_freeze_gwg_claim']],
    vorher: [aendern('document', `${VORMERKUNG}, gwg_onboarding_invite_id = NULL`)],
    verborgen: { gwg_id_document: ALLE },
    vorgang: aendern('gwg_check', "status = 'REJECTED'"),
    ablehnung: /^GwG-Check ist durch einen laufenden Vernichtungsclaim eingefroren/,
  },
  'Prüfung während der Vernichtung eines Einladungsbelegs': {
    trigger: [['gwg_check', 'gwg_check_freeze_gwg_claim']],
    vorher: [aendern('document', VORMERKUNG), aendern('gwg_id_document', 'document_id = NULL')],
    verborgen: { gwg_onboarding_invite: ALLE },
    vorgang: aendern('gwg_check', "status = 'REJECTED'"),
    ablehnung: /^GwG-Check ist durch einen laufenden Vernichtungsclaim eingefroren/,
  },
  'zweite Ausweisseite mit anderen Angaben': {
    trigger: [['gwg_id_document', 'gwg_document_set_consistency']],
    vorher: zweiterAusweis({}),
    verborgen: { gwg_id_document: nur(ZWEITE) },
    vorgang: [aendern('gwg_id_document', "owner_name = 'Muster'"), 'SET CONSTRAINTS ALL IMMEDIATE'],
    ablehnung: /^Ein GwG-Dokumentset muss Check, Typ, Person/,
  },
  'Freigabe mit bestätigter Identität': {
    trigger: [VERIFIZIERUNG],
    vorher: BESTAETIGT,
    verborgen: { gwg_onboarding_invite: ALLE },
    vorgang: aendern('gwg_check', VERIFIZIERT),
    danach: `(SELECT status = 'VERIFIED' FROM public.gwg_check WHERE id = ${id('gwg_check')})`,
  },
  'Freigabe trotz widersprechender Ausweisseite': {
    trigger: [VERIFIZIERUNG],
    vorher: [...BESTAETIGT, ...zweiterAusweis({ owner_name: 'Andere Muster' })],
    verborgen: { gwg_id_document: nur(ZWEITE) },
    vorgang: aendern('gwg_check', VERIFIZIERT),
    ablehnung: /^VERIFIED erfordert eine gueltige, explizit bestaetigte/,
  },
  'Freigabe trotz zweitem Ausweis derselben Person': {
    trigger: [VERIFIZIERUNG],
    vorher: [...BESTAETIGT, ...zweiterAusweis({ document_set_id: uuid('zweiter', 'satz') })],
    verborgen: { gwg_id_document: nur(ZWEITE) },
    vorgang: aendern('gwg_check', VERIFIZIERT),
    ablehnung: /^VERIFIED erfordert eine gueltige, explizit bestaetigte/,
  },
  'Übernahme der Struktur in eine überholte Prüfung': {
    trigger: [['gwg_structure_binding', 'gwg_structure_binding_guard']],
    vorher: [
      aendern('gwg_check', "created_at = '2020-01-15'"),
      kopie('gwg_check', { id: uuid('zweite', 'zeile') }),
      aendern('mandate_structure_version', "content_hash = 'probe'"),
      aendern(
        'gwg_structure_binding',
        "structure_hash = 'probe', note = 'Übernahme zur Probe', destroyed_at = NULL",
      ),
      ...auslagern('gwg_structure_binding'),
    ],
    verborgen: { gwg_check: nur(ZWEITE) },
    offen: ['gwg_structure_binding'],
    vorgang: anlegen('gwg_structure_binding'),
    ablehnung: /^latest open draft check required/,
  },
};

const GUELTIG = "status = 'VERIFIED', valid_until = NULL, destroyed_at = NULL";
const ENTFALLEN: readonly [string, string] = ['gwg_check', 'gwg_check_fail_closed_client'];

const GWG_FOLGEN: Record<string, Fall> = {
  'abgelaufene Prüfung sperrt den Mandanten': {
    trigger: [ENTFALLEN],
    vorher: [aendern('gwg_check', GUELTIG), aendern('client', "kind = 'NATPERS'")],
    verborgen: { client: ALLE },
    offen: ['gwg_check'],
    vorgang: aendern('gwg_check', "status = 'EXPIRED'"),
    danach: `NOT (SELECT allow_active FROM public.client WHERE id = ${id('client')})`,
  },
  'zweite gültige Prüfung hält den Mandanten aktiv': {
    trigger: [ENTFALLEN],
    vorher: [
      aendern('gwg_check', GUELTIG),
      aendern('client', "kind = 'NATPERS'"),
      kopie('gwg_check', { id: uuid('zweite', 'zeile') }),
    ],
    verborgen: { gwg_check: nur(ZWEITE) },
    vorgang: aendern('gwg_check', "status = 'EXPIRED'"),
    danach: `(SELECT c.allow_active AND g.status = 'EXPIRED' FROM public.client c, public.gwg_check g
               WHERE c.id = ${id('client')} AND g.id = ${id('gwg_check')})`,
  },
  'widerrufene Einladung löscht den Zwischenstand': {
    trigger: [['gwg_onboarding_invite', 'gwg_onboarding_draft_drop_on_invite_closed']],
    verborgen: { gwg_onboarding_draft: ALLE },
    vorgang: aendern('gwg_onboarding_invite', "status = 'CANCELLED'"),
    danach: `NOT EXISTS (SELECT 1 FROM public.gwg_onboarding_draft
               WHERE invite_id = ${id('gwg_onboarding_invite')})`,
  },
  'neuer Name des Berechtigten nimmt die Bestätigung zurück': {
    trigger: [['gwg_beneficial_owner', 'gwg_beneficial_owner_identity_assignment_invalidate']],
    vorher: [
      aendern('gwg_id_document', 'verified_at = now(), identity_assignment_confirmed_at = now()'),
    ],
    verborgen: { gwg_id_document: ALLE },
    vorgang: aendern('gwg_beneficial_owner', "full_name = 'Muster'"),
    danach: `(SELECT verified_at IS NULL AND identity_assignment_confirmed_at IS NULL
                FROM public.gwg_id_document WHERE id = ${id('gwg_id_document')})`,
  },
  'neuer Name des Vertreters nimmt die Bestätigung zurück': {
    trigger: [['gwg_representative', 'gwg_representative_identity_assignment_invalidate']],
    vorher: [
      aendern('gwg_id_document', 'verified_at = now(), identity_assignment_confirmed_at = now()'),
    ],
    verborgen: { gwg_id_document: ALLE },
    vorgang: aendern('gwg_representative', "full_name = 'Muster'"),
    danach: `(SELECT verified_at IS NULL AND identity_assignment_confirmed_at IS NULL
                FROM public.gwg_id_document WHERE id = ${id('gwg_id_document')})`,
  },
  'neuer Name des Berechtigten lässt eine andere, verifizierte Prüfung unberührt':
    andereVerifiziertePruefung('gwg_beneficial_owner'),
  'neuer Name des Vertreters lässt eine andere, verifizierte Prüfung unberührt':
    andereVerifiziertePruefung('gwg_representative'),
  'neue Prüfung legt den Personenanker an': {
    trigger: [['gwg_check', 'gwg_check_natural_person_anchor']],
    vorher: [
      aendern('client', "kind = 'NATPERS'"),
      loeschen('gwg_person_anchor'),
      ...auslagern('gwg_check'),
    ],
    verborgen: { client: ALLE },
    offen: ['gwg_check'],
    vorgang: anlegen('gwg_check'),
    danach: `EXISTS (SELECT 1 FROM public.gwg_person_anchor WHERE natural_client_id = ${id('client')})`,
  },
  'natürliche Person bekommt ihren Personenanker': {
    trigger: [['client', 'client_natural_person_anchor']],
    vorher: [aendern('client', "kind = 'JURPERS'"), loeschen('gwg_person_anchor')],
    verborgen: { gwg_check: ALLE },
    vorgang: aendern('client', "kind = 'NATPERS'"),
    danach: `EXISTS (SELECT 1 FROM public.gwg_person_anchor WHERE natural_client_id = ${id('client')})`,
  },
  'verknüpfter Vertreter übernimmt den Anker des Berechtigten': {
    trigger: [['gwg_representative', 'gwg_representative_person_anchor']],
    vorher: [
      aendern('gwg_representative', 'linked_beneficial_owner_id = NULL, person_anchor_id = NULL'),
    ],
    verborgen: { gwg_beneficial_owner: ALLE },
    vorgang: aendern(
      'gwg_representative',
      `linked_beneficial_owner_id = ${id('gwg_beneficial_owner')}`,
    ),
    danach: `(SELECT person_anchor_id = ${id('gwg_person_anchor')} FROM public.gwg_representative
               WHERE id = ${id('gwg_representative')})`,
  },
  'verborgener Anker gilt nicht als gelöscht': {
    trigger: [['gwg_beneficial_owner', 'gwg_owner_person_anchor']],
    verborgen: { gwg_person_anchor: ALLE },
    vorgang: aendern('gwg_beneficial_owner', 'person_anchor_id = NULL'),
    danach: `(SELECT person_anchor_id <> ${id('gwg_person_anchor')} FROM public.gwg_beneficial_owner
               WHERE id = ${id('gwg_beneficial_owner')})`,
  },
  'anonymisierter Mandant verliert die Verknüpfung zu einem anderen': {
    trigger: [['client', 'zz_client_person_anchors_purge']],
    vorher: [
      `UPDATE public.gwg_person_link SET to_anchor_id = ${id('gwg_person_anchor', 'offen')}
        WHERE id = ${id('gwg_person_link')}`,
    ],
    verborgen: { gwg_person_link: ALLE },
    vorgang: aendern('client', 'anonymized_at = now()'),
    danach: `NOT EXISTS (SELECT 1 FROM public.gwg_person_link WHERE id = ${id('gwg_person_link')})`,
  },
  'verborgener Berechtigter hält den Anker': {
    trigger: [['gwg_check', 'zz_gwg_check_person_anchors_purge']],
    vorher: [aendern('gwg_person_anchor', 'natural_client_id = NULL')],
    verborgen: { gwg_beneficial_owner: ALLE, gwg_representative: ALLE },
    vorgang: aendern('gwg_check', 'destroyed_at = now()'),
    danach: `(SELECT g.destroyed_at IS NOT NULL AND EXISTS (SELECT 1 FROM public.gwg_person_anchor
                 WHERE id = ${id('gwg_person_anchor')})
                FROM public.gwg_check g WHERE g.id = ${id('gwg_check')})`,
  },
};

const BINDUNG: Record<string, Fall> = Object.fromEntries(
  (
    [
      ['fibu', 'fibu_document_reference', 'in fibu verknüpft'],
      ['tcms', 'tcms_document_reference', 'als Nachweis im Tax-CMS verknüpft'],
    ] as const
  ).flatMap(([system, verweis, grund]): Array<[string, Fall]> => [
    [
      `${system}: gebundenes Dokument löschen`,
      {
        trigger: [['document', `document_${system}_reference_delete_guard`]],
        verborgen: { [verweis]: ALLE },
        person: 'kontakt',
        vorgang: aendern('document', 'deleted_at = now()'),
        ablehnung: new RegExp(`^document: ${grund}, Löschen gesperrt`),
      },
    ],
    [
      `${system}: gebundenes Dokument umklassifizieren`,
      {
        trigger: [['document', `document_${system}_reference_scope_guard`]],
        verborgen: { [verweis]: ALLE },
        vorgang: aendern('document', "classification = 'PERSONNEL'"),
        ablehnung: new RegExp(`^document: ${grund}, Umklassifizieren gesperrt`),
      },
    ],
    [
      `${system}: neue Fassung eines gebundenen Dokuments`,
      {
        trigger: [['document_version', `document_version_${system}_reference_guard`]],
        vorher: auslagern('document_version'),
        verborgen: { [verweis]: ALLE },
        person: 'kontakt',
        vorgang: anlegen('document_version'),
        ablehnung: new RegExp(`^document_version: ${grund}, neue Version gesperrt`),
      },
    ],
    [
      `${system}: neue Fassung sperrt das Dokument`,
      {
        trigger: [['document_version', `document_version_${system}_reference_guard`]],
        vorher: [aendern(verweis, 'released_at = now()'), ...auslagern('document_version')],
        verborgen: { document: ALLE },
        offen: ['document_version'],
        vorgang: anlegen('document_version'),
        sperrt: 'document',
      },
    ],
  ]),
);

const MANDATSENDE = "mandate_ended_at = '2090-06-15'";
/** GwG-Frist aus dem Mandatsende, länger als die Steuerfrist. */
const GWG_FRIST = `(SELECT retention_until = app.retention_until_from_utc('2090-06-15', 5)
                      FROM public.document WHERE id = ${id('document')})`;

const NACHWEISE: Record<string, Fall> = {
  ...BINDUNG,
  'tcms: Aufbewahrung eines Nachweises verkürzen': {
    trigger: [['document', 'document_tcms_retention_guard']],
    vorher: [
      aendern('document', "classification = 'GWG_EVIDENCE', retention_until = '2090-01-15'"),
    ],
    verborgen: { tcms_document_reference: ALLE },
    vorgang: aendern('document', "retention_until = '2027-01-15'"),
    ablehnung: /^document: GwG-Beleg und steuerliche Unterlage, Aufbewahrungsende nie früher/,
  },
  'tcms: neue Bindung hebt die Aufbewahrung bis zur GwG-Frist': {
    trigger: [['tcms_document_reference', 'tcms_document_reference_gwg_retention']],
    vorher: [
      aendern('document', "classification = 'GWG_EVIDENCE', retention_until = '2027-01-15'"),
      aendern('client', MANDATSENDE),
      ...auslagern('tcms_document_reference'),
    ],
    verborgen: { client: ALLE },
    offen: ['tcms_document_reference'],
    vorgang: anlegen('tcms_document_reference'),
    danach: GWG_FRIST,
  },
  'tcms: Umklassifizieren hebt die Aufbewahrung bis zur GwG-Frist': {
    trigger: [['document', 'document_tcms_gwg_evidence_retention']],
    vorher: [aendern('document', "retention_until = '2027-01-15'"), aendern('client', MANDATSENDE)],
    verborgen: { client: ALLE },
    offen: ['document'],
    vorgang: aendern('document', "classification = 'GWG_EVIDENCE'"),
    danach: GWG_FRIST,
  },
  'Übergabeunterlage im Portal freigeben': {
    trigger: [['document', 'mandate_artifact_document_guard']],
    vorher: [
      aendern('document', 'has_mandate_artifact = true'),
      `UPDATE public.mandate_artifact a SET classification = d.classification
         FROM public.document d WHERE d.id = a.document_id`,
    ],
    verborgen: { mandate_artifact: ALLE },
    offen: ['document'],
    vorgang: aendern('document', 'shared_with_client_at = now()'),
    ablehnung: /^artifact protection and private delivery are immutable/,
  },
  'Unterlage einer abgeschlossenen Übergabe entfernen': {
    trigger: [['mandate_offboarding_document', 'mandate_release_guard']],
    vorher: [aendern('mandate_offboarding', 'completed_at = now()')],
    verborgen: { mandate_offboarding: ALLE },
    offen: ['mandate_offboarding_document'],
    vorgang: loeschen('mandate_offboarding_document'),
    ablehnung: /^completed handover is immutable/,
  },
  'Entfernen einer Unterlage sperrt die Übergabe': {
    trigger: [['mandate_offboarding_document', 'mandate_release_guard']],
    verborgen: { mandate_offboarding: ALLE },
    offen: ['mandate_offboarding_document'],
    vorgang: loeschen('mandate_offboarding_document'),
    sperrt: 'mandate_offboarding',
  },
  'XRechnung-Dokument löschen': {
    trigger: [['document', 'xrechnung_document_invoice_scope']],
    verborgen: { invoice: ALLE },
    person: 'kontakt',
    vorgang: aendern('document', 'deleted_at = now()'),
    ablehnung: /^Referenziertes XRechnung-Dokument darf seine Archivgrenze nicht verlassen/,
  },
};

const POSITION = ['invoice_position', 'invoice_position_protect'] as const;
const MARKIERUNG = ['risk_marking', 'risk_marking_archive_guard'] as const;
const ABHAENGIGKEIT = `(id, tenant_id, predecessor_item_id, successor_item_id, created_by)
  SELECT %1, tenant_id, %2, %3, created_by FROM public.workflow_dependency WHERE id = ${id('workflow_dependency')}`;
const abhaengigkeit = (kennung: string, vorleistung: string, folge: string) =>
  `INSERT INTO public.workflow_dependency ${ABHAENGIGKEIT.replace('%1', kennung)
    .replace('%2', vorleistung)
    .replace('%3', folge)}`;
const SCHRITT_OFFEN = aendern('workflow_item', 'done_at = NULL');
const SCHRITT_ERLEDIGT = `(SELECT done_at IS NOT NULL FROM public.workflow_item WHERE id = ${id('workflow_item')})`;

const VORGAENGE: Record<string, Fall> = {
  'Position einer versendeten Rechnung löschen': {
    trigger: [POSITION],
    vorher: [aendern('invoice', "status = 'SENT'")],
    verborgen: { invoice: ALLE },
    offen: ['invoice_position'],
    vorgang: loeschen('invoice_position'),
    ablehnung: /^Festschreibung: Positionen einer versendeten Rechnung/,
  },
  'Position eines Entwurfs sperrt die Rechnung': {
    trigger: [POSITION],
    vorher: [aendern('invoice', "status = 'DRAFT'")],
    verborgen: { invoice: ALLE },
    offen: ['invoice_position'],
    vorgang: loeschen('invoice_position'),
    sperrt: 'invoice',
  },
  'Markierung einer archivierten Analyse löschen': {
    trigger: [MARKIERUNG],
    vorher: [aendern('risk_analysis', 'archived_at = now()')],
    verborgen: { risk_analysis: ALLE },
    offen: ['risk_marking'],
    vorgang: loeschen('risk_marking'),
    ablehnung: /^Archived risk marking is immutable/,
  },
  'Markierung bearbeiten, ohne die Analyse zu sehen': {
    trigger: [MARKIERUNG],
    verborgen: { risk_analysis: ALLE },
    offen: ['risk_marking'],
    vorgang: aendern('risk_marking', "notiz = 'Probe'"),
    sperrt: 'risk_analysis',
  },
  'neues Formular friert die Felder ein': {
    trigger: [['form_submission', 'form_submission_frozen_schema']],
    vorher: [aendern('form_submission', 'schema_snapshot = NULL'), ...auslagern('form_submission')],
    verborgen: { form_field: ALLE },
    vorgang: anlegen('form_submission'),
    danach: `(SELECT jsonb_array_length(schema_snapshot -> 'fields') = 1 FROM public.form_submission
               WHERE id = ${id('form_submission')})`,
  },
  'Formular ohne lesbare Vorlage': {
    trigger: [['form_submission', 'form_submission_frozen_schema']],
    vorher: auslagern('form_submission'),
    verborgen: { form_template: ALLE },
    vorgang: anlegen('form_submission'),
    sperrt: 'form_template',
  },
  'Jahreswechsel trotz Vorleistung': {
    trigger: [['workflow_instance', 'workflow_period_assignment_guard']],
    verborgen: { workflow_dependency: ALLE },
    vorgang: aendern('workflow_instance', 'assessment_year = 2031'),
    ablehnung: /^Remove workflow dependencies before changing their assessment year/,
  },
  'Kreis über eine verborgene Vorleistung': {
    trigger: [['workflow_dependency', 'workflow_dependency_scope']],
    vorher: [abhaengigkeit(ZWEITE, id('workflow_item', 'offen'), id('workflow_item'))],
    verborgen: { workflow_dependency: nur(ZWEITE) },
    vorgang: `UPDATE public.workflow_dependency SET predecessor_item_id = ${id('workflow_item')},
                successor_item_id = ${id('workflow_item', 'offen')} WHERE id = ${id('workflow_dependency')}`,
    ablehnung: /^Dependency cycle/,
  },
  'Kontakt beantwortet die Anforderung aus einer Frist': {
    trigger: [['request', 'request_tax_deadline_consistency']],
    verborgen: { tax_deadline: ALLE },
    person: 'kontakt',
    vorgang: [aendern('request', "status = 'RESPONDED'"), 'SET CONSTRAINTS ALL IMMEDIATE'],
    danach: `(SELECT status = 'RESPONDED' FROM public.request WHERE id = ${id('request')})`,
  },
  'einseitiger Verweis zwischen Anforderung und Frist': {
    trigger: [['request', 'request_tax_deadline_consistency']],
    verborgen: { tax_deadline: ALLE },
    vorgang: [aendern('request', 'tax_deadline_id = NULL'), 'SET CONSTRAINTS ALL IMMEDIATE'],
    ablehnung: /^request\/tax_deadline pointer mismatch/,
  },
  'einseitiger Verweis zwischen Frist und Anforderung': {
    trigger: [['tax_deadline', 'tax_deadline_request_consistency']],
    verborgen: { request: ALLE },
    vorgang: [aendern('tax_deadline', 'request_id = NULL'), 'SET CONSTRAINTS ALL IMMEDIATE'],
    ablehnung: /^tax_deadline\/request pointer mismatch/,
  },
  'Abgabe im Portal schließt den Workflow-Schritt': {
    trigger: [['form_submission', 'form_submission_workflow_item_auto_close']],
    vorher: [SCHRITT_OFFEN, aendern('form_submission', 'submitted_at = NULL')],
    verborgen: { workflow_item: ALLE },
    person: 'kontakt',
    vorgang: aendern('form_submission', 'submitted_at = now()'),
    danach: SCHRITT_ERLEDIGT,
  },
  'geschlossene Anforderung schließt den Workflow-Schritt': {
    trigger: [['request', 'request_workflow_item_auto_close']],
    vorher: [SCHRITT_OFFEN, aendern('request', 'closed_at = NULL')],
    verborgen: { workflow_item: ALLE },
    vorgang: aendern('request', `closed_at = now(), closed_by_staff = ${id('staff_user')}`),
    danach: `${SCHRITT_ERLEDIGT} AND (SELECT done_by_staff IS NOT NULL FROM public.workflow_item
                WHERE id = ${id('workflow_item')})`,
  },
  'fremder Workflow-Schritt bleibt bei der Abgabe offen': {
    trigger: [['form_submission', 'form_submission_workflow_item_auto_close']],
    vorher: [
      `UPDATE public.workflow_item SET done_at = NULL WHERE id = ${id('workflow_item', 'offen')}`,
      `UPDATE public.form_submission SET workflow_item_id = NULL WHERE id = ${id('form_submission', 'offen')}`,
      aendern('form_submission', 'submitted_at = NULL'),
    ],
    verborgen: { workflow_item: ALLE },
    person: 'kontakt',
    vorgang: aendern(
      'form_submission',
      `submitted_at = now(), workflow_item_id = ${id('workflow_item', 'offen')}`,
    ),
    danach: `(SELECT i.done_at IS NULL AND s.submitted_at IS NOT NULL
                FROM public.workflow_item i, public.form_submission s
               WHERE i.id = ${id('workflow_item', 'offen')} AND s.id = ${id('form_submission')})`,
  },
  'fremder Workflow-Schritt bleibt beim Schließen offen': {
    trigger: [['request', 'request_workflow_item_auto_close']],
    vorher: [
      `UPDATE public.workflow_item SET done_at = NULL WHERE id = ${id('workflow_item', 'offen')}`,
      `UPDATE public.request SET workflow_item_id = NULL WHERE id = ${id('request', 'offen')}`,
      aendern('request', 'closed_at = NULL'),
    ],
    verborgen: { workflow_item: ALLE },
    vorgang: aendern(
      'request',
      `closed_at = now(), workflow_item_id = ${id('workflow_item', 'offen')}`,
    ),
    danach: `(SELECT i.done_at IS NULL AND r.closed_at IS NOT NULL
                FROM public.workflow_item i, public.request r
               WHERE i.id = ${id('workflow_item', 'offen')} AND r.id = ${id('request')})`,
  },
  'vertrauliche Analyse neutralisiert ihre Wiedervorlage': {
    trigger: [],
    vorher: [
      aendern('risk_analysis', 'vertraulich = true'),
      aendern('client_reminder', "subject = 'Risiko-Recherche: Gestaltungsmissbrauch'"),
    ],
    verborgen: { client_reminder: ALLE, risk_marking: ALLE },
    person: 'zustaendig',
    vorgang: `SELECT app.neutralize_confidential_risk_reminders(tenant_id, id)
                FROM public.risk_analysis WHERE id = ${id('risk_analysis')}`,
    danach: `(SELECT subject = 'Risiko-Recherche: Vertrauliche Subsumtion' FROM public.client_reminder
               WHERE id = ${id('client_reminder')})`,
  },
};

export const VERBORGENFAELLE: Record<string, Record<string, Fall>> = {
  'GwG-Wächter': GWG,
  'Folgen einer GwG-Änderung': GWG_FOLGEN,
  'Bindungen und Übergabe': NACHWEISE,
  'Rechnung, Subsumtion, Formular, Frist, Workflow': VORGAENGE,
};
