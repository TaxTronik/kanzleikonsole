// =============================================================================
// Sperre gebundener Dokumente in der Web-App (fibu-Anbindung F6; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf). Muster:
// server/tcms/durchfuehrung/sperre.ts.
//
// Verweist fibu auf ein Dokument (offene Bindung in fibu_document_reference:
// Beleg zur Auswertung oder abgeholte Datei), sperrt die Datenbank für jede
// Rolle das Löschen, eine neue Version, das Umklassifizieren in einen
// ausgeschlossenen Rahmen und den Mandantenwechsel (Fehlerart
// FIBU_DOCUMENT_LOCKED, restrict_violation). Die Web-App erkennt das vorab
// und antwortet mit festen Texten statt mit einem Datenbankfehler:
//   - Löschen der Ablage (documents/actions.ts, auch als Auswahl),
//   - Umklassifizieren (server/documents/retag.ts; nur Wechsel in einen
//     ausgeschlossenen Rahmen und der Re-Store mit neuer Version),
//   - neue Version (api/staff/documents/[id]/new-version/commit, 409; die
//     Rückfallebene der Datenbank bildet die Route ebenfalls auf 409 ab).
// Einen Mandantenwechsel eines Dokuments bietet die Web-App nicht an; dort
// greift allein die Datenbank. Die GwG-Vernichtung betrifft gebundene
// Dokumente nie: Eine Bindung entsteht nur außerhalb von GWG_EVIDENCE, und ein
// Wechsel dorthin ist gesperrt.
//
// Bewusst ohne weitere Importe: Die Dokumentpfade und ihre Tests sollen keine
// fibu-Abhängigkeiten (Client, Konfiguration) laden.
// =============================================================================

import type { TxClient } from '@taxtronik/db';

/**
 * Klassifikationen, in die ein gebundenes Dokument nie wechselt; dieselbe
 * Liste prüfen app.guard_fibu_document_reference beim Binden und
 * document_fibu_reference_scope_guard bei jeder Änderung.
 */
export const FIBU_BINDUNG_AUSGESCHLOSSEN = ['GWG_EVIDENCE', 'PERSONNEL', 'STAFF_PRIVATE'] as const;

/** Löschen gesperrt (Ablage, Auswahl). */
export const FIBU_LOESCHSPERRE =
  'Dieses Dokument ist in der Finanzbuchführung verknüpft (Beleg oder abgelegte Datei) und kann nicht gelöscht werden, solange die Verknüpfung besteht.';

/** Neue Version gesperrt (Versions-Route). */
export const FIBU_VERSIONSSPERRE =
  'Dieses Dokument ist in der Finanzbuchführung verknüpft (Beleg oder abgelegte Datei); eine neue Version würde den Verweis verändern. Laden Sie die neue Fassung als eigenes Dokument hoch.';

/** Umklassifizieren gesperrt (Ablage). */
export const FIBU_UMKLASSIFIZIERUNGSSPERRE =
  'Dieses Dokument ist in der Finanzbuchführung verknüpft (Beleg oder abgelegte Datei). GwG-, Personal- und private Mitarbeiterunterlagen können nicht verknüpft sein, und eine Umklassifizierung mit neuer Version würde den Verweis verändern. Die Umklassifizierung ist gesperrt, solange die Verknüpfung besteht.';

/** Klassifikation, in die ein gebundenes Dokument nie wechseln darf. */
export function istFibuAusgeschlossen(klassifikation: string): boolean {
  return (FIBU_BINDUNG_AUSGESCHLOSSEN as readonly string[]).includes(klassifikation);
}

/**
 * Offene Bindung an fibu? Als eigenes Statement NACH der Sperre der
 * Dokumentzeile aufrufen (wie die GwG- und Tax-CMS-Prüfung): Unter READ
 * COMMITTED sieht erst ein neues Statement eine Bindung, die während des
 * Wartens auf die Sperre committet wurde; eine spätere Bindung wartet
 * ihrerseits auf die Dokumentsperre (der Guard sperrt FOR SHARE).
 */
export async function istFibuGebundenTx(tx: TxClient, documentId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ gebunden: boolean }>>`
    SELECT EXISTS (
      SELECT 1
        FROM fibu_document_reference r
       WHERE r.document_id = ${documentId}::uuid
         AND r.released_at IS NULL
    ) AS gebunden
  `;
  return rows[0]?.gebunden === true;
}
