// =============================================================================
// Daten der Steuern-Seite: Voranmeldungen und Steuerübersicht eines Jahres
// Fachkatalog: FIBU-USTVA-001 (im Dienst, ungeprüfter Entwurf)
//
// Ohne `?year=` öffnet die Seite das Jahr des letzten abgelaufenen
// Voranmeldungszeitraums (FP-A9-13): Im Januar ist die Voranmeldung für Dezember
// zu erstellen, bei Quartalszahlern bis Ende März die für das vierte Quartal. Ob
// ein Zeitraum abgelaufen ist, sagt fibu (`ended`); das Vorjahr liest die Seite nur,
// wenn das laufende Jahr noch keinen nennt.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import { fibuLesenOptional, type FibuMandantSeite } from '@/server/fibu/seite';
import { gewaehltesJahr, hatAbgelaufenenZeitraum, steuerjahr } from './vorgaben';

/** Ab April ist im laufenden Jahr jeder Turnus einmal abgelaufen. */
const LETZTER_MONAT_MIT_VORJAHR = 3;

async function jahrLesen(seite: FibuMandantSeite, jahr: number) {
  const query = { jahr: String(jahr) };
  const [vat, tax] = await Promise.all([
    fibuLesenOptional(seite, ENDPUNKTE.voranmeldungenLesen, { query }),
    fibuLesenOptional(seite, ENDPUNKTE.steuerUebersichtLesen, { query }),
  ]);
  return { jahr, vat, tax };
}

type Jahresdaten = Awaited<ReturnType<typeof jahrLesen>>;

const abgelaufenIn = ({ vat }: Jahresdaten) =>
  vat.ok && vat.daten !== null && hatAbgelaufenenZeitraum(vat.daten.rows);

/** Daten des gewünschten Jahres; `laufendesJahr`, wenn die Vorgabe ins Vorjahr führt. */
export async function steuerdatenLesen(
  seite: FibuMandantSeite,
  wunsch: string | readonly string[] | undefined,
  jetzt: Date,
): Promise<Jahresdaten & { laufendesJahr: number | null }> {
  const daten = await jahrLesen(seite, steuerjahr(wunsch, jetzt));
  const monat = Number(berlinerKalendertag(jetzt).slice(5, 7));
  const vorjahrMoeglich =
    gewaehltesJahr(wunsch) === null &&
    monat <= LETZTER_MONAT_MIT_VORJAHR &&
    daten.vat.ok &&
    daten.vat.daten !== null &&
    !abgelaufenIn(daten);
  if (vorjahrMoeglich) {
    const vorjahr = await jahrLesen(seite, daten.jahr - 1);
    if (abgelaufenIn(vorjahr)) return { ...vorjahr, laufendesJahr: daten.jahr };
  }
  return { ...daten, laufendesJahr: null };
}
