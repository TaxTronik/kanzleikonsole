'use server';

// =============================================================================
// Belegsuche der Buchungswerkbank (A4, ADR 0016)
// Fachkatalog: FIBU-DIENST-001, FIBU-NACHWEIS-001 (Konsole, ungeprüfte Entwürfe)
//
// Die Werkbank lädt nur die neuesten Belege. Ältere findet diese Suche: fibu
// blättert nach Eingangstag und sucht in der Belegreferenz (`belegeLesen`); nach
// dem Titel sucht die Konsole, weil fibu ihn nicht kennt. Angeboten wird nur, was
// die Konsole selbst an fibu gebunden hat (`belege/dokumente.ts`). Die Aktion liest
// nur (`nurLesen`); zugeordnet wird beim Speichern der Buchung.
// =============================================================================

import { withTenantContext } from '@taxtronik/db/tenant-context';
import { BelegeQuerySchema, ENDPUNKTE } from '@taxtronik/fibu-contract';
import { listPageCount } from '@/lib/list-page';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';
import {
  belegeNachTitelTx,
  dokumenteZuReferenzenTx,
  referenzSchluessel,
} from '../belege/dokumente';
import type { Belegtreffer } from '../buchungen/[batchId]/_workbench/typen';

export async function belegeSuchenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    nurLesen: true,
    parse: () => parseActionInput(BelegeQuerySchema, input),
    vorbereiten: async (tx, k, filter) => {
      const bezug = { tenantId: k.g.tenantId, mandantId };
      const { suche, von, bis, seite = 1 } = filter;
      return {
        ctx: k.g.ctx,
        bezug,
        nachTitel:
          suche === undefined
            ? null
            : await belegeNachTitelTx(tx, bezug, { suche, von, bis, seite }),
      };
    },
    aufruf: async (dienst, { suche, von, bis, seite = 1 }, { ctx, bezug, nachTitel }) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.belegeLesen, {
        query: { suche, von, bis, seite: String(seite) },
      });
      const dokumente = await withTenantContext(ctx, (tx) =>
        dokumenteZuReferenzenTx(
          tx,
          bezug,
          daten.documents.map((beleg) => beleg.beleg),
        ),
      );
      const belege = new Map<string, Belegtreffer>();
      for (const { beleg, logicalReference, allocations } of daten.documents) {
        const dokument = dokumente.get(referenzSchluessel(beleg));
        if (!dokument) continue;
        belege.set(dokument.id.toLowerCase(), {
          dokumentId: beleg.dokumentId,
          titel: dokument.titel,
          referenz: logicalReference,
          aufteilungen: allocations,
        });
      }
      for (const { id, titel } of nachTitel?.treffer ?? []) {
        const schluessel = id.toLowerCase();
        if (belege.has(schluessel)) continue;
        belege.set(schluessel, { dokumentId: id, titel, referenz: null, aufteilungen: 0 });
      }
      return {
        belege: [...belege.values()],
        seite,
        seiten: Math.max(
          listPageCount(nachTitel?.total ?? 0, nachTitel?.pageSize ?? 0),
          listPageCount(daten.total ?? 0, daten.pageSize ?? 0),
        ),
      };
    },
  });
}
