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
// Dazu kommt, was fibu zu einer angenommenen Datei sagt (FP-A7-17): Ein Kontoauszug ist
// nicht übernommen, weil es an der Datei liegt, oder zu einer Datei gibt es einen
// Hinweis. Das steht BELEGERGEBNIS_TAGE nach der Annahme, längstens bis die Kanzlei es als
// erledigt vermerkt.
//
// Die Texte sagen, was die Mandantin tun muss (meist nichts); die Gründe im
// Einzelnen sieht die Kanzlei (server/fibu/uebergabe.ts). „Folgt von selbst“ steht nur
// bei einem Ausfall, der noch keinen Tag dauert: Danach kann es an der einzelnen Datei
// liegen, etwa weil der Speicher sie nicht mehr lesen kann.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import {
  FIBU_BELEG_AUSFAELLE,
  nichtUebergebeneBelege,
  type FibuUebergabeGrund,
} from '@taxtronik/db/fibu-bindung';
import { auszugsergebnisText } from './auszugsergebnis';

/** So viele Dateien nennt die Seite; darüber hinaus nur die Zahl. */
export const BELEGMELDUNGEN_ANZEIGE = 10;
/** So lange stehen Abweisung und Hinweis zu einer angenommenen Datei. */
export const BELEGERGEBNIS_TAGE = 14;

const TAG_MS = 24 * 60 * 60_000;
/**
 * Ein Ausfall gilt als dauerhaft, wenn die Datei einen Tag alt ist und so viele Versuche in
 * Folge gescheitert sind (alle der Warteschlange, zusammen gut zwei Stunden).
 */
const DAUERHAFT_AB_VERSUCHEN = 8;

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
  abgewiesen:
    'Die Datei hat die Virenprüfung nicht bestanden und ist gesperrt. Bitte laden Sie ein sauberes Exemplar hoch.',
  nichtLesbar:
    'Die Datei lässt sich in der Ablage nicht mehr lesen. Ihre Kanzlei sieht das und klärt es. Bitte bewahren Sie Ihr Original auf und laden Sie die Datei nur noch einmal hoch, wenn Ihre Kanzlei Sie darum bittet.',
} as const;

const JE_GRUND: Partial<Record<FibuUebergabeGrund, string>> = {
  BANKKONTO_FEHLT: BELEGMELDUNG_TEXTE.bankkontoFehlt,
  BANKKONTO_ABWEICHEND: BELEGMELDUNG_TEXTE.bankkontoAbweichend,
  NICHT_SAUBER: BELEGMELDUNG_TEXTE.abgewiesen,
  DATEI_FEHLT: BELEGMELDUNG_TEXTE.nichtLesbar,
  DATEI_ABWEICHUNG: BELEGMELDUNG_TEXTE.nichtLesbar,
  ...Object.fromEntries(FIBU_BELEG_AUSFAELLE.map((g) => [g, BELEGMELDUNG_TEXTE.verzoegert])),
};

/** Text der Mandantin zu einem nicht übergebenen Beleg; ohne Grund steht die Übergabe aus. */
function belegmeldungText(grund: string | null, abgelehnt: boolean, dauerhaft: boolean): string {
  if (grund === null) {
    return abgelehnt ? BELEGMELDUNG_TEXTE.inKlaerung : BELEGMELDUNG_TEXTE.verzoegert;
  }
  if (dauerhaft && (FIBU_BELEG_AUSFAELLE as readonly string[]).includes(grund)) {
    return grund === 'SPEICHER' ? BELEGMELDUNG_TEXTE.nichtLesbar : BELEGMELDUNG_TEXTE.inKlaerung;
  }
  return Object.hasOwn(JE_GRUND, grund)
    ? JE_GRUND[grund as FibuUebergabeGrund]!
    : BELEGMELDUNG_TEXTE.inKlaerung;
}

interface Belegstand {
  readonly uebergabeGrund: string | null;
  readonly uebergabeVersuche: number;
  readonly releasedAt: Date | null;
  readonly uebergabeAbgewiesen: string | null;
  readonly uebergabeHinweis: string | null;
  readonly document: { readonly createdAt: Date };
}

/** Eine ausstehende Übergabe geht vor; sonst gilt, was fibu zur Datei gesagt hat. */
function textZu(z: Belegstand, jetzt: Date): string {
  const ergebnis =
    z.uebergabeGrund === null
      ? auszugsergebnisText(z.uebergabeAbgewiesen, z.uebergabeHinweis)
      : null;
  if (ergebnis === null) {
    const dauerhaft =
      z.uebergabeVersuche >= DAUERHAFT_AB_VERSUCHEN &&
      jetzt.getTime() - z.document.createdAt.getTime() >= TAG_MS;
    return belegmeldungText(z.uebergabeGrund, z.releasedAt !== null, dauerhaft);
  }
  return z.uebergabeAbgewiesen === null ? ergebnis : `Nicht übernommen: ${ergebnis}`;
}

/** Meldungen zu den eigenen Dateien des Mandanten der Portal-Sitzung, neueste zuerst. */
export async function belegmeldungenTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
  jetzt: Date = new Date(),
): Promise<Belegmeldungen> {
  const seit = new Date(jetzt.getTime() - BELEGERGEBNIS_TAGE * TAG_MS);
  const where = {
    tenantId: bezug.tenantId,
    clientId: bezug.mandantId,
    vonArt: 'MANDANT',
    document: { deletedAt: null, sharedWithClientAt: { not: null } },
    OR: [
      nichtUebergebeneBelege(jetzt),
      {
        fibuSubject: 'BELEG',
        releasedAt: null,
        erledigtAm: null,
        fibuAngenommenAm: { gte: seit },
        OR: [{ uebergabeAbgewiesen: { not: null } }, { uebergabeHinweis: { not: null } }],
      },
    ],
  } satisfies Prisma.FibuDocumentReferenceWhereInput;
  const gesamt = await tx.fibuDocumentReference.count({ where });
  if (gesamt === 0) return { meldungen: [], gesamt };
  const zeilen = await tx.fibuDocumentReference.findMany({
    where,
    orderBy: [{ document: { createdAt: 'desc' } }, { id: 'desc' }],
    take: BELEGMELDUNGEN_ANZEIGE,
    select: {
      id: true,
      uebergabeGrund: true,
      uebergabeVersuche: true,
      uebergabeAbgewiesen: true,
      uebergabeHinweis: true,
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
      text: textZu(z, jetzt),
    })),
  };
}
