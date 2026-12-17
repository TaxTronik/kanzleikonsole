'use client';

import { CheckCircle2, Download, PackageCheck, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { MonthPackage } from '@taxone/core';
import { useTaxone } from './config';

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * Das Monatspaket auf der Seite der betreuenden Stelle (Fachregel TX1-MON-004):
 * was im Monat war, was noch fehlt, und alles zusammen als ZIP zum Laden.
 */
export function MonthPackageCard({
  pack,
  downloadHref,
  months,
}: {
  pack: MonthPackage;
  /** Adresse, unter der die Host-Anwendung das Paket als ZIP ausliefert. */
  downloadHref: string;
  /** Die letzten Monate zur Auswahl. */
  months: readonly { label: string; href: string; current: boolean }[];
}) {
  const { product } = useTaxone();
  return (
    <section className="card mb-4 p-4 sm:p-5" aria-label={`Monatspaket ${pack.label}`}>
      <div className="flex flex-wrap items-start gap-4">
        <span className="tx1-orb tx1-orb-ok" aria-hidden>
          <PackageCheck className="h-6 w-6" strokeWidth={2.2} />
        </span>
        <div className="min-w-[13rem] flex-1">
          <h2 className="text-[16px] font-bold text-primary">{`Monatspaket ${pack.label}`}</h2>
          <p className="text-sm text-muted">
            {[
              count(pack.issued.length, 'Rechnung', 'Rechnungen'),
              count(pack.receipts.length, 'Beleg', 'Belege'),
              ...(pack.travel.length > 0
                ? [count(pack.travel.length, 'Fahrtkostenabrechnung', 'Fahrtkostenabrechnungen')]
                : []),
              count(pack.bank.length, 'Buchung vom Konto', 'Buchungen vom Konto'),
            ].join(' · ')}
          </p>
        </div>
        <a href={downloadHref} className="btn-primary tx1-btn-lg w-full sm:w-auto">
          <Download className="h-4 w-4" aria-hidden />
          Paket laden (ZIP)
        </a>
      </div>

      <div className="tx1-chips mt-4" role="group" aria-label="Monat">
        {months.map((month) => (
          <Link
            key={month.href}
            href={month.href}
            className="tx1-chip"
            aria-current={month.current ? 'page' : undefined}
            scroll={false}
          >
            {month.label}
          </Link>
        ))}
      </div>

      {pack.missing.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-secondary">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
          Es fehlt nichts, was {product} erkennen kann.
        </p>
      ) : (
        <div className="mt-4">
          <p className="eyebrow">Was noch fehlt</p>
          <ul className="mt-1 space-y-1.5 text-sm text-secondary">
            {pack.missing.map((line) => (
              <li key={line} className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                <span className="break-words">{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        Im Paket: Übersicht, Tabellen zu Rechnungen, Belegen, Konto und Buchungen nach Zahlungstag,
        dazu die Rechnungen als PDF und XML, die Fahrtkostenabrechnungen als PDF und die Dateien der
        Belege.
      </p>
    </section>
  );
}
