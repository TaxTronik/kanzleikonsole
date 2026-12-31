// Das Tax-CMS aus Sicht der gemeinsamen Rahmen (server/dienstanbindung).
import { TCMS_FEHLER, type TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { Endpunkt } from '@taxtronik/tcms-contract';
import type { Anbindung } from '@/server/dienstanbindung/anbindung';
import {
  assertTcmsAktivTx,
  tcmsAktivTx,
  tcmsClient,
  TcmsInaktivError,
  tcmsKonfiguriert,
} from './dienst';
import { protokolliereTcmsFehler, seitenZustandAus, type TcmsSeitenZustand } from './zustand';

export const TCMS: Anbindung<Endpunkt, TcmsAkteurAngaben, TcmsSeitenZustand> = {
  modul: 'tcms',
  portalPfad: '/portal/tcms',
  listenEndpunkte: new Set(['portfolioLesen', 'arbeitskorbLesen']),
  // Die Kettenprüfung ist nur wegen ihres Umfangs ein POST und lässt nie einen Ausgang offen.
  ohneAenderung: new Set(['auditPruefen']),
  fehler: TCMS_FEHLER,
  InaktivError: TcmsInaktivError,
  client: tcmsClient,
  konfiguriert: tcmsKonfiguriert,
  aktivTx: tcmsAktivTx,
  assertAktivTx: assertTcmsAktivTx,
  seitenZustandAus,
  protokolliere: ({ rahmen, endpunkt }, fehler) =>
    protokolliereTcmsFehler({ komponente: `tcms-${rahmen}`, endpunkt }, fehler),
};
