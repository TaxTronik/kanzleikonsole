// taxone im Portal: eigene Angaben (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import Link from 'next/link';
import { SettingsForm } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { saveSettings } from '../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Einstellungen' };

async function TaxoneSettingsPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const gelesen = await taxoneLesen(seite, 'portalEinstellungenLesen');
  if (!gelesen.ok) return <TaxoneZustand zustand={gelesen.zustand} />;
  const settings = gelesen.daten;
  return (
    <>
      {/* key: Nach einer Änderung durch die Betreuung (Sperre, gesperrte Kennungen) neu aufbauen. */}
      <TaxoneAnsicht
        ansicht={SettingsForm}
        key={JSON.stringify(
          settings.lockTaxIds ? [true, settings.seller.taxNumber, settings.seller.vatId] : [false],
        )}
        settings={settings}
        saveSettings={saveSettings}
      />
      <p className="tx1-page tx1-page-narrow !pt-0">
        <Link href={`${TAXONE_PORTAL_BASE}/einstellungen/design`} className="btn-secondary">
          Rechnungsdesign
        </Link>
      </p>
    </>
  );
}

export default portalPage(TaxoneSettingsPage);
