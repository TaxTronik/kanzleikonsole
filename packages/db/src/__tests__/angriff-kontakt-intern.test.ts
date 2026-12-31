// =============================================================================
// Angriff als Kontakt: interne Angaben der Kanzlei zum eigenen Mandanten.
//
// Die Policies geben ganze Zeilen frei. Was die Portalseiten daraus weglassen, liest ein
// Kontakt mit beliebigem SQL trotzdem.
// Fachkatalog: ACCESS-TENANT-RLS-001, DOC-PORTAL-SHARING-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { fuellung, KONTEXT, text, uuid, zeile } from '../testing/probewelt';
import { alsAngreifer, EIGENER, herrichten, KANZLEI } from './angriff-kontakt-welt';

/** Spalten, die keine Portalseite zeigt und kein Portalweg für seine Prüfung braucht. */
const INTERN: Record<string, string[]> = {
  appointment: ['notes'],
  client: ['internal_notes', 'priority', 'vertraulich', 'datev_no', 'addison_no'],
  form_submission: ['review_notes', 'reviewed_by_staff'],
  tax_filing: ['internal_note'],
  tax_notice: [
    ...['review_notes', 'reviewed_by', 'internal_risk_deadline', 'manual_review_reason'],
    ...['delivery_evidence_note', 'access_evidence_note', 'appeal_reason', 'legal_final_reason'],
  ],
};

describe('Angriff als Kontakt: interne Angaben zum eigenen Mandanten', () => {
  // Die Suite greift über die Rolle der Kanzlei an. Policies kennen keine Spalten; erst die
  // Spaltenrechte der Portalrolle halten diese Angaben zurück (portalrolle-rechte.test.ts).
  it.each(Object.entries(INTERN))(
    'interne Spalten in %s hält nur die Anwendung zurück',
    async (tabelle, spalten) => {
      const gelesen = await alsAngreifer(async ({ angriff, tabellen }) => {
        const alle = tabellen.get(tabelle)!;
        const frei: string[] = [];
        for (const spalte of spalten) {
          const c = alle.find((s) => s.spalte === spalte)!;
          const e = await angriff(
            KONTEXT.kontakt,
            `SELECT "${spalte}" FROM public."${tabelle}"
            WHERE ${zeile(alle, 'vertraulich')} AND "${spalte}" IS NOT NULL`,
            // Die Probewelt lässt freiwillige Angaben leer.
            herrichten(
              `UPDATE public."${tabelle}" SET "${spalte}" = ${text(fuellung(c, 'vertraulich'))}
              WHERE ${zeile(alle, 'vertraulich')}`,
            ),
          );
          if (e.zeilen > 0) frei.push(spalte);
        }
        return frei;
      });
      expect(gelesen).toEqual(spalten);
    },
  );

  it('sieht einen Bescheid nicht, den die Kanzlei noch prüft und nicht freigegeben hat', async () => {
    const e = await alsAngreifer(({ angriff }) =>
      angriff(
        KONTEXT.kontakt,
        `SELECT id, assessed_amount, pay_amount, appeal_deadline FROM tax_notice`,
        herrichten(
          `UPDATE tax_filing SET shared_with_client = false`,
          `UPDATE document SET shared_with_client_at = NULL, form_submission_id = NULL,
             form_field_key = NULL, origin = 'STAFF_UPLOAD'`,
          `DELETE FROM client_interaction`,
          `UPDATE tax_notice SET status = 'NEU'`,
        ),
      ),
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });

  // Gewollt (ACCESS-TENANT-RLS-001): Nachweise aus dem Tax-CMS nennen auch Ausgeschiedene und
  // Personen ohne heutigen Zugriff. Es bleibt bei Kennung und Anzeigename.
  it('erhält zu einer bekannten Kennung den Namen und sonst nichts über die Person', async () => {
    const e = await alsAngreifer(({ angriff }) =>
      angriff(
        KONTEXT.kontakt,
        `SELECT * FROM app.portal_staff_names(ARRAY['${uuid('offen', 'staff_user')}']::uuid[])`,
        herrichten(
          `DELETE FROM client_responsibility WHERE client_id = '${EIGENER}'
              AND tenant_id = '${KANZLEI}' AND staff_id = '${uuid('offen', 'staff_user')}'`,
        ),
      ),
    );
    expect(e.inhalt).toEqual([
      { staff_id: uuid('offen', 'staff_user'), full_name: expect.any(String) },
    ]);
  });
});
