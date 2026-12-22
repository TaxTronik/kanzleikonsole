// =============================================================================
// Kontrollaufgabe im Portal (TCMS Stufe 3, Bereich D): Body von
// `portalAufgabeSpeichern` aus dem Formular. Der Aufbau (Zahl der Schritte,
// Kennzahlen) kommt aus der Antwort des Dienstes (`portalAufgabeLesen`), nicht
// aus dem Formular. Gelesen wird über dieselbe Feldlogik wie in der Kanzlei
// (server/tcms/durchfuehrung/formular.ts); alle Grenzen prüft zusätzlich der
// Vertrag beim Senden und der Dienst.
// Bewusst kein 'use server'-Modul: nie als Server Action aufrufbar.
// =============================================================================

import type { DurchfuehrungSpeichernBodySchema, Kontrollaufgabe } from '@taxtronik/tcms-contract';
import type { z } from 'zod';
import type { ActionFailure } from '@/server/actions/action-runner';
import { eingabenLesen } from '@/server/tcms/durchfuehrung/formular';

/** Formularfelder `schritt_<i>_erledigt|kommentar`, `wert_<key>`, `bemerkung_<key>`, `erklaert_<key>`, `ergebnis`, `ergebnisKommentar`. */
export type AufgabeFormular = Readonly<Record<string, string | undefined>>;

export type SpeichernBody = z.input<typeof DurchfuehrungSpeichernBodySchema>;

export function koerperAusFormular(
  a: Pick<Kontrollaufgabe, 'schritte' | 'kontrolle'>,
  f: AufgabeFormular,
): { ok: true; body: Omit<SpeichernBody, 'bisher'> } | ActionFailure {
  const { eingabe, fieldErrors } = eingabenLesen(a, (name) => f[name] ?? '');
  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors,
    };
  }
  return { ok: true, body: eingabe };
}
