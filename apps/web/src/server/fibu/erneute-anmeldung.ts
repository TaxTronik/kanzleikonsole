// Erneute Anmeldung (Claim `stp`) für kritische Aktionen der Kanzlei; das Portal hat keine.

import type { TxClient } from '@taxtronik/db';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { STP_MAX_ALTER_S, type StpAktion } from '@taxtronik/fibu-contract';
import type { StaffCtx } from '@/server/auth/staff';
import { requireStepUp, StepUpRequiredError } from '@/server/auth/step-up-grant';
import { FibuAkteurVerweigert, type AbbildungsOptionen } from './akteur';

/**
 * Abstand zur Altersgrenze von `stp` (STP_MAX_ALTER_S, fünf Minuten): Die
 * Bestätigung wird erst beim Senden signiert (`iat`), höchstens Sekunden nach
 * dem Ausstellen der Angaben. Ist die erneute Anmeldung älter als die Grenze
 * minus dieser Spanne, löst die Aktion sie nicht ein und verlangt eine neue
 * (fibu würde sie sonst als zu alt abweisen, nachdem sie verbraucht ist).
 */
export const STP_PUFFER_S = 30;

/**
 * Löst die erneute Anmeldung für `aktion` in DERSELBEN Transaktion ein, in
 * der die Akteursbestätigung entsteht (`requireStepUp`: genau eine offene,
 * noch gültige Bestätigung derselben Person, Sitzung und Aktion, mit Audit
 * `auth.step_up.consume`), und schreibt sie als `stp` in die Angaben:
 * `akt` = Aktion, `gid` = ID der verbrauchten Bestätigung, `zt` = Zeitpunkt
 * der erneuten Anmeldung (Unix-Sekunden, höchstens `jetzt`: Uhr der Datenbank
 * gegen Uhr der Anwendung). fibu nimmt jede `gid` nur einmal an.
 *
 * Fehlt die Bestätigung, wirft `requireStepUp` StepUpRequiredError
 * (`STEP_UP_REQUIRED`). Ist sie zu alt für den Vertrag (`STP_MAX_ALTER_S`
 * minus `STP_PUFFER_S`), wirft diese Funktion dasselbe, bevor die Transaktion
 * endet – das Einlösen rollt zurück, die Person bestätigt neu.
 */
export async function erneuteAnmeldungTx(
  tx: TxClient,
  g: StaffCtx,
  akteur: FibuAkteurAngaben,
  aktion: StpAktion,
  opts: AbbildungsOptionen = {},
): Promise<FibuAkteurAngaben> {
  if (akteur.knd !== 'KANZLEI' || akteur.sub !== g.staffId || akteur.tnt !== g.tenantId) {
    throw new FibuAkteurVerweigert('KEINE_ERNEUTE_ANMELDUNG');
  }
  const grant = await requireStepUp(tx, g, aktion);
  const jetztS = Math.floor((opts.jetzt ?? new Date()).getTime() / 1000);
  const zt = Math.min(Math.floor(grant.confirmedAt.getTime() / 1000), jetztS);
  if (jetztS - zt > STP_MAX_ALTER_S - STP_PUFFER_S) throw new StepUpRequiredError(aktion);
  return { ...akteur, stp: { akt: aktion, gid: grant.id, zt } };
}
