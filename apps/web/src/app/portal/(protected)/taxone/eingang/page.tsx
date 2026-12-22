// taxone im Portal: Belege (Eingang, F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Ein Stapel für alles, was hineinkommt. Hineinwerfen über die Route
// /api/portal/taxone/[mandantId]/eingang (Ablage in der Konsole, Auswertung
// asynchron in fibu). Ohne Postfach und ohne Abruf bei der Bank (in der Konsole nicht
// angeboten). Quellstand 76ca3380, eingang/page.tsx.
import type { Metadata } from 'next';
import { InboundView } from '@taxone/ui';
import { isUuid } from '@/lib/uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import {
  answerBank,
  assignInboundAccount,
  assignInboundUnit,
  cancelBankFetch,
  checkInbound,
  continueBankFetch,
  fetchInboundMail,
  fillInboundBasics,
  handOverInbound,
  markInboundPaid,
  rejectInbound,
  restoreInbound,
  saveAccount,
  setInboundDirectDebit,
  setInboundEuroAmount,
  startBankFetch,
  takeBackInbound,
  undoBank,
} from '../_aktionen/eingang';
import { einzeln, stoerung, type Suchparameter } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Belege' };

async function TaxoneInboundPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const [overview, assignment, bank, params] = await Promise.all([
    taxoneLesen(seite, 'portalEingaengeLesen'),
    taxoneLesen(seite, 'portalZuordnungenLesen'),
    taxoneLesen(seite, 'portalKontoauszugLesen'),
    searchParams,
  ]);
  if (!overview.ok || !assignment.ok || !bank.ok) {
    return <TaxoneZustand zustand={stoerung(overview, assignment, bank)} />;
  }
  const beleg = einzeln(params.beleg);
  return (
    <TaxoneAnsicht
      ansicht={InboundView}
      overview={overview.daten}
      assignment={assignment.daten}
      bank={bank.daten}
      bankConnections={[]}
      initialId={beleg !== null && isUuid(beleg) ? beleg : null}
      mailbox={null}
      actions={{
        answerBank,
        undoBank,
        startBankFetch,
        continueBankFetch,
        cancelBankFetch,
        fetchInboundMail,
        assignInboundAccount,
        assignInboundUnit,
        checkInbound,
        fillInboundBasics,
        handOverInbound,
        markInboundPaid,
        rejectInbound,
        restoreInbound,
        saveAccount,
        setInboundDirectDebit,
        setInboundEuroAmount,
        takeBackInbound,
      }}
      showHandedOver={einzeln(params.ansicht) === 'abgegeben'}
    />
  );
}

export default portalPage(TaxoneInboundPage);
