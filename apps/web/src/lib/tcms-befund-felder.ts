/** Formularfelder der Feststellung beim Gegenzeichnen mit Befund (Dialog und Server-Action). */
export const BEFUND_FELD = {
  titel: 'fTitel',
  sachverhalt: 'fSachverhalt',
  klasse: 'fKlasse',
  schwere: 'fSchwere',
  auswirkung: 'fAuswirkung',
  risikoIds: 'fRisiko',
} as const;

/** Markierung des Dialogs: Mit der Kontrolle ist kein Risiko verknüpft, es gibt nichts zu wählen. */
export const BEFUND_OHNE_RISIKO = 'fOhneRisiko';
