'use client';

import { AlertTriangle, Check, ChevronRight, ClipboardCheck, X } from 'lucide-react';
import Link from 'next/link';
import type { HealthReport } from '@taxone/core';
import { useTaxone } from './config';

const ORB_ICON = { ok: Check, attention: AlertTriangle, problem: X } as const;

/** Der Satz unter der Überschrift: was auffällt, was wartet oder wie viel bestanden ist. */
function detailOf(health: HealthReport): string {
  const attention = health.findings.find(
    (finding) => finding.level === 'error' || finding.level === 'warning',
  );
  // Nichts zu klären, aber etwas wartet auf ihre Antwort: das nennt die Karte statt „bestanden".
  const waiting = health.findings.find((finding) => health.waitingRuleIds.includes(finding.ruleId));
  const passed = health.findings.filter((finding) => finding.level === 'ok').length;
  return (
    attention?.message ??
    waiting?.message ??
    `${passed} ${passed === 1 ? 'Prüfung' : 'Prüfungen'} bestanden. Antippen für Einzelheiten.`
  );
}

/**
 * Die Gesamtprüfung auf der Startseite. Sie rechnet den ganzen Bestand nach
 * (TX1-PRF-001) und kommt deshalb nach der Seite, nicht mit ihr (TX1-LST-001):
 * Die Host-Anwendung reicht sie `HomeView` als `health` und zeigt solange
 * `state="pending"`. Ohne Ergebnis sagt die Karte nie, es sei alles in Ordnung.
 */
export function HealthCard({
  health,
  state,
}: {
  health?: HealthReport | undefined;
  /** Ohne Ergebnis: Die Prüfung läuft noch oder ist gescheitert; sonst führt die Karte nur hin. */
  state?: 'pending' | 'failed';
}) {
  const { paths } = useTaxone();
  const OrbIcon = health ? ORB_ICON[health.status] : ClipboardCheck;
  return (
    <Link
      href={paths.health}
      className="card tx1-rise tx1-rise-2 mt-4 flex items-center gap-4 p-4 sm:p-5"
      aria-busy={!health && state === 'pending' ? true : undefined}
    >
      <span className={`tx1-orb tx1-orb-${health?.status ?? 'open'}`} aria-hidden>
        <OrbIcon className="h-6 w-6" strokeWidth={2.4} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold text-primary">
          {health
            ? health.headline
            : state === 'failed'
              ? 'Die Prüfung ließ sich nicht abschließen'
              : 'Alles in Ordnung?'}
        </span>
        <span className="block break-words text-sm text-muted">
          {health
            ? detailOf(health)
            : state === 'pending'
              ? 'Die Prüfung läuft noch.'
              : state === 'failed'
                ? 'Antippen, um es noch einmal zu versuchen.'
                : 'Antippen, um alles prüfen zu lassen.'}
        </span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}
