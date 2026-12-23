// =============================================================================
// Fragen aus taxone, deren Text und Antwort die angemeldete Person nicht lesen kann
// (server/fibu/taxone/fragen.ts, `ohneVerlauf`): der Grund und welche es sind. Die
// Ansicht aus @taxone/ui zeigte sie leer und mit ungültigem Datum.
// Fachkatalog: FIBU-DIENST-001
// =============================================================================

import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import type { FragenOhneVerlaufDaten } from '@/server/fibu/taxone/fragen';

export function FragenOhneVerlauf({ hinweis, fragen }: FragenOhneVerlaufDaten) {
  return (
    <section
      className="alert-warning mx-auto mt-4 w-[calc(100%-2rem)] max-w-[696px]"
      aria-label="Fragen ohne Text"
    >
      <p>{hinweis}</p>
      <ul className="mt-2 space-y-1 text-sm">
        {fragen.map((frage) => (
          <li key={frage.id} className="break-words">
            {`Gefragt am ${kalendertag(berlinerKalendertag(new Date(frage.askedAt)))}`}
            {frage.ref ? ` zu ${frage.ref.label}` : ''}
            {frage.answer ? ', beantwortet' : ', offen'}
          </li>
        ))}
      </ul>
    </section>
  );
}
