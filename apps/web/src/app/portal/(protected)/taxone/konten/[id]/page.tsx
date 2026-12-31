// taxone im Portal: ein Konto (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Konto-ID wie der Vertrag (`KontoIdSchema`: eigenes Konto, `ohne-konto`,
// `fahrten`, `einnahmen-<Betrieb>`); sonst 404.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LedgerAccountDetail } from '@taxone/ui';
import { KontoIdSchema } from '@taxtronik/fibu-contract';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { assignInboundAccount, saveAccount, saveAdvisorAccount } from '../../_aktionen/eingang';
import { JAHR, nurGueltig, type Suchparameter } from '../../_components/seite';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Konto' };

function kontoId(roh: string): string | null {
  try {
    const id = decodeURIComponent(roh);
    return KontoIdSchema.safeParse(id).success ? id : null;
  } catch {
    return null;
  }
}

async function TaxoneAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const seite = await fibuPortalSeite();
  const id = kontoId((await params).id);
  if (id === null) notFound();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const jahr = nurGueltig((await searchParams).jahr, JAHR);
  const view = await taxoneLesen(seite, 'portalKontoLesen', {
    params: { kontoId: id },
    query: jahr ? { jahr } : {},
  });
  if (!view.ok) return <TaxoneZustand zustand={view.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={LedgerAccountDetail}
      view={view.daten}
      advisor={false}
      actions={{ saveAccount, saveAdvisorAccount, assignInboundAccount }}
    />
  );
}

export default portalPage(TaxoneAccountPage);
