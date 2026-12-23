'use client';

// =============================================================================
// Begründete Berichtigung geprüfter oder abgegebener EÜR (C4)
// Fachkatalog: im Dienst FIBU-PERIOD-LOCK-001, FIBU-POST-STEPUP-001
// (ungeprüfte Entwürfe)
//
// Ob eine Änderung ein solches Jahr berührt, weiß erst fibu: Der erste Versuch geht
// ohne Begründung, die Ablehnung (409 BERICHTIGUNG_NOETIG) öffnet das Feld. Mit der
// Begründung verlangt der nächste Versuch die erneute Anmeldung. Bestätigen darf das
// nur die Leitung; andere sehen den Hinweis, aber kein Feld.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { Feld, type FieldErrors } from '../_components/feld';

/** Zusatz zum Body: die Begründung, wenn eine nötig und angegeben ist. */
export interface Berichtigungsangabe {
  readonly correctionReason?: string;
}

export function useBerichtigung(leitung: boolean) {
  const [noetig, setNoetig] = useState(false);
  const [grund, setGrund] = useState('');
  const text = noetig ? grund.trim() : '';
  const body: Berichtigungsangabe = text ? { correctionReason: text } : {};
  return {
    noetig,
    grund,
    setGrund,
    body,
    /** Zusatz zu den Optionen von `run`. */
    anmeldung: text ? { stepUp: 'FIBU_PERIOD_CORRECTION' as const } : {},
    /** Nach einer Ablehnung: Das Feld erscheint, wenn die Person begründen darf. */
    pruefen: (result: FibuFehlschlag) => {
      if (leitung && result.konflikt === 'BERICHTIGUNG_NOETIG') setNoetig(true);
    },
    /** Nach dem Speichern: Die Begründung galt nur dieser Änderung. */
    erledigt: () => {
      setNoetig(false);
      setGrund('');
    },
  };
}

export type Berichtigung = ReturnType<typeof useBerichtigung>;

export function BerichtigungFeld({
  prefix,
  berichtigung,
  fehler,
}: {
  prefix: string;
  berichtigung: Berichtigung;
  fehler: FieldErrors;
}) {
  const { noetig, grund, setGrund } = berichtigung;
  const feld = useRef<HTMLTextAreaElement>(null);
  // Das Feld entsteht erst durch die Ablehnung; ohne Fokus ginge es leicht unter.
  useEffect(() => {
    if (noetig) feld.current?.focus();
  }, [noetig]);
  if (!noetig) return null;
  return (
    <Feld
      prefix={prefix}
      name="correctionReason"
      label="Begründung der Berichtigung"
      hinweis="Mindestens 20 Zeichen; sie wird protokolliert. Leer lassen nur, wenn Ihre geänderten Angaben das geprüfte Jahr nicht mehr betreffen."
      fehler={fehler}
      className="rounded border border-default p-3"
    >
      {(bezug) => (
        <textarea
          {...bezug}
          ref={feld}
          className="input mt-1"
          minLength={20}
          maxLength={2000}
          rows={3}
          value={grund}
          onChange={(event) => setGrund(event.target.value)}
        />
      )}
    </Feld>
  );
}
