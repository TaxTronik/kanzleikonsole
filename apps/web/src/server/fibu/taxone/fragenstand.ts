import 'server-only';

// =============================================================================
// Welche Frage in fibu neu ist (K-T01).
// Fachkatalog: FIBU-DIENST-001, PORTAL-INBOX-SUBMISSION-001 (ungeprüfte Entwürfe)
//
// Unter der ID einer Frage steht ihr Verlauf im Postfach. Nennt fibu die ID nicht (Frage
// zu einer Kontobuchung, ./kontofrage.ts) oder geht die Antwort verloren, findet die
// Konsole sie im Vergleich des Fragenstands vor und nach dem Schritt.
// =============================================================================

import { questionOpen } from '@taxone/core/client';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import type { FibuDienst } from '../aktion';
import type { Mandantin } from './rueckfragen';
import { alsSicht } from './sichten';

/** Die Fragenliste in fibu: ID, Belegbezug und ob die Frage noch offen ist. */
export type Fragenstand = ReadonlyMap<string, { offen: boolean; belegId: string | null }>;

export async function fragenstandLesen(dienst: FibuDienst): Promise<Fragenstand> {
  const { daten } = await dienst.rufe(ENDPUNKTE.portalFragenLesen);
  return new Map(
    alsSicht('portalFragenLesen', daten).items.map((frage) => [
      frage.id,
      { offen: questionOpen(frage), belegId: frage.ref?.id ?? null },
    ]),
  );
}

/**
 * Die Frage, die seit `vorher` ohne Verlauf dazugekommen ist: zum selben Beleg, offen.
 * `null`, wenn es keine oder mehrere sind; geraten wird nicht, sonst stünde der Text
 * unter der Frage eines anderen Tabs. Deren Verlauf nimmt sie aus, sobald er besteht.
 */
export async function neueFrageOhneVerlauf(
  dienst: FibuDienst,
  { ctx, actor }: Mandantin,
  vorher: Fragenstand,
  belegId: string | null,
): Promise<string | null> {
  const neu = [...(await fragenstandLesen(dienst))]
    .filter(([id, frage]) => !vorher.has(id) && frage.offen && frage.belegId === belegId)
    .map(([id]) => id);
  if (neu.length === 0) return null;
  const verlaeufe = await withTenantContext(ctx, (tx) =>
    tx.portalInboxThread.findMany({
      where: { id: { in: neu }, tenantId: actor.tenantId, clientId: actor.clientId },
      select: { id: true },
    }),
  );
  const vorhanden = new Set(verlaeufe.map((thread) => thread.id));
  const ohneVerlauf = neu.filter((id) => !vorhanden.has(id));
  return ohneVerlauf.length === 1 ? ohneVerlauf[0]! : null;
}
