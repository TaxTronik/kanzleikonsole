// =============================================================================
// Was ein Kontakt am eigenen Profil ändern kann.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Adresse entscheidet, welche Profile app.portal_profiles() zur Auswahl stellt. Könnte
// ein Kontakt sie ändern, käme er über den Profilwechsel an die Akte eines fremden Mandanten.
// =============================================================================

import { expect, it } from 'vitest';
import { dbAbgewiesen } from '../testing/db-fehler';
import { probesitzung } from '../testing/portalanmeldung';
import { inProbewelt, text, uuid, type Person, type Probewelt } from '../testing/probewelt';

const ICH = uuid('vertraulich', 'client_contact');
const KOLLEGE = uuid('vertraulich', 'kontaktGesperrt');
const FREMD = uuid('offen', 'client_contact');
const ZWEITPROFIL = uuid('offen', 'kontaktZweitprofil');

/** Führt `lauf` mit dem Trigger auf client_contact aus. */
const imPortal = <T>(lauf: (welt: Probewelt) => Promise<T>) =>
  inProbewelt(async (welt) => {
    await welt.mitTriggern('client_contact', 'client_contact_self_update');
    return lauf(welt);
  });

const setzen = (zuweisung: string, id = ICH) =>
  `UPDATE public.client_contact SET ${zuweisung} WHERE id = ${text(id)}`;
const aendern = (zuweisung: string, { id = ICH, person = 'kontakt' as Person } = {}) =>
  imPortal(({ als, sql }) => als(person, () => sql(setzen(zuweisung, id))));

it.each([
  ['Adresse', "email = 'fremd@example.test'", 'email'],
  ['Mandant', `client_id = ${text(uuid('offen', 'client'))}`, 'client_id'],
  ['Kennung', `id = ${text(uuid('neu', 'client_contact'))}`, 'id'],
  ['Aktiv-Kennzeichen', 'active = false', 'active'],
  ['Name', "full_name = 'Probe Beispiel'", 'full_name'],
  ['letzte Anmeldung', 'last_login_at = now()', 'last_login_at'],
  [
    'Adresse neben erlaubten Spalten',
    "notifications_enabled = NOT notifications_enabled, email = 'fremd@example.test'",
    'email',
  ],
])('eigenes Profil: %s bleibt', async (_name, zuweisung, spalte) => {
  await dbAbgewiesen(aendern(zuweisung), {
    sqlState: '42501',
    meldung: `Kontakte ändern im eigenen Profil nur Benachrichtigungen und Darstellung (gesperrt: ${spalte})`,
  });
});

it('Benachrichtigungen und Darstellung ändert der Kontakt selbst', async () => {
  expect(
    await aendern(
      'notifications_enabled = NOT notifications_enabled, accessible_display = true, updated_at = now()',
    ),
  ).toBe(1);
});

it.each([
  ['Kollege beim selben Mandanten', KOLLEGE],
  ['Kontakt eines anderen Mandanten', FREMD],
  ['eigenes Profil bei einem anderen Mandanten', ZWEITPROFIL],
])('andere Zeilen erreicht er nicht: %s', async (_name, id) => {
  expect(await aendern('notifications_enabled = false', { id })).toBe(0);
});

it.each(['zustaendig', 'system'] as const)('%s pflegt die Kontaktdaten weiter', async (person) => {
  expect(await aendern("email = 'neu@example.test'", { person })).toBe(1);
});

it('der Wechsel führt nur in ein Profil mit der eigenen Adresse', async () => {
  const wechseln = (ziel: string) =>
    imPortal(({ als, tx }) =>
      als('kontakt', () =>
        tx.$queryRawUnsafe<Array<{ gewechselt: boolean }>>(
          `SELECT app.portal_profile_switch(${text(probesitzung(ICH))}, ${text(ziel)}::uuid) AS gewechselt`,
        ),
      ),
    );
  expect(await wechseln(ZWEITPROFIL)).toEqual([{ gewechselt: true }]);
  expect(await wechseln(FREMD)).toEqual([{ gewechselt: false }]);
});
