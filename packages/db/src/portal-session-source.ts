/**
 * Nennt das Geheimnis der Sitzung, in der die laufende Anfrage im Portal steht, oder null. Den
 * Kontakt, für den der Aufrufer handeln will, brauchen nur Tests; ob beides zusammengehört,
 * prüft `withTenantContext`.
 */
export type PortalSessionSource = (contact: {
  tenantId: string;
  contactId: string;
}) => Promise<string | null>;

declare global {
  // Next.js bündelt dieses Modul mehrfach; die Quelle gilt für den ganzen Prozess.
  var __taxtronikPortalSessionSource: PortalSessionSource | undefined;
}

/** Meldet an, woher der Portalprozess das Geheimnis der Sitzung nimmt (portal-session.ts). */
export function setPortalSessionSource(source: PortalSessionSource): void {
  globalThis.__taxtronikPortalSessionSource = source;
}

export const portalSessionSource = (): PortalSessionSource | undefined =>
  globalThis.__taxtronikPortalSessionSource;
