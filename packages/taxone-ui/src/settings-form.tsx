'use client';

import { Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SettingsInput } from '@taxone/core';
import {
  DAY_LIMITS,
  daysInputProblem,
  formatIban,
  isValidIban,
  parseDays,
  type Settings,
} from '@taxone/core/client';
import { useAction } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote, Field } from './bits';
import { useTaxone } from './config';

/** Derselbe Satz, mit dem der Kern eine falsche IBAN ablehnt. */
const IBAN_WRONG = 'Diese IBAN stimmt nicht. Bitte noch einmal vom Kontoauszug abschreiben.';

/** Was der Hinweis unter einem Tagesfeld sagt, solange die Eingabe passt. */
const dayRange = (field: keyof typeof DAY_LIMITS) =>
  `${DAY_LIMITS[field].min} bis ${DAY_LIMITS[field].max} Tage`;

/** Eigene Angaben, die auf jedem Beleg stehen. */
export function SettingsForm({
  settings,
  saveSettings: hostSaveSettings,
}: {
  settings: Settings;
  saveSettings: TaxoneActions['saveSettings'];
}) {
  const saveSettings = useAction(hostSaveSettings);
  const router = useRouter();
  const { advisorLabel } = useTaxone();
  // Gesperrte Kennungen zeigt das Formular, ändern kann sie nur die betreuende Stelle.
  const taxIdsLocked = settings.lockTaxIds;
  const lockedHint = `Legt ${advisorLabel} fest.`;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [seller, setSeller] = useState({ ...settings.seller });
  // Kennungen gehen nur mit, wenn die Nutzerin sie hier geändert hat. So
  // überschreibt ein länger offenes Formular nicht, was die Betreuung inzwischen
  // eingetragen hat (der Kern lässt fehlende Kennungen unverändert).
  const [taxIdsBase, setTaxIdsBase] = useState({
    taxNumber: settings.seller.taxNumber ?? '',
    vatId: settings.seller.vatId ?? '',
  });
  const [greetingName, setGreetingName] = useState(settings.greetingName);
  const [paymentTermDays, setPaymentTermDays] = useState(String(settings.paymentTermDays));
  const [offerValidDays, setOfferValidDays] = useState(String(settings.offerValidDays));
  // Solange sie die IBAN tippt, schweigt die Prüfung; danach sagt sie, ob die Prüfziffer stimmt.
  const [ibanTyping, setIbanTyping] = useState(false);
  const ibanWrong = !ibanTyping && !!seller.iban?.trim() && !isValidIban(seller.iban);
  const paymentProblem = paymentTermDays.trim()
    ? daysInputProblem('paymentTermDays', paymentTermDays)
    : null;
  const offerProblem = offerValidDays.trim()
    ? daysInputProblem('offerValidDays', offerValidDays)
    : null;

  const set = (key: keyof Settings['seller'], value: string) => {
    setSaved(false);
    setSeller((current) => ({ ...current, [key]: value }));
  };
  const text = (key: keyof Settings['seller']) => ({
    className: 'input',
    value: seller[key] ?? '',
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => set(key, event.target.value),
    autoComplete: 'off',
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    // Erst weg, dann wieder da: So sagt der Vorleser auch ein zweites Speichern an.
    setSaved(false);
    setIbanTyping(false);
    // Was sich nicht als ganze Zahl von Tagen lesen lässt, wird nicht still zu 0.
    const problem =
      daysInputProblem('paymentTermDays', paymentTermDays) ??
      daysInputProblem('offerValidDays', offerValidDays);
    if (problem) return setError(problem);
    const { taxNumber, vatId, ...rest } = seller;
    const ids = { taxNumber: taxNumber ?? '', vatId: vatId ?? '' };
    const input: SettingsInput = {
      seller: {
        ...rest,
        ...(!taxIdsLocked && ids.taxNumber !== taxIdsBase.taxNumber
          ? { taxNumber: ids.taxNumber }
          : {}),
        ...(!taxIdsLocked && ids.vatId !== taxIdsBase.vatId ? { vatId: ids.vatId } : {}),
      },
      greetingName,
      paymentTermDays: parseDays(paymentTermDays)!,
      offerValidDays: parseDays(offerValidDays)!,
    };
    startTransition(async () => {
      const result = await saveSettings(input);
      if (!result.ok) return setError(result.error);
      // Das Formular bleibt nach router.refresh montiert: zeigen, was gespeichert
      // ist, etwa „14“ statt „14 Tage“ und die IBAN in Vierergruppen wie im Kern.
      // Was sie inzwischen weitergetippt hat, bleibt stehen.
      setTaxIdsBase(ids);
      setPaymentTermDays((current) =>
        current === paymentTermDays ? String(input.paymentTermDays) : current,
      );
      setOfferValidDays((current) =>
        current === offerValidDays ? String(input.offerValidDays) : current,
      );
      setSeller((current) =>
        current.iban === seller.iban && current.iban?.trim()
          ? { ...current, iban: formatIban(current.iban) }
          : current,
      );
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Einstellungen</h1>
      <p className="tx1-lead">Diese Angaben stehen auf jeder Rechnung.</p>

      <form onSubmit={submit} className="mt-6 space-y-4">
        <section className="card space-y-4 p-5 sm:p-6">
          <h2 className="tx1-section-title">Wer Sie sind</h2>
          <Field label="Name des Betriebs" hint="So steht es oben auf dem Beleg.">
            <input {...text('name')} />
          </Field>
          <Field label="Ihr Name">
            <input {...text('ownerName')} />
          </Field>
          <Field label="Straße und Hausnummer">
            <input {...text('street')} />
          </Field>
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
            <Field label="PLZ">
              <input {...text('postalCode')} inputMode="numeric" />
            </Field>
            <Field label="Ort">
              <input {...text('city')} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Telefon">
              <input {...text('phone')} inputMode="tel" />
            </Field>
            <Field label="E-Mail">
              <input {...text('email')} type="email" />
            </Field>
          </div>
        </section>

        <section className="card space-y-4 p-5 sm:p-6">
          <h2 className="tx1-section-title">Steuer und Bank</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Steuernummer"
              hint={taxIdsLocked ? lockedHint : 'Steht auf Ihrem Steuerbescheid.'}
            >
              <input {...text('taxNumber')} disabled={taxIdsLocked} />
            </Field>
            <Field label="USt-IdNr. (falls vorhanden)" hint={taxIdsLocked ? lockedHint : undefined}>
              <input {...text('vatId')} placeholder="DE…" disabled={taxIdsLocked} />
            </Field>
          </div>
          <Field label="IBAN" hint={ibanWrong ? IBAN_WRONG : 'Hierhin überweisen Ihre Kunden.'}>
            <input
              {...text('iban')}
              onChange={(event) => {
                setIbanTyping(true);
                set('iban', event.target.value);
              }}
              onBlur={() => setIbanTyping(false)}
              aria-invalid={ibanWrong || undefined}
              spellCheck={false}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="BIC (freiwillig)">
              <input {...text('bic')} />
            </Field>
            <Field label="Bank (freiwillig)">
              <input {...text('bankName')} />
            </Field>
          </div>
        </section>

        <section className="card space-y-4 p-5 sm:p-6">
          <h2 className="tx1-section-title">Gewohnheiten</h2>
          <Field label="Wie sollen wir Sie begrüßen?">
            <input
              className="input"
              value={greetingName}
              placeholder="z. B. Frau Beispiel"
              onChange={(event) => {
                setSaved(false);
                setGreetingName(event.target.value);
              }}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Zahlungsziel in Tagen"
              hint={paymentProblem ?? `${dayRange('paymentTermDays')}, 0 heißt sofort fällig.`}
            >
              <input
                className="input"
                inputMode="numeric"
                aria-invalid={!!paymentProblem || undefined}
                value={paymentTermDays}
                onChange={(event) => {
                  setSaved(false);
                  setPaymentTermDays(event.target.value);
                }}
              />
            </Field>
            <Field
              label="Gültigkeit der Angebote in Tagen"
              hint={offerProblem ?? `${dayRange('offerValidDays')}.`}
            >
              <input
                className="input"
                inputMode="numeric"
                aria-invalid={!!offerProblem || undefined}
                value={offerValidDays}
                onChange={(event) => {
                  setSaved(false);
                  setOfferValidDays(event.target.value);
                }}
              />
            </Field>
          </div>
        </section>

        <ErrorNote message={error} />
        <div className="flex items-center justify-end gap-3">
          {/* Immer da, damit ein Vorleser das „Gespeichert" ansagt, sobald es erscheint. */}
          <span
            role="status"
            className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          >
            {saved ? (
              <>
                <Check className="h-4 w-4" aria-hidden />
                Gespeichert
              </>
            ) : null}
          </span>
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
            {pending ? 'Speichert …' : 'Speichern'}
          </button>
        </div>
      </form>
    </div>
  );
}
