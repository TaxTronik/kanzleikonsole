// =============================================================================
// Form der JSON-Spalten, die das Portal selbst schreibt.
//
// Ein übernommener Portalprozess umgeht die Prüfung der Anwendung. Was die Datenbank annimmt,
// liest die Kanzlei: Eine fremde Form ließ den Kanzleikalender für alle abbrechen.
// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import { PORTALROLLE } from '../testing/portalanmeldung';

/** Tiefer verschachtelt, als JSON.stringify in Node verarbeitet. */
const TIEF = '['.repeat(6000) + ']'.repeat(6000);
const OHNE_OBJEKT = ['null', '[]', '"Text"', '5'];
const NUR_TEXT = {
  gut: ['{}', '{"place": "Musterstadt", "tip": ""}'],
  schlecht: [...OHNE_OBJEKT, '{"place": 5}', '{"place": null}', '{"place": ["Text"]}', '{"a": {}}'],
};
const slot = (startsAt: unknown, endsAt: unknown = '2026-12-01T11:00') =>
  JSON.stringify({ startsAt, endsAt });
const GUTER_SLOT = slot('2026-12-01T10:00');

/** Ein Objekt und darin Listen, zusammen so viele Ebenen. */
const verschachtelt = (ebenen: number) =>
  `{"a": ${'['.repeat(ebenen - 1)}${']'.repeat(ebenen - 1)}}`;
const PROTOKOLL = {
  gut: ['[]', '"Text"', '{"name": {"alt": null, "neu": [1]}}', verschachtelt(101)],
  schlecht: [verschachtelt(102)],
};

const FORMEN: Record<string, { gut: string[]; schlecht: string[] }> = {
  'appointment_request.proposed_slots': {
    gut: ['[]', `[${GUTER_SLOT}]`, `[${GUTER_SLOT}, ${GUTER_SLOT}, ${GUTER_SLOT}]`],
    schlecht: [
      ...['{}', 'null', '"morgen"', '[null]', '[[]]', '[{}]', '[{"startsAt": "x"}]'],
      ...[slot('morgen'), slot(5), slot('2026-12-01T10:00', null)].map((s) => `[${s}]`),
      `[${GUTER_SLOT}, null]`,
      `[${[GUTER_SLOT, GUTER_SLOT, GUTER_SLOT, GUTER_SLOT].join(', ')}]`,
    ],
  },
  'audit_log.after': PROTOKOLL,
  'audit_log.before': PROTOKOLL,
  'client_assistance_case.answers': NUR_TEXT,
  'client_assistance_case.schema_snapshot': {
    gut: ['{"title": "Eigenbeleg", "version": 1, "fields": [{"key": "a", "label": "A"}]}'],
    schlecht: OHNE_OBJEKT,
  },
  'client_assistance_output.manifest': { gut: ['{"format": "pdf"}'], schlecht: OHNE_OBJEKT },
  'client_assistance_revision.answers': NUR_TEXT,
  'client_assistance_revision.snapshot': {
    gut: ['{"schema": {"fields": [{"key": "a", "label": "A"}]}}'],
    schlecht: OHNE_OBJEKT,
  },
  'client_consent.consents': {
    gut: [
      '{}',
      '{"optionSelections": [{"optionId": "a", "serviceProviderSnapshot": {"name": "Beispiel"}}]}',
    ],
    schlecht: OHNE_OBJEKT,
  },
  'client_master_change_request.fields': {
    gut: [
      '{"name": "Beispiel GmbH", "city": "Musterstadt", "vatId": ""}',
      '{"taxData": {"version": 1, "draft": {"vatId": "", "registrations": [{"number": "1"}]}}}',
    ],
    schlecht: [
      ...OHNE_OBJEKT,
      ...['{"__proto__": "x"}', '{"constructor": "x"}', '{"name": 5}', '{"name": {}}'],
      ...['{"taxData": "x"}', '{"taxData": {}, "name": "Beispiel GmbH"}'],
    ],
  },
  'form_submission.answers': {
    gut: ['{}', '{"anonymized": true}', '{"a": 5, "b": ["x"], "c": {"documentId": "d"}}'],
    schlecht: OHNE_OBJEKT,
  },
  'payroll_intake.employer_answers': NUR_TEXT,
};

describe('Form der Angaben aus dem Portal', () => {
  it('kennt jede JSON-Spalte, die das Portal schreibt', async () => {
    const spalten = await mitAdminVerbindung(
      (admin) =>
        admin.$queryRaw<Array<{ spalte: string }>>`
        SELECT c.relname || '.' || a.attname AS spalte
          FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
           AND a.attnum > 0 AND NOT a.attisdropped
           AND a.atttypid IN ('json'::regtype, 'jsonb'::regtype)
           -- Ins Protokoll gelangen Angaben des Portals auch über Funktionen der Datenbank.
           AND (c.relname = 'audit_log'
             OR has_column_privilege(${PORTALROLLE}, c.oid, a.attnum, 'INSERT')
             OR has_column_privilege(${PORTALROLLE}, c.oid, a.attnum, 'UPDATE'))`,
    );
    expect(spalten.map((s) => s.spalte).sort()).toEqual(Object.keys(FORMEN).sort());
  });

  it.each(Object.entries(FORMEN))('nimmt in %s nur die erwartete Form an', async (name, form) => {
    const [tabelle, spalte] = name.split('.') as [string, string];
    const werte = [...form.gut, ...form.schlecht, `{"tief": ${TIEF}}`];
    const angenommen = await mitAdminVerbindung(async (admin) => {
      const [bedingung] = await admin.$queryRaw<[{ ausdruck: string }]>`
        SELECT pg_get_expr(conbin, conrelid) AS ausdruck FROM pg_constraint
         WHERE conrelid = ${tabelle}::regclass AND conname = ${`${tabelle}_${spalte}_form`}
           AND contype = 'c' AND convalidated AND conenforced`;
      return admin.$queryRawUnsafe<Array<{ wert: string }>>(
        `SELECT w.wert FROM unnest($1::text[]) WITH ORDINALITY w(wert, nr)
           CROSS JOIN LATERAL jsonb_populate_record(
             NULL::public.${tabelle}, jsonb_build_object('${spalte}', w.wert::jsonb))
          WHERE ${bedingung.ausdruck} ORDER BY w.nr`,
        werte,
      );
    });
    expect(angenommen.map((a) => a.wert)).toEqual(form.gut);
  });
});
