import 'server-only';

// =============================================================================
// Titel der Belege eines Stapels aus der Konsole (F6, ADR 0016; fibu ADR 0001 §3.4)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole, ungeprüfter Entwurf)
//
// fibu kennt Belege nur als Referenz (`dokumentId`, `versionId`, `sha256`);
// Titel und Ablage liegen in der Konsole. Gelesen wird in einer kurzen
// Tenant-Transaktion mit dem Akteur der Seite (`fibuTenantLesen`, RLS gilt)
// über dieselbe Bindungsprüfung wie die Belegseite
// (`belege/dokumente.ts`: Bindung in `fibu_document_reference` für Tenant,
// Mandant, Dokument und Version, Dokument nicht gelöscht). Was hier fehlt,
// bietet die Werkbank nicht zur Zuordnung an und zeigt es ohne Titel.
// Belegvorschläge (`documentMatches`) nennen nur die Dokument-ID; ihr Titel
// steht bereit, wenn dasselbe Dokument unter den Referenzen des Stapels
// gebunden ist.
// =============================================================================

import { fibuTenantLesen, type FibuMandantSeite } from '@/server/fibu/seite';
import {
  dokumenteZuReferenzenTx,
  referenzSchluessel,
  type DokumentReferenz,
} from '../../belege/dokumente';
import type { Belegtitel } from './_workbench/typen';

/** Titel je Dokument-ID (klein geschrieben) für die gebundenen Referenzen. */
export async function belegtitelLesen(
  seite: FibuMandantSeite,
  referenzen: readonly DokumentReferenz[],
): Promise<Belegtitel> {
  if (referenzen.length === 0) return {};
  const dokumente = await fibuTenantLesen(seite, (tx) =>
    dokumenteZuReferenzenTx(
      tx,
      { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId },
      referenzen,
    ),
  );
  const titel: Record<string, string> = {};
  for (const referenz of referenzen) {
    const dokument = dokumente.get(referenzSchluessel(referenz));
    if (dokument) titel[referenz.dokumentId.toLowerCase()] = dokument.titel;
  }
  return titel;
}
