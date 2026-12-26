import 'server-only';

// =============================================================================
// Belege, die fibu nicht übernommen hat (FP-A9-10), und Hinweise zu Kontoauszügen
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole, ungeprüfter Entwurf)
//
// Die Übergabe und jede Wiederholung gehören dem Worker (jobs/fibu-belege.ts,
// jobs/fibu-belege-nachreichen.ts). Hier liest die Kanzlei, welche Belege bei
// fibu fehlen (nie angekommen oder nach einer Wiederherstellung verloren) und
// warum: dieselbe Auswahl, die der Worker als Rückstand zählt
// (nichtUebergebeneBelege), eingeschränkt auf die zugreifbaren Mandanten.
// Gründe sind feste Codes; die Texte stehen hier, nie Texte des Dienstes.
//
// Zwei Wege heraus, beide ein Vermerk an der Bindung:
//   erneut übergeben  der Worker sendet den Beleg einmal, auch wenn die Grenze der
//                     Versuche erreicht ist: sofort über den Auftrag, den die Aktion
//                     danach einreiht (./belege.ts), sonst mit seinem nächsten Lauf
//   erledigt          nur nach einer Ablehnung: Die Kanzlei übergibt den Beleg
//                     nicht mehr (er ist zum Beispiel anders erfasst)
//
// Hinweise zu Kontoauszügen (FP-A7-17): fibu hat die Datei angenommen, aber nicht
// übernommen, weil es an ihr liegt, oder mit einem Hinweis übernommen. Eine erneute
// Übergabe brächte dasselbe Ergebnis; die Kanzlei vermerkt den Hinweis als erledigt.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { fibuBelegAuftrag, type FibuBelegJob } from '@taxtronik/config/job-queues';
import type { TxClient } from '@taxtronik/db';
import {
  FIBU_BELEG_ABGELEHNT,
  FIBU_BELEG_AUSZUGSHINWEIS,
  FIBU_BELEG_BANKKONTO,
  nichtUebergebeneBelege,
  type FibuUebergabeGrund,
} from '@taxtronik/db/fibu-bindung';
import { ActionError } from '@/server/actions/action-error';
import { audit, type AuditActor } from '@/server/actions/audit';
import { auszugsergebnisText } from './taxone/auszugsergebnis';

/** So viele Belege nennt die Seite; darüber hinaus nur die Zahl. */
export const NICHT_UEBERGEBEN_ANZEIGE = 50;

export interface NichtUebergebenerBeleg {
  readonly id: string;
  readonly mandant: { readonly id: string; readonly name: string };
  readonly dokument: { readonly id: string; readonly titel: string };
  /** Ablage des Dokuments; jede Wiederholung bindet neu. */
  readonly eingereichtAm: Date;
  readonly grund: string;
  /** Versuche in Folge mit diesem Grund. */
  readonly versuche: number;
  /** fibu hat abgelehnt: Das Dokument ist frei, die Kanzlei kann den Eintrag erledigen. */
  readonly abgelehnt: boolean;
  /** Es liegt am Bankkonto des Mandanten: Erst einrichten, dann erneut übergeben. */
  readonly bankkonto: boolean;
  /** `angefordert`: der Worker übergibt, spätestens mit dem nächsten Lauf; `null`: Mandant ruht. */
  readonly erneut: 'moeglich' | 'angefordert' | null;
}

export interface NichtUebergebeneBelege {
  readonly belege: readonly NichtUebergebenerBeleg[];
  readonly gesamt: number;
}

const AUSFALL = 'Die Finanzbuchführung war nicht erreichbar. Die Konsole versucht es weiter.';
const VERTRAG =
  'Die Antwort der Finanzbuchführung passte nicht zur Anfrage. Bitte Administrator informieren.';
const DATEI =
  'Die Datei fehlt im Dokumentenspeicher oder ist verändert und ist aus der Sicherung zu holen. Bitte Administrator informieren.';
const NICHT_LESBAR = 'Die Finanzbuchführung nimmt diesen Beleg nicht an. Bitte Inhalt prüfen.';

export const UEBERGABE_TEXTE: Readonly<Record<FibuUebergabeGrund, string>> = {
  DIENST: AUSFALL,
  SPEICHER:
    'Die Datei ließ sich nicht aus dem Dokumentenspeicher lesen. Die Konsole versucht es weiter. Bleibt es dabei, bitte Administrator informieren: Die Datei ist dann aus der Sicherung zu holen.',
  INTERN:
    'Bei der Übergabe trat ein Fehler auf. Die Konsole versucht es weiter. Bleibt es dabei, bitte Administrator informieren.',

  BANKKONTO_FEHLT:
    'Für den Kontoauszug fehlt ein Bankkonto oder bei mehreren das Standardkonto. Bitte zuerst einrichten, dann erneut übergeben.',
  BANKKONTO_ABWEICHEND:
    'Der Kontoauszug nennt eine andere IBAN als das Bankkonto, in das eingelesen wird. Bitte zuerst das Bankkonto prüfen, dann erneut übergeben.',
  IDEMPOTENZ_ABWEICHUNG:
    'Die Finanzbuchführung führt den Beleg mit anderem Inhalt. Bitte Administrator informieren.',
  TAXONE_ABGELEHNT: NICHT_LESBAR,
  KONFLIKT: NICHT_LESBAR,
  UNGUELTIG: NICHT_LESBAR,
  NICHT_GEFUNDEN: 'Für den Mandanten ist keine Buchhaltung eingerichtet.',
  NICHT_BERECHTIGT:
    'Die Finanzbuchführung hat den Zugriff verweigert. Bitte Administrator informieren.',
  PROTOKOLL: VERTRAG,

  AUFTRAG_UNGUELTIG: VERTRAG,
  VERSION_UNBEKANNT: 'Die übergebene Version des Dokuments gibt es nicht mehr.',
  DOKUMENT_GELOESCHT: 'Das Dokument ist gelöscht.',
  DOKUMENT_AUSGESCHLOSSEN: 'Dokumente dieser Klassifikation gehen nicht an die Finanzbuchführung.',
  NICHT_SAUBER: 'Die Virenprüfung der Datei ist nicht abgeschlossen oder hat einen Fund gemeldet.',
  HASH_ABWEICHUNG:
    'Die Prüfsumme der Übergabe passt nicht zum Dokument. Bitte Administrator informieren.',
  ZU_GROSS: 'Die Datei ist zu groß.',
  NICHT_NEUESTE_VERSION: 'Es gibt eine neuere Version des Dokuments.',
  URHEBER_UNBEKANNT: 'Es ist nicht mehr erkennbar, wer den Beleg eingereicht hat.',
  MANDANT_UNBEKANNT: 'Der Mandant ist nicht mehr verfügbar.',
  MANDANT_INAKTIV: 'Der Mandant ist nicht zugelassen. Die Übergabe folgt nach der Zulassung.',
  METADATEN_UNGUELTIG: 'Titel oder Dateityp des Dokuments sind nicht übertragbar.',
  DATEI_ABWEICHUNG: DATEI,
  DATEI_FEHLT: DATEI,
  BINDUNG_ABGELEHNT: 'Das Dokument lässt sich nicht mit der Finanzbuchführung verknüpfen.',
};

const STEHT_AUS = 'Die Übergabe steht noch aus. Die Konsole versucht es weiter.';
const UNBEKANNT = 'Die Übergabe ist gescheitert. Bitte Administrator informieren.';
const ABGELEHNT = 'Die Finanzbuchführung hat diesen Beleg abgelehnt.';

/** Text zum Code; einen Code, den diese Fassung nicht kennt, nie anzeigen. */
export function uebergabeText(
  grund: string | null,
  mandantZugelassen: boolean,
  abgelehnt = false,
): string {
  if (!mandantZugelassen && !abgelehnt) return UEBERGABE_TEXTE.MANDANT_INAKTIV;
  if (grund === null) return abgelehnt ? ABGELEHNT : STEHT_AUS;
  return Object.hasOwn(UEBERGABE_TEXTE, grund)
    ? UEBERGABE_TEXTE[grund as FibuUebergabeGrund]
    : UNBEKANNT;
}

const amBankkonto = (grund: string | null): boolean =>
  (FIBU_BELEG_BANKKONTO as readonly (string | null)[]).includes(grund);

/** Nicht übergebene Belege der Mandanten, älteste zuerst. */
export async function nichtUebergebeneBelegeTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantIds: readonly string[] },
  jetzt: Date = new Date(),
): Promise<NichtUebergebeneBelege> {
  if (bezug.mandantIds.length === 0) return { belege: [], gesamt: 0 };
  const where = {
    tenantId: bezug.tenantId,
    clientId: { in: [...bezug.mandantIds] },
    ...nichtUebergebeneBelege(jetzt),
  };
  const gesamt = await tx.fibuDocumentReference.count({ where });
  if (gesamt === 0) return { belege: [], gesamt };
  const zeilen = await tx.fibuDocumentReference.findMany({
    where,
    orderBy: [{ document: { createdAt: 'asc' } }, { id: 'asc' }],
    take: NICHT_UEBERGEBEN_ANZEIGE,
    select: {
      id: true,
      uebergabeGrund: true,
      uebergabeVersuche: true,
      uebergabeAngefordertAm: true,
      releasedAt: true,
      client: { select: { id: true, name: true, allowActive: true, anonymizedAt: true } },
      document: { select: { id: true, title: true, createdAt: true } },
    },
  });
  return {
    gesamt,
    belege: zeilen.map((z) => {
      const zugelassen = z.client.allowActive && z.client.anonymizedAt === null;
      const abgelehnt = z.releasedAt !== null;
      return {
        id: z.id,
        mandant: { id: z.client.id, name: z.client.name },
        dokument: { id: z.document.id, titel: z.document.title },
        eingereichtAm: z.document.createdAt,
        grund: uebergabeText(z.uebergabeGrund, zugelassen, abgelehnt),
        versuche: z.uebergabeVersuche,
        abgelehnt,
        bankkonto: amBankkonto(z.uebergabeGrund),
        erneut: z.uebergabeAngefordertAm ? 'angefordert' : zugelassen ? 'moeglich' : null,
      };
    }),
  };
}

export interface Auszugshinweis {
  readonly id: string;
  readonly mandant: { readonly id: string; readonly name: string };
  readonly dokument: { readonly id: string; readonly titel: string };
  readonly eingereichtAm: Date;
  /** fibu hat keine Buchung übernommen; sonst ist es ein Hinweis zu einem gelesenen Auszug. */
  readonly abgewiesen: boolean;
  readonly text: string;
}

export interface Auszugshinweise {
  readonly hinweise: readonly Auszugshinweis[];
  readonly gesamt: number;
}

/** Hinweise von fibu zu Kontoauszügen der Mandanten, älteste zuerst. */
export async function auszugshinweiseTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantIds: readonly string[] },
): Promise<Auszugshinweise> {
  if (bezug.mandantIds.length === 0) return { hinweise: [], gesamt: 0 };
  const where = {
    tenantId: bezug.tenantId,
    clientId: { in: [...bezug.mandantIds] },
    ...FIBU_BELEG_AUSZUGSHINWEIS,
  };
  const gesamt = await tx.fibuDocumentReference.count({ where });
  if (gesamt === 0) return { hinweise: [], gesamt };
  const zeilen = await tx.fibuDocumentReference.findMany({
    where,
    orderBy: [{ document: { createdAt: 'asc' } }, { id: 'asc' }],
    take: NICHT_UEBERGEBEN_ANZEIGE,
    select: {
      id: true,
      uebergabeAbgewiesen: true,
      uebergabeHinweis: true,
      client: { select: { id: true, name: true } },
      document: { select: { id: true, title: true, createdAt: true } },
    },
  });
  return {
    gesamt,
    hinweise: zeilen.map((z) => ({
      id: z.id,
      mandant: { id: z.client.id, name: z.client.name },
      dokument: { id: z.document.id, titel: z.document.title },
      eingereichtAm: z.document.createdAt,
      abgewiesen: z.uebergabeAbgewiesen !== null,
      text: auszugsergebnisText(z.uebergabeAbgewiesen, z.uebergabeHinweis) ?? '',
    })),
  };
}

/** Ein Eintrag der Liste; den Zugriff auf den Mandanten prüft der Aufrufer. */
export interface BelegBezug {
  readonly tenantId: string;
  readonly mandantId: string;
  readonly bindungId: string;
}

const UEBERHOLT = 'Dieser Beleg hat inzwischen einen anderen Stand. Bitte laden Sie die Seite neu.';

/**
 * Verlangt eine neue Übergabe des Belegs und liefert den Auftrag dazu; `null`, wenn die
 * Bindung keinen Urheber nennt (dann hält der nächste Lauf des Workers das als Grund fest).
 */
export async function uebergabeAnfordernTx(
  tx: TxClient,
  akteur: AuditActor,
  b: BelegBezug,
): Promise<FibuBelegJob | null> {
  const { count } = await tx.fibuDocumentReference.updateMany({
    where: {
      id: b.bindungId,
      tenantId: b.tenantId,
      clientId: b.mandantId,
      client: { allowActive: true, anonymizedAt: null },
      ...nichtUebergebeneBelege(new Date()),
    },
    data: { uebergabeAngefordertAm: new Date() },
  });
  if (count !== 1) throw new ActionError(UEBERHOLT);
  await audit(tx, akteur, {
    action: 'fibu.beleg.anfordern',
    resourceType: 'fibu_document_reference',
    resourceId: b.bindungId,
  });
  const bindung = await tx.fibuDocumentReference.findUniqueOrThrow({
    where: { id: b.bindungId },
    select: {
      tenantId: true,
      clientId: true,
      documentId: true,
      documentVersionId: true,
      sha256: true,
      fibuBelegZweck: true,
      vonArt: true,
      vonId: true,
    },
  });
  return fibuBelegAuftrag(bindung);
}

type Erledigung = BelegBezug & { readonly personId: string };

async function erledigeTx(
  tx: TxClient,
  akteur: AuditActor,
  b: Erledigung,
  offen: Prisma.FibuDocumentReferenceWhereInput,
  action: string,
): Promise<void> {
  const { count } = await tx.fibuDocumentReference.updateMany({
    where: { id: b.bindungId, tenantId: b.tenantId, clientId: b.mandantId, ...offen },
    data: { erledigtAm: new Date(), erledigtVon: b.personId },
  });
  if (count !== 1) throw new ActionError(UEBERHOLT);
  await audit(tx, akteur, {
    action,
    resourceType: 'fibu_document_reference',
    resourceId: b.bindungId,
  });
}

/** Die Kanzlei übergibt einen abgelehnten Beleg nicht mehr; er verlässt die Liste. */
export function ablehnungErledigenTx(
  tx: TxClient,
  akteur: AuditActor,
  b: Erledigung,
): Promise<void> {
  return erledigeTx(tx, akteur, b, FIBU_BELEG_ABGELEHNT, 'fibu.beleg.erledigen');
}

/** Die Kanzlei hat den Hinweis zu einem Kontoauszug bearbeitet; er verlässt die Liste. */
export function auszugshinweisErledigenTx(
  tx: TxClient,
  akteur: AuditActor,
  b: Erledigung,
): Promise<void> {
  return erledigeTx(tx, akteur, b, FIBU_BELEG_AUSZUGSHINWEIS, 'fibu.auszug.erledigen');
}
