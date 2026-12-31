// fibu aus Sicht der gemeinsamen Rahmen (server/dienstanbindung).
import { FIBU_FEHLER, FibuNichtBerechtigt, type FibuAkteurAngaben } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import type { Anbindung } from '@/server/dienstanbindung/anbindung';
import {
  assertFibuAktivTx,
  fibuAktivTx,
  fibuClient,
  FibuInaktivError,
  fibuKonfiguriert,
} from './dienst';
import { protokolliereFibuFehler, seitenZustandAus, type FibuSeitenZustand } from './zustand';

/**
 * Eine Freigabe, die fibu nicht (mehr) gelten lässt (widerrufen, abgelaufen, fremd),
 * ist für den Prüfer nicht da: 404, keine Sperrseite mit 200 (E3, Prüfbericht K-R04).
 * Den Grund nennt der Vertrag nur an Endpunkten mit Freigabe im Pfad.
 */
const istFreigabeUngueltig = (fehler: unknown): boolean =>
  fehler instanceof FibuNichtBerechtigt && fehler.grund === 'FREIGABE_NICHT_GUELTIG';

export const FIBU: Anbindung<Endpunkt, FibuAkteurAngaben, FibuSeitenZustand> = {
  modul: 'fibu',
  portalPfad: '/portal/taxone',
  listenEndpunkte: new Set(['arbeitslisteLesen']),
  fehler: FIBU_FEHLER,
  InaktivError: FibuInaktivError,
  client: fibuClient,
  konfiguriert: fibuKonfiguriert,
  aktivTx: fibuAktivTx,
  assertAktivTx: assertFibuAktivTx,
  seitenZustandAus: (fehler) =>
    istFreigabeUngueltig(fehler) ? 'NICHT_GEFUNDEN' : seitenZustandAus(fehler),
  protokolliere: ({ rahmen, endpunkt }, fehler) =>
    protokolliereFibuFehler({ komponente: `fibu-${rahmen}`, endpunkt }, fehler),
};
