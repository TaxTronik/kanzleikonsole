// taxone im Portal: Belege (Eingang, F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Ein Stapel für alles, was hineinkommt. Hineinwerfen über die Route
// /api/portal/taxone/[mandantId]/eingang (Ablage in der Konsole, Auswertung
// asynchron in fibu). Vom Stapel kommen die obersten 50, mit `?stapel=` mehr, dazu der
// Beleg aus `?beleg=`; von den Kontofragen eine Seite (`?konto=`, TX1-LST-001).
// Weitere Belege eines Reiters holt `findInbound`. Ohne Postfach und ohne Abruf bei der Bank (in der Konsole nicht
// angeboten). Darüber steht, ob das Bankkonto für Kontoauszüge fehlt und welche
// hochgeladenen Dateien fibu nicht übernommen hat (FP-A7-16,
// _components/eingangshinweise.tsx). Quellstand 76ca3380, eingang/page.tsx.
import type { Metadata } from 'next';
import { InboundView, readBankPage, readPile } from '@taxone/ui';
import { SeiteQuerySchema, ZuordnungenQuerySchema } from '@taxtronik/fibu-contract';
import { isUuid } from '@/lib/uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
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
  findInbound,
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
import { einzeln, queryAus, stoerung, type Suchparameter } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { Eingangshinweise, eingangshinweiseLesen } from '../_components/eingangshinweise';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Belege' };

async function TaxoneInboundPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const params = await searchParams;
  const { limit, topId } = readPile(params);
  const [overview, assignment, bank, hinweise] = await Promise.all([
    taxoneLesen(seite, 'portalEingaengeLesen'),
    taxoneLesen(seite, 'portalZuordnungenLesen', {
      query: queryAus(ZuordnungenQuerySchema, { limit, belegId: topId }),
    }),
    taxoneLesen(seite, 'portalKontoauszugLesen', {
      query: queryAus(SeiteQuerySchema, { seite: readBankPage(params).page }),
    }),
    eingangshinweiseLesen(seite),
  ]);
  if (!overview.ok || !assignment.ok || !bank.ok) {
    return <TaxoneZustand zustand={stoerung(overview, assignment, bank)} />;
  }
  const beleg = einzeln(params.beleg);
  return (
    <>
      <Eingangshinweise daten={hinweise} />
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
          findInbound,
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
    </>
  );
}

export default portalPage(TaxoneInboundPage);
