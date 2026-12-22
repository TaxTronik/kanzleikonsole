'use client';

import { BadgeCheck, CircleDashed, Lock, Pencil, Plus, Tags } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  UNITS,
  catalogItemBlocker,
  describeVat,
  fmtEUR,
  parseEuro,
  type BusinessUnit,
  type CatalogItem,
  type Settings,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Dialog, Empty, ErrorNote, Field, UnitBadge } from './bits';
import { useTaxone } from './config';

const unitWords = (item: CatalogItem) =>
  item.unit === 'LS' ? 'pauschal' : `je ${UNITS[item.unit]}`;

/** Was der Preis bedeutet, in einem Satz: mit oder ohne Umsatzsteuer. */
function priceHint(item: CatalogItem): string {
  if (!item.vat || item.vat.kind !== 'taxable')
    return 'Auf diese Leistung kommt keine Umsatzsteuer.';
  return item.price.mode === 'gross'
    ? 'Brutto: der Betrag, den Ihr Kunde zahlt. Die Umsatzsteuer ist darin enthalten.'
    : 'Netto: Die Umsatzsteuer kommt auf der Rechnung dazu.';
}

function ItemStatus({ item, settings }: { item: CatalogItem; settings: Settings }) {
  const blocker = catalogItemBlocker(item, settings);
  if (blocker) {
    return (
      <span className="badge-yellow">
        <Lock className="mr-1 h-3 w-3" aria-hidden />
        {blocker}
      </span>
    );
  }
  if (item.review.status === 'approved') {
    return (
      <span className="badge-green">
        <BadgeCheck className="mr-1 h-3 w-3" aria-hidden />
        Freigegeben
      </span>
    );
  }
  return (
    <span className="badge-gray">
      <CircleDashed className="mr-1 h-3 w-3" aria-hidden />
      Ungeprüft
    </span>
  );
}

/**
 * Leistungskatalog. Die Nutzerin sieht, was sie abrechnen kann und was noch
 * gesperrt ist, und legt ihre Preise selbst fest (Fachregel TX1-KAT-003, mit
 * `actions.setCatalogPrice`). Mit `canManage` (betreuende Stelle) kommen
 * Anlegen und Bearbeiten dazu.
 */
export function CatalogView({
  catalog,
  businessUnits,
  settings,
  canManage = false,
  actions: hostActions,
}: {
  catalog: CatalogItem[];
  businessUnits: BusinessUnit[];
  settings: Settings;
  canManage?: boolean;
  /** Ohne Angabe zeigt die Ansicht die Preise nur an. */
  actions?: Pick<TaxoneActions, 'setCatalogPrice'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, advisorLabel } = useTaxone();
  const active = catalog.filter((item) => item.active || canManage);
  // Die Leistung, deren Preis gerade geändert wird.
  const [pricing, setPricing] = useState<CatalogItem | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cents = parseEuro(value);

  function savePrice(event: React.FormEvent) {
    event.preventDefault();
    if (!actions || !pricing || cents === null || cents < 0) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.setCatalogPrice({ id: pricing.id, cents });
      if (!result.ok) return setError(result.error);
      setPricing(null);
      router.refresh();
    });
  }

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Leistungen</h1>
          <p className="tx1-lead">Was Sie abrechnen können, mit Preis und Steuer.</p>
        </div>
        {canManage ? (
          <Link href={paths.newCatalogItem} className="btn-primary tx1-btn-lg">
            <Plus className="h-4 w-4" aria-hidden />
            Neue Leistung
          </Link>
        ) : null}
      </div>

      <p className="alert-info mt-6">
        {actions
          ? `Die Preise bestimmen Sie selbst: Tippen Sie auf einen Preis, um ihn zu ändern. Die Steuer jeder Leistung legt ${advisorLabel} fest.`
          : `Preis und Steuer jeder Leistung legt ${advisorLabel} fest. Sie wählen beim Schreiben einer Rechnung nur noch aus.`}
      </p>

      {canManage && businessUnits.length === 0 ? (
        <p className="alert-warning mt-4">
          Es gibt noch keinen Betrieb. Jede Leistung gehört zu einem Betrieb.{' '}
          <Link href={paths.advisor} className="font-semibold underline">
            Betrieb anlegen
          </Link>
        </p>
      ) : null}

      {active.length === 0 ? (
        <div className="card mt-4">
          <Empty
            icon={Tags}
            title="Noch keine Leistungen"
            text={`${advisorLabel} legt die Leistungen für Sie an.`}
          />
        </div>
      ) : (
        businessUnits
          .filter((unit) => active.some((item) => item.businessUnitId === unit.id))
          .map((unit) => (
            <section key={unit.id} className="card mt-4 overflow-hidden">
              <div className="card-header">
                <h2 className="tx1-section-title flex items-center gap-2">
                  <UnitBadge unit={unit} />
                  {unit.name}
                </h2>
              </div>
              <ul className="divide-y divide-border-subtle">
                {active
                  .filter((item) => item.businessUnitId === unit.id)
                  .map((item) => (
                    <li key={item.id} className="tx1-row flex-wrap">
                      <div className="min-w-0 flex-1 basis-52">
                        <p
                          className={`tx1-row-title ${item.active ? '' : 'line-through opacity-60'}`}
                        >
                          {item.name}
                        </p>
                        <p className="tx1-row-sub">
                          {describeVat(item.vat)}
                          {item.vat?.kind === 'exempt' && item.vat.reason
                            ? `: ${item.vat.reason}`
                            : ''}
                        </p>
                      </div>
                      <ItemStatus item={item} settings={settings} />
                      <div className="w-36 text-right">
                        {actions ? (
                          <button
                            type="button"
                            className="tx1-price-button"
                            aria-label={`Preis von ${item.name} ändern`}
                            onClick={() => {
                              setError(null);
                              setValue((item.price.cents / 100).toFixed(2).replace('.', ','));
                              setPricing(item);
                            }}
                          >
                            <span className="tx1-amount">{fmtEUR(item.price.cents)}</span>
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        ) : (
                          <p className="tx1-amount">{fmtEUR(item.price.cents)}</p>
                        )}
                        <p className="tx1-row-sub">
                          {unitWords(item)}, {item.price.mode === 'gross' ? 'brutto' : 'netto'}
                        </p>
                      </div>
                      {canManage ? (
                        <Link
                          href={paths.catalogItem(item.id)}
                          className="icon-action"
                          aria-label={`${item.name} bearbeiten`}
                        >
                          <Pencil className="h-4 w-4" />
                        </Link>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </section>
          ))
      )}

      <Dialog
        open={pricing !== null}
        onClose={() => setPricing(null)}
        title={pricing ? `Was kostet „${pricing.name}“?` : 'Preis ändern'}
        dismissOnBackdrop={false}
      >
        {pricing ? (
          <form onSubmit={savePrice} className="space-y-4">
            <Field
              label={`Preis ${unitWords(pricing)}, ${pricing.price.mode === 'gross' ? 'brutto' : 'netto'}`}
              hint={priceHint(pricing)}
            >
              <span className="relative block max-w-48">
                <input
                  className="input pr-9 text-right tabular-nums"
                  inputMode="decimal"
                  autoFocus
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  onFocus={(event) => event.target.select()}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden>
                  €
                </span>
              </span>
            </Field>
            <p className="text-sm text-muted">
              Der neue Preis gilt für alles, was Sie ab jetzt schreiben. Fertige Rechnungen und
              angefangene Entwürfe bleiben, wie sie sind. Für eine einzelne Rechnung ändern Sie den
              Preis direkt beim Schreiben.
            </p>
            <ErrorNote message={error} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="btn-secondary tx1-btn-lg"
                onClick={() => setPricing(null)}
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="btn-primary tx1-btn-lg"
                disabled={pending || cents === null || cents < 0}
              >
                {pending ? 'Speichert …' : 'Preis speichern'}
              </button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
