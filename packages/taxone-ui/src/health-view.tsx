'use client';

import { AlertTriangle, Check, X } from 'lucide-react';
import Link from 'next/link';
import type { HealthReport } from '@taxone/core';
import type { Finding } from '@taxone/core/client';
import { FindingRow } from './bits';
import { useTaxone } from './config';

const ORB_ICON = { ok: Check, attention: AlertTriangle, problem: X } as const;

/**
 * „Ist alles in Ordnung?" – Ergebnis der regelbasierten Gesamtprüfung. Zeigt
 * zuerst, was zu tun ist, und danach, was geprüft wurde und stimmt.
 */
export function HealthView({ report }: { report: HealthReport }) {
  const { paths, advisorLabel } = useTaxone();
  const OrbIcon = ORB_ICON[report.status];
  const todo = report.findings.filter((f) => f.level === 'error' || f.level === 'warning');
  // Hinweise, die auf ihre Antwort warten (Belege, Buchungen, Fahrten), gehören zu dem, was zu tun ist.
  const waits = (f: Finding) => report.waitingRuleIds.includes(f.ruleId);
  const waiting = report.findings.filter((f) => f.level === 'info' && waits(f));
  const info = report.findings.filter((f) => f.level === 'info' && !waits(f));
  const passed = report.findings.filter((f) => f.level === 'ok');

  const target = (finding: Finding) => {
    const href =
      finding.target === 'settings'
        ? paths.settings
        : finding.target === 'catalog'
          ? paths.catalog
          : finding.target === 'documents'
            ? paths.invoices
            : finding.target === 'travel'
              ? paths.travel
              : finding.target === 'inbound'
                ? paths.inbound
                : finding.target === 'accounts'
                  ? paths.accounts
                  : null;
    return href ? (
      <Link href={href} className="btn-secondary shrink-0">
        Ansehen
      </Link>
    ) : undefined;
  };

  return (
    <div className="tx1-page tx1-page-narrow">
      <div className="card tx1-rise flex flex-wrap items-center gap-4 p-5 sm:p-6">
        <span className={`tx1-orb tx1-orb-${report.status} tx1-pop-in`} aria-hidden>
          <OrbIcon className="h-7 w-7" strokeWidth={2.4} />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <h1 className="tx1-h1">{report.headline}</h1>
          <p className="tx1-lead">{report.lead}</p>
        </div>
      </div>

      {todo.length > 0 ? (
        <section className="card tx1-rise tx1-rise-1 mt-4 px-5 py-2">
          <h2 className="eyebrow pt-3">Zu erledigen</h2>
          {todo.map((finding) => (
            <FindingRow key={finding.ruleId} finding={finding} action={target(finding)} />
          ))}
        </section>
      ) : null}

      {waiting.length > 0 ? (
        <section className="card tx1-rise tx1-rise-1 mt-4 px-5 py-2">
          <h2 className="eyebrow pt-3">Wartet auf Sie</h2>
          {waiting.map((finding) => (
            <FindingRow key={finding.ruleId} finding={finding} action={target(finding)} />
          ))}
        </section>
      ) : null}

      {passed.length > 0 ? (
        <section className="card tx1-rise tx1-rise-2 mt-4 px-5 py-2">
          <h2 className="eyebrow pt-3">Geprüft und in Ordnung</h2>
          {passed.map((finding) => (
            <FindingRow key={finding.ruleId} finding={finding} />
          ))}
        </section>
      ) : null}

      {info.length > 0 ? (
        <section className="card tx1-rise tx1-rise-3 mt-4 px-5 py-2">
          <h2 className="eyebrow pt-3">Hinweise</h2>
          {info.map((finding) => (
            <FindingRow key={finding.ruleId} finding={finding} action={target(finding)} />
          ))}
        </section>
      ) : null}

      <p className="mt-5 text-center text-xs text-muted">
        Diese Prüfung läuft nach festen Regeln und bei jedem Öffnen neu. Sie ersetzt nicht die
        fachliche Beurteilung durch {advisorLabel}.
      </p>
    </div>
  );
}
