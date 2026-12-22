'use client';

import { ArrowLeft, Check, FileText, ImagePlus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import {
  ACCENT_PRESETS,
  DEFAULT_INTRO,
  DEFAULT_OFFER_CLOSING,
  LAYOUTS,
  MAX_LOGO_BYTES,
  addDays,
  computeTotals,
  isHexColor,
  type DocumentLine,
  type InvoiceDesign,
  type Settings,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { ActionResult, TaxoneActions } from './actions';
import { ErrorNote, Field, Segmented } from './bits';
import { useTaxone } from './config';
import { PaperPreview, type PaperData } from './paper-preview';

/** Erfundene Rechnung mit den eigenen Angaben, an der das Design zu sehen ist. */
function sampleOf(settings: Settings, today: string, kind: 'invoice' | 'offer'): PaperData {
  const line = (id: string, values: Partial<DocumentLine>): DocumentLine => ({
    id,
    catalogItemId: null,
    businessUnitId: '',
    name: '',
    quantity: 1,
    unit: 'C62',
    unitPriceCents: 0,
    vat: { kind: 'taxable', ratePercent: 19 },
    ...values,
  });
  const lines = [
    line('a', {
      name: 'Fördereinheit mit Pferd',
      description: '60 Minuten',
      quantity: 2,
      unit: 'HUR',
      unitPriceCents: 6000,
    }),
    line('b', {
      name: 'Heu, Rundballen',
      quantity: 3,
      unitPriceCents: 4815,
      vat: { kind: 'taxable', ratePercent: 7 },
    }),
  ];
  return {
    kind,
    number: `${kind === 'offer' ? settings.offerPrefix : settings.invoicePrefix}-${today.slice(0, 4)}-0000`,
    seller: settings.seller,
    buyer: {
      name: 'Familie Beispiel',
      street: 'Musterweg 1',
      postalCode: '12345',
      city: 'Musterstadt',
    },
    issueDate: today,
    serviceDate: kind === 'invoice' ? today : null,
    servicePeriod: null,
    dueDate: kind === 'invoice' ? addDays(today, settings.paymentTermDays) : null,
    validUntil: kind === 'offer' ? addDays(today, settings.offerValidDays) : null,
    priceMode: 'gross',
    lines,
    totals: computeTotals(lines, 'gross'),
  };
}

/**
 * Rechnungsdesign: Aufbau, Farbe, Logo und eigene Sätze, mit einer Vorschau,
 * die jede Änderung sofort zeigt. Gespeichert wird erst mit „Speichern"; nur
 * das Logo ist mit dem Hochladen hinterlegt.
 */
export function DesignForm({
  settings,
  today,
  actions: hostActions,
}: {
  settings: Settings;
  today: string;
  actions: Pick<TaxoneActions, 'saveDesign' | 'saveLogo' | 'removeLogo'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths } = useTaxone();
  const stored = settings.design;
  const [layout, setLayout] = useState(stored.layout);
  const [accent, setAccent] = useState(stored.accent);
  const [logoSize, setLogoSize] = useState(stored.logoSize);
  const [invoiceIntro, setInvoiceIntro] = useState(stored.invoiceIntro ?? '');
  const [offerIntro, setOfferIntro] = useState(stored.offerIntro ?? '');
  const [closing, setClosing] = useState(stored.closing ?? '');
  const [kind, setKind] = useState<'invoice' | 'offer'>('invoice');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const file = useRef<HTMLInputElement>(null);

  const design: InvoiceDesign = {
    layout,
    accent: isHexColor(accent) ? accent : stored.accent,
    logoSize,
    ...(stored.logo ? { logo: stored.logo } : {}),
    ...(invoiceIntro.trim() ? { invoiceIntro } : {}),
    ...(offerIntro.trim() ? { offerIntro } : {}),
    ...(closing.trim() ? { closing } : {}),
  };
  const sample = useMemo(() => sampleOf(settings, today, kind), [settings, today, kind]);
  const changed =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSaved(false);
      set(value);
    };

  function run(work: () => Promise<ActionResult>, after?: () => void) {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await work();
      if (!result.ok) return setError(result.error);
      after?.();
      router.refresh();
    });
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!isHexColor(accent)) return setError('Bitte eine Farbe wählen, zum Beispiel #2563eb.');
    run(
      () => actions.saveDesign({ layout, accent, logoSize, invoiceIntro, offerIntro, closing }),
      () => setSaved(true),
    );
  }

  function upload(files: FileList | null) {
    const picked = files?.[0];
    if (!picked) return;
    // Schon hier prüfen: Eine zu große Datei käme beim Server gar nicht erst an.
    if (picked.size > MAX_LOGO_BYTES) {
      return setError('Das Bild ist größer als 400 KB. Bitte eine kleinere Datei wählen.');
    }
    const form = new FormData();
    form.set('logo', picked);
    run(() => actions.saveLogo(form));
  }

  return (
    <div className="tx1-page">
      <Link
        href={paths.settings}
        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Einstellungen
      </Link>
      <h1 className="tx1-h1 mt-3">Rechnungsdesign</h1>
      <p className="tx1-lead">
        So sehen Ihre Rechnungen und Angebote aus. Die Vorschau zeigt jede Änderung sofort.
      </p>

      <form
        onSubmit={save}
        className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]"
      >
        <div className="min-w-0 space-y-4">
          <section className="card p-4 sm:p-5">
            <h2 className="tx1-section-title">Aufbau</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-label="Aufbau">
              {LAYOUTS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`tx1-tile text-left ${layout === option.value ? 'is-selected' : ''}`}
                  aria-pressed={layout === option.value}
                  onClick={() => changed(setLayout)(option.value)}
                >
                  <span className="tx1-tile-title block">{option.label}</span>
                  <span className="tx1-tile-meta block">{option.text}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="tx1-section-title">Farbe</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Farbe">
              {ACCENT_PRESETS.map((preset) => {
                const active = accent.toLowerCase() === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    className={`tx1-swatch ${active ? 'is-selected' : ''}`}
                    style={{ backgroundColor: preset.value }}
                    aria-label={preset.label}
                    aria-pressed={active}
                    title={preset.label}
                    onClick={() => changed(setAccent)(preset.value)}
                  >
                    {active ? (
                      <Check className="h-4 w-4 text-white" strokeWidth={3} aria-hidden />
                    ) : null}
                  </button>
                );
              })}
              <label className="ml-1 flex items-center gap-2 text-sm text-muted">
                Eigene Farbe
                <input
                  type="color"
                  className="tx1-color"
                  value={isHexColor(accent) ? accent : stored.accent}
                  onChange={(event) => changed(setAccent)(event.target.value)}
                />
              </label>
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="tx1-section-title">Logo</h2>
            <input
              ref={file}
              type="file"
              hidden
              accept="image/png,image/jpeg"
              onChange={(event) => {
                upload(event.target.files);
                event.target.value = '';
              }}
            />
            {stored.logo ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="tx1-logo-frame">
                    <img
                      src={paths.logo(stored.logo.sha256)}
                      alt="Ihr Logo"
                      className="max-h-14 max-w-[11rem]"
                    />
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pending}
                    onClick={() => file.current?.click()}
                  >
                    <ImagePlus className="h-4 w-4" aria-hidden />
                    Ersetzen
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pending}
                    onClick={() => run(() => actions.removeLogo())}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Entfernen
                  </button>
                </div>
                <Segmented
                  label="Größe des Logos"
                  value={logoSize}
                  onChange={changed(setLogoSize)}
                  options={[
                    { value: 'small', label: 'Klein' },
                    { value: 'medium', label: 'Mittel' },
                    { value: 'large', label: 'Groß' },
                  ]}
                />
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn-secondary tx1-btn-lg"
                  disabled={pending}
                  onClick={() => file.current?.click()}
                >
                  <ImagePlus className="h-4 w-4" aria-hidden />
                  Logo hochladen
                </button>
                <p className="text-sm text-muted">
                  PNG oder JPEG, höchstens 400 KB. Ohne Logo steht Ihr Name im Kopf.
                </p>
              </div>
            )}
          </section>

          <section className="card space-y-3 p-4 sm:p-5">
            <h2 className="tx1-section-title">Eigene Sätze</h2>
            <p className="text-sm text-muted">Leer lassen, wenn der übliche Satz stehen soll.</p>
            <Field label="Über den Positionen der Rechnung">
              <textarea
                className="input min-h-[3.5rem]"
                value={invoiceIntro}
                placeholder={DEFAULT_INTRO.invoice}
                maxLength={300}
                onChange={(event) => changed(setInvoiceIntro)(event.target.value)}
                onFocus={() => setKind('invoice')}
              />
            </Field>
            <Field label="Über den Positionen des Angebots">
              <textarea
                className="input min-h-[3.5rem]"
                value={offerIntro}
                placeholder={DEFAULT_INTRO.offer}
                maxLength={300}
                onChange={(event) => changed(setOfferIntro)(event.target.value)}
                onFocus={() => setKind('offer')}
              />
            </Field>
            <Field label="Gruß am Ende" hint="Steht unter Rechnung und Angebot.">
              <textarea
                className="input min-h-[3.5rem]"
                value={closing}
                placeholder={`z. B. Herzliche Grüße vom Hof (beim Angebot sonst: ${DEFAULT_OFFER_CLOSING})`}
                maxLength={400}
                onChange={(event) => changed(setClosing)(event.target.value)}
              />
            </Field>
          </section>

          <ErrorNote message={error} />
          {saved ? (
            <p role="status" className="alert-success-sm">
              Gespeichert. Neue Rechnungen und Angebote sehen ab jetzt so aus.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <a href={paths.designSample} target="_blank" rel="noreferrer" className="btn-secondary">
              <FileText className="h-4 w-4" aria-hidden />
              Gespeichertes Design als PDF
            </a>
            <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
              {pending ? 'Speichert …' : 'Speichern'}
            </button>
          </div>
          <p className="text-xs text-muted">
            Schon ausgestellte Rechnungen bleiben, wie sie sind. Die Schrift ist fest, damit jede
            Rechnung überall gleich aussieht.
          </p>
        </div>

        <aside className="min-w-0 space-y-3 lg:sticky lg:top-20 lg:self-start">
          <Segmented
            label="Vorschau für"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'invoice', label: 'Rechnung' },
              { value: 'offer', label: 'Angebot' },
            ]}
          />
          <PaperPreview
            data={sample}
            stamp="Vorschau"
            design={design}
            logoUrl={stored.logo ? paths.logo(stored.logo.sha256) : null}
          />
        </aside>
      </form>
    </div>
  );
}
