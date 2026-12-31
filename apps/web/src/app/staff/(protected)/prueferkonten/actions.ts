'use server';

// =============================================================================
// Server-Actions der Prüferkonten-Verwaltung (E18, K-R17)
// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001 (ungeprüfte Entwürfe)
//
// Nur mit dem Einzelrecht FIBU_AUDITOR_MANAGE (ADMIN und PARTNER implizit).
// Das Gate läuft vor Eingabeprüfung und Passwort-Hash; Prüferkonten selbst haben
// keine Staff-Sitzung (staffAuth() weist sie ab) und kommen nie bis hierher.
// Die Arbeit und ihre Grenzen stehen in server/fibu/prueferkonto-verwaltung.ts.
// =============================================================================

import { z } from 'zod';
import { parseActionInput, staffAction } from '@/server/actions/staff-action';
import { PRUEFERKONTO_RECHT } from '@/server/fibu/prueferkonto';
import {
  prueferkontoAktivSetzen,
  prueferkontoZugangNeu,
} from '@/server/fibu/prueferkonto-verwaltung';

const PFADE = ['/staff/prueferkonten', '/staff/admin/users'] as const;

/** Meldung ohne das Recht (statt „Keine Berechtigung (…).“). */
const OHNE_RECHT = 'Prüferkonten verwaltet nur, wer das Recht „Prüferkonten“ hat.';

const AktivEingabe = z.object({ userId: z.uuid(), active: z.boolean() }).strict();
const ZugangEingabe = z.object({ userId: z.uuid() }).strict();

/** Prüferkonto sperren (`active: false`) oder entsperren (`active: true`). */
export async function prueferkontoAktivSetzenAction(input: unknown) {
  return staffAction({
    guard: { requirePermission: PRUEFERKONTO_RECHT, deniedMessage: OHNE_RECHT },
    parse: () => parseActionInput(AktivEingabe, input),
    run: async ({ ctx }, daten) => {
      await prueferkontoAktivSetzen(ctx, daten.userId, daten.active);
    },
    revalidate: PFADE,
  });
}

/** Zugang neu vergeben; das neue erste Passwort geht genau einmal zurück. */
export async function prueferkontoZugangNeuAction(input: unknown) {
  return staffAction({
    guard: { requirePermission: PRUEFERKONTO_RECHT, deniedMessage: OHNE_RECHT },
    parse: () => parseActionInput(ZugangEingabe, input),
    run: async ({ ctx }, daten) => {
      const { erstpasswort } = await prueferkontoZugangNeu(ctx, daten.userId);
      return { initialPassword: erstpasswort };
    },
    revalidate: PFADE,
  });
}
