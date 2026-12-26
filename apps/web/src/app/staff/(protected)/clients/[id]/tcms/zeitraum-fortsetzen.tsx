'use client';

// Wirksamkeitszeitraum fortsetzen: Mit seinem Ende hört die Planung auf. Der
// Dialog sendet das gesehene Ende (`bisher`) mit; ein inzwischen geändertes Ende
// weist das Tax-CMS ab. Neuplanung und Fristen übernimmt der Dienst.

import { useId } from 'react';
import { CalendarPlus } from 'lucide-react';
import { FieldError, fieldErrorProps, useFieldErrors } from '@/components/form-errors';
import { TcmsAktionsDialog } from '@/components/tcms/programm/dialog';
import { wirksamkeitszeitraumFortsetzenAction } from './actions';

function EndeFeld({ id, min, max }: { id: string; min: string; max: string }) {
  const fehler = useFieldErrors();
  return (
    <div>
      <label className="label" htmlFor={id}>
        Neues Ende
      </label>
      <input
        id={id}
        name="wirksamBis"
        type="date"
        className="input w-auto"
        min={min}
        max={max}
        required
        {...fieldErrorProps('wirksamBis', fehler, { prefix: id })}
      />
      <FieldError name="wirksamBis" errors={fehler?.['wirksamBis']} prefix={id} />
    </div>
  );
}

export function ZeitraumFortsetzen({
  mandantId,
  bisher,
  bisherText,
  min,
  max,
}: {
  mandantId: string;
  /** Gesehenes Ende (`YYYY-MM-DD`). */
  bisher: string;
  bisherText: string;
  min: string;
  max: string;
}) {
  const id = useId();
  return (
    <TcmsAktionsDialog
      ausloeser={
        <>
          <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" /> Zeitraum fortsetzen …
        </>
      }
      ausloeserKlasse="btn-secondary text-xs py-1"
      titel="Wirksamkeitszeitraum fortsetzen"
      beschreibung={
        <p>
          Bisheriges Ende: {bisherText}. Der Beginn bleibt. Das Tax-CMS plant die aktiven Kontrollen
          mit ihrer geltenden Frequenz bis zum neuen Ende weiter; schon verstrichene Perioden
          entstehen mit, ihre Frist beginnt heute. Möglich sind höchstens drei Jahre je Fortsetzung.
        </p>
      }
      bestaetigen="Fortsetzen"
      aktion={wirksamkeitszeitraumFortsetzenAction.bind(null, mandantId)}
      versteckt={{ bisher }}
      erfolg="Wirksamkeitszeitraum fortgesetzt."
      fieldIds={{ wirksamBis: id }}
    >
      <EndeFeld id={id} min={min} max={max} />
    </TcmsAktionsDialog>
  );
}
