// =============================================================================
// /staff/fristen — Fristenkontrollbuch
//
// Vereinheitlichte Kontrollsicht über alle fristenführenden Quellen
// (Steuertermine, Bescheidprüffälle/Einspruchsfristen, Klagefristen, Anforderungen,
// Wiedervorlagen) mit Verantwortlichen und abgeleitetem Kontrollzustand.
// Haftungsrelevanz: offene Fristen verschwinden NIE durch Zeitablauf. Der
// auditierte CSV-Export ist ein Kontrollauszug, aber kein Nachweis der
// fristwahrenden Handlung. Erledigt wird im jeweiligen Quellmodul — dieses
// Buch hält bewusst keinen eigenen Zustand. Offene Einträge werden seitenweise
// geladen (dringlichste zuerst), erledigte („Mit Erledigten“) getrennt davon
// ebenso (neueste Fälligkeit zuerst); Gesamt- und Überfälligenzahl gelten für
// alle Seiten.
// =============================================================================

import Link from 'next/link';
import { AlarmClock, CheckCircle2, FileDown, ExternalLink, ShieldAlert } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { withTenantContext } from '@taxtronik/db';
import { loadKontrollbuchSeite } from '@/server/fristen/kontrollbuch';
import {
  loadDailyReviewPreview,
  loadDailyReviewSummary,
  ohneFristdatum,
  type DailyReviewCounts,
  type DailyReviewSummary,
} from '@/server/fristen/tagesabschluss';
import {
  bucketFor,
  faelligkeitstag,
  BUCKET_LABELS,
  QUELLE_LABELS,
  type FristBucket,
  type FristEintrag,
} from '@/server/fristen/eintrag';
import { fmtDateShort, fmtDateTimeMedium } from '@/lib/fmt';
import { readModules } from '@/server/settings/modules';
import { isStaffAdmin } from '@/server/auth/rbac';
import { OffsetPagination } from '@/components/offset-pagination';
import { DailyReviewForm } from './daily-review-form';

const RANGES = [7, 30, 90] as const;
/** Einträge je Seite, für offene und erledigte getrennt. */
const SEITENGROESSE = 200;

interface Search {
  tage?: string;
  filter?: string; // 'offen' (default) | 'alle'
  wer?: string; // 'alle' (default) | 'meine'
  seite?: string; // offene Einträge, 1-basiert
  erledigtSeite?: string; // erledigte Einträge, 1-basiert
}

/** Seitenparameter: positive Ganzzahl, sonst Seite 1 (der Loader begrenzt auf die letzte Seite). */
function parseSeite(value: string | undefined): number {
  return value && /^\d{1,6}$/.test(value) ? Math.max(1, Number(value)) : 1;
}

export default async function FristenPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireStaffPage();
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const modules = await readModules(ctx);
  const canCompleteDailyReview = isStaffAdmin(session);

  const sp = await searchParams;
  const tage = (RANGES as readonly number[]).includes(Number(sp.tage)) ? Number(sp.tage) : 30;
  const nurOffene = sp.filter !== 'alle';
  const nurMeine = sp.wer === 'meine';

  const { kontrollbuch, dailyReview, dailyPreview } = await withTenantContext(
    ctx,
    async (tx) => {
      const review = await loadDailyReviewSummary(tx, tenantId);
      const mitVorschau = !review && canCompleteDailyReview;
      const seite = await loadKontrollbuchSeite(tx, session, {
        tage,
        nurOffene,
        nurStaffId: nurMeine ? staffId : null,
        sources: { taxNotices: modules.taxNotices, reminders: modules.reminders },
        seite: parseSeite(sp.seite),
        erledigtSeite: parseSeite(sp.erledigtSeite),
        seitenGroesse: SEITENGROESSE,
        tagesabschluss: mitVorschau,
      });
      // Die Abschlussvorschau stammt aus der geladenen Seite, wenn sie den
      // tenantweiten Umfang abdeckt; sonst aus Zählabfragen, nie aus einem
      // zweiten vollständigen Laden.
      const preview = mitVorschau ? await loadDailyReviewPreview(tx, session, seite) : null;
      return { kontrollbuch: seite, dailyReview: review, dailyPreview: preview };
    },
    // TAX-CONTROL-STATUS-001: Late-ID-Vorabqueries und Hauptabfragen müssen
    // denselben Datenstand sehen. Ein paralleler Commit darf eine verspätete
    // Einlegung nicht zwischen beiden Reads scheinbar fristgerecht machen.
    { isolationLevel: 'RepeatableRead' },
  );
  const sourceLabels = [
    ...(modules.taxNotices
      ? ['Steuertermine', 'Bescheidprüffälle / Einspruchsfristen', 'Klagefristen']
      : []),
    'Anforderungen',
    ...(modules.reminders ? ['Wiedervorlagen'] : []),
  ];

  // bucketFor arbeitet in UTC-Tagesgrenzen (passend zu @db.Date = UTC-Mitternacht);
  // faelligkeitstag liefert für Zeitpunkt-Fälligkeiten (Anforderungen) den
  // Berliner Kalendertag in derselben Kodierung.
  // „Heute" ist der Stichtag des Loaders: der Berlin-Kalendertag als
  // UTC-Mitternacht — sonst landet eine Frist zwischen 00:00–02:00 Berlin im
  // falschen Bucket.
  const { heute, erledigt: erledigte } = kontrollbuch;

  // Offene der Seite nach Dringlichkeit gruppieren; Erledigte separat.
  const gruppen = new Map<FristBucket, FristEintrag[]>();
  for (const e of kontrollbuch.offen) {
    const b = bucketFor(faelligkeitstag(e), heute);
    if (!gruppen.has(b)) gruppen.set(b, []);
    gruppen.get(b)!.push(e);
  }
  const offeneCount = kontrollbuch.offenGesamt;
  const ueberfaellig = kontrollbuch.ueberfaellig;
  const mehrereSeiten = offeneCount > kontrollbuch.seitenGroesse;
  const erledigtCount = kontrollbuch.erledigtGesamt;
  const mehrereErledigtSeiten = erledigtCount > kontrollbuch.seitenGroesse;
  // Jede Seitennavigation behält die Seite der anderen Liste.
  const seitenQs = {
    seite: kontrollbuch.seite > 1 ? String(kontrollbuch.seite) : undefined,
    erledigtSeite: kontrollbuch.erledigtSeite > 1 ? String(kontrollbuch.erledigtSeite) : undefined,
  };

  const filterQs = (over: Partial<Record<string, string>> = {}) => {
    const p = new URLSearchParams();
    p.set('tage', String(tage));
    p.set('filter', nurOffene ? 'offen' : 'alle');
    p.set('wer', nurMeine ? 'meine' : 'alle');
    for (const [k, v] of Object.entries(over)) if (v !== undefined) p.set(k, v);
    return p;
  };
  const qs = (over: Partial<Record<string, string>>) => `/staff/fristen?${filterQs(over)}`;

  const bucketOrder: FristBucket[] = [
    'OHNE_DATUM',
    'UEBERFAELLIG',
    'HEUTE',
    'DIESE_WOCHE',
    'SPAETER',
  ];

  return (
    <div className="p-4 sm:p-8 max-w-7xl">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div className="min-w-0">
          <h1 className="page-title">
            <AlarmClock className="h-6 w-6 shrink-0 text-brand-600" />
            Fristenkontrollbuch
          </h1>
          <p className="text-muted text-sm">
            {sourceLabels.join(', ')} — {offeneCount} offen
            <Dringend ueberfaellig={ueberfaellig} ohneDatum={kontrollbuch.ohneDatum} />. Erledigt
            wird im jeweiligen Modul.
          </p>
        </div>
        <a
          href={`/api/staff/fristen/export?tage=${tage}${nurMeine ? '&wer=meine' : ''}`}
          className="btn-secondary"
          title="Fristenbuch als CSV-Kontrollauszug (wird im Prüfprotokoll vermerkt; kein Erledigungsnachweis)"
        >
          <FileDown className="h-3.5 w-3.5" />
          CSV-Auszug
        </a>
      </div>

      <DailyReviewCard
        review={dailyReview}
        preview={dailyPreview}
        canComplete={canCompleteDailyReview}
      />

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="toggle-group">
          {RANGES.map((t) => (
            <Link
              key={t}
              href={qs({ tage: String(t) })}
              className={
                t === tage
                  ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                  : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
              }
            >
              {t} Tage
            </Link>
          ))}
        </div>
        <div className="toggle-group">
          <Link
            href={qs({ filter: 'offen' })}
            className={
              nurOffene
                ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
            }
          >
            Offen
          </Link>
          <Link
            href={qs({ filter: 'alle' })}
            className={
              !nurOffene
                ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
            }
          >
            Mit Erledigten
          </Link>
        </div>
        <div className="toggle-group">
          <Link
            href={qs({ wer: 'alle' })}
            className={
              !nurMeine
                ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
            }
          >
            Alle
          </Link>
          <Link
            href={qs({ wer: 'meine' })}
            className={
              nurMeine
                ? 'px-3 py-1.5 bg-brand-600 text-on-brand'
                : 'px-3 py-1.5 text-secondary hover:bg-gray-50'
            }
          >
            Meine
          </Link>
        </div>
      </div>

      {offeneCount === 0 && erledigtCount === 0 ? (
        <div className="card p-10 text-center text-sm text-muted">
          Keine Fristen im gewählten Zeitraum.
        </div>
      ) : (
        <>
          {bucketOrder.map((bucket) => {
            const rows = gruppen.get(bucket);
            if (!rows?.length) return null;
            return (
              <FristenTabelle
                key={bucket}
                titel={`${BUCKET_LABELS[bucket]} (${rows.length}${mehrereSeiten ? ' auf dieser Seite' : ''})`}
                rows={rows}
                akzent={BUCKET_AKZENT[bucket] ?? null}
              />
            );
          })}
          {mehrereSeiten && (
            <div className="card overflow-hidden mb-6">
              <OffsetPagination
                basePath="/staff/fristen"
                baseQs={filterQs({ erledigtSeite: seitenQs.erledigtSeite })}
                page={kontrollbuch.seite}
                pageSize={kontrollbuch.seitenGroesse}
                totalCount={offeneCount}
                pageParam="seite"
              />
            </div>
          )}
          {erledigte.length > 0 && (
            <FristenTabelle
              titel={`Erledigt — letzte ${tage} Tage (${erledigtCount}${mehrereErledigtSeiten ? `, ${erledigte.length} auf dieser Seite` : ''})`}
              rows={erledigte}
              akzent={null}
            />
          )}
          {mehrereErledigtSeiten && (
            <div className="card overflow-hidden mb-6">
              <OffsetPagination
                basePath="/staff/fristen"
                baseQs={filterQs({ seite: seitenQs.seite })}
                page={kontrollbuch.erledigtSeite}
                pageSize={kontrollbuch.seitenGroesse}
                totalCount={erledigtCount}
                pageParam="erledigtSeite"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Dringend({ ueberfaellig, ohneDatum }: { ueberfaellig: number; ohneDatum: number }) {
  const teile = [
    ...(ueberfaellig > 0 ? [`${ueberfaellig} überfällig`] : []),
    ...(ohneDatum > 0 ? [`${ohneDatum} mit ungeklärter Fristlage`] : []),
  ];
  if (teile.length === 0) return null;
  return <span className="text-red-700 font-medium">, davon {teile.join(' und ')}</span>;
}

const BUCKET_AKZENT: Partial<Record<FristBucket, 'rot' | 'gelb'>> = {
  OHNE_DATUM: 'rot',
  UEBERFAELLIG: 'rot',
  HEUTE: 'gelb',
};

function aufteilung(counts: DailyReviewCounts): string {
  const ohneDatum = ohneFristdatum(counts);
  return ohneDatum > 0
    ? `${counts.overdueCount} überfällig, ${counts.dueTodayCount} heute fällig und ${ohneDatum} ohne Fristdatum`
    : `${counts.overdueCount} überfällig und ${counts.dueTodayCount} heute fällig`;
}

function DailyReviewCard({
  review,
  preview,
  canComplete,
}: {
  review: DailyReviewSummary | null;
  preview: DailyReviewCounts | null;
  canComplete: boolean;
}) {
  return (
    <section
      className={`card p-5 mb-5 ${
        review
          ? 'border-l-4 border-l-green-500'
          : canComplete
            ? 'border-l-4 border-l-amber-500'
            : 'border-l-4 border-l-gray-300'
      }`}
      aria-labelledby="daily-review-title"
    >
      <div className="flex items-start gap-3">
        {review ? (
          <CheckCircle2 className="h-5 w-5 mt-0.5 text-green-700 dark:text-green-300" />
        ) : canComplete ? (
          <ShieldAlert className="h-5 w-5 mt-0.5 text-amber-700 dark:text-amber-300" />
        ) : (
          <AlarmClock className="h-5 w-5 mt-0.5 text-muted" />
        )}
        <div className="min-w-0 flex-1">
          <h2 id="daily-review-title" className="text-sm font-semibold text-primary">
            Tägliche Abschlusskontrolle
          </h2>
          {review ? (
            <div className="mt-1 space-y-2 text-sm text-secondary">
              <p>
                Heute abgeschlossen durch {review.reviewerName ?? 'unbekannte Person'} am{' '}
                {fmtDateTimeMedium(review.reviewedAt)}. Konsistenter Datenstand ab{' '}
                {fmtDateTimeMedium(review.snapshotAt)}. Der Snapshot enthält {review.openCount}{' '}
                offene Frist{review.openCount === 1 ? '' : 'en'}: {aufteilung(review)}.
              </p>
              {canComplete && review.escalationNote && (
                <div className="rounded-md bg-gray-50 px-3 py-2 text-xs whitespace-pre-wrap">
                  <span className="font-medium">Eskalation:</span> {review.escalationNote}
                </div>
              )}
              <p className="text-xs text-muted">
                Der Tagesabschluss ist unveränderbar. Er schließt keine Frist im Quellvorgang.
              </p>
            </div>
          ) : (
            <div className="mt-1">
              <p className="text-sm text-secondary mb-3">
                {canComplete
                  ? 'Für heute ist noch kein tenantweiter Abschluss dokumentiert.'
                  : 'Der Status des tenantweiten Tagesabschlusses ist nur für ADMIN/PARTNER sichtbar.'}
                {canComplete && preview && (
                  <>
                    {' '}
                    Aktuell umfasst die Kontrolle {preview.openCount} offene Frist
                    {preview.openCount === 1 ? '' : 'en'}: {aufteilung(preview)}.
                  </>
                )}
              </p>
              {canComplete && preview ? (
                <DailyReviewForm openCount={preview.openCount} />
              ) : canComplete ? (
                <p className="text-xs text-muted">
                  ADMIN/PARTNER dokumentieren den tenantweiten Tagesabschluss, weil nur diese Rollen
                  sämtliche Mandanten unabhängig vom Zugriffsmodus einsehen können.
                </p>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function FristenTabelle({
  titel,
  rows,
  akzent,
}: {
  titel: string;
  rows: FristEintrag[];
  akzent: 'rot' | 'gelb' | null;
}) {
  return (
    <div
      className={`card overflow-hidden mb-6 ${akzent === 'rot' ? 'border-l-4 border-l-red-500' : akzent === 'gelb' ? 'border-l-4 border-l-yellow-500' : ''}`}
    >
      <div className="px-6 py-3 border-b border-default">
        <h2
          className={`text-sm font-semibold ${akzent === 'rot' ? 'text-red-800 dark:text-red-300' : 'text-primary'}`}
        >
          {titel}
        </h2>
      </div>
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={titel}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Horizontale Tabellenspalten müssen per Tastatur erreichbar sein.
        tabIndex={0}
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-default text-xs text-muted uppercase">
              <th className="text-left px-6 py-2 font-medium">Fällig</th>
              <th className="text-left px-4 py-2 font-medium">Art</th>
              <th className="text-left px-4 py-2 font-medium">Frist</th>
              <th className="text-left px-4 py-2 font-medium">Mandant</th>
              <th className="text-left px-4 py-2 font-medium">Verantwortlich</th>
              <th className="text-left px-4 py-2 font-medium">Erledigt</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {rows.map((e) => (
              <tr key={`${e.quelle}-${e.id}`} className="hover:bg-gray-50">
                <td className="px-6 py-2.5 whitespace-nowrap font-medium text-primary">
                  {e.faelligAm ? fmtDateShort(e.faelligAm) : 'ohne Datum'}
                </td>
                <td className="px-4 py-2.5">
                  <span className="badge-gray text-[10px]">
                    {e.artLabel ?? QUELLE_LABELS[e.quelle]}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-secondary max-w-[26rem]">
                  <span className="block truncate" title={e.titel}>
                    {e.titel}
                  </span>
                  {e.kontrollhinweis && (
                    <span className="block text-xs text-amber-700 mt-0.5">{e.kontrollhinweis}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-secondary whitespace-nowrap">
                  <Link href={`/staff/clients/${e.clientId}`} className="hover:underline">
                    {e.clientName}
                  </Link>
                </td>
                <td className="px-4 py-2.5 text-muted whitespace-nowrap">
                  {e.verantwortlich ?? '—'}
                </td>
                <td className="px-4 py-2.5 text-muted whitespace-nowrap">
                  {e.erledigt
                    ? `${e.kontrollzustand === 'CLOSED_DISPOSITION' ? 'Disposition' : 'Erfüllt'} · ${e.erledigtAm ? fmtDateShort(e.erledigtAm) : 'Datum fehlt'}${e.erledigtVon ? ` · ${e.erledigtVon}` : ''}`
                    : '—'}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Link
                    href={e.href}
                    className="text-disabled hover:text-brand-700"
                    title="Zum Vorgang"
                  >
                    <ExternalLink className="h-4 w-4 inline" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
