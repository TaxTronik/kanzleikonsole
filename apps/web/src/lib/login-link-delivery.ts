// Ausgang eines Login-Links, den die Kanzlei für einen Ansprechpartner anfordert
// (server/auth/login-link-invite.ts). Der öffentliche
// Portal-Login kennt diese Unterscheidung bewusst nicht.

export type LoginLinkDelivery = 'sent' | 'pending' | 'not_eligible' | 'rate_limited' | 'failed';

export const LOGIN_LINK_MESSAGES: Record<LoginLinkDelivery, string> = {
  sent: 'Login-Link versendet.',
  pending:
    'Der Login-Link ist beauftragt, aber noch nicht versendet. Er geht ohne weiteres Zutun hinaus, sobald der Versand wieder läuft.',
  not_eligible:
    'Kein Login-Link versendet: Der Portalzugang ist für diesen Ansprechpartner nicht freigegeben.',
  rate_limited:
    'Kein Login-Link versendet: Für diese E-Mail-Adresse ist höchstens ein Link pro Minute möglich. Bitte in einer Minute erneut senden.',
  failed:
    'Kein Login-Link versendet: Der Mailversand ist fehlgeschlagen. Bitte den Mailserver prüfen und den Link erneut senden.',
};

/** Ausgang aus einem Suchparameter; unbekannte Werte ergeben keinen Hinweis. */
export function loginLinkDeliveryOf(value: unknown): LoginLinkDelivery | null {
  return typeof value === 'string' && Object.hasOwn(LOGIN_LINK_MESSAGES, value)
    ? (value as LoginLinkDelivery)
    : null;
}
