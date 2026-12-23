'use client';

// =============================================================================
// Freischaltung von taxone im Portal und Bankkonten der Bankquelle (F6,
// ADR 0016). Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-BANK-001
//
// Die Mandantin liest Kontoauszüge in das Standardkonto ein; buchbar werden
// seine Kontobuchungen erst mit einem Geldkonto des Kontenrahmens. Freischalten
// und Bankkonten (./bankkonten.tsx) verlangen in fibu das Recht „Verwalten“;
// ohne es bleiben die Bedienelemente aus (maßgeblich bleibt fibu). Die
// Geldkonten sind die Werte des Vertrags (`BANK_GELDKONTEN`) mit ihren
// Bezeichnungen aus `@taxtronik/fibu-contract/anzeige`. Quellstand: 76ca3380,
// taxone/portal-settings.tsx.
// =============================================================================

import { useState, useTransition } from 'react';
import { callAction } from '@/lib/call-action';
import {
  Bankkonten,
  type BankkontenAktionen,
  type Bankkonto,
  type BetriebOption,
  type Ergebnis,
} from './bankkonten';

export function PortalSettings({
  portalEnabled,
  changedAt,
  accounts,
  betriebe,
  moneyAccountKeys,
  darfVerwalten,
  actions,
}: {
  portalEnabled: boolean;
  /** Letzte Freischaltung oder Sperre, schon als Berliner Zeitpunkt formatiert. */
  changedAt: string | null;
  accounts: Bankkonto[];
  /** Betriebe des Mandanten, auch inaktive (bestehende Zuordnungen). */
  betriebe: readonly BetriebOption[];
  moneyAccountKeys: readonly string[];
  darfVerwalten: boolean;
  actions: BankkontenAktionen & {
    setTaxonePortal(enabled: boolean): Promise<Ergebnis>;
  };
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const gesperrt = pending || !darfVerwalten;

  const run = (work: () => Promise<Ergebnis>) =>
    startTransition(async () => {
      const result = await callAction(work);
      setError(result.ok ? null : (result.error ?? 'Das hat nicht geklappt.'));
    });

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 md:px-8">
      {error ? (
        <p role="alert" className="alert-error-sm">
          {error}
        </p>
      ) : null}
      {!darfVerwalten ? (
        <p className="alert-info" role="status">
          Freischalten und Bankkonten pflegen darf, wer in der Finanzbuchführung das Recht
          „Verwalten“ hat.
        </p>
      ) : null}
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">taxone im Portal</h2>
        <p className="text-sm text-muted">
          {portalEnabled
            ? 'Die Kontaktpersonen des Mandanten schreiben unter „Mein Betrieb“ Rechnungen, werfen Belege und Kontoauszüge ein und stellen Fragen. Buchen und festschreiben können sie nicht.'
            : 'Noch nicht freigeschaltet. Mit der Freischaltung entstehen die Einstellungen der Mandantin, vorbelegt mit dem Namen aus der Mandantenakte.'}
        </p>
        {changedAt ? <p className="text-xs text-muted">Zuletzt geändert: {changedAt}</p> : null}
        <button
          type="button"
          className={portalEnabled ? 'btn-secondary' : 'btn-primary'}
          disabled={gesperrt}
          onClick={() => run(() => actions.setTaxonePortal(!portalEnabled))}
        >
          {portalEnabled ? 'Freischaltung aufheben' : 'Für den Mandanten freischalten'}
        </button>
      </section>

      <Bankkonten
        accounts={accounts}
        betriebe={betriebe}
        moneyAccountKeys={moneyAccountKeys}
        darfVerwalten={darfVerwalten}
        actions={actions}
      />
    </div>
  );
}
