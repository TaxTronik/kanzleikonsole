// =============================================================================
// Client eines angebundenen Dienstes, einmal je Prozess, und Aktivierung.
//
// Aktiv ist ein Dienst für einen Tenant nur mit Modulschalter UND
// Bereitstellung (`…_DEPLOYMENT` != disabled); der Worker wendet dieselbe Regel
// an (`istDienstAktiv`). Konfiguration und Client entstehen beim ersten Zugriff
// einmal: Der private Schlüssel wird dabei genau einmal als KeyObject geladen
// und bleibt im Client; das Boot-Gate hat dieselben Regeln schon beim Start
// geprüft.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import {
  STANDARD_ZEITLIMIT_MS,
  istDienstAktiv,
  type DienstEndpunkt,
} from '@taxtronik/http-utils/dienst-client';
import { ActionError } from '@/server/actions/action-error';

export function webDienst<C extends object>(opts: {
  /** Liest die Konfiguration und baut den Client; `null` ohne Bereitstellung. */
  lade: () => C | null;
  /** Name und Text des Fachfehlers (toActionError reicht den Text durch). */
  inaktiv: { name: string; text: string };
}) {
  let geladen: { client: C | null } | undefined;
  const client = () => (geladen ??= { client: opts.lade() }).client;

  class InaktivError extends ActionError {
    constructor() {
      super(opts.inaktiv.text);
      this.name = opts.inaktiv.name;
    }
  }

  return {
    InaktivError,
    client,
    konfiguriert: () => client() !== null,
    aktiv: (modulAn: boolean) => istDienstAktiv(modulAn, client()),
    /** `assert…AktivTx` zu einer Prüfung `…AktivTx`. */
    verlange:
      (aktivTx: (tx: TxClient, tenantId: string) => Promise<boolean>) =>
      async (tx: TxClient, tenantId: string): Promise<void> => {
        if (!(await aktivTx(tx, tenantId))) throw new InaktivError();
      },
    zuruecksetzen(): void {
      geladen = undefined;
    },
  };
}

/**
 * Zeitlimit eines Aufrufs, der in `restMs` beantwortet sein muss (FP-A4-02). Wie lange ein
 * Aufruf dauern darf, sagt das Register des Vertrags (`zeitlimitMs`), sonst die Vorgabe des
 * Clients; leer, wenn das ohnehin früher endet. Eine Seite und eine Server-Action antworten
 * erst am Ende, und nginx beendet eine Anfrage ohne eigene Einstellung nach 60 s
 * (infra/nginx/taxtronik.conf.example setzt 300 s). Routen unter /api/ brauchen keine Grenze.
 */
export function hoechstensMs(
  endpunkt: Pick<DienstEndpunkt, 'zeitlimitMs'>,
  restMs: number,
): { zeitlimitMs?: number } {
  const soll = endpunkt.zeitlimitMs ?? STANDARD_ZEITLIMIT_MS;
  return soll > restMs ? { zeitlimitMs: restMs } : {};
}
