// =============================================================================
// Trigger wirken auch auf Zeilen, die der Aufrufer nicht sieht (Umbauplan Etappe 3)
// Fachkatalog: ACCESS-TENANT-RLS-001, GWG-RETENTION-DESTRUCTION-001,
// GWG-IDENTIFICATION-EVIDENCE-001, GWG-REPRESENTATIVE-AUTHORITY-001,
// GWG-BENEFICIAL-OWNERS-001, GWG-ACTIVATION-GATE-001, GWG-PERSON-LINKS-001,
// GWG-SELF-ONBOARDING-001, FIBU-NACHWEIS-001, TCMS-NACHWEIS-001,
// CLIENT-OFFBOARDING-001, INV-LIFECYCLE-FREEZE-001, RISK-ARCHIVE-SNAPSHOT-001,
// RISK-CONFIDENTIAL-ANALYSIS-001, FORM-SCHEMA-SNAPSHOT-001,
// TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-DEPENDENCY-001, WORKFLOW-LIFECYCLE-001
//
// Verbirgt eine Policy die Zeile, die ein Trigger liest, sperrt oder ändert, muss der
// Vorgang ausgehen wie bei sichtbarer Zeile. Fälle: testing/verborgenfaelle.ts.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { inProbewelt, PERSONEN, text, uuid } from '../testing/probewelt';
import { verborgenprobe, type Ausgang } from '../testing/verborgen';
import { VERBORGENFAELLE, type Fall } from '../testing/verborgenfaelle';

describe.each(Object.entries(VERBORGENFAELLE))('%s', (_, faelle) => {
  let befunde: Record<string, { sichtbar: Ausgang; verborgen: Ausgang }>;
  beforeAll(async () => {
    befunde = await verborgenprobe(faelle);
  });

  it.each(Object.entries<Fall>(faelle))('%s', (name, { ablehnung, danach, sperrt }) => {
    for (const [sicht, ausgang] of Object.entries(befunde[name]!)) {
      if (ablehnung) expect(ausgang.ablehnung ?? 'angenommen', sicht).toMatch(ablehnung);
      else {
        expect(ausgang, sicht).toEqual({
          ablehnung: null,
          danach: danach ? true : null,
          gesperrt: Boolean(sperrt),
        });
      }
    }
  });
});

describe('Funktionen mit Eigentümerrecht, die die Anwendung aufrufen darf', () => {
  const v = (tabelle: string) => text(uuid('vertraulich', tabelle));

  it('Hilfsfunktionen der Trigger geben direkt aufgerufen keine Auskunft und sperren nichts', async () => {
    const auskunft = await inProbewelt(async ({ tx, sql, als }) => {
      await sql(
        `UPDATE gwg_check SET status = 'VERIFIED', destroyed_at = now() WHERE id = ${v('gwg_check')}`,
      );
      await sql(
        `UPDATE document SET gwg_destruction_requested_at = now() WHERE id = ${v('document')}`,
      );
      await sql(
        `UPDATE mandate_offboarding SET completed_at = now() WHERE id = ${v('mandate_offboarding')}`,
      );
      const sperren = () =>
        tx.$queryRawUnsafe(`SELECT g.xmax::text AS g, d.xmax::text AS d, o.xmax::text AS o
          FROM gwg_check g, document d, mandate_offboarding o
         WHERE g.id = ${v('gwg_check')} AND d.id = ${v('document')} AND o.id = ${v('mandate_offboarding')}`);
      const vorher = await sperren();
      await sql('SAVEPOINT aufruf');
      const ergebnis: Record<string, unknown> = {};
      for (const person of PERSONEN) {
        const [zeile] = await als(person, () =>
          tx.$queryRawUnsafe<unknown[]>(`
            SELECT (SELECT to_jsonb(x) FROM app.gwg_check_sperre(${v('gwg_check')}, ${v('gwg_check')}) x)
                || (SELECT to_jsonb(x) FROM app.gwg_beleg_sperre(${v('document')}, NULL) x)
                || (SELECT to_jsonb(x) FROM app.gwg_beleg_zuordnung(${v('document')}, NULL, NULL) x)
                || jsonb_build_object(
                     'beleg', app.gwg_beleg_vorgemerkt(${v('document')}, NULL),
                     'einladung', app.gwg_einladung_vorgemerkt(${v('gwg_onboarding_invite')}),
                     'ueberholt', app.gwg_check_ueberholt(${v('gwg_check')}),
                     'seiten', app.gwg_ausweisseiten(${v('gwg_check')}, NULL) > 0,
                     'uebergabe', app.uebergabe_abgeschlossen(${v('mandate_offboarding')}),
                     'kreis', app.workflow_abhaengigkeit_kreis(${text(uuid('kanzlei', 'tenant'))},
                                ${v('workflow_item')}, ${v('workflow_item')})) AS auskunft`),
        );
        ergebnis[person] = zeile;
      }
      expect(await sperren()).toEqual(vorher);
      return ergebnis;
    });
    const nichts = Object.fromEntries(
      [
        ...['alt_vorhanden', 'festgeschrieben', 'alt_vernichtet', 'zugeordnet', 'vorgemerkt'],
        ...['anderer_mandant', 'beleg', 'einladung', 'ueberholt', 'seiten', 'uebergabe', 'kreis'],
      ].map((feld) => [feld, false]),
    );
    expect(auskunft).toEqual(
      Object.fromEntries(PERSONEN.map((person) => [person, { auskunft: nichts }])),
    );
  });

  it('Wiedervorlagen neutralisiert nur, wer den Mandanten sehen darf', async () => {
    const anzahl = await inProbewelt(async ({ tx, sql, als }) => {
      const neutralisieren = async (vertraulich: boolean) => {
        const ergebnis: Record<string, number> = {};
        for (const person of PERSONEN) {
          await sql('SAVEPOINT person');
          await sql(
            `UPDATE risk_analysis SET vertraulich = ${vertraulich} WHERE id = ${v('risk_analysis')}`,
          );
          await sql(
            `UPDATE client_reminder SET subject = 'Risiko-Recherche: Probe' WHERE id = ${v('client_reminder')}`,
          );
          const [zeile] = await als(person, () =>
            tx.$queryRawUnsafe<
              [{ anzahl: number }]
            >(`SELECT app.neutralize_confidential_risk_reminders(
              ${text(uuid('kanzlei', 'tenant'))}, ${v('risk_analysis')}) AS anzahl`),
          );
          ergebnis[person] = zeile.anzahl;
          await sql('ROLLBACK TO SAVEPOINT person');
        }
        return ergebnis;
      };
      return { vertraulich: await neutralisieren(true), offen: await neutralisieren(false) };
    });
    const erlaubt = ['leitung', 'zustaendig', 'ohneEinzelrecht', 'system'];
    expect(anzahl).toEqual({
      vertraulich: Object.fromEntries(PERSONEN.map((p) => [p, erlaubt.includes(p) ? 1 : 0])),
      offen: Object.fromEntries(PERSONEN.map((p) => [p, 0])),
    });
  });
});
