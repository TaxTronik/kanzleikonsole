import 'server-only';

// =============================================================================
// Mehrere Anlagen einer Kontrollaufgabe im Portal anhängen (TCMS Stufe 3,
// Bereich D; TCMS-NACHWEIS-001). Jede Datei ist ein eigener Vorgang: Ablegen
// und Verknüpfen in einer Commit-Transaktion, dann Anhängen und Nachführen der
// Verknüpfung wie bei Nachweisen der Kanzlei. Das Ergebnis nennt je Datei, was
// daraus geworden ist – eine angehängte Datei gilt auch dann, wenn eine
// spätere scheitert.
// =============================================================================

import { TcmsUngueltig } from '@taxtronik/tcms-client';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { UploadRejectedError } from '@taxtronik/storage/errors';
import { ActionError } from '@/server/actions/action-error';
import type { ActionFailure } from '@/server/actions/action-runner';
import { toActionError } from '@/server/actions/to-action-error';
import type { TcmsDienst } from '@/server/tcms/aktion';
import { nachweisAnhaengenUndBinden } from '@/server/tcms/durchfuehrung/nachweis-aktion';
import {
  aktionsFehlerAus,
  eindeutigAbgelehnt,
  protokolliereTcmsFehler,
} from '@/server/tcms/zustand';
import { portalNachweisAblegen, type PortalAblageKontext } from './anlagen';

interface Dateifehler {
  /** „Dateiname – fester Text“. */
  zeile: string;
  /** Das Tax-CMS hat das Anhängen nicht verlässlich beantwortet. */
  ausgangOffen: boolean;
}

/** Fester Text zu einem Fehler: Tax-CMS über die Abbildung, sonst zentrales Mapping. */
function dateifehler(name: string, fehler: unknown): Dateifehler {
  const tcms = aktionsFehlerAus(fehler, { keinRecht: 'PORTAL_ZUGEORDNET', schreibend: true });
  if (!tcms) {
    return { zeile: `${name} – ${toActionError(fehler).error}`, ausgangOffen: false };
  }
  const endpunkt = ENDPUNKTE.portalAnlageAnhaengen.name;
  protokolliereTcmsFehler({ komponente: 'tcms-aktion', endpunkt }, fehler);
  return { zeile: `${name} – ${tcms.error}`, ausgangOffen: !eindeutigAbgelehnt(fehler) };
}

/**
 * true, wenn nur diese Datei abgewiesen ist (Typ, Größe, Virenfund, Angaben).
 * Alles andere (Störung, Recht, Status der Aufgabe) träfe auch die übrigen.
 */
function betrifftNurDieseDatei(fehler: unknown): boolean {
  if (fehler instanceof UploadRejectedError) return fehler.reason !== 'SCAN_ERROR';
  return fehler instanceof ActionError || fehler instanceof TcmsUngueltig;
}

const liste = (titel: string, eintraege: readonly string[], trenner: string): string[] =>
  eintraege.length ? [`${titel}: ${eintraege.join(trenner)}`] : [];

/**
 * Hängt die neuen Dateien nacheinander an. Scheitert die einzige Datei, geht
 * der Fehler an die Abbildung des Helfers; sonst nennt das Ergebnis je Datei,
 * was hochgeladen, abgewiesen, unbestätigt oder nicht mehr versucht ist.
 */
export async function portalAnlagenAnhaengen(
  dienst: TcmsDienst,
  g: PortalAblageKontext,
  durchfuehrungId: string,
  dateien: { neu: readonly File[]; doppelt: readonly string[] },
): Promise<ActionFailure | { meldung: string } | { warnung: string }> {
  const { neu, doppelt } = dateien;
  let hochgeladen = 0;
  let offen: readonly File[] = [];
  const gescheitert: Dateifehler[] = [];
  for (const [index, datei] of neu.entries()) {
    try {
      const verknuepft = await portalNachweisAblegen(g, datei, durchfuehrungId);
      await nachweisAnhaengenUndBinden(
        dienst,
        g.ctx,
        durchfuehrungId,
        verknuepft,
        ENDPUNKTE.portalAnlageAnhaengen,
      );
      hochgeladen += 1;
    } catch (fehler) {
      if (neu.length === 1) throw fehler;
      gescheitert.push(dateifehler(datei.name, fehler));
      if (betrifftNurDieseDatei(fehler)) continue;
      offen = neu.slice(index + 1);
      break;
    }
  }
  if (gescheitert.length === 0) {
    const teil = hochgeladen === 1 ? '1 Datei hochgeladen' : `${hochgeladen} Dateien hochgeladen`;
    return {
      meldung: doppelt.length ? `${teil}; bereits vorhanden: ${doppelt.join(', ')}.` : `${teil}.`,
    };
  }
  const nichtVersucht = offen.map((datei) => datei.name);
  if (hochgeladen === 0) {
    const zeilen = gescheitert.map((f) => f.zeile);
    return {
      ok: false,
      error: [
        ...zeilen,
        ...liste('Noch nicht versucht', nichtVersucht, ', ').map((z) => `${z}.`),
      ].join(' '),
    };
  }
  const zeilen = (ausgangOffen: boolean) =>
    gescheitert.filter((f) => f.ausgangOffen === ausgangOffen).map((f) => f.zeile);
  return {
    warnung: [
      `${hochgeladen} von ${neu.length} Dateien hochgeladen.`,
      ...liste('Nicht hochgeladen', zeilen(false), ' '),
      ...liste('Noch nicht bestätigt', zeilen(true), ' '),
      ...liste('Noch nicht versucht', nichtVersucht, ', ').map((z) => `${z}.`),
      ...liste('Bereits vorhanden', doppelt, ', ').map((z) => `${z}.`),
    ].join(' '),
  };
}
