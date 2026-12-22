// taxone im Portal: ein Beleg des Eingangs (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Endgültig löschen darf nur die Betreuung (`canDelete={false}`).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { InboundDetail } from '@taxone/ui';
import { isUuid } from '@/lib/uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import {
  assignInboundAccount,
  checkInbound,
  deleteInbound,
  handOverInbound,
  markInboundPaid,
  rejectInbound,
  restoreInbound,
  saveAccount,
  saveInbound,
  setInboundDirectDebit,
  setInboundEuroAmount,
  takeBackInbound,
  uncheckInbound,
  unmarkInboundPaid,
} from '../../_aktionen/eingang';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Beleg' };

async function TaxoneInboundItemPage({ params }: { params: Promise<{ id: string }> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const view = await taxoneLesen(seite, 'portalEingangLesen', { params: { eingangId: id } });
  if (!view.ok) return <TaxoneZustand zustand={view.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={InboundDetail}
      key={view.daten.invoice.status}
      view={view.daten}
      canDelete={false}
      actions={{
        saveInbound,
        checkInbound,
        uncheckInbound,
        markInboundPaid,
        unmarkInboundPaid,
        rejectInbound,
        restoreInbound,
        deleteInbound,
        saveAccount,
        assignInboundAccount,
        handOverInbound,
        takeBackInbound,
        setInboundDirectDebit,
        setInboundEuroAmount,
      }}
    />
  );
}

export default portalPage(TaxoneInboundItemPage);
