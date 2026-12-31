import 'server-only';

// =============================================================================
// „Ihre Kanzlei fragen“ zu einer Kontobuchung (K-T01).
// Fachkatalog: FIBU-DIENST-001, PORTAL-INBOX-SUBMISSION-001 (ungeprüfte Entwürfe)
//
// Die Antwort `advisor` legt in fibu selbst eine Frage an (@taxone/core,
// bank-service.ts `answerBank`). fibu speichert davon keinen Text und nennt die ID in
// der Antwort nicht; ohne weiteres stünde die Frage leer da, und die Kanzlei erführe
// nichts. Die Konsole
//   - liest vorher die Buchung und den Fragenstand,
//   - findet die neue Frage im Vergleich mit dem Fragenstand danach und
//   - legt den Verlauf mit den Angaben der Buchung an wie bei jeder Frage
//     (`rueckfrageAnlegen`: Postfach, Glocke, E-Mail an die Betreuung).
// Gelingt das nicht, löst sie die Buchung wieder; der Kern nimmt die Frage dabei mit
// zurück. Beim Lösen durch die Mandantin folgt der Vermerk im Verlauf.
// =============================================================================

import type { BankQuestion } from '@taxone/core';
import { fmtDate, fmtEUR } from '@taxone/core/client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { log } from '@/server/logger';
import type { FibuDienst } from '../aktion';
import { ausgangOffen, fibuLogFelder } from '../zustand';
import { taxoneFehlschlag, type TaxoneDaten } from './aktion';
import { fragenstandLesen, neueFrageOhneVerlauf, type Fragenstand } from './fragenstand';
import {
  rueckfrageAnlegen,
  ruecknahmeVermerken,
  RUECKFRAGE_TEXTE,
  type Mandantin,
} from './rueckfragen';
import { alsAntwort, alsSicht } from './sichten';

const MAX_ZWECK = 300;

function buchungsart({ reversal, amountCents }: BankQuestion): string {
  if (reversal) {
    return amountCents < 0 ? 'Rückbuchung eines Geldeingangs' : 'Rückbuchung einer Abbuchung';
  }
  return amountCents > 0 ? 'Geldeingang' : 'Abbuchung';
}

/** Text der Frage; Wortlaut des Kerns (`advisorText`), der ihn nicht ausgibt. */
export function kontofrageText(buchung: BankQuestion): string {
  const zweck = [...buchung.purpose].slice(0, MAX_ZWECK).join('');
  return [
    `Vom Kontoauszug: ${buchungsart(buchung)} am ${fmtDate(buchung.bookingDate)}`,
    ` über ${fmtEUR(Math.abs(buchung.amountCents))}`,
    buchung.counterparty ? `, ${buchung.counterparty}` : '',
    '.',
    zweck ? ` Verwendungszweck: ${zweck}.` : '',
    ' Wozu gehört das?',
  ].join('');
}

/** Die Buchung, solange sie auf eine Antwort wartet; die Fragen kommen seitenweise. */
async function wartendeBuchung(
  dienst: FibuDienst,
  buchungId: string,
): Promise<BankQuestion | null> {
  for (let seite = 1, seiten = 1; seite <= seiten; seite += 1) {
    const { daten } = await dienst.rufe(ENDPUNKTE.portalKontoauszugLesen, {
      query: { seite: String(seite) },
    });
    const sicht = alsSicht('portalKontoauszugLesen', daten);
    const buchung = sicht.questions.find((frage) => frage.id === buchungId);
    if (buchung) return buchung;
    seiten = sicht.questionPage.pages;
  }
  return null;
}

/**
 * Gibt die Buchung an die Kanzlei. Ist die Antwort von fibu verloren, zeigt der
 * Kontoauszug, ob die Buchung übergeben ist; sonst bleibt es beim offenen Ausgang.
 */
async function uebergeben(dienst: FibuDienst, buchungId: string, body: TaxoneDaten) {
  try {
    const { daten } = await dienst.rufe(ENDPUNKTE.portalKontobuchungBeantworten, {
      params: { buchungId },
      body,
    });
    return alsAntwort('portalKontobuchungBeantworten', daten);
  } catch (fehler) {
    if (!ausgangOffen(fehler)) throw fehler;
    const stand = await dienst.rufe(ENDPUNKTE.portalKontoauszugLesen).catch(() => null);
    const sicht = stand && alsSicht('portalKontoauszugLesen', stand.daten);
    if (!sicht?.done.some((b) => b.id === buchungId && b.kind === 'advisor')) throw fehler;
    return sicht;
  }
}

async function verlaufAnlegen(
  dienst: FibuDienst,
  mandantin: Mandantin,
  vorher: Fragenstand,
  text: string,
): Promise<boolean> {
  const threadId = await neueFrageOhneVerlauf(dienst, mandantin, vorher, null).catch(
    (fehler: unknown) => {
      log.warn(
        { komponente: 'taxone-rueckfrage', ...fibuLogFelder(fehler) },
        'Rückfrage: neue Frage zur Kontobuchung nicht gefunden',
      );
      return null;
    },
  );
  if (threadId === null) return false;
  return rueckfrageAnlegen(mandantin.ctx, mandantin.actor, { threadId, text, mitBeleg: false });
}

/** Antwort `advisor` auf eine Frage zum Kontoauszug (Ablauf im Kopf). */
export async function kontofrageStellen(
  dienst: FibuDienst,
  mandantin: Mandantin,
  buchungId: string,
  body: TaxoneDaten,
) {
  const buchung = await wartendeBuchung(dienst, buchungId);
  if (!buchung) return taxoneFehlschlag(RUECKFRAGE_TEXTE.buchungGeaendert, 'CONFLICT');
  const vorher = await fragenstandLesen(dienst);
  const auszug = await uebergeben(dienst, buchungId, body);
  if (await verlaufAnlegen(dienst, mandantin, vorher, kontofrageText(buchung))) {
    return { data: auszug };
  }
  await dienst
    .rufe(ENDPUNKTE.portalKontobuchungZuruecknehmen, { params: { buchungId } })
    .catch((fehler: unknown) =>
      log.warn(
        { komponente: 'taxone-rueckfrage', buchungId, ...fibuLogFelder(fehler) },
        'Rückfrage: Frage zur Kontobuchung in fibu nicht zurückgenommen',
      ),
    );
  return taxoneFehlschlag(RUECKFRAGE_TEXTE.nichtGespeichert, 'INTERNAL_ERROR');
}

/**
 * Löst eine Kontobuchung. War sie an die Kanzlei gegeben, nimmt fibu die Frage mit
 * zurück, ohne sie zu nennen; was danach in der Fragenliste fehlt, bekommt den Vermerk.
 * Gelöst ist die Buchung auch, wenn der Vermerk scheitert.
 */
export async function kontobuchungLoesen(
  dienst: FibuDienst,
  { ctx, actor }: Mandantin,
  buchungId: string,
) {
  const vorher = await fragenstandLesen(dienst);
  const { daten } = await dienst.rufe(ENDPUNKTE.portalKontobuchungZuruecknehmen, {
    params: { buchungId },
  });
  const offen = [...vorher].filter(([, frage]) => frage.offen).map(([id]) => id);
  if (offen.length > 0) {
    try {
      const nachher = await fragenstandLesen(dienst);
      for (const id of offen.filter((frageId) => !nachher.has(frageId))) {
        await ruecknahmeVermerken(ctx, actor, id);
      }
    } catch (fehler) {
      log.warn(
        { komponente: 'taxone-rueckfrage', buchungId, ...fibuLogFelder(fehler) },
        'Rückfrage: Rücknahme beim Lösen einer Kontobuchung nicht vermerkt',
      );
    }
  }
  return alsAntwort('portalKontobuchungZuruecknehmen', daten);
}
