// =============================================================================
// Angriff als Kontakt: Angaben der Kanzlei in selbst angelegten Zeilen.
//
// Ein Kontakt darf die Zeile anlegen. Die Spalten hier füllt sonst nur die Kanzlei: wer
// entschieden, freigegeben oder bestätigt hat und bis wann aufbewahrt wird. Zeitpunkte nennen
// den Augenblick des Anlegens, Urheber den handelnden Kontakt.
// Fachkatalog: ACCESS-TENANT-RLS-001, FIBU-NACHWEIS-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import { fuellung, text } from '../testing/probewelt';
import { alsAngreifer, ANLEGEN, anlegen, falscheAngaben, WEITERE } from './angriff-kontakt-welt';

const KANZLEISPALTEN: Record<string, string[]> = {
  appointment_request: ['decided_at', 'decided_by_staff'],
  client_consent: ['created_by'],
  client_master_change_request: ['decided_at', 'decided_by', 'decision_note'],
  document: [
    ...['shared_by_staff', 'acknowledged_at', 'acknowledged_by_staff', 'owner_staff_id'],
    ...['retention_until', 'deleted_by_staff', 'delete_reason', 'has_mandate_artifact'],
  ],
  fibu_document_reference: ['erledigt_am', 'erledigt_von'],
};

describe('Angriff als Kontakt: Kanzleiangaben beim Anlegen', () => {
  it.each(Object.entries(KANZLEISPALTEN))('füllt in %s keine', async (tabelle, spalten) => {
    const gefuellt = await alsAngreifer(async (welt) => {
      const versuch = anlegen(welt, tabelle, ANLEGEN[tabelle]!);
      // Ohne diese Zeile bewiese eine Abweisung nichts.
      expect(await versuch()).toMatchObject({ zeilen: 1 });
      const frei: string[] = [];
      for (const spalte of spalten) {
        const c = welt.tabellen.get(tabelle)!.find((s) => s.spalte === spalte)!;
        const v = c.typ === 'bool' ? 'true' : fuellung(c, 'vertraulich');
        const e = await versuch(`"${spalte}" = ${text(v)}`);
        if (e.zeilen > 0) frei.push(spalte);
      }
      return frei;
    });
    expect(gefuellt).toEqual([]);
  });
});

const ALLE = Object.entries({ ...ANLEGEN, ...WEITERE });

/** Spalten, die weder festhalten, wann etwas geschah, noch wer es war. */
const KEINE_ANGABE: Record<string, string> = {
  'appointment_request.preferred_staff_id': 'gewünschte Person',
  'client_consent.created_at': 'setzt set_client_consent_time selbst',
  'payroll_employee_invite.expires_at': 'Ablauf des Links',
  'tcms_portal_report.lease_until': 'Ende der eigenen Sperre',
  'portal_inbox_read.last_read_at': 'Stand des eigenen Lesens, höchstens so alt wie die Nachricht',
  'portal_inbox_thread.assigned_staff_id': 'setzt portal_inbox_thread_guard_v2 selbst',
  'portal_inbox_upload_batch.expires_at': 'höchstens 24 Stunden, prüft portal_inbox_guard',
  'portal_inbox_attachment.decided_at': 'portal_inbox_attachment_decision_check',
  'portal_inbox_attachment.decided_by_staff_id': 'portal_inbox_attachment_decision_check',
};

describe('ACCESS-TENANT-RLS-001: Zeitpunkt und Urheber beim Anlegen', () => {
  it('kennt jede Tabelle, in der ein Kontakt anlegt', async () => {
    const tabellen = await mitAdminVerbindung((admin) =>
      admin.$queryRawUnsafe<Array<{ tabelle: string }>>(
        `SELECT DISTINCT polrelid::regclass::text AS tabelle FROM pg_policy
          WHERE polcmd = 'a' AND pg_get_expr(polwithcheck, polrelid) ~ 'contact|CLIENT_CONTACT'`,
      ),
    );
    expect(ALLE.map(([tabelle]) => tabelle).sort()).toEqual(tabellen.map((t) => t.tabelle).sort());
  });

  it.each(ALLE)(
    'nennt in %s keinen anderen Zeitpunkt und keine andere Person',
    async (tabelle, vor) => {
      const falsch = await alsAngreifer(async (welt) => {
        const versuch = anlegen(welt, tabelle, vor);
        expect(await versuch()).toMatchObject({ zeilen: 1 });
        const frei: string[] = [];
        for (const c of welt.tabellen.get(tabelle)!) {
          if (c.erzeugt || `${tabelle}.${c.spalte}` in KEINE_ANGABE) continue;
          for (const v of falscheAngaben(c)) {
            if ((await versuch(`"${c.spalte}" = ${text(v)}`)).zeilen > 0)
              frei.push(`${c.spalte}: ${v}`);
          }
        }
        return frei;
      });
      expect(falsch).toEqual([]);
    },
  );
});
