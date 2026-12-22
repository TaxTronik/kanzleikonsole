// =============================================================================
// Versandfehler ohne Fehlertext des Providers (RT3B-K-03, MAIL-OUTBOX-001).
//
// Ein SMTP-Provider oder Relay kann beim Abweisen den Inhalt der Nachricht im
// Fehlertext zurückgeben (Inhaltsfilter, Bounce-Text): Bestätigungscodes,
// Login-Links, Empfängeradressen. Log und Persistenz der Mail-Auslieferung
// nehmen deshalb nur die Fehlerklasse, den Code (Nodemailer, z. B. EMESSAGE)
// und den SMTP-Antwortcode auf – nie `message`, `response` oder andere Texte.
// Auch diese drei Werte stammen teils aus der Fehlerinstanz; sie werden nur in
// ihrer erwarteten Form übernommen, sonst entfallen sie.
// =============================================================================

/** Log-Felder eines Versandfehlers (ohne Text des Providers). */
export interface MailFehlerFelder {
  errName: string;
  code: string | null;
  responseCode: number | null;
}

const FEHLERKLASSE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const FEHLERCODE = /^[A-Z][A-Z0-9_]{0,31}$/;

/** Fehlerklasse, Code und SMTP-Antwortcode eines Versandfehlers. */
export function mailFehlerFelder(error: unknown): MailFehlerFelder {
  const objekt = typeof error === 'object' && error !== null ? error : null;
  const name = error instanceof Error ? error.name : objekt ? 'Objekt' : typeof error;
  const code = (objekt as { code?: unknown } | null)?.code;
  const responseCode = (objekt as { responseCode?: unknown } | null)?.responseCode;
  return {
    errName: FEHLERKLASSE.test(name) ? name : 'Error',
    code: typeof code === 'string' && FEHLERCODE.test(code) ? code : null,
    responseCode:
      typeof responseCode === 'number' &&
      Number.isInteger(responseCode) &&
      responseCode >= 100 &&
      responseCode <= 599
        ? responseCode
        : null,
  };
}

/**
 * MAIL-OUTBOX-001: Der Versand brach ab, bevor ein Mailserver angesprochen
 * wurde (Einstellungen, Vorlage, Empfänger, SMTP-Konfiguration nicht lesbar).
 * Als Merkmal statt instanceof, damit die Einordnung nicht an einer
 * bestimmten Modulinstanz hängt.
 */
export function versandVorSmtpAbgebrochen(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { beforeSmtpContact?: unknown }).beforeSmtpContact === true
  );
}

/**
 * Führt einen Schritt vor dem SMTP-Kontakt aus. Scheitert er, trägt derselbe
 * Fehler (Klasse und Text unverändert) das Merkmal `beforeSmtpContact`.
 */
export async function vorSmtpKontakt<T>(schritt: () => Promise<T>): Promise<T> {
  try {
    return await schritt();
  } catch (error) {
    const fehler =
      error instanceof Error
        ? error
        : new Error('Versand vor dem SMTP-Kontakt abgebrochen.', { cause: error });
    throw Object.assign(fehler, { beforeSmtpContact: true as const });
  }
}

function amVerbindungsaufbau(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { syscall, errors } = error as { syscall?: unknown; errors?: unknown };
  // Bei mehreren Serveradressen sammelt Node die Einzelversuche in `errors`.
  if (Array.isArray(errors) && errors.length > 0) return errors.every(amVerbindungsaufbau);
  return syscall === 'connect' || syscall === 'getaddrinfo';
}

/** Codes, mit denen unsere Seite das Serverzertifikat ablehnt (Node, OpenSSL). */
const ZERTIFIKAT_ABGELEHNT = new Set([
  'CERT_CHAIN_TOO_LONG',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REJECTED',
  'CERT_REVOKED',
  'CERT_SIGNATURE_FAILURE',
  'CERT_UNTRUSTED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'HOSTNAME_MISMATCH',
  'INVALID_CA',
  'INVALID_PURPOSE',
  'PATH_LENGTH_EXCEEDED',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

/**
 * MAIL-OUTBOX-001: Es kam keine gesicherte Verbindung zum Mailserver zustande –
 * der Name war nicht auflösbar, kein Verbindungsaufbau gelang in der Frist oder
 * unsere Seite lehnte das Zertifikat ab, bevor sie Anmeldung und Nachricht
 * sandte. Die Nachricht ist damit nachweislich nicht übergeben. `command:
 * 'CONN'` belegt das nicht: Nodemailer meldet so auch Abbrüche im Dialog.
 */
export function keineSmtpVerbindung(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, originalCode, timeoutType } = error as {
    code?: unknown;
    originalCode?: unknown;
    timeoutType?: unknown;
  };
  return (
    code === 'EDNS' ||
    timeoutType === 'CONNECT_TIMEOUT' ||
    ZERTIFIKAT_ABGELEHNT.has(String(originalCode)) ||
    amVerbindungsaufbau(error)
  );
}

function smtpAusdruecklichAbgelehnt(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { responseCode } = error as { responseCode?: unknown };
  return (
    typeof responseCode === 'number' &&
    Number.isInteger(responseCode) &&
    responseCode >= 400 &&
    responseCode <= 599
  );
}

/**
 * MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001: Nur eine ausdrückliche
 * negative SMTP-Antwort, ein Abbruch vor jedem SMTP-Kontakt oder eine nie
 * zustande gekommene Verbindung belegt, dass der Mailserver die Nachricht nicht
 * angenommen hat. Jeder andere Fehler lässt den Ausgang offen: Ohne bewusste
 * Entscheidung darf niemand erneut senden.
 */
export function versandausgangUnklar(error: unknown): boolean {
  return (
    !versandVorSmtpAbgebrochen(error) &&
    !keineSmtpVerbindung(error) &&
    !smtpAusdruecklichAbgelehnt(error)
  );
}

/** Fester Vermerk für Fehlerspalten (z. B. „Versand gescheitert (Error, EMESSAGE, SMTP 550).“). */
export function mailFehlerVermerk(error: unknown): string {
  const f = mailFehlerFelder(error);
  const teile = [f.errName, f.code, f.responseCode === null ? null : `SMTP ${f.responseCode}`];
  return `Versand gescheitert (${teile.filter((t) => t !== null).join(', ')}).`;
}
