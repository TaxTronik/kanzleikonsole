// taxone im Portal: Unterwegs (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Laufende Fahrt aus fibu (`portalUnterwegsLesen`, `null` ohne Fahrt).
import type { Metadata } from 'next';
import { todayInGermany } from '@taxone/core/client';
import { DriveView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { cancelDrive, completeDrive, driveArrival, startDrive } from '../../_aktionen/fahrten';
import { einzeln, type Suchparameter } from '../../_components/seite';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Unterwegs' };

async function TaxoneDrivePage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const drive = await taxoneLesen(seite, 'portalUnterwegsLesen');
  if (!drive.ok) return <TaxoneZustand zustand={drive.zustand} />;
  const ankunft = einzeln((await searchParams).ankunft);
  return (
    <TaxoneAnsicht
      ansicht={DriveView}
      drive={drive.daten}
      today={todayInGermany()}
      actions={{ startDrive, cancelDrive, driveArrival, completeDrive }}
      arriveNow={ankunft === '1'}
    />
  );
}

export default portalPage(TaxoneDrivePage);
