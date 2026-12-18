'use client';

// =============================================================================
// Prüferzugang erteilen und widerrufen (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, _components/auditor-access.tsx).
// Nur für Personen mit dem Recht „Verwalten“; beide Aktionen verlangen die
// erneute Anmeldung (FIBU_AUDITOR_GRANT). Ein neues Prüferkonto bekommt ein
// erstes Passwort, das genau einmal hier erscheint und auf getrenntem Weg an
// den Prüfer geht; den zweiten Faktor richtet der Prüfer bei der ersten
// Anmeldung selbst ein. Vorbelegung: „Gültig ab“ ist der Berliner Tag der
// Seite (`berlinerKalendertag()` auf dem Server), nicht der UTC-Tag; er ist
// zugleich die untere Grenze beider Gültigkeitsfelder. Die Liste der
// Freigaben steht in `pruefung/freigaben.tsx` (Serverkomponente).
//
// E18 (K-R17): Ein neues Prüferkonto legt die Aktion nur an, wenn die Person
// das Recht FIBU_AUDITOR_MANAGE hat (`kontenAnlegen`, Leitung implizit). Ohne
// das Recht sagt das Formular, dass nur vorhandene Prüferkonten gehen; die
// Aktion weist ein neues Konto ohnehin ab.
// =============================================================================

import Link from 'next/link';
import { useId, useState, type FormEvent } from 'react';
import { ABGABE_ART, text } from '@taxtronik/fibu-contract/anzeige';
import {
  prueferfreigabeErteilenAction,
  prueferfreigabeWiderrufenAction,
} from '../_aktionen/prueferzugang';
import { ActionFeedback } from './feedback';
import { useFibuAction } from './use-fibu-action';

export interface AuditorScopeOptions {
  readonly businessUnits: readonly { readonly id: string; readonly name: string }[];
  readonly fiscalYears: readonly { readonly id: string; readonly label: string }[];
}

function toggle(list: readonly string[], value: string, on: boolean): string[] {
  return on ? [...new Set([...list, value])] : list.filter((entry) => entry !== value);
}

export function AuditorGrantForm({
  clientId,
  today,
  options,
  taxScopeOptions,
  kontenAnlegen,
}: {
  clientId: string;
  /** Berliner Kalendertag der Seite (JJJJ-MM-TT). */
  today: string;
  options: AuditorScopeOptions;
  /** Steuerbereiche einer Freigabe (PRUEFER_STEUERBEREICHE des Vertrags). */
  taxScopeOptions: readonly string[];
  /** Darf die Person neue Prüferkonten anlegen (FIBU_AUDITOR_MANAGE, E18)? */
  kontenAnlegen: boolean;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [auditorEmail, setAuditorEmail] = useState('');
  const [auditorName, setAuditorName] = useState('');
  const [scopeKind, setScopeKind] = useState<'PERIOD' | 'FISCAL_YEARS'>('PERIOD');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [businessUnitIds, setBusinessUnitIds] = useState<string[]>([]);
  const [fiscalYearIds, setFiscalYearIds] = useState<string[]>([]);
  const [taxScopes, setTaxScopes] = useState<string[]>([]);
  const [includeInternalAuditCases, setIncludeInternalAuditCases] = useState(false);
  const [validFrom, setValidFrom] = useState(today);
  const [validUntil, setValidUntil] = useState('');
  const [reason, setReason] = useState('');
  const [initialPassword, setInitialPassword] = useState<{
    email: string;
    password: string;
  } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInitialPassword(null);
    const email = auditorEmail.trim();
    await run(
      () =>
        prueferfreigabeErteilenAction(clientId, {
          auditorEmail,
          auditorName,
          scopeKind,
          ...(scopeKind === 'PERIOD' ? { periodFrom, periodTo, businessUnitIds } : {}),
          ...(scopeKind === 'FISCAL_YEARS' ? { fiscalYearIds } : {}),
          taxScopes,
          includeInternalAuditCases,
          validFrom,
          validUntil,
          reason,
        }),
      {
        stepUp: 'FIBU_AUDITOR_GRANT',
        success: (result) =>
          'initialPassword' in result && result.initialPassword
            ? 'Prüferzugang erteilt und Prüferkonto angelegt.'
            : 'Prüferzugang erteilt für das vorhandene Prüferkonto.',
        onSuccess: (result) => {
          if ('initialPassword' in result && typeof result.initialPassword === 'string') {
            setInitialPassword({ email, password: result.initialPassword });
          }
          setReason('');
        },
      },
    );
  }

  return (
    <form className="card space-y-4 p-4" onSubmit={(event) => void submit(event)}>
      <h3 className="text-base font-semibold text-primary">Prüferzugang erteilen</h3>
      <p className="text-sm text-secondary">
        Unmittelbarer Datenzugriff (Z1), nur lesend: festgeschriebene Buchungen, Konten, Belege und
        vorhandene Exporte im gewählten Umfang. Jeder Lesezugriff wird protokolliert. Der Prüfer
        meldet sich mit eigenem Konto, Passwort und Einmalcode an.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label" htmlFor={`${id}-email`}>
          E-Mail-Adresse des Prüfers
          <input
            id={`${id}-email`}
            type="email"
            className="input mt-1"
            required
            maxLength={254}
            autoComplete="off"
            value={auditorEmail}
            onChange={(event) => setAuditorEmail(event.target.value)}
          />
        </label>
        <label className="label" htmlFor={`${id}-name`}>
          Name des Prüfers
          <input
            id={`${id}-name`}
            className="input mt-1"
            required
            minLength={2}
            maxLength={160}
            value={auditorName}
            onChange={(event) => setAuditorName(event.target.value)}
          />
        </label>
      </div>
      {kontenAnlegen ? (
        <p className="text-xs text-muted">
          Gibt es zu dieser Adresse noch kein Prüferkonto, wird es angelegt.{' '}
          <Link href="/staff/prueferkonten" className="text-brand-700 underline underline-offset-2">
            Prüferkonten verwalten
          </Link>
        </p>
      ) : (
        <p className="text-xs text-amber-800" data-testid="pruefer-nur-vorhandene-konten">
          Nur für ein vorhandenes, aktives Prüferkonto. Neue Prüferkonten legt an, wer das Recht
          „Prüferkonten“ hat (die Leitung oder von ihr bestimmte Personen).
        </p>
      )}

      <fieldset className="space-y-2">
        <legend className="label">Zeitlicher Umfang</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-scope`}
              checked={scopeKind === 'PERIOD'}
              onChange={() => setScopeKind('PERIOD')}
            />
            Zeitraum
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-scope`}
              checked={scopeKind === 'FISCAL_YEARS'}
              onChange={() => setScopeKind('FISCAL_YEARS')}
            />
            Wirtschaftsjahre
          </label>
        </div>
        {scopeKind === 'PERIOD' ? (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-3">
              <label className="label" htmlFor={`${id}-period-from`}>
                Prüfungszeitraum von
                <input
                  id={`${id}-period-from`}
                  type="date"
                  className="input mt-1"
                  required
                  value={periodFrom}
                  onChange={(event) => setPeriodFrom(event.target.value)}
                />
              </label>
              <label className="label" htmlFor={`${id}-period-to`}>
                bis
                <input
                  id={`${id}-period-to`}
                  type="date"
                  className="input mt-1"
                  required
                  min={periodFrom || undefined}
                  value={periodTo}
                  onChange={(event) => setPeriodTo(event.target.value)}
                />
              </label>
            </div>
            {options.businessUnits.length > 1 ? (
              <fieldset>
                <legend className="text-sm text-secondary">
                  Betriebe (ohne Auswahl: alle Betriebe)
                </legend>
                <div className="flex flex-wrap gap-4 text-sm">
                  {options.businessUnits.map((unit) => (
                    <label key={unit.id} className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={businessUnitIds.includes(unit.id)}
                        onChange={(event) =>
                          setBusinessUnitIds(toggle(businessUnitIds, unit.id, event.target.checked))
                        }
                      />
                      {unit.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-1 text-sm">
            {options.fiscalYears.length === 0 ? (
              <p className="text-muted">Noch keine Wirtschaftsjahre angelegt.</p>
            ) : (
              options.fiscalYears.map((year) => (
                <label key={year.id} className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={fiscalYearIds.includes(year.id)}
                    onChange={(event) =>
                      setFiscalYearIds(toggle(fiscalYearIds, year.id, event.target.checked))
                    }
                  />
                  {year.label}
                </label>
              ))
            )}
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="label">Prüfungsumfang</legend>
        <div className="grid gap-1 text-sm sm:grid-cols-2">
          {taxScopeOptions.map((scope) => (
            <label key={scope} className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={taxScopes.includes(scope)}
                onChange={(event) => setTaxScopes(toggle(taxScopes, scope, event.target.checked))}
              />
              {text(ABGABE_ART, scope)}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted">
          Ohne Einnahmenüberschussrechnung sieht der Prüfer nur Buchungen, deren Steuerfakten ganz
          im gewählten Umfang liegen, und keine Exporte.
        </p>
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeInternalAuditCases}
            onChange={(event) => setIncludeInternalAuditCases(event.target.checked)}
          />
          Prüfdossier der simulierten Betriebsprüfung einbeziehen
        </label>
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <label className="label" htmlFor={`${id}-valid-from`}>
          Gültig ab
          <input
            id={`${id}-valid-from`}
            type="date"
            className="input mt-1"
            required
            min={today}
            value={validFrom}
            onChange={(event) => setValidFrom(event.target.value)}
          />
        </label>
        <label className="label" htmlFor={`${id}-valid-until`}>
          Gültig bis einschließlich
          <input
            id={`${id}-valid-until`}
            type="date"
            className="input mt-1"
            required
            min={validFrom || today}
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </label>
      </div>
      <label className="label block" htmlFor={`${id}-reason`}>
        Grund und Prüfungsanordnung
        <textarea
          id={`${id}-reason`}
          className="input mt-1 w-full"
          required
          minLength={10}
          maxLength={2000}
          rows={2}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <button type="submit" className="btn-primary" disabled={busy || taxScopes.length === 0}>
        Prüferzugang erteilen
      </button>
      <ActionFeedback feedback={feedback} />
      {initialPassword ? (
        <div className="alert-warning space-y-1" role="status">
          <p className="font-semibold">Erstes Passwort für {initialPassword.email}</p>
          <p>
            <code className="select-all break-all font-mono">{initialPassword.password}</code>
          </p>
          <p className="text-sm">
            Nur jetzt sichtbar. Auf getrenntem Weg übergeben; den Einmalcode richtet der Prüfer bei
            der ersten Anmeldung ein.
          </p>
        </div>
      ) : null}
    </form>
  );
}

/** Widerruf einer Freigabe mit Begründung (erneute Anmeldung FIBU_AUDITOR_GRANT). */
export function AuditorRevokeForm({ clientId, grantId }: { clientId: string; grantId: string }) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [reason, setReason] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => prueferfreigabeWiderrufenAction(clientId, { grantId, widerruf: { reason } }), {
      stepUp: 'FIBU_AUDITOR_GRANT',
      success: 'Prüferzugang widerrufen; der Prüfer sieht ab sofort nichts mehr.',
    });
  }

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-reason`}>
        Grund des Widerrufs
        <input
          id={`${id}-reason`}
          className="input mt-1"
          required
          minLength={10}
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <button type="submit" className="btn-danger-outline" disabled={busy}>
        Widerrufen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
