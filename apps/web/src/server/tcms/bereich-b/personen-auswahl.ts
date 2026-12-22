// =============================================================================
// Auswahllisten für Personenfelder des Bereichs B (TCMS Stufe 3): Zuständige
// einer Kontrolle (Kanzleiseite) und Mandantenkontakte mit Tax-CMS-Rolle.
//
// Leitfaden §4: Mitarbeiterlisten nur mit derselben Zugriffsregel wie
// `kanzleiPersonenFuerMandantTx` (aktive Mitarbeiter des Tenants mit Zugriff
// auf den Mandanten, ACCESS-CLIENT-MODE-001). Die Liste ist nur ein Angebot:
// Jede gewählte ID prüft die Aktion erneut (server/tcms/personen.ts), der
// Dienst prüft zusätzlich die Rolle beim Mandanten.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { kanzleiPersonenMitZugriffTx } from '../kanzlei-personen';
import { kontakteDesMandantenTx, type TcmsMandantBezug } from '../personen';

export interface PersonAuswahl {
  id: string;
  name: string;
  /** Funktion (Kontakt: Tax-CMS-Rolle oder Funktion aus der Mandantenakte). */
  funktion: string | null;
}

/** Kanzleipersonen mit Zugriff auf genau diesen Mandanten, nach Name. */
export async function kanzleiPersonenAuswahlTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
): Promise<PersonAuswahl[]> {
  const personen = await kanzleiPersonenMitZugriffTx(tx, bezug);
  return personen.map((p) => ({ ...p, funktion: null }));
}

/**
 * Aktive Kontakte genau dieses Mandanten, die laut Dienst eine aktive Rolle
 * haben (`rollen`: Kontakt-ID → Funktion bzw. Rollenbezeichnung). Name aus
 * der kanzleikonsole.
 */
export async function mandantPersonenAuswahlTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
  rollen: ReadonlyMap<string, string | null>,
): Promise<PersonAuswahl[]> {
  const kontakte = await kontakteDesMandantenTx(tx, bezug);
  return kontakte
    .filter((k) => k.aktiv && rollen.has(k.id.toLowerCase()))
    .map((k) => ({ id: k.id, name: k.name, funktion: rollen.get(k.id.toLowerCase()) ?? null }));
}
