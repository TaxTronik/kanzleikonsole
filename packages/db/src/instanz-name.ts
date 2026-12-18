// =============================================================================
// Name der Instanz für Texte an Mandantinnen und Mitarbeitende (E21).
//
// Eine Instanz der Konsole ist ein Tenant: die betreuende Stelle. Das ist nicht
// immer eine Steuerkanzlei. Texte, die diese Stelle bisher mit dem Gattungswort
// „Kanzlei“ bezeichnet haben („Ihre Kanzlei hat geantwortet“), nennen
// stattdessen ihren Namen aus `tenant.name` („Muster Steuerberatung hat
// geantwortet“). Entscheidung Reys vom 18.12.2026 (fibu-Bericht D-53, E21):
// „es sollte einfach der Mandantenname kommen“ – also der Name des Tenants,
// kein frei wählbarer Begriff und nicht der Anzeigename des Brandings.
//
// Diese Datei ist die einzige Stelle, die aus dem gespeicherten Namen den
// angezeigten macht. Web-App (Portal, Staff), Mail-Versand und Worker nutzen
// dieselbe Funktion. Welche Quelle gilt, entscheidet allein
// `instanzNameAusQuellen`: Alle Lesewege übergeben ihr `tenant.name` und den
// gespeicherten Branding-Wert. Stand 18.12.2026 gilt `tenant.name`; ob statt
// dessen der Branding-Anzeigename (sonst `tenant.name`) gelten soll, entscheidet
// Rey (Prüfbericht docs/reviews/2026-12-18-instanzname-e21.md). Ein Wechsel
// ändert nur diese Funktion.
//
// Bereinigung:
//
//   - Steuer- und Formatzeichen (Zeilenumbrüche, Bidi-Steuerung, Nullbreite)
//     fallen weg; Leerraum wird zu einem Leerzeichen zusammengezogen.
//   - Höchstens INSTANZ_NAME_MAX_ZEICHEN Zeichen (Unicode-Codepunkte); ein
//     längerer Name wird gekürzt und endet mit „…“.
//   - Fehlt der Name oder bleibt nach der Bereinigung nichts übrig, gilt der
//     Rückfall INSTANZ_NAME_RUECKFALL („Kanzlei“, das bisherige Wort).
//
// Escaping ist Sache der Ausgabe: React rendert den Namen als Text, der
// Mail-Versand escapt Markdown-Variablen (packages/mail, renderTemplate) und
// entfernt CR/LF aus dem Betreff (sendMail). Der Name ist kein Geheimnis, gehört
// aber nicht in Logs oder Audit-Einträge, die ihn bisher nicht hatten.
// =============================================================================

/** Angezeigter Name, wenn `tenant.name` fehlt oder leer ist. */
export const INSTANZ_NAME_RUECKFALL = 'Kanzlei';

/** Höchstlänge des angezeigten Namens in Unicode-Codepunkten (inklusive „…“). */
export const INSTANZ_NAME_MAX_ZEICHEN = 80;

// C0/C1-Steuerzeichen, Bidi-Steuerung (LRM/RLM, Einbettungen, Isolates),
// Nullbreite-Zeichen, Wortverbinder und BOM sowie Zeilen-/Absatztrenner.
const ENTFERNEN =
  // eslint-disable-next-line no-control-regex -- Steuerzeichen werden bewusst entfernt.
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
const LEERRAUM = /[\s\u2028\u2029]+/gu;

/**
 * Angezeigter Name der Instanz aus dem gespeicherten `tenant.name`.
 * Reine Funktion; das Ergebnis ist nie leer und höchstens
 * INSTANZ_NAME_MAX_ZEICHEN Codepunkte lang.
 */
export function instanzAnzeigename(gespeichert: string | null | undefined): string {
  if (typeof gespeichert !== 'string') return INSTANZ_NAME_RUECKFALL;
  // Erst Leerraum (auch Zeilenumbrüche) zu Leerzeichen, dann unsichtbare
  // Zeichen entfernen und die dabei entstandenen Doppelleerzeichen zusammenziehen.
  const bereinigt = gespeichert
    .normalize('NFC')
    .replace(LEERRAUM, ' ')
    .replace(ENTFERNEN, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  if (bereinigt === '') return INSTANZ_NAME_RUECKFALL;
  const zeichen = Array.from(bereinigt);
  if (zeichen.length <= INSTANZ_NAME_MAX_ZEICHEN) return bereinigt;
  return `${zeichen
    .slice(0, INSTANZ_NAME_MAX_ZEICHEN - 1)
    .join('')
    .trimEnd()}…`;
}

/** tenant_setting-Schlüssel des Brandings (Feld `displayName`: Anzeigename der Seitenleiste). */
export const BRANDING_SETTING_KEY = 'branding';

/** Mögliche Quellen des Namens, wie sie gespeichert sind. */
export interface InstanzNamensQuellen {
  /** `tenant.name` (aus der Einrichtung, `TENANT_NAME`). */
  tenantName: string | null | undefined;
  /** Roher Wert von `tenant_setting.branding`; `undefined`, wenn keiner gespeichert ist. */
  branding: unknown;
}

/** Anzeigename aus einem gespeicherten Branding-Wert, sonst `null`. */
export function brandingAnzeigename(branding: unknown): string | null {
  if (!branding || typeof branding !== 'object' || Array.isArray(branding)) return null;
  const wert = (branding as { displayName?: unknown }).displayName;
  return typeof wert === 'string' ? wert : null;
}

/**
 * Die eine Entscheidung, woraus der Name der Instanz kommt (E21).
 *
 * Stand 18.12.2026: `tenant.name`. Soll künftig der Anzeigename des Brandings
 * gelten und `tenant.name` nur Rückfall sein, lautet der Rumpf:
 * `return instanzAnzeigename(brandingAnzeigename(quellen.branding)?.trim() || quellen.tenantName);`
 */
export function instanzNameAusQuellen(quellen: InstanzNamensQuellen): string {
  return instanzAnzeigename(quellen.tenantName);
}

/**
 * Leser für `tenant.name` (eigener Tenant unter RLS: Policy tenant_self_read)
 * und `tenant_setting.branding`.
 */
export interface InstanzNameLeser {
  tenant: {
    findUnique(args: {
      where: { id: string };
      select: { name: true };
    }): Promise<{ name: string | null } | null>;
  };
  tenantSetting: {
    findUnique(args: {
      where: { tenantId_key: { tenantId: string; key: string } };
      select: { value: true };
    }): Promise<{ value: unknown } | null>;
  };
}

/**
 * Angezeigter Name der Instanz in einer bestehenden Transaktion. Unter der
 * App-Rolle muss der Tenant-Kontext gesetzt sein (withTenantContext oder
 * withSystemContext); einen fremden Tenant liefert RLS nicht, dann gilt der
 * Rückfall.
 */
export async function leseInstanzNameTx(tx: InstanzNameLeser, tenantId: string): Promise<string> {
  const tenant = await tx.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  });
  const branding = await tx.tenantSetting.findUnique({
    where: { tenantId_key: { tenantId, key: BRANDING_SETTING_KEY } },
    select: { value: true },
  });
  return instanzNameAusQuellen({ tenantName: tenant?.name, branding: branding?.value });
}
