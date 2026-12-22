// =============================================================================
// Welche Termine ein Mandant sehen und mitgeteilt bekommen darf
//
// Fachkatalog: APPT-CLIENT-VISIBILITY-001. Der Mandantenbezug ordnet einen
// Termin nur zu, er gibt ihn nicht frei: Portal, Kalender-Abonnement und Mails
// zeigen ausschließlich Mandantentermine, nie „Intern“ oder „Privat“ und nie die
// Notizen. Positivliste, damit eine neue Terminart unsichtbar bleibt, bis sie
// hier und in der Policy appointment_contact_select steht.
// =============================================================================

export const CLIENT_VISIBLE_APPOINTMENT_KIND = 'CLIENT_MEETING';

export function isClientVisibleAppointment(kind: string): boolean {
  return kind === CLIENT_VISIBLE_APPOINTMENT_KIND;
}

/** Grund, warum es zu einem internen oder privaten Termin keine Mandanten-Mail gibt. */
export const APPOINTMENT_NOT_CLIENT_VISIBLE =
  'Interne und private Termine sind für Mandanten nicht sichtbar und werden nicht mitgeteilt.';
