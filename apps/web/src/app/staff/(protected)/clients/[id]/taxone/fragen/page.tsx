// taxone in der Mandantenakte: Fragen der Mandantin (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
// Referenzen aus fibu (`taxoneFragenLesen`), Texte aus dem Portal-Postfach der
// Konsole; die Antwort geht über `taxoneFrageBeantworten` (Recht „Buchen“).
import { QuestionsView } from '@taxone/ui';
import { FragenOhneVerlauf } from '@/components/fibu/fragen-ohne-verlauf';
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
  const { liste, ohneVerlauf } = await fragenMitTexten(seite, list.daten);
  // Ist keine Frage lesbar, stünde in der Ansicht „Keine Fragen“ neben dem Hinweis.
  if (ohneVerlauf && liste.items.length === 0) {
    return (
      <div className="pb-16">
        <h1 className="tx1-h1 mx-auto w-[calc(100%-2rem)] max-w-[696px]">Fragen</h1>
        <FragenOhneVerlauf {...ohneVerlauf} />
      </div>
    );
  }
  return (
    <>
      {ohneVerlauf ? <FragenOhneVerlauf {...ohneVerlauf} /> : null}
      <QuestionsView
        list={liste}
        advisor
        actions={{
          askAdvisor: askAdvisor.bind(null, mandantId),
          withdrawQuestion: withdrawQuestion.bind(null, mandantId),
          answerQuestion: answerQuestion.bind(null, mandantId),
          markAnswersSeen: markAnswersSeen.bind(null, mandantId),
        }}
      />
    </>
  );
}
