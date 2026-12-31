// =============================================================================
// Policies rufen Zugriffsfunktionen einmal je Anweisung (Befund B2)
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Als `(SELECT app.f())` ohne Spalten der Zeile bestimmt PostgreSQL den Wert einmal,
// sonst je gelesener Zeile. Gelesen werden die kanonischen Quellen; dass sie der
// Datenbank entsprechen, prüft `pnpm db:sql:check`.
// =============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const POLICIES = fileURLToPath(
  new URL('../../../../packages/db/prisma/sql/policies/', import.meta.url),
);

/**
 * Funktionen, die ohne eigenes SELECT stehen müssen, mit ihren Policies. Die Liste wird nur kürzer:
 * Neue Policies stützen sich auf app.client_scope(), app.contact_client_id() und
 * app.staff_has_permission().
 */
const JE_ZEILE: Record<string, { grund: string; policies: string[] }> = {
  'app.gwg_structure_binding_allowed': {
    grund: 'fragt die GwG-Prüfung und jeden verknüpften Mandanten der Struktur',
    policies: [
      'gwg_structure_binding.gwg_structure_binding_create',
      'gwg_structure_binding.gwg_structure_binding_read',
    ],
  },
  'app.mandate_artifact_row_allowed': {
    grund: 'fragt jeden verknüpften Mandanten der Struktur, auch ohne Zugriff auf die Zeile',
    policies: [
      'mandate_artifact.mandate_artifact_insert',
      'mandate_artifact.mandate_artifact_read',
      'mandate_artifact.mandate_artifact_update',
    ],
  },
  'app.mandate_artifact_allowed': {
    grund: 'wie mandate_artifact_row_allowed, für die Quellen eines Dossiers',
    policies: ['mandate_artifact_source.mandate_artifact_source_scope'],
  },
  'app.mandate_artifact_document_allowed': {
    grund: 'prüft, ob das Dokument ein Dossier ist und dessen Quellen noch stimmen',
    policies: [
      'document.document_mandate_artifact_scope',
      'notification.notification_mandate_artifact_scope',
    ],
  },
  'app.risk_analysis_documents_visible': {
    grund: 'fragt die Beteiligten der Analyse, zu der das Dokument gehört',
    policies: ['document.document_confidential_analysis_scope'],
  },
  'app.inbound_message_staff_visible': {
    grund: 'fragt die Mandanten der Anhänge; deren Policy verweist zurück auf die Nachricht',
    policies: ['inbound_message.inbound_message_access'],
  },
  'app.portal_inbox_consumed_batch': {
    grund: 'fragt den Versandstapel, den die Policy der Stapel dem Kontakt nicht zeigt',
    policies: ['portal_inbox_attachment.portal_inbox_attachment_contact_select'],
  },
  'app.notification_neutral_scope_is_valid': {
    grund: 'fragt den Vorgang, auf den der Hinweis ohne Mandant verweist',
    policies: [
      'notification.notification_delete',
      'notification.notification_insert',
      'notification.notification_select',
      'notification.notification_update',
    ],
  },
  'app.notification_resource_matches_client': {
    grund: 'fragt, ob der Vorgang des Hinweises zu seinem Mandanten gehört',
    policies: [
      'notification.notification_delete',
      'notification.notification_insert',
      'notification.notification_select',
      'notification.notification_update',
    ],
  },
  'app.document_payroll_scope_allowed': {
    grund: 'fragt die Beschränkung des Dokuments, auf das der Hinweis verweist',
    policies: ['notification.notification_document_payroll_scope'],
  },
  'app.risk_research_notification_visible': {
    grund: 'fragt das Rechercheergebnis, auf das der Hinweis verweist',
    policies: ['notification.notification_risk_research_scope'],
  },
  'app.current_tenant_id': {
    grund:
      'hält die Liste offener Hinweise in Indexreihenfolge; als SELECT liest der Planer alle ' +
      '(notification-read-cost-db.test.ts)',
    policies: ['notification.notification_select'],
  },
  'app.staff_webauthn_credential_access_allowed': {
    grund: 'vergleicht die Rolle der handelnden mit der jeweils anderen Person',
    policies: ['staff_webauthn_credential.staff_webauthn_credential_hierarchical_select'],
  },
  'app.staff_webauthn_credential_insert_allowed': {
    grund: 'prüft die Zuordnung des Schlüssels zur handelnden Person',
    policies: [
      'staff_webauthn_credential.staff_webauthn_credential_self_insert',
      'staff_webauthn_credential.staff_webauthn_credential_self_update',
    ],
  },
};

/** `( SELECT app.f('RECHT'::text, app.current_tenant_id()) AS f)`, wie PostgreSQL es ausgibt. */
const JE_ANWEISUNG =
  /\(\s*SELECT app\.\w+\((?:'[^']*'::text|app\.current_\w+\(\)|,\s*)*\) AS \w+\)/g;

/** Zugriffsfunktionen, die der Ausdruck je Zeile aufruft. */
const jeZeile = (sql: string): string[] => [
  ...new Set([...sql.replace(JE_ANWEISUNG, '').matchAll(/\bapp\.\w+(?=\()/g)].map(([f]) => f)),
];

/** WITH CHECK, das den Mandanten der Zeile nur mit der Ausschlussliste vergleicht. */
const ohneBestand = (sql: string): boolean => {
  const pruefung = sql.split('\n  WITH CHECK ')[1] ?? '';
  return (
    /\(client_id <> ALL/.test(pruefung) &&
    !/EXISTS \( SELECT 1\n\s*FROM public\.client existing\n/.test(pruefung)
  );
};

const policies = new Map(
  readdirSync(POLICIES).map((datei) => [
    datei.replace(/\.sql$/, ''),
    readFileSync(join(POLICIES, datei), 'utf8'),
  ]),
);

describe('Zugriffsfunktionen in Policies', () => {
  it('laufen einmal je Anweisung, begründete Ausnahmen je Zeile', () => {
    const gefunden: Record<string, string[]> = {};
    for (const [policy, sql] of policies) {
      for (const funktion of jeZeile(sql)) (gefunden[funktion] ??= []).push(policy);
    }
    for (const liste of Object.values(gefunden)) liste.sort();
    expect(gefunden).toEqual(
      Object.fromEntries(Object.entries(JE_ZEILE).map(([f, { policies: p }]) => [f, p])),
    );
  });

  it('WITH CHECK fragt zur Ausschlussliste, ob der Mandant vor der Anweisung bestand', () => {
    expect([...policies].filter(([, sql]) => ohneBestand(sql)).map(([policy]) => policy)).toEqual(
      [],
    );
  });

  it('die Erkennung unterscheidet Anweisung und Zeile', () => {
    expect(jeZeile('(x = ( SELECT app.current_tenant_id() AS current_tenant_id))')).toEqual([]);
    expect(
      jeZeile("( SELECT app.staff_has_permission('A'::text) AS staff_has_permission)"),
    ).toEqual([]);
    expect(jeZeile('(tenant_id = app.current_tenant_id())')).toEqual(['app.current_tenant_id']);
    expect(jeZeile('( SELECT app.darf(tenant_id) AS darf)')).toEqual(['app.darf']);
    expect(jeZeile('( SELECT app.darf(t.client_id, app.current_actor_id()) AS darf)')).toEqual([
      'app.darf',
      'app.current_actor_id',
    ]);
    const ohne =
      "x\n  WITH CHECK (CASE a\n    WHEN 'EXCEPT'::text THEN (client_id <> ALL (l))\nEND);";
    expect(ohneBestand(ohne)).toBe(true);
    expect(ohneBestand(policies.get('portal_inbox_thread.portal_inbox_thread_staff_update')!)).toBe(
      false,
    );
  });
});
