import { z } from 'zod';

/** Empfänger einer GwG-Einladung; gilt für die GwG-Seite und die Mandatsanlage. */
export const INVITEE_FIELDS = {
  inviteName: z
    .string()
    .trim()
    .min(2, 'Bitte einen Namen mit mindestens 2 Zeichen angeben.')
    .max(200, 'Der Name darf höchstens 200 Zeichen haben.'),
  inviteEmail: z
    .string()
    .trim()
    .email()
    .max(255, 'Die E-Mail-Adresse darf höchstens 255 Zeichen haben.'),
};

/** Gesamtmeldung bei einem Eingabefehler: welche Angabe fehlt und dass nichts versendet wurde. */
export function inviteInputError(issues: readonly { message: string }[]): string {
  const reasons = [...new Set(issues.map((issue) => issue.message))];
  return `${reasons.join(' ')} Es wurde keine Einladung versendet.`;
}
