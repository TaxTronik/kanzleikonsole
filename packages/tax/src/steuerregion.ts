// =============================================================================
// Bundesland für Feiertage und Fristen: Einstellung der GbR und Regel je
// Mandant (eine Quelle für Web-App, Fristen-Engine und den Worker-Job
// fibu-stammdaten).
//
// Fachkatalog: TAX-DEADLINE-WORKDAY-001 (Fristende auf den nächsten Werktag),
// FIBU-DIENST-001 (Stammdaten an fibu, ungeprüfter Entwurf)
//
// 1. Einstellung der GbR: `tenant_setting` mit dem Schlüssel `tax_region`
//    (`{ region, assumptionHoliday }`). Vorher lasen die Web-App
//    (server/settings/tax-region.ts) und die Fristen-Engine (materialize.ts)
//    den Wert je selbst; beide nutzen jetzt `leseKanzleiRegion`.
// 2. Region eines Mandanten nach dem Quellstand des Moduls (feat/fibu-modul,
//    76ca3380, apps/web/src/server/fibu/calendar.ts, Befund M1; heute
//    `resolveTaxOfficeHolidayCalendar` im Dienst fibu): das Bundesland der
//    ersten aktiven Steuerverbindung mit gültigem Land (primäre zuerst, dann
//    die älteste), sonst die Einstellung der GbR, sonst `null` (nur
//    bundeseinheitliche Feiertage; vorsichtig, die Frist liegt dann nie
//    später). Das Bundesland wird nie aus der Steuernummer geraten: Präfixe
//    wie 3 und 4 gelten für mehrere Länder.
// =============================================================================

import { REGION_LABELS, type GermanRegion } from './kalender';

/** Schlüssel der Einstellung in `tenant_setting`. */
export const TAX_REGION_SETTING_KEY = 'tax_region';

export interface KanzleiRegion {
  region: GermanRegion | null;
  /**
   * Begeht der Kanzleisitz Mariä Himmelfahrt (15.08.) als Feiertag? Nur in
   * Bayern relevant (gemeindeabhängig, Art. 1 Abs. 1 BayFTG). Standard true.
   */
  assumptionHoliday: boolean;
}

/** Lesezugriff auf `tenant_setting` (Prisma-Client oder Transaktion). */
export interface KanzleiRegionLeser {
  tenantSetting: {
    findUnique(args: {
      where: { tenantId_key: { tenantId: string; key: string } };
      select: { value: true };
    }): Promise<{ value: unknown } | null>;
  };
}

/** Gültiges Bundesland (ISO 3166-2:DE) oder `null`. */
export function alsRegion(wert: unknown): GermanRegion | null {
  return typeof wert === 'string' && Object.hasOwn(REGION_LABELS, wert)
    ? (wert as GermanRegion)
    : null;
}

/** Einstellung `tax_region` der GbR; ohne Eintrag Region `null`. */
export async function leseKanzleiRegion(
  db: KanzleiRegionLeser,
  tenantId: string,
): Promise<KanzleiRegion> {
  const zeile = await db.tenantSetting.findUnique({
    where: { tenantId_key: { tenantId, key: TAX_REGION_SETTING_KEY } },
    select: { value: true },
  });
  const v = (zeile?.value as { region?: string; assumptionHoliday?: boolean } | null) ?? null;
  return {
    region: (v?.region as GermanRegion | undefined) ?? null,
    assumptionHoliday: v?.assumptionHoliday !== false,
  };
}

/** Bundesland zu einem Länderkürzel einer Steuerverbindung (`BY` → `DE-BY`). */
export function regionAusSteuerverbindung(
  stateCode: string | null | undefined,
): GermanRegion | null {
  return stateCode ? alsRegion(`DE-${stateCode}`) : null;
}

export type RegionQuelle = 'STEUERVERBINDUNG' | 'KANZLEI' | 'KEINE';

/**
 * Region eines Mandanten. `steuerverbindungen`: nur aktive (nicht archivierte),
 * sortiert primäre zuerst, dann nach Anlage (wie die Abfrage im Quellstand).
 */
export function steuerregionDesMandanten(input: {
  readonly steuerverbindungen: readonly { readonly stateCode: string | null }[];
  readonly kanzleiRegion: GermanRegion | null;
}): { region: GermanRegion | null; quelle: RegionQuelle } {
  for (const verbindung of input.steuerverbindungen) {
    const region = regionAusSteuerverbindung(verbindung.stateCode);
    if (region !== null) return { region, quelle: 'STEUERVERBINDUNG' };
  }
  const kanzlei = alsRegion(input.kanzleiRegion);
  if (kanzlei !== null) return { region: kanzlei, quelle: 'KANZLEI' };
  return { region: null, quelle: 'KEINE' };
}
