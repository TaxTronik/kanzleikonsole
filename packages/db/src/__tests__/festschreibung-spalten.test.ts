// =============================================================================
// Festgeschriebene Zeilen, Spalte für Spalte (Pflicht in CI)
// Fachkatalog: INV-LIFECYCLE-FREEZE-001, GWG-RISK-REVIEW-001, POA-LIFECYCLE-001,
// POA-SIGNING-SNAPSHOT-001, PAYROLL-INTAKE-001, DOC-VERSION-IMMUTABILITY-001,
// DSGVO-REQUEST-EVIDENCE-001
//
// Hier steht, was nach der Festschreibung offen sein darf; alles Übrige muss die
// Datenbank ablehnen (Befunde B6, SP-02, SP-08, SP-09). Soll: testing/festschreibungsfaelle.ts.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import {
  FESTSCHREIBUNG,
  OHNE_FESTSCHREIBUNGSFALL,
  type Einordnung,
} from '../testing/festschreibungsfaelle';
import {
  festschreibungsprobe,
  type Festschreibungsbefund,
  type Spaltenbefund,
} from '../testing/festschreibungsprobe';

/** `spalte`, `status → A, B` oder `spalte (nachtragbar)`, wenn nur das Setzen gelingt. */
function offeneSpalten(spalten: Record<string, Spaltenbefund>): string[] {
  return Object.entries(spalten)
    .flatMap(([spalte, { aenderbar, nachtragbar }]) => {
      if (spalte === 'status' && aenderbar.length) return [`status → ${aenderbar.join(', ')}`];
      if (aenderbar.length) return [spalte];
      return nachtragbar ? [`${spalte} (nachtragbar)`] : [];
    })
    .sort();
}

describe('Festschreibung: offene Spalten je Zustand', () => {
  let befunde: Record<string, Festschreibungsbefund>;
  beforeAll(async () => {
    befunde = await festschreibungsprobe(FESTSCHREIBUNG);
  });

  it.each(Object.entries<Einordnung>(FESTSCHREIBUNG))('%s', (name, fall) => {
    const { ohneAenderung, spalten } = befunde[name]!;
    // Sonst wäre jede Ablehnung unten nur die Folge eines unvollständigen Zustands.
    if (fall.jedesUpdate) expect(ohneAenderung).toContain(fall.jedesUpdate);
    else expect(ohneAenderung).toBeNull();

    if (fall.fest) {
      expect(Object.keys(spalten)).toEqual(expect.arrayContaining([...fall.fest]));
      expect(fall.fest.filter((spalte) => spalten[spalte]!.aenderbar.length > 0)).toEqual([]);
    } else {
      expect(offeneSpalten(spalten)).toEqual([...fall.aenderbar].sort());
    }
  });
});

it('jede Tabelle, deren UPDATE ein Trigger ablehnen kann, ist eingeordnet', async () => {
  const geschuetzt = await mitAdminVerbindung(
    (admin) => admin.$queryRaw<Array<{ tabelle: string }>>`
    SELECT DISTINCT c.relname::text AS tabelle
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid AND c.relnamespace = 'public'::regnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE NOT t.tgisinternal
       AND t.tgtype & 2 = 2 AND t.tgtype & 16 = 16
       AND p.prosrc ~* 'raise\\s+exception'
       -- Prüfen nur, dass Kanzlei und Mandant zusammengehören, ein Verweis sichtbar ist und das
       -- Portal nichts Übergroßes schreibt.
       AND p.proname NOT IN ('notification_derive_client_scope', 'guard_sichtbare_verweise',
                             'guard_portalzeile_groesse')
       AND has_any_column_privilege('taxtronik_app', c.oid, 'UPDATE')
     ORDER BY 1`,
  );
  const eingeordnet = new Set([
    ...Object.values(FESTSCHREIBUNG).map((fall) => fall.tabelle),
    ...Object.keys(OHNE_FESTSCHREIBUNGSFALL),
  ]);
  const namen = geschuetzt.map(({ tabelle }) => tabelle);
  expect(namen.filter((name) => !eingeordnet.has(name))).toEqual([]);
  // Eine Ausnahme ohne Trigger ist überholt.
  expect(Object.keys(OHNE_FESTSCHREIBUNGSFALL).filter((name) => !namen.includes(name))).toEqual([]);
});
