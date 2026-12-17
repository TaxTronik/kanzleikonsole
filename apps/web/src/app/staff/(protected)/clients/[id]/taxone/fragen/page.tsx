// taxone in der Mandantenakte: Fragen der Mandantin (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
// Referenzen aus fibu (`taxoneFragenLesen`), Texte aus dem Portal-Postfach der
// Konsole; die Antwort geht über `taxoneFrageBeantworten` (Recht „Buchen“).
import { QuestionsView } from '@taxone/ui';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { fragenMitTexten } from '@/server/fibu/taxone/fragen';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { FibuNoPermission, fibuRechte } from '../../fibu/_components/fibu-frame';
import { answerQuestion, askAdvisor, markAnswersSeen, withdrawQuestion } from '../_aktionen/taxone';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from '../_components/rahmen';
import { kanzleiHinweis } from '../_components/seite';

export default async function TaxoneKanzleiQuestionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  if (!fibuRechte(seite.akteur).any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const list = await taxoneLesenOptional(seite, 'taxoneFragenLesen');
  const hinweis = kanzleiHinweis(seite.mandantId, list);
  if (hinweis || !list.ok || !list.daten) return hinweis;
  const mandantId = seite.mandantId;
  return (
    <QuestionsView
      list={await fragenMitTexten(seite, list.daten)}
      advisor
      actions={{
        askAdvisor: askAdvisor.bind(null, mandantId),
        withdrawQuestion: withdrawQuestion.bind(null, mandantId),
        answerQuestion: answerQuestion.bind(null, mandantId),
        markAnswersSeen: markAnswersSeen.bind(null, mandantId),
      }}
    />
  );
}
