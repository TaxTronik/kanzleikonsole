import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { verlangtStp, type Endpunkt } from '@taxtronik/fibu-contract';
import type { Bindung } from '@/server/dienstanbindung/aktion';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import { log } from '@/server/logger';

const einbaufehler = (text: string) => new Einbaufehler('fibu', 'aktion', text);

/**
 * Bindet die eingelöste Anmeldung an genau einen Aufruf: Der Akteur trägt `stp`, wenn der
 * Endpunkt laut Vertrag eine erneute Anmeldung verlangt (Bedingung mit dem geprüften Body),
 * sonst nicht. Verlangt er sie und die Aktion hat keine passende oder schon vergeben, ist
 * das ein Programmierfehler (die Aktion deklariert `erneuteAnmeldung`).
 */
export function mitAnmeldung(
  akteur: FibuAkteurAngaben,
  stp: FibuAkteurAngaben['stp'] | null,
): Bindung<FibuAkteurAngaben> {
  let vergeben = false;
  return {
    akteur,
    akteurFuer(eintrag, body) {
      const endpunkt = eintrag as Endpunkt;
      const geprueft = endpunkt.bodySchema?.safeParse(body);
      // Ungültiger Body: Der Client sendet nichts (lokaler FibuUngueltig), also
      // auch kein `stp`; die Bedingung des Vertrags sieht nur geprüfte Bodys.
      if (geprueft && !geprueft.success) return akteur;
      if (!verlangtStp(endpunkt, geprueft ? geprueft.data : body)) return akteur;
      if (!stp || stp.akt !== endpunkt.stp) {
        throw einbaufehler(
          `${endpunkt.name} verlangt die erneute Anmeldung ${String(endpunkt.stp)} (erneuteAnmeldung der Aktion)`,
        );
      }
      if (vergeben) {
        throw einbaufehler(`${endpunkt.name}: erneute Anmeldung gilt nur für einen Aufruf`);
      }
      vergeben = true;
      return { ...akteur, stp };
    },
    danach(endpunkt) {
      if (!stp || vergeben) return;
      log.warn(
        { component: 'fibu-aktion', endpunkt, stpAktion: stp.akt },
        'Erneute Anmeldung eingelöst, aber an keinen fibu-Aufruf gebunden',
      );
    },
  };
}
