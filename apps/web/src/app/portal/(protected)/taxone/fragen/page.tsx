// taxone im Portal: Fragen an die Betreuung (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Referenzen aus fibu (`portalFragenLesen`), Texte aus dem Portal-Postfach der
// Konsole (server/fibu/taxone/fragen.ts). Die Antwort gibt die Betreuung.
import type { Metadata } from 'next';
import { QuestionsView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { fragenMitTexten } from '@/server/fibu/taxone/fragen';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { answerQuestion, askAdvisor, markAnswersSeen, withdrawQuestion } from '../_aktionen/fragen';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Fragen' };

async function TaxoneQuestionsPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const list = await taxoneLesen(seite, 'portalFragenLesen');
  if (!list.ok) return <TaxoneZustand zustand={list.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={QuestionsView}
      list={await fragenMitTexten(seite, list.daten)}
      advisor={false}
      actions={{ askAdvisor, withdrawQuestion, answerQuestion, markAnswersSeen }}
    />
  );
}

export default portalPage(TaxoneQuestionsPage);
