import 'server-only';

// =============================================================================
// Was aus hochgeladenen Dateien geworden ist, für die Mandantin (FP-A7-16)
// Fachkatalog: FIBU-NACHWEIS-001, FIBU-PORTAL-001 (ungeprüfte Entwürfe)
//
// Die Auswertung kommt nach dem Hochladen (server/fibu/taxone/eingang.ts). Übernimmt
// fibu eine Datei nicht, stand das bisher nur in der Arbeitsliste der Kanzlei.
// Hier liest das Portal dieselbe Auswahl (nichtUebergebeneBelege) für die eigenen
// Dateien der Mandantin: von einer Kontaktperson dieses Mandanten hochgeladen, im
// Portal sichtbar, nicht gelöscht. Ein Beleg verschwindet, sobald er übergeben
// ist oder die Kanzlei ihn als erledigt vermerkt.
//
// Die Texte sagen, was die Mandantin tun muss (meist nichts); die Gründe im
// Einzelnen sieht die Kanzlei (server/fibu/uebergabe.ts).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import {
  FIBU_BELEG_AUSFAELLE,
  nichtUebergebeneBelege,
  type FibuUebergabeGrund,
} from '@taxtronik/db/fibu-bindung';

/** So viele Dateien nennt die Seite; darüber hinaus nur die Zahl. */
export const BELEGMELDUNGEN_ANZEIGE = 10;

export interface Belegmeldung {
  readonly id: string;
  readonly titel: string;
  readonly hochgeladenAm: Date;
  readonly text: string;
}

export interface Belegmeldungen {
  readonly meldungen: readonly Belegmeldung[];
  readonly gesamt: number;
}

export const BELEGMELDUNG_TEXTE = {
  bankkontoFehlt:
    'Ihre Kanzlei muss erst das Bankkonto einrichten. Bitte laden Sie den Kontoauszug nicht noch einmal hoch.',
  bankkontoAbweichend:
    'Der Kontoauszug gehört zu einem anderen Konto, als Ihre Kanzlei eingerichtet hat. Ihre Kanzlei prüft das. Bitte laden Sie ihn nicht noch einmal hoch.',
  verzoegert:
    'Die Auswertung verzögert sich und folgt von selbst. Bitte laden Sie die Datei nicht noch einmal hoch.',
  inKlaerung:
    'Die Datei ist noch nicht in der Buchhaltung angekommen. Ihre Kanzlei sieht das und klärt es.',
} as const;

const JE_GRUND: Partial<Record<FibuUebergabeGrund, string>> = {
  BANKKONTO_FEHLT: BELEGMELDUNG_TEXTE.bankkontoFehlt,
  BANKKONTO_ABWEICHEND: BELEGMELDUNG_TEXTE.bankkontoAbweichend,
  ...Object.fromEntries(FIBU_BELEG_AUSFAELLE.map((g) => [g, BELEGMELDUNG_TEXTE.verzoegert])),
};

/** Text der Mandantin zu einem nicht übergebenen Beleg; ohne Grund steht die Übergabe aus. */
export function belegmeldungText(grund: string | null, abgelehnt: boolean): string {
  if (grund === null) {
    return abgelehnt ? BELEGMELDUNG_TEXTE.inKlaerung : BELEGMELDUNG_TEXTE.verzoegert;
  }
  return Object.hasOwn(JE_GRUND, grund)
    ? JE_GRUND[grund as FibuUebergabeGrund]!
    : BELEGMELDUNG_TEXTE.inKlaerung;
}

/** Meldungen zu den eigenen Dateien des Mandanten der Portal-Sitzung, neueste zuerst. */
export async function belegmeldungenTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
  jetzt: Date = new Date(),
): Promise<Belegmeldungen> {
  const where = {
    tenantId: bezug.tenantId,
    clientId: bezug.mandantId,
    vonArt: 'MANDANT',
    document: { deletedAt: null, sharedWithClientAt: { not: null } },
    ...nichtUebergebeneBelege(jetzt),
  };
  const gesamt = await tx.fibuDocumentReference.count({ where });
  if (gesamt === 0) return { meldungen: [], gesamt };
  const zeilen = await tx.fibuDocumentReference.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: BELEGMELDUNGEN_ANZEIGE,
    select: {
      id: true,
      uebergabeGrund: true,
      releasedAt: true,
      document: { select: { title: true, createdAt: true } },
    },
  });
  return {
    gesamt,
    meldungen: zeilen.map((z) => ({
      id: z.id,
      titel: z.document.title,
      // Jede Wiederholung bindet neu; hochgeladen wurde das Dokument.
      hochgeladenAm: z.document.createdAt,
      text: belegmeldungText(z.uebergabeGrund, z.releasedAt !== null),
    })),
  };
}
