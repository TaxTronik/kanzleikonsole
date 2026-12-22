'use client';

// =============================================================================
// Bedienelemente der Prüferkonten-Verwaltung (E18, K-R17)
//
// Sperren fragt nach (confirmDialog, kein Browserdialog); Entsperren nicht.
// „Zugang neu vergeben“ fragt nach und zeigt das neue erste Passwort genau
// einmal; es geht auf getrenntem Weg an den Prüfer, den zweiten Faktor richtet
// er bei der nächsten Anmeldung neu ein.
// =============================================================================

import { useState, useTransition } from 'react';
import { confirmDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import { prueferkontoAktivSetzenAction, prueferkontoZugangNeuAction } from './actions';

export function PrueferkontoAktionen({
  userId,
  name,
  email,
  aktiv,
}: {
  userId: string;
  name: string;
  email: string;
  aktiv: boolean;
}) {
  const [pending, start] = useTransition();
  const [fehler, setFehler] = useState<string | null>(null);
  const [passwort, setPasswort] = useState<string | null>(null);

  async function aktivUmschalten() {
    if (
      aktiv &&
      !(await confirmDialog(
        `Prüferkonto „${name}“ sperren? Der Prüfer wird sofort abgemeldet und sieht nichts mehr.`,
        { title: 'Prüferkonto sperren', confirmLabel: 'Sperren', danger: true },
      ))
    ) {
      return;
    }
    start(async () => {
      setFehler(null);
      const ergebnis = await callAction(() =>
        prueferkontoAktivSetzenAction({ userId, active: !aktiv }),
      );
      if (!ergebnis.ok) setFehler(ergebnis.error);
    });
  }

  async function zugangNeu() {
    if (
      !(await confirmDialog(
        `Zugang für „${name}“ neu vergeben? Das bisherige Passwort und der zweite Faktor gelten danach nicht mehr.`,
        { title: 'Zugang neu vergeben', confirmLabel: 'Neu vergeben', danger: true },
      ))
    ) {
      return;
    }
    start(async () => {
      setFehler(null);
      setPasswort(null);
      const ergebnis = await callAction(() => prueferkontoZugangNeuAction({ userId }));
      if (ergebnis.ok) setPasswort(ergebnis.initialPassword);
      else setFehler(ergebnis.error);
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          disabled={pending}
          onClick={() => void aktivUmschalten()}
          className={
            aktiv
              ? 'min-h-6 text-xs text-red-700 hover:underline'
              : 'min-h-6 text-xs text-emerald-700 hover:underline'
          }
        >
          {aktiv ? 'Sperren' : 'Entsperren'}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => void zugangNeu()}
          className="min-h-6 text-xs text-brand-700 hover:underline"
        >
          Zugang neu vergeben
        </button>
      </div>
      {fehler ? (
        <p role="alert" className="text-xs text-red-700">
          {fehler}
        </p>
      ) : null}
      {passwort ? (
        <div className="alert-warning space-y-1" role="status">
          <p className="font-semibold">Neues erstes Passwort für {email}</p>
          <p>
            <code className="select-all break-all font-mono">{passwort}</code>
          </p>
          <p className="text-sm">
            Nur jetzt sichtbar. Auf getrenntem Weg übergeben; den Einmalcode richtet der Prüfer bei
            der nächsten Anmeldung neu ein.
          </p>
        </div>
      ) : null}
    </div>
  );
}
