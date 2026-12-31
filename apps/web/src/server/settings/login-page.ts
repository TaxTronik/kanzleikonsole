// =============================================================================
// Branding und Pflichtlinks der Anmeldeseiten von Kanzlei und Portal
//
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Anmeldeseite kennt nur den Namen der Kanzlei, nicht ihre Kennung. Die
// Datenbankfunktion app.login_page_settings liefert dazu ausschließlich, was dort
// ohnehin öffentlich steht: Kanzleiname, Branding, Impressum und Datenschutz.
// =============================================================================

import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { brandingFromSource, DEFAULT_BRANDING, type BrandingInfo } from './branding';
import { DEFAULT_LEGAL, legalFromStored, type LegalLinks } from './legal';

export interface LoginPageSettings {
  branding: BrandingInfo;
  legal: LegalLinks;
}

/** Einstellungen der Anmeldeseite; bei unbekannter Kanzlei die Vorgaben. */
export async function readLoginPageSettings(slug: string): Promise<LoginPageSettings> {
  const [row] = await withEmptyContext(
    (tx) => tx.$queryRaw<Array<{ tenantName: string; branding: unknown; legal: unknown }>>`
      SELECT tenant_name AS "tenantName", branding, legal FROM app.login_page_settings(${slug})
    `,
  );
  if (!row) return { branding: DEFAULT_BRANDING, legal: DEFAULT_LEGAL };
  return {
    branding: brandingFromSource({
      stored: row.branding ?? undefined,
      tenantName: row.tenantName,
    }),
    legal: legalFromStored(row.legal),
  };
}
