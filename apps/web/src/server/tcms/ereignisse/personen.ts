// =============================================================================
// Personen für die Triage von Ereignissen (TCMS Stufe 3, Bereich D).
//
// Zuständigkeit einer Folge (`PersonZuweisungSchema` des Vertrags: ID + Art
// KANZLEI/MANDANT). Das Formular sendet `K:<uuid>` bzw. `M:<uuid>`; die Aktion
// prüft jede Person in der kanzleikonsole, bevor der Dienst gerufen wird:
//   - KANZLEI: aktive Mitarbeiter mit Zugriff auf den Mandanten
//     (kanzleiPersonenFuerMandantTx, ACCESS-CLIENT-MODE-001),
//   - MANDANT: aktive Kontakte genau dieses Mandanten (mandantKontakteTx).
// Ob ein Kontakt eine aktive Rolle im Tax-CMS hat, prüft der Dienst.
// Auswahllisten nur mit derselben Zugriffsregel (Leitfaden Abschnitt 4);
// Personen und Zuständigkeit liefert server/tcms/kanzlei-personen.ts.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { kanzleiPersonenMitZugriffTx, zustaendigePersonenTx } from '@/server/tcms/kanzlei-personen';
import {
  kanzleiPersonenFuerMandantTx,
  mandantKontakteTx,
  TcmsPersonUnzulaessig,
  type TcmsMandantBezug,
} from '@/server/tcms/personen';

const ZUWEISUNG = /^([KM]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export interface TcmsZuweisung {
  id: string;
  art: 'KANZLEI' | 'MANDANT';
}

export interface TcmsPersonOption {
  /** Formularwert `K:<uuid>` bzw. `M:<uuid>`. */
  wert: string;
  label: string;
}

/** Formularwert → Zuweisung; leer → null; alles andere ist unzulässig. */
export function zuweisungAusFormular(wert: string | undefined, feld: string): TcmsZuweisung | null {
  if (wert === undefined || wert === '') return null;
  const treffer = ZUWEISUNG.exec(wert);
  if (!treffer) throw new TcmsPersonUnzulaessig('KANZLEI', feld);
  return {
    id: treffer[2]!.toLowerCase(),
    art: treffer[1]!.toUpperCase() === 'K' ? 'KANZLEI' : 'MANDANT',
  };
}

/**
 * Prüft Zuweisungen gegen die kanzleikonsole (eine Abfrage je Art). Unzulässig
 * → TcmsPersonUnzulaessig am Feld der ersten betroffenen Zeile; kein Dienstaufruf.
 */
export async function pruefeZuweisungenTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
  zuweisungen: ReadonlyArray<{ feld: string; zuweisung: TcmsZuweisung | null }>,
): Promise<void> {
  for (const art of ['KANZLEI', 'MANDANT'] as const) {
    const eintraege = zuweisungen.filter((z) => z.zuweisung?.art === art);
    for (const eintrag of eintraege) {
      // Einzeln, damit der Feldfehler an der richtigen Zeile steht.
      const ids = [eintrag.zuweisung!.id];
      if (art === 'KANZLEI')
        await kanzleiPersonenFuerMandantTx(tx, bezug, ids, { feld: eintrag.feld });
      else await mandantKontakteTx(tx, bezug, ids, { feld: eintrag.feld });
    }
  }
}

/** Auswahl der Zuständigkeit: Kanzleipersonen mit Zugriff auf den Mandanten. */
export async function triageKanzleiAuswahlTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
): Promise<TcmsPersonOption[]> {
  const personen = await kanzleiPersonenMitZugriffTx(tx, bezug);
  return personen.map((p) => ({ wert: `K:${p.id}`, label: `${p.name} (Kanzlei)` }));
}

/** Standard-Zuständigkeiten aus der kanzleikonsole (nur Vorbelegung der Auswahl). */
export async function zustaendigkeitTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
): Promise<{ berufstraeger: string | null; hauptbearbeitung: string | null }> {
  const { berufstraeger, hauptbearbeitung } = await zustaendigePersonenTx(tx, bezug);
  return {
    berufstraeger: berufstraeger && `K:${berufstraeger.id}`,
    hauptbearbeitung: hauptbearbeitung && `K:${hauptbearbeitung.id}`,
  };
}
