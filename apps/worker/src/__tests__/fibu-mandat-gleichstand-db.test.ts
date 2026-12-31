// =============================================================================
// Aktives Mandat bei der Ablage aus fibu: mandantMangel (fibu/ablage.ts) und
// app.enforce_client_active_for_document (Befund B4)
// Fachkatalog: GWG-ACTIVATION-GATE-001, FIBU-NACHWEIS-001
// =============================================================================

import { expect, it, vi } from 'vitest';
import { dbFehler } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { einfuegen, inProbewelt, KONTEXT, uuid } from '@taxtronik/db/testing/probewelt';
import { mandantMangel } from '../fibu/ablage';

vi.setConfig({ testTimeout: 60_000 });

const FAELLE = [true, false].flatMap((zugelassen) =>
  [true, false].map((anonymisiert) => ({ zugelassen, anonymisiert })),
);

dbSuite('Aktives Mandat bei der Ablage aus fibu', () => {
  it('die Anwendung lässt nichts zu, was die Datenbank abweist', async () => {
    const [tenantId] = KONTEXT.system;
    const clientId = uuid('vertraulich', 'client');
    const urteile = await inProbewelt(async ({ sql, als, mitTriggern, tabellen, tx }) => {
      await sql(`DELETE FROM document WHERE id = '${uuid('vertraulich', 'document')}'`);
      const anlegen = einfuegen(tabellen.get('document')!, 'vertraulich');
      const ergebnis = [];
      for (const { zugelassen, anonymisiert } of FAELLE) {
        await sql(`UPDATE client SET allow_active = ${zugelassen},
          anonymized_at = ${anonymisiert ? 'now()' : 'NULL'} WHERE id = '${clientId}'`);
        await sql('SAVEPOINT versuch');
        await mitTriggern('document', 'document_client_active_check');
        const datenbank = await als('system', () => sql(anlegen)).then(
          () => null,
          (ablehnung: unknown) => dbFehler(ablehnung),
        );
        await sql('ROLLBACK TO SAVEPOINT versuch');
        const anwendung = await als('system', () => mandantMangel(tx, tenantId, clientId));
        ergebnis.push({ zugelassen, anonymisiert, anwendung, datenbank });
      }
      return ergebnis;
    });
    const abgewiesen = expect.objectContaining({
      meldung: expect.stringContaining('ist nicht aktiv (GwG-Schranke)'),
    });
    expect(urteile).toEqual([
      // Die Datenbank kennt nur allow_active; die Anonymisierung prüft hier die Anwendung.
      { zugelassen: true, anonymisiert: true, anwendung: 'MANDANT_INAKTIV', datenbank: null },
      { zugelassen: true, anonymisiert: false, anwendung: null, datenbank: null },
      {
        zugelassen: false,
        anonymisiert: true,
        anwendung: 'MANDANT_INAKTIV',
        datenbank: abgewiesen,
      },
      {
        zugelassen: false,
        anonymisiert: false,
        anwendung: 'MANDANT_INAKTIV',
        datenbank: abgewiesen,
      },
    ]);
  });
});
