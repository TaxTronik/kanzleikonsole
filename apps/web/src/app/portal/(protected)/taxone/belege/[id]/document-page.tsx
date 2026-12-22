// =============================================================================
// Belege der Mandantin: Ansicht und Bearbeiten (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// Angebote liegen unter /angebote, alles andere unter /belege; wer über die
// andere Adresse kommt, landet bei der richtigen (Quellstand 76ca3380,
// belege/[id]/document-page.tsx). Eigene Datei, weil page.tsx außer der Seite
// nichts exportieren darf. Den Einstieg (fibuPortalSeite) ruft jede Seite
// selbst; hier nur Lesen und Darstellen. Ob ein Beleg ein Entwurf ist,
// entscheidet die Konsole aus der Sicht (fibu `portalEditorLesen`).
// =============================================================================

import { notFound, redirect } from 'next/navigation';
import { DocumentDetail, DocumentEditor } from '@taxone/ui';
import { isUuid } from '@/lib/uuid';
import type { FibuPortalSeite } from '@/server/fibu/seite';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import {
  assignPayment,
  cancelInvoice,
  convertOffer,
  correctCancelled,
  deleteDraft,
  duplicate,
  finalizeDraft,
  markPaid,
  markPaidEarly,
  markRefunded,
  markUnpaid,
  saveDraft,
  saveSeriesFromDocument,
  sendDocument,
  setOfferStatus,
} from '../../_aktionen/belege';
import { askAdvisor } from '../../_aktionen/fragen';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

type Route = 'belege' | 'angebote';

export async function renderDocumentPage(
  seite: FibuPortalSeite,
  route: Route,
  {
    params,
    searchParams,
  }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ neu?: string | string[] }>;
  },
) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const gelesen = await taxoneLesen(seite, 'portalBelegLesen', { params: { belegId: id } });
  if (!gelesen.ok) return <TaxoneZustand zustand={gelesen.zustand} />;
  const view = gelesen.daten;
  const base = view.document.kind === 'offer' ? 'angebote' : 'belege';
  const neu = (await searchParams).neu === '1';
  if (view.document.status === 'draft') redirect(`${TAXONE_PORTAL_BASE}/${base}/${id}/bearbeiten`);
  if (base !== route) redirect(`${TAXONE_PORTAL_BASE}/${base}/${id}${neu ? '?neu=1' : ''}`);
  return (
    <TaxoneAnsicht
      ansicht={DocumentDetail}
      mandant={seite.mandantId}
      view={view}
      isNew={neu}
      mailReady={false}
      actions={{
        markPaid,
        markPaidEarly,
        markUnpaid,
        cancelInvoice,
        setOfferStatus,
        convertOffer,
        duplicate,
        correctCancelled,
        markRefunded,
        assignPayment,
        askAdvisor,
        sendDocument,
        saveSeriesFromDocument,
      }}
    />
  );
}

export async function renderEditPage(
  seite: FibuPortalSeite,
  route: Route,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const gelesen = await taxoneLesen(seite, 'portalEditorLesen', { query: { id } });
  if (!gelesen.ok) return <TaxoneZustand zustand={gelesen.zustand} />;
  const data = gelesen.daten;
  const doc = data.document;
  if (!doc) notFound();
  const base = doc.kind === 'offer' ? 'angebote' : 'belege';
  if (doc.status !== 'draft' || doc.kind === 'cancellation') {
    redirect(`${TAXONE_PORTAL_BASE}/${base}/${id}`);
  }
  if (base !== route) redirect(`${TAXONE_PORTAL_BASE}/${base}/${id}/bearbeiten`);
  return (
    <TaxoneAnsicht
      ansicht={DocumentEditor}
      mandant={seite.mandantId}
      key={doc.id}
      kind={doc.kind}
      data={data}
      actions={{ saveDraft, finalizeDraft, saveCustomer, deleteDraft }}
    />
  );
}
