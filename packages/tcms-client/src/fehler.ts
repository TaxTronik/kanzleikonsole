// Fehlerklassen des Tax-CMS-Clients. Welche es gibt, was ihre Eigenschaften
// bedeuten und dass nichts aus dem Dienst in `message` steht:
// @taxtronik/http-utils/dienst-client.

import { dienstFehler } from '@taxtronik/http-utils/dienst-client';
import type { FehlerCode, KonfliktGrund, VerweigerungGrund } from '@taxtronik/tcms-contract';

export const TCMS_FEHLER = dienstFehler<FehlerCode, VerweigerungGrund, KonfliktGrund>(
  'Tcms',
  'TCMS',
);

export const {
  Fehler: TcmsFehler,
  NichtGefunden: TcmsNichtGefunden,
  NichtBerechtigt: TcmsNichtBerechtigt,
  Konflikt: TcmsKonflikt,
  Ungueltig: TcmsUngueltig,
  NichtAuthentifiziert: TcmsNichtAuthentifiziert,
  NichtZugelassen: TcmsNichtZugelassen,
  NichtVerfuegbar: TcmsNichtVerfuegbar,
  ProtokollFehler: TcmsProtokollFehler,
} = TCMS_FEHLER;
export type TcmsFehler = InstanceType<typeof TcmsFehler>;
export type TcmsNichtGefunden = InstanceType<typeof TcmsNichtGefunden>;
export type TcmsNichtBerechtigt = InstanceType<typeof TcmsNichtBerechtigt>;
export type TcmsKonflikt = InstanceType<typeof TcmsKonflikt>;
export type TcmsUngueltig = InstanceType<typeof TcmsUngueltig>;
export type TcmsNichtAuthentifiziert = InstanceType<typeof TcmsNichtAuthentifiziert>;
export type TcmsNichtZugelassen = InstanceType<typeof TcmsNichtZugelassen>;
export type TcmsNichtVerfuegbar = InstanceType<typeof TcmsNichtVerfuegbar>;
export type TcmsProtokollFehler = InstanceType<typeof TcmsProtokollFehler>;
