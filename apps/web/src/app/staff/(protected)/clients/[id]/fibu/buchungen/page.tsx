// =============================================================================
// Buchungsstapel eines Mandanten (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-POST-FOUREYES-001,
// FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `buchungen/page.tsx`): Liste der
// Stapel mit Status, Zeitraum, Fortschritt und den Personen des
// Vier-Augen-Ablaufs, dazu die Anlage eines Periodenstapels. Daten aus fibu:
// `uebersichtLesen` (Betriebe, Wirtschaftsjahre; `ledger: null` = nicht
// eingerichtet) und `stapelListeLesen` (Filter `status`, Seite `seite`). Personen zeigt die
// Seite mit dem Namen, den fibu beim Vorgang übernommen hat (PersonVerweis).
// Ob ein neuer Stapel ein Nachtrag ist, hängt an allen festgeschriebenen Stapeln, nicht an
// Filter und Seite der Liste (`festgeschriebeneZeitraeume`).
// „Heute“ ist der Berliner Kalendertag des Servers (`berlinerKalendertag`).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE, type StapelListeAntwortSchema } from '@taxtronik/fibu-contract';
import {
  berlinerKalendertag,
  LEER,
  STAPEL_STATUS,
  zeitraum,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/zustand';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { listPageCount } from '@/lib/list-page';
import { listenSeite, seitenAbfrage, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import {
  fibuLesen,
  fibuMandantSeite,
  type FibuLeseErgebnis,
  type FibuMandantSeite,
} from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
} from '../_components/fibu-frame';
import { FreeTransactionsNotice } from '../_components/free-transactions';
import { Kuerzungshinweis, ListenSeiten } from '../_components/listen-seiten';
import { NewBatchForm, type NewBatchUnit, type PostedPeriod } from './new-batch-form';

const STATUSES = ['DRAFT', 'REVIEW', 'POSTED'] as const;
type Stapelstatus = (typeof STATUSES)[number];
type Stapelliste = z.output<typeof StapelListeAntwortSchema>;

const TITEL = 'Buchungsstapel';
const LEAD = 'Erfassen im Entwurf, zur Prüfung geben, nach dem Vier-Augen-Prinzip festschreiben.';

function statusFilter(value: string | string[] | undefined): Stapelstatus | undefined {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
    ? (value as Stapelstatus)
    : undefined;
}

/** Monat eines Links aus „Transaktionen ohne Stapel“ (`JJJJ-MM`). */
function monatAus(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) ? value : undefined;
}

/**
 * Zeiträume aller festgeschriebenen Stapel. Die angezeigte Liste genügt nur, wenn sie
 * vollständig ist und festgeschriebene Stapel nicht ausschließt.
 */
async function festgeschriebeneZeitraeume(
  seite: FibuMandantSeite,
  liste: Stapelliste,
  status: Stapelstatus | undefined,
): Promise<FibuLeseErgebnis<PostedPeriod[]>> {
  const zeitraeume = (batches: Stapelliste['batches']) =>
    batches
      .filter((batch) => batch.status === 'POSTED')
      .map((batch) => ({
        unitName: batch.businessUnitName,
        from: batch.periodFrom,
        to: batch.periodTo,
      }));
  if (!liste.truncated && (status === undefined || status === 'POSTED')) {
    return { ok: true, daten: zeitraeume(liste.batches), requestId: null };
  }
  const posted: PostedPeriod[] = [];
  for (let nr = 1; ; nr += 1) {
    const teil = await fibuLesen(seite, ENDPUNKTE.stapelListeLesen, {
      query: { status: 'POSTED', ...seitenAbfrage(nr) },
    });
    if (!teil.ok) return teil;
    const { batches, total = 0, pageSize = 0 } = teil.daten;
    posted.push(...zeitraeume(batches));
    if (batches.length === 0 || nr >= listPageCount(total, pageSize)) {
      return { ok: true, daten: posted, requestId: teil.requestId };
    }
  }
}

function StatusFilter({
  clientId,
  status,
}: {
  clientId: string;
  status: Stapelstatus | undefined;
}) {
  return (
    <nav aria-label="Stapel nach Status filtern" className="flex flex-wrap gap-2 text-sm">
      <Link
        href={fibuHref(clientId, 'buchungen')}
        className={status ? 'btn-secondary' : 'btn-primary'}
        aria-current={status ? undefined : 'page'}
      >
        Alle
      </Link>
      {STATUSES.map((candidate) => (
        <Link
          key={candidate}
          href={fibuHref(clientId, `buchungen?status=${candidate}`)}
          className={status === candidate ? 'btn-primary' : 'btn-secondary'}
          aria-current={status === candidate ? 'page' : undefined}
        >
          {zustand(STAPEL_STATUS, candidate).text}
        </Link>
      ))}
    </nav>
  );
}

export default async function FibuBatchesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="buchungen" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="buchungen" title={TITEL}>
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const anfrage = await searchParams;
  const status = statusFilter(anfrage['status']);
  const monat = monatAus(anfrage['monat']);
  // Ohne eingerichtete Buchhaltung ist die Stapelliste leer; beide Abrufe zugleich
  // sparen in allen übrigen Fällen eine Wartezeit (FP-A9-14).
  const [uebersicht, liste] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    vorhandeneSeiteLesen(listenSeite(anfrage['seite']), (nr) =>
      fibuLesen(seite, ENDPUNKTE.stapelListeLesen, {
        query: { ...(status ? { status } : {}), ...seitenAbfrage(nr) },
      }),
    ),
  ]);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="buchungen"
      title={TITEL}
      zustand={zustand}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (uebersicht.daten.ledger === null) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="buchungen" title={TITEL}>
        <FibuNotSetUp clientId={id} />
      </FibuFrame>
    );
  }
  if (!liste.ok) return zustandSeite(liste.zustand);
  // Nur die Anlage braucht sie.
  const posted = rechte.book ? await festgeschriebeneZeitraeume(seite, liste.daten, status) : null;
  if (posted?.ok === false) return zustandSeite(posted.zustand);
  const { units, fiscalYears } = uebersicht.daten;
  const betriebe: NewBatchUnit[] = units
    .filter((unit) => unit.active)
    .map((unit) => ({
      id: unit.id,
      name: unit.name,
      fiscalYears: fiscalYears
        .filter((fiscalYear) => fiscalYear.businessUnitId === unit.id)
        .map((fiscalYear) => ({
          year: fiscalYear.year,
          startsOn: fiscalYear.startsOn,
          endsOn: fiscalYear.endsOn,
          bookingPeriodMode: fiscalYear.bookingPeriodMode,
          locked: fiscalYear.lockedAt !== null,
        })),
    }));
  const batches = liste.daten.batches;

  return (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="buchungen"
      title={TITEL}
      lead={LEAD}
    >
      {anfrage['geloescht'] === '1' ? (
        <p className="alert-success-sm" role="status">
          Der Stapel ist gelöscht. Seine Transaktionen sind wieder frei.
        </p>
      ) : null}
      <FreeTransactionsNotice clientId={id} daten={liste.daten.freeTransactions} />
      {posted ? (
        <NewBatchForm
          key={monat ?? ''}
          clientId={id}
          units={betriebe}
          today={berlinerKalendertag()}
          month={monat}
          unassigned={liste.daten.freeTransactions?.withoutBusinessUnit ?? 0}
          posted={posted.daten}
          buchungenHref={fibuHref(id, 'buchungen')}
        />
      ) : null}
      <StatusFilter clientId={id} status={status} />
      <Kuerzungshinweis umfang={liste.daten} einheit="Buchungsstapeln" />
      <Rollbereich label="Buchungsstapel" className="card">
        {batches.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted">
            Keine Buchungsstapel{status ? ' mit diesem Status' : ''}.
          </p>
        ) : (
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th className="th">Stapel</th>
                <th className="th">Betrieb</th>
                <th className="th">Zeitraum</th>
                <th className="th">Status</th>
                <th className="th text-right">Buchungen</th>
                <th className="th text-right">Offen</th>
                <th className="th">Erfasst · Prüfung · Festgeschrieben</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {batches.map((batch) => (
                <tr key={batch.id} className="hover:bg-gray-50">
                  <td className="px-3 py-2">
                    <Link
                      className="font-medium text-primary hover:underline"
                      href={fibuHref(id, `buchungen/${batch.id}`)}
                    >
                      {batch.label}
                    </Link>
                    {batch.requiresReview ? (
                      <span className="badge-yellow ml-2">Zweitprüfung</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-secondary">{batch.businessUnitName}</td>
                  <td className="px-3 py-2 tabular-nums text-secondary">
                    {zeitraum(batch.periodFrom, batch.periodTo)}
                  </td>
                  <td className="px-3 py-2">
                    <TonBadge zustand={zustand(STAPEL_STATUS, batch.status)} />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{batch.entryCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {batch.openWorkItems > 0 ? (
                      <span className="badge-yellow">{batch.openWorkItems}</span>
                    ) : (
                      '0'
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-secondary">
                    {batch.createdBy?.name ?? LEER} · {batch.submittedBy?.name ?? LEER} ·{' '}
                    {batch.postedBy?.name ?? LEER}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ListenSeiten umfang={liste.daten} basis={fibuHref(id, 'buchungen')} abfrage={{ status }} />
      </Rollbereich>
      <FibuDraftNotice />
    </FibuFrame>
  );
}
