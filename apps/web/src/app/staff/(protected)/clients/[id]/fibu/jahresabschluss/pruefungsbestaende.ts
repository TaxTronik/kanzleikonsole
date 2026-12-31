import 'server-only';

// =============================================================================
// Prüfungsbestände zur Auswahl für das Prüfdossier (FP-V4-N02)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole); im Dienst FIBU-BP-SIM-001
// (ungeprüfte Entwürfe)
//
// Die Auswahl liest die Ablage der Konsole, nicht `snapshotList` aus `pruefungenLesen`
// (je Fall höchstens 50 Bestände, seitenweise): Jeder Bestand kommt als Datei der Klasse
// PRUEFMANIFEST über die Abholung und ist in `fibu_document_reference` mit seinem
// Bezug (Art PRUEFUNG, Kennung des Bestands) an den Mandanten gebunden. Zeitraum und
// Umfang der Prüfung stehen dort nicht; ob ein Bestand in den Exportzeitraum passt und
// noch vollständig ist, prüft fibu bei der Anforderung.
// =============================================================================

import type { TxClient } from '@taxtronik/db';

export interface Pruefungsbestand {
  /** Kennung des Bestands in fibu (`snapshotId`). */
  readonly id: string;
  /** Zeitpunkt der Ablage in der Konsole (ISO). */
  readonly abgelegtAm: string;
}

export interface Pruefungsbestaende {
  /** Jüngste zuerst. */
  readonly liste: readonly Pruefungsbestand[];
  /** Es gibt ältere, die in `liste` fehlen. */
  readonly gekuerzt: boolean;
}

/** Tägliche Schnellprüfungen legen je Änderung einen Bestand ab; ältere sind kaum gemeint. */
const MAX_BESTAENDE = 100;

/** Die jüngsten abgelegten Prüfungsbestände des Mandanten. */
export async function pruefungsbestaendeTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
): Promise<Pruefungsbestaende> {
  const zeilen = await tx.fibuDocumentReference.findMany({
    where: {
      tenantId: bezug.tenantId,
      clientId: bezug.mandantId,
      fibuSubject: 'ABHOLUNG',
      fibuAblageklasse: 'PRUEFMANIFEST',
      fibuBezugArt: 'PRUEFUNG',
      document: { deletedAt: null },
    },
    select: { fibuBezugId: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_BESTAENDE + 1,
  });
  return {
    liste: zeilen
      .slice(0, MAX_BESTAENDE)
      .flatMap(({ fibuBezugId, createdAt }) =>
        fibuBezugId === null ? [] : [{ id: fibuBezugId, abgelegtAm: createdAt.toISOString() }],
      ),
    gekuerzt: zeilen.length > MAX_BESTAENDE,
  };
}
