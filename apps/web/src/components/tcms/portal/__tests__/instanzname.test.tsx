// Fachkatalog: TENANT-DISPLAY-NAME-001
// E21 im Tax-CMS des Portals: Die prüfende Stelle heißt wie die Instanz, die
// zuständige Berufsträgerin bzw. der zuständige Berufsträger steht in Klammern;
// ohne Namen der Ansprechpersonen nennt die Karte das Team der Instanz.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Kontrollaufgabe } from '@taxtronik/tcms-contract';
import { AnsprechpartnerKarte, NachUebermittlungKarte } from '../aufgabe-teile';
import { aufgabeStatusText, codeFehlerText, meldungKlaerungText } from '../texte';

const namen = { name: (id: string | null | undefined) => (id ? `Person ${id}` : '–') };

function aufgabe(gegenzeichnungMandant: boolean): Kontrollaufgabe {
  return {
    kontrolle: { gegenzeichnungMandant, gegenzeichnerId: 'g1' },
  } as unknown as Kontrollaufgabe;
}

describe('Tax-CMS im Portal: Name der Instanz statt „die Kanzlei“', () => {
  it('nennt nach der Übermittlung Instanz und Berufsträger', () => {
    const html = renderToStaticMarkup(
      <NachUebermittlungKarte
        d={aufgabe(false)}
        namen={namen}
        instanzName="Muster Steuerberatung"
        berufstraeger="Erika Muster"
      />,
    );
    expect(html).toContain(
      'Muster Steuerberatung (Erika Muster) prüft Ihre Angaben und schließt die Aufgabe ab.',
    );
    expect(html).not.toContain('Kanzlei');
  });

  it('lässt die Klammer ohne Berufsträger weg', () => {
    const html = renderToStaticMarkup(
      <NachUebermittlungKarte
        d={aufgabe(true)}
        namen={namen}
        instanzName="Muster Steuerberatung"
        berufstraeger={null}
      />,
    );
    expect(html).toContain('Danach prüft Muster Steuerberatung und schließt die Aufgabe ab.');
  });

  it('nennt Ansprechpersonen bei der Instanz und sonst ihr Team', () => {
    const html = renderToStaticMarkup(
      <AnsprechpartnerKarte personen={[]} instanzName="Muster Steuerberatung" />,
    );
    expect(html).toContain('Ansprechpersonen bei Muster Steuerberatung');
    expect(html).toContain('Das Team von Muster Steuerberatung');
    expect(html).not.toMatch(/Kanzleiteam|in der Kanzlei/);
  });

  it('nennt die Instanz in Fehler- und Klärungstexten', () => {
    expect(codeFehlerText('GESPERRT', 0, 'Muster Steuerberatung')).toBe(
      'Der Bestätigungscode ist nach mehreren Fehlversuchen gesperrt. Bitte wenden Sie sich an Muster Steuerberatung.',
    );
    expect(
      meldungKlaerungText(
        { angenommen: [], aufgeloest: 0, offen: 0, ungeklaert: 1 },
        'Muster Steuerberatung',
      ),
    ).toContain('Muster Steuerberatung klärt sie.');
  });

  it('zeigt den Status nach der Übermittlung ohne Gattungswort', () => {
    expect(
      aufgabeStatusText({
        anzeige: 'ZUR_GEGENZEICHNUNG',
        faelligAm: '2026-12-31',
        periodeBis: '2026-12-31',
        bestaetigungOffen: false,
      }),
    ).toBe('übermittelt – in Prüfung');
  });
});
