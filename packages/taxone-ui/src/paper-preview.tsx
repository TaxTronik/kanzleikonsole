'use client';

import type { CSSProperties } from 'react';
import {
  DEFAULT_ACCENT,
  DEFAULT_OFFER_CLOSING,
  DOCUMENT_TITLE,
  INK_HEX,
  UNIT_SHORT,
  fmtDate,
  fmtEUR,
  fmtQuantity,
  formatIban,
  introOf,
  readableOnPaper,
  whiteTextOn,
  type CustomerKind,
  type DocumentKind,
  type InvoiceDesign,
  type IsoDate,
  type PriceMode,
  type Seller,
  type Totals,
  type UnitCode,
  type VatTreatment,
} from '@taxone/core/client';

export interface PaperLine {
  id: string;
  name: string;
  description?: string;
  quantity: number;
  unit: UnitCode;
  unitPriceCents: number;
  vat: VatTreatment;
}

export interface PaperData {
  kind: DocumentKind;
  /** `null`: noch nicht ausgestellt. */
  number: string | null;
  seller: Seller;
  buyer: {
    name: string;
    contactName?: string;
    street: string;
    postalCode: string;
    city: string;
    kind?: CustomerKind;
    /** Käuferreferenz (BT-10); bei Behörden die Leitweg-ID. */
    buyerReference?: string;
  } | null;
  issueDate: IsoDate;
  serviceDate: IsoDate | null;
  servicePeriod: { start: IsoDate; end: IsoDate } | null;
  dueDate: IsoDate | null;
  validUntil: IsoDate | null;
  priceMode: PriceMode;
  lines: PaperLine[];
  totals: Totals;
  notes?: string;
  /** Projekt des Kunden, zu dem der Beleg gehört. */
  project?: { label: string; reference?: string };
}

/** Höhe des Logos in der verkleinerten Vorschau. */
const LOGO_PX = { small: 20, medium: 29, large: 41 } as const;

function rate(vat: VatTreatment): string {
  return vat.kind === 'taxable' ? `${String(vat.ratePercent).replace('.', ',')} %` : 'frei';
}

/**
 * Vorschau eines Belegs als Blatt Papier. Zeigt dieselben Angaben in derselben
 * Ordnung wie die erzeugte PDF, damit vor dem Ausstellen sichtbar ist, was der
 * Kunde bekommt.
 */
export function PaperPreview({
  data,
  stamp,
  design = null,
  logoUrl = null,
}: {
  data: PaperData;
  stamp?: string;
  /** Aussehen des Belegs; ohne Angabe das Standardaussehen. */
  design?: InvoiceDesign | null;
  /** Adresse des Logos, falls eines hinterlegt ist. */
  logoUrl?: string | null;
}) {
  const { seller, buyer, totals } = data;
  const layout = design?.layout ?? 'classic';
  const accent = design?.accent ?? DEFAULT_ACCENT;
  const look = {
    '--tx1-paper-accent': accent,
    '--tx1-paper-accent-text': readableOnPaper(accent) ? accent : INK_HEX,
    '--tx1-paper-on-accent': whiteTextOn(accent) ? '#ffffff' : INK_HEX,
  } as CSSProperties;
  const logo = logoUrl ? (
    <img
      src={logoUrl}
      alt=""
      className="tx1-paper-logo"
      style={{ height: LOGO_PX[design?.logoSize ?? 'medium'] }}
      // Ein Beleg von früher kann ein Logo nennen, das es nicht mehr gibt.
      onError={(event) => (event.currentTarget.style.display = 'none')}
    />
  ) : null;
  const address = [seller.street, `${seller.postalCode} ${seller.city}`.trim()]
    .filter(Boolean)
    .join(' · ');
  const closing =
    data.kind === 'cancellation'
      ? ''
      : design?.closing?.trim() || (data.kind === 'offer' ? DEFAULT_OFFER_CLOSING : '');
  // Dritter Wert: Der Wert darf an jeder Stelle umbrechen, etwa eine lange Leitweg-ID.
  const meta: Array<[label: string, value: string, wrap?: boolean]> = [
    [data.kind === 'offer' ? 'Datum' : 'Rechnungsdatum', fmtDate(data.issueDate)],
  ];
  if (data.kind !== 'offer') {
    meta.push(
      data.servicePeriod
        ? ['Leistung', `${fmtDate(data.servicePeriod.start)} – ${fmtDate(data.servicePeriod.end)}`]
        : ['Leistung', data.serviceDate ? fmtDate(data.serviceDate) : 'fehlt noch'],
    );
    // Wie in der PDF: Daran ordnet die Sachbearbeitung auch die Rechnung auf Papier zu.
    const reference = buyer?.buyerReference?.trim();
    if (reference)
      meta.push([buyer?.kind === 'public' ? 'Leitweg-ID' : 'Ihre Referenz', reference, true]);
  }
  if (data.dueDate) meta.push(['Fällig am', fmtDate(data.dueDate)]);
  if (data.validUntil) meta.push(['Gültig bis', fmtDate(data.validUntil)]);

  return (
    <div className={`tx1-paper tx1-paper-${layout}`} style={look} aria-label="Vorschau des Belegs">
      {layout === 'bold' ? <span className="tx1-paper-band" aria-hidden /> : null}
      {stamp ? <span className="tx1-paper-stamp">{stamp}</span> : null}

      {layout === 'centered' ? (
        <div className="flex flex-col items-center text-center">
          {logo}
          <p className={`text-[13px] font-bold leading-tight ${logo ? 'mt-1.5' : ''}`}>
            {seller.name || 'Ihr Name'}
          </p>
          <p className="tx1-paper-muted text-[9.5px]">{address}</p>
          <div className="relative mt-2 w-full">
            <span className="tx1-paper-rule block" />
            <span className="tx1-paper-accent absolute left-1/2 top-0 -translate-x-1/2" />
          </div>
        </div>
      ) : (
        <>
          {logo}
          <p className={`font-bold leading-tight ${logo ? 'mt-1.5 text-[11px]' : 'text-[13px]'}`}>
            {seller.name || 'Ihr Name'}
          </p>
          <p className="tx1-paper-muted text-[9.5px]">{address}</p>
          <div className="mt-2 flex items-center">
            <span className="tx1-paper-accent" />
            <span className="tx1-paper-rule flex-1" />
          </div>
        </>
      )}

      {/* Höchstens gut die Hälfte für die Angaben rechts: Eine lange Leitweg-ID bricht
          dann um, statt die Anschrift zu verdrängen. Kurze Angaben behalten ihre Breite. */}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_fit-content(55%)] gap-4">
        <div className="min-w-0">
          {buyer ? (
            <>
              <p className="font-bold">{buyer.name}</p>
              {buyer.contactName ? <p>{buyer.contactName}</p> : null}
              <p>{buyer.street}</p>
              <p>{`${buyer.postalCode} ${buyer.city}`.trim()}</p>
            </>
          ) : (
            <p className="tx1-paper-placeholder inline-block px-2 py-1">Kunde fehlt noch</p>
          )}
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 text-[10px]">
          {meta.map(([label, value, wrap]) => (
            <div key={label} className="contents">
              <dt className="tx1-paper-muted">{label}</dt>
              {/* tx1-paper-num bricht nie um; eine lange Leitweg-ID darf es. */}
              <dd className={wrap ? 'break-all text-right tabular-nums' : 'tx1-paper-num'}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <p className="tx1-paper-title mt-5">
        {DOCUMENT_TITLE[data.kind]}{' '}
        <span className="tx1-paper-muted text-[11px] font-medium">
          {data.number ?? 'Nummer folgt beim Ausstellen'}
        </span>
      </p>
      {data.kind !== 'cancellation' ? (
        <p className="mt-1 text-[10.5px]">{introOf(data.kind, design)}</p>
      ) : null}
      {data.project ? (
        <p className="mt-1 text-[10.5px] font-bold">
          {`Projekt: ${data.project.label}${
            data.project.reference ? `, Aktenzeichen ${data.project.reference}` : ''
          }`}
        </p>
      ) : null}

      <table className="mt-3 w-full border-collapse">
        <thead>
          <tr className="tx1-paper-head">
            <th className="px-1.5 py-1 text-left font-bold">Leistung</th>
            <th className="px-1.5 py-1 text-right font-bold">Menge</th>
            <th className="hidden px-1.5 py-1 text-right font-bold @[330px]:table-cell">Preis</th>
            <th className="px-1.5 py-1 text-right font-bold">Betrag</th>
          </tr>
        </thead>
        <tbody>
          {data.lines.length === 0 ? (
            <tr>
              <td colSpan={4} className="px-1.5 py-4 text-center">
                <span className="tx1-paper-placeholder inline-block px-2 py-1">
                  Noch keine Leistung gewählt
                </span>
              </td>
            </tr>
          ) : (
            data.lines.map((line) => {
              const amounts = totals.lines.find((entry) => entry.lineId === line.id);
              const amount = data.priceMode === 'gross' ? amounts?.grossCents : amounts?.netCents;
              return (
                <tr key={line.id} className="border-b border-[#eceae5] align-top">
                  <td className="px-1.5 py-1.5">
                    {line.name}
                    <span className="tx1-paper-muted"> · {rate(line.vat)}</span>
                    {line.description ? (
                      <span className="tx1-paper-muted block text-[10px]">{line.description}</span>
                    ) : null}
                  </td>
                  <td className="tx1-paper-num px-1.5 py-1.5">
                    {fmtQuantity(line.quantity)} {UNIT_SHORT[line.unit]}
                  </td>
                  <td className="tx1-paper-num hidden px-1.5 py-1.5 @[330px]:table-cell">
                    {fmtEUR(line.unitPriceCents)}
                  </td>
                  <td className="tx1-paper-num px-1.5 py-1.5">{fmtEUR(amount ?? 0)}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>

      <div className="mt-3 ml-auto w-full max-w-[250px] text-[11px]">
        {data.priceMode === 'net' ? (
          <>
            <div className="flex justify-between">
              <span>Summe netto</span>
              <span className="tx1-paper-num">{fmtEUR(totals.netCents)}</span>
            </div>
            {totals.groups.map((group) => (
              <div key={`${group.category}${group.ratePercent}`} className="flex justify-between">
                <span>
                  {group.category === 'S'
                    ? `Umsatzsteuer ${String(group.ratePercent).replace('.', ',')} %`
                    : 'Steuerfrei'}
                </span>
                <span className="tx1-paper-num">{fmtEUR(group.vatCents)}</span>
              </div>
            ))}
          </>
        ) : null}
        <div className="tx1-paper-total mt-1 flex justify-between border-t pt-1 text-[13px] font-bold">
          <span>{data.kind === 'offer' ? 'Angebotssumme' : 'Rechnungsbetrag'}</span>
          <span className="tx1-paper-num">{fmtEUR(totals.grossCents)}</span>
        </div>
        {data.priceMode === 'gross'
          ? totals.groups.map((group) => (
              <div
                key={`${group.category}${group.ratePercent}`}
                className="tx1-paper-muted flex justify-between text-[10px]"
              >
                <span>
                  {group.category === 'S'
                    ? `darin ${String(group.ratePercent).replace('.', ',')} % Umsatzsteuer`
                    : 'darin steuerfrei'}
                </span>
                <span className="tx1-paper-num">
                  {fmtEUR(group.category === 'S' ? group.vatCents : group.netCents)}
                </span>
              </div>
            ))
          : null}
      </div>

      {totals.groups
        .filter((group) => group.exemptionReason)
        .map((group) => (
          <p key={group.exemptionReason} className="mt-3 text-[10.5px]">
            {group.exemptionReason}
          </p>
        ))}
      {data.notes ? <p className="mt-3 whitespace-pre-line text-[10.5px]">{data.notes}</p> : null}
      {closing ? <p className="mt-3 whitespace-pre-line text-[10.5px]">{closing}</p> : null}

      <div className="tx1-paper-rule mt-5" />
      <p className="tx1-paper-muted mt-2 text-[9px]">
        {[
          seller.taxNumber ? `Steuernummer ${seller.taxNumber}` : '',
          seller.vatId ? `USt-IdNr. ${seller.vatId}` : '',
          seller.iban ? `IBAN ${formatIban(seller.iban)}` : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'Steuernummer fehlt noch'}
      </p>
    </div>
  );
}
