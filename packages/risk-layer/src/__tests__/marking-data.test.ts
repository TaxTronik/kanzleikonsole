// Fachkatalog: RISK-AI-SUGGESTION-001
import { describe, expect, it } from 'vitest';
import type { RiskMarkingInput } from '../mapping';
import { markingCreateFields, markingKey } from '../marking-data';

const marking: RiskMarkingInput = {
  start: 79,
  end: 107,
  matchedText: 'verdeckte Gewinnausschüttung',
  herkunft: 'LLM',
  begriffId: 'kst_vga',
  begriff: 'Verdeckte Gewinnausschüttung',
  normAnker: ['§ 8 Abs. 3 Satz 2 KStG'],
  normRefs: [],
  normketten: null,
  governanceTyp: 'IN',
  schadensintensitaet: 'HOCH',
  wahrscheinlichkeit: 'MOEGLICH',
  kaskadenreichweite: 2,
  engineStatus: 'treffer',
  streitig: true,
};

describe('Abbildung einer Engine-Markierung auf Datenbankfelder', () => {
  it('übernimmt jedes Feld der Markierung; leere Normangaben bleiben ungesetzt', () => {
    expect(markingCreateFields(marking)).toStrictEqual({
      ...marking,
      normRefs: undefined,
      normketten: undefined,
    });
    const mitNormen = {
      ...marking,
      normRefs: [{ zitat: '§ 8 KStG' }] as RiskMarkingInput['normRefs'],
      normketten: [{ glieder: ['§ 8 KStG'] }] as RiskMarkingInput['normketten'],
    };
    expect(markingCreateFields(mitNormen)).toStrictEqual(mitNormen);
  });

  it('erkennt dieselbe Markierung an Stelle, Herkunft und Begriff', () => {
    expect(markingKey({ ...marking })).toBe(markingKey(marking));
    expect(markingKey({ ...marking, herkunft: 'WOERTLICH' })).not.toBe(markingKey(marking));
    expect(markingKey({ ...marking, begriff: 'Einlage' })).not.toBe(markingKey(marking));
  });
});
