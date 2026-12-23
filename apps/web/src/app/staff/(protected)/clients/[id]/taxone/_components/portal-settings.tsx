'use client';

// =============================================================================
// Freischaltung von taxone im Portal und Bankkonten der Bankquelle (F6,
// ADR 0016). Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-BANK-001
//
// Die Mandantin liest Kontoauszüge in das Standardkonto ein; buchbar werden
// seine Kontobuchungen erst mit einem Geldkonto des Kontenrahmens. Freischalten
// und Bankkonten verlangen in fibu das Recht „Verwalten“; ohne es bleiben die
// Bedienelemente aus (maßgeblich bleibt fibu). Die Geldkonten sind die Werte
// des Vertrags (`BANK_GELDKONTEN`) mit ihren Bezeichnungen aus
// `@taxtronik/fibu-contract/anzeige`. Quellstand: 76ca3380,
// taxone/portal-settings.tsx.
// =============================================================================

import { useState, useTransition } from 'react';
import { GELDKONTO, text } from '@taxtronik/fibu-contract/anzeige';
import { callAction } from '@/lib/call-action';
import { BANKKONTEN_ANKER } from '@/server/fibu/taxone/pfade';

type Ergebnis = { ok: boolean; error?: string };

export interface Bankkonto {
  id: string;
  label: string;
  iban: string | null;
  isDefault: boolean;
  moneyAccountKey: string | null;
}

export function PortalSettings({
  portalEnabled,
  changedAt,
  accounts,
  moneyAccountKeys,
  darfVerwalten,
  actions,
}: {
  portalEnabled: boolean;
  /** Letzte Freischaltung oder Sperre, schon als Berliner Zeitpunkt formatiert. */
  changedAt: string | null;
  accounts: Bankkonto[];
  moneyAccountKeys: readonly string[];
  darfVerwalten: boolean;
  actions: {
    setTaxonePortal(enabled: boolean): Promise<Ergebnis>;
    saveBankAccount(input: {
      label: string;
      iban?: string | null;
      isDefault?: boolean;
    }): Promise<Ergebnis>;
    assignMoneyAccount(bankAccountId: string, moneyAccountKey: string | null): Promise<Ergebnis>;
  };
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [iban, setIban] = useState('');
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

      <section id={BANKKONTEN_ANKER} className="card scroll-mt-20 space-y-4 p-5">
        <h2 className="text-lg font-semibold">Bankkonten</h2>
        {accounts.length === 0 ? (
          <p className="text-sm text-muted">
            Noch kein Bankkonto. Ohne Bankkonto lassen sich keine Kontoauszüge einlesen.
          </p>
        ) : (
          <ul className="space-y-3">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {account.label}
                    {account.isDefault ? ' (Standard)' : ''}
                  </span>
                  {account.iban ? (
                    <span className="block text-xs text-muted">{account.iban}</span>
                  ) : null}
                </span>
                <label className="text-sm">
                  <span className="sr-only">Geldkonto für {account.label}</span>
                  <select
                    className="input"
                    value={account.moneyAccountKey ?? ''}
                    disabled={gesperrt}
                    onChange={(event) =>
                      run(() => actions.assignMoneyAccount(account.id, event.target.value || null))
                    }
                  >
                    <option value="">Kein Geldkonto (nicht buchbar)</option>
                    {moneyAccountKeys.map((key) => (
                      <option key={key} value={key}>
                        {text(GELDKONTO, key)}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              const result = await actions.saveBankAccount({
                label,
                iban: iban || null,
                isDefault: accounts.length === 0,
              });
              if (result.ok) {
                setLabel('');
                setIban('');
              }
              return result;
            });
          }}
        >
          <label className="text-sm">
            Bezeichnung
            <input
              className="input mt-1 block"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              required
              minLength={2}
              disabled={gesperrt}
            />
          </label>
          <label className="text-sm">
            IBAN
            <input
              className="input mt-1 block"
              value={iban}
              onChange={(event) => setIban(event.target.value)}
              disabled={gesperrt}
            />
          </label>
          <button type="submit" className="btn-secondary" disabled={gesperrt}>
            Bankkonto anlegen
          </button>
        </form>
      </section>
    </div>
  );
}
