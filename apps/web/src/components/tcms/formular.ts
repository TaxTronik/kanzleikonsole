'use client';

// =============================================================================
// Formulare der Tax-CMS-Aktionen (Integration TCMS Stufe 3): deutschsprachige
// Fassung der gemeinsamen Formularhülle (components/action-form.tsx) mit der
// Rückfrage aus Bereich D. Verhalten der Hülle siehe dort; hier nur die Zuordnung:
//   - `zuruecksetzen` (Standard: ja) leert das Formular nach Erfolg. Formulare,
//     die nach Erfolg schließen oder weiterleiten, schalten es ab; ihre
//     gespeicherten Werte bleiben dann stehen. Mit `warnung` ist ein Teil noch
//     offen und dasselbe Formular wird erneut gesendet: Gewählte Dateien bleiben
//     dann ebenfalls im Feld;
//   - `bestaetigung` fragt vorher über den Gefahrendialog der kanzleikonsole
//     nach, auch abhängig vom auslösenden Knopf;
//   - `nachLesen(form)` läuft unmittelbar vor dem Senden (z. B. ein Codefeld
//     leeren, damit der Wert nicht im Formular stehen bleibt).
// =============================================================================

import type { ReactNode } from 'react';
import { useActionForm } from '@/components/action-form';
import { confirmDialog } from '@/components/ui/modal';
import type { TcmsAktionsErgebnis, TcmsFormAktion } from './ergebnis';

export type { TcmsAktionsErgebnis, TcmsFormAktion } from './ergebnis';

/** Rückfrage vor dem Absenden (Gefahrendialog bei `gefahr`). */
export interface TcmsBestaetigung {
  text: ReactNode;
  titel?: string;
  bestaetigen?: string;
  /** Destruktiver Schritt: Gefahrendialog. */
  gefahr?: boolean;
}

export interface TcmsFormularOptionen {
  /** Nach Erfolg zurücksetzen (Standard: ja). Bei Fehlern bleiben Eingaben immer stehen. */
  zuruecksetzen?: boolean;
  /** Rückfrage vor dem Absenden; als Funktion abhängig vom auslösenden Knopf (null: keine). */
  bestaetigung?: TcmsBestaetigung | ((submitter: Element | null) => TcmsBestaetigung | null);
  /** Läuft nach dem Lesen der Formulardaten, vor dem Absenden. */
  nachLesen?: (form: HTMLFormElement) => void;
}

function mitWarnung(ergebnis: TcmsAktionsErgebnis): boolean {
  return Boolean(ergebnis.warnung);
}

export function useTcmsFormular<E extends TcmsAktionsErgebnis = TcmsAktionsErgebnis>(
  aktion: TcmsFormAktion<E>,
  { zuruecksetzen = true, bestaetigung, nachLesen }: TcmsFormularOptionen = {},
) {
  const { state, pending, formProps } = useActionForm<E>(aktion, {
    afterSuccess: zuruecksetzen ? 'reset' : 'keep',
    keepFiles: mitWarnung,
    onSend: nachLesen,
    beforeSubmit: (_form, submitter) => {
      const b = typeof bestaetigung === 'function' ? bestaetigung(submitter) : bestaetigung;
      if (!b) return true;
      return confirmDialog(b.text, {
        ...(b.titel ? { title: b.titel } : {}),
        ...(b.bestaetigen ? { confirmLabel: b.bestaetigen } : {}),
        danger: b.gefahr ?? false,
      });
    },
  });
  return {
    ergebnis: state,
    laeuft: pending,
    onSubmit: formProps.onSubmit,
    /** Props für `<form>`: action (ohne JavaScript), onSubmit, aria-busy. */
    formular: formProps,
  };
}
