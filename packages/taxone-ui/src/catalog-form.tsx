'use client';

import { ArrowLeft, BadgeCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CatalogInput } from '@taxone/core';
import {
  RATE_DECIMALS_MESSAGE,
  UNITS,
  dayInGermany,
  describeVat,
  fmtDate,
  fmtEUR,
  parseEuro,
  rateHasTwoDecimals,
  type BusinessUnit,
  type CatalogItem,
  type UnitCode,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote, Field, Segmented } from './bits';
import { useTaxone } from './config';

type VatChoice = 'undecided' | '19' | '7' | 'other' | 'exempt';

function choiceOf(item?: CatalogItem | null): VatChoice {
  if (!item?.vat) return 'undecided';
  if (item.vat.kind === 'exempt') return 'exempt';
  return item.vat.ratePercent === 19 ? '19' : item.vat.ratePercent === 7 ? '7' : 'other';
}

/**
 * Pflege einer Katalogleistung durch die betreuende Stelle. Hier fällt die
 * steuerliche Entscheidung; jede Änderung setzt die Freigabe zurück, die
 * Freigabe selbst ist ein eigener, namentlich gezeichneter Schritt.
 */
export function CatalogForm({
  item,
  businessUnits,
  actions: hostActions,
  approverName,
}: {
  item?: CatalogItem | null;
  businessUnits: BusinessUnit[];
  actions: Pick<TaxoneActions, 'saveCatalogItem' | 'approveCatalogItem'>;
  /** Name der angemeldeten Person; ohne ihn fragt das Formular danach. */
  approverName?: string;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths } = useTaxone();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [unitId, setUnitId] = useState(item?.businessUnitId ?? businessUnits[0]?.id ?? '');
  const [unit, setUnit] = useState<UnitCode>(item?.unit ?? 'HUR');
  const [price, setPrice] = useState(
    item ? (item.price.cents / 100).toFixed(2).replace('.', ',') : '',
  );
  const [priceMode, setPriceMode] = useState(item?.price.mode ?? 'gross');
  const [vat, setVat] = useState<VatChoice>(choiceOf(item));
  const [otherRate, setOtherRate] = useState(
    item?.vat?.kind === 'taxable' ? String(item.vat.ratePercent).replace('.', ',') : '',
  );
  const [reason, setReason] = useState(item?.vat?.kind === 'exempt' ? item.vat.reason : '');
  const [ustg4No, setUstg4No] = useState(
    item?.vat?.kind === 'exempt' && item.vat.ustg4No ? String(item.vat.ustg4No) : '',
  );
  const [revenueAccount, setRevenueAccount] = useState(item?.revenueAccount ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [approver, setApprover] = useState(approverName ?? '');
  // Ungespeicherte Änderungen im Formular. Die Freigabe gilt dem gespeicherten Stand;
  // solange etwas nicht gespeichert ist, wartet sie. Nach dem Speichern baut sich das
  // Formular nicht neu auf (gleicher Schlüssel), deshalb wird hier zurückgesetzt.
  const [dirty, setDirty] = useState(false);
  const touch = () => setDirty(true);

  function buildInput(): CatalogInput | string {
    const cents = parseEuro(price);
    if (cents === null || cents < 0) return 'Bitte einen Preis eingeben, zum Beispiel 60,00.';
    let vatValue: CatalogInput['vat'] = null;
    if (vat === '19' || vat === '7') vatValue = { kind: 'taxable', ratePercent: Number(vat) };
    if (vat === 'other') {
      // Ein leeres Feld ist kein Satz von 0 % (Number('') wäre 0). Die Meldungen
      // sind dieselben wie beim Speichern im Kern (TX1-KAT-001).
      const text = otherRate.trim().replace(',', '.');
      const rate = text ? Number(text) : Number.NaN;
      if (!Number.isFinite(rate) || rate <= 0) return 'Bitte einen Steuersatz über 0 % eingeben.';
      if (rate > 100) return 'Bitte den Steuersatz prüfen: höchstens 100 %.';
      if (!rateHasTwoDecimals(rate)) return RATE_DECIMALS_MESSAGE;
      vatValue = { kind: 'taxable', ratePercent: rate };
    }
    if (vat === 'exempt') {
      const no = ustg4No.trim() ? Number(ustg4No) : undefined;
      if (no !== undefined && (!Number.isInteger(no) || no < 1 || no > 29)) {
        return 'Die Nummer in § 4 UStG liegt zwischen 1 und 29.';
      }
      vatValue = { kind: 'exempt', reason: reason.trim(), ...(no ? { ustg4No: no } : {}) };
    }
    return {
      ...(item ? { id: item.id } : {}),
      businessUnitId: unitId,
      name,
      description,
      unit,
      price: { cents, mode: priceMode },
      vat: vatValue,
      active,
      revenueAccount,
    };
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const input = buildInput();
    if (typeof input === 'string') return setError(input);
    setError(null);
    startTransition(async () => {
      const result = await actions.saveCatalogItem(input);
      if (!result.ok) return setError(result.error);
      setDirty(false);
      router.push(paths.catalogItem(result.data.id));
      router.refresh();
    });
  }

  function approve() {
    if (!item || dirty) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.approveCatalogItem(item.id, approver);
      if (!result.ok) return setError(result.error);
      router.push(paths.catalog);
      router.refresh();
    });
  }

  return (
    <div className="tx1-page tx1-page-narrow">
      <Link href={paths.catalog} className="back-link">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Alle Leistungen
      </Link>
      <h1 className="tx1-h1">{item ? item.name : 'Neue Leistung'}</h1>
      <p className="tx1-lead">Pflege durch die betreuende Stelle.</p>

      {/* Jede Eingabe in Feldern, Auswahl und Schalter meldet sich hier; Chips und Preisart eigens. */}
      <form onSubmit={save} onChange={touch} className="card mt-6 space-y-4 p-5 sm:p-6">
        <Field label="Bereich">
          <select
            className="input"
            value={unitId}
            onChange={(event) => setUnitId(event.target.value)}
          >
            {businessUnits.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bezeichnung auf dem Beleg">
          <input
            className="input"
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </Field>
        <Field label="Standardtext unter der Bezeichnung (freiwillig)">
          <input
            className="input"
            value={description}
            maxLength={1000}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Preis">
            <input
              className="input text-right tabular-nums"
              inputMode="decimal"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              placeholder="0,00"
            />
          </Field>
          <Field label="Einheit">
            <select
              className="input"
              value={unit}
              onChange={(event) => setUnit(event.target.value as UnitCode)}
            >
              {(Object.keys(UNITS) as UnitCode[]).map((code) => (
                <option key={code} value={code}>
                  {UNITS[code]}
                </option>
              ))}
            </select>
          </Field>
          {/* Kein Field: dessen <label> machte den ersten Knopf zum Ziel jedes Tipps auf die Beschriftung. */}
          <div>
            <span className="label">Der Preis ist</span>
            <Segmented
              label="Der Preis ist"
              value={priceMode}
              onChange={(next) => {
                setPriceMode(next);
                touch();
              }}
              options={[
                { value: 'gross', label: 'brutto' },
                { value: 'net', label: 'netto' },
              ]}
            />
          </div>
        </div>

        <div className="rounded-xl border border-default p-4">
          <p className="tx1-section-title">Umsatzsteuer</p>
          <p className="mt-0.5 text-xs text-muted">
            Diese Festlegung übernimmt jeder Beleg mit dieser Leistung.
          </p>
          <div className="tx1-chips mt-3" role="group" aria-label="Umsatzsteuer">
            {(
              [
                ['19', '19 %'],
                ['7', '7 %'],
                ['other', 'anderer Satz'],
                ['exempt', 'steuerfrei'],
                ['undecided', 'noch offen'],
              ] as Array<[VatChoice, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="tx1-chip"
                aria-pressed={vat === value}
                onClick={() => {
                  setVat(value);
                  touch();
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {vat === 'other' ? (
            <Field label="Steuersatz in Prozent" className="mt-3 max-w-40">
              <input
                className="input"
                inputMode="decimal"
                value={otherRate}
                onChange={(event) => setOtherRate(event.target.value)}
              />
            </Field>
          ) : null}
          {vat === 'exempt' ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <Field
                label="Hinweis auf dem Beleg"
                hint="Wortlaut des Hinweises auf die Steuerbefreiung, mit Rechtsgrundlage."
              >
                <input
                  className="input"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
              <Field label="Nr. in § 4 UStG" hint="Falls die Befreiung dort steht.">
                <input
                  className="input"
                  inputMode="numeric"
                  value={ustg4No}
                  onChange={(event) => setUstg4No(event.target.value)}
                />
              </Field>
            </div>
          ) : null}
          {vat === 'undecided' ? (
            <p className="alert-warning mt-3">
              Ohne Festlegung bleibt die Leistung gesperrt und erscheint nicht zur Auswahl.
            </p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Erlöskonto (freiwillig)" hint="Für die Übergabe an die Buchhaltung.">
            <input
              className="input"
              value={revenueAccount}
              onChange={(event) => setRevenueAccount(event.target.value)}
            />
          </Field>
          <label className="flex items-center gap-3 self-end pb-2 text-sm text-secondary">
            <input
              type="checkbox"
              className="switch"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
            Im Angebot
          </label>
        </div>

        <ErrorNote message={error} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link href={paths.catalog} className="btn-secondary tx1-btn-lg">
            Abbrechen
          </Link>
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
            {pending ? 'Speichert …' : 'Speichern'}
          </button>
        </div>
        {item ? (
          <p className="text-xs text-muted">
            Speichern setzt die fachliche Freigabe zurück. Sie wird unten neu erteilt.
          </p>
        ) : null}
      </form>

      {item ? (
        <div className="card mt-4 p-5 sm:p-6">
          <h2 className="tx1-section-title flex items-center gap-2">
            <BadgeCheck className="h-4 w-4 text-emerald-600" aria-hidden />
            Fachliche Freigabe
          </h2>
          {item.review.status === 'approved' ? (
            <p className="mt-2 text-sm text-secondary">
              Freigegeben von {item.review.by}
              {item.review.at ? ` am ${fmtDate(dayInGermany(item.review.at))}` : ''}.
            </p>
          ) : (
            <>
              <p className="mt-2 text-sm text-secondary">
                Gespeicherter Stand: {fmtEUR(item.price.cents)}{' '}
                {item.unit === 'LS' ? 'pauschal' : `je ${UNITS[item.unit]}`}{' '}
                {item.price.mode === 'gross' ? 'brutto' : 'netto'}, {describeVat(item.vat)}
                {item.vat?.kind === 'exempt' && item.vat.reason.trim()
                  ? ` („${item.vat.reason.trim()}“)`
                  : ''}
                . Mit der Freigabe bestätigen Sie die steuerliche Behandlung dieser Leistung.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                {approverName ? (
                  <p className="flex-1 text-sm text-secondary">
                    Die Freigabe wird auf <strong className="text-primary">{approverName}</strong>{' '}
                    eingetragen.
                  </p>
                ) : (
                  <Field label="Ihr Name" className="flex-1">
                    <input
                      className="input"
                      value={approver}
                      maxLength={120}
                      onChange={(event) => setApprover(event.target.value)}
                      autoComplete="name"
                    />
                  </Field>
                )}
                <button
                  type="button"
                  className="btn-secondary tx1-btn-lg"
                  disabled={pending || dirty || !approver.trim()}
                  aria-describedby={dirty ? 'tx1-approve-unsaved' : undefined}
                  onClick={approve}
                >
                  Freigeben
                </button>
              </div>
              {dirty ? (
                <p id="tx1-approve-unsaved" className="alert-warning mt-3" role="status">
                  Bitte erst speichern. Die Freigabe gilt dem gespeicherten Stand, nicht den
                  Eingaben oben.
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
