// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Akteurart einer Transaktion aus `withTenantContext`. Gemeinsame Leser nehmen für einen
// Kontakt des Portals eine enge Datenbankfunktion statt der Tabelle: Eine Zeile, die er
// nicht sehen darf, fehlt ohne Fehler, und im Code gälte still die Vorgabe.
//
// Eigene Datei ohne Prisma-Client: Unit-Tests ersetzen `tenant-context` als Ganzes.

/**
 * PORTAL_GAST ist jemand ohne Sitzung im Portal: Anmeldung, Einladungslink, Abo-Adresse. Keine
 * Policy nennt ihn; er erreicht nur Datenbankfunktionen, die ihren Zugang selbst prüfen.
 */
export type ActorType = 'STAFF' | 'CLIENT_CONTACT' | 'PORTAL_GAST' | 'SYSTEM';

/** Global registriert, weil ein Bundle dieses Modul mehrfach enthalten kann. */
export const TRANSACTION_ACTOR = Symbol.for('taxtronik.transaction-actor');

/** true in einer Transaktion eines Portalkontakts (`actorType: 'CLIENT_CONTACT'`). */
export function isContactTransaction(tx: object): boolean {
  return (tx as { [TRANSACTION_ACTOR]?: ActorType })[TRANSACTION_ACTOR] === 'CLIENT_CONTACT';
}
