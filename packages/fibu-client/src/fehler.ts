// Fehlerklassen des fibu-Clients. Welche es gibt, was ihre Eigenschaften
// bedeuten und dass nichts aus dem Dienst in `message` steht:
// @taxtronik/http-utils/dienst-client.

import { dienstFehler } from '@taxtronik/http-utils/dienst-client';
import type { FehlerCode, KonfliktGrund, VerweigerungGrund } from '@taxtronik/fibu-contract';

export const FIBU_FEHLER = dienstFehler<FehlerCode, VerweigerungGrund, KonfliktGrund>(
  'Fibu',
  'fibu',
);

export const {
  Fehler: FibuFehler,
  NichtGefunden: FibuNichtGefunden,
  NichtBerechtigt: FibuNichtBerechtigt,
  Konflikt: FibuKonflikt,
  Ungueltig: FibuUngueltig,
  NichtAuthentifiziert: FibuNichtAuthentifiziert,
  NichtZugelassen: FibuNichtZugelassen,
  NichtVerfuegbar: FibuNichtVerfuegbar,
  ProtokollFehler: FibuProtokollFehler,
} = FIBU_FEHLER;
export type FibuFehler = InstanceType<typeof FibuFehler>;
export type FibuNichtGefunden = InstanceType<typeof FibuNichtGefunden>;
export type FibuNichtBerechtigt = InstanceType<typeof FibuNichtBerechtigt>;
export type FibuKonflikt = InstanceType<typeof FibuKonflikt>;
export type FibuUngueltig = InstanceType<typeof FibuUngueltig>;
export type FibuNichtAuthentifiziert = InstanceType<typeof FibuNichtAuthentifiziert>;
export type FibuNichtZugelassen = InstanceType<typeof FibuNichtZugelassen>;
export type FibuNichtVerfuegbar = InstanceType<typeof FibuNichtVerfuegbar>;
export type FibuProtokollFehler = InstanceType<typeof FibuProtokollFehler>;
