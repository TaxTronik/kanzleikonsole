// =============================================================================
// Steuern: Umsatzsteuer-Voranmeldungen, Steuernebenrechnung,
// Erklärungs-Arbeitsstände, Ist-Versteuerung (F6, ADR 0016)
// Fachkatalog: FIBU-ELSTER-USTVA-001, ELSTER-PRIVACY-NOTICE-001 (Konsole); im
// Dienst FIBU-USTVA-001, FIBU-TAX-FACT-001, FIBU-RETURN-VAT-ANNUAL-001,
// FIBU-RETURN-OSS-001, FIBU-RETURN-ZM-001, FIBU-CASH-VAT-001,
// TAX-DEADLINE-WORKDAY-001 (ungeprüfte Entwürfe)
//
// Einstieg `fibuMandantSeite(id)`; Daten aus `voranmeldungenLesen` und
// `steuerUebersichtLesen` (fibu, je `query.jahr`), ELSTER-Stand (Bridge,
// Datenschutzhinweis) aus der Konsole. Ohne Buchhaltung (404 des Dienstes)
// zeigt die Seite den Hinweis zur Einrichtung. Jahr und Zeitraum der neuen
// Voranmeldung belegen `steuerdaten.ts` und `vorgaben.ts` vor: der letzte
// abgelaufene Zeitraum, auch wenn er im Vorjahr liegt. Übermittelt wird von hier aus nichts; das Detail einer Voranmeldung
// liegt unter `voranmeldung/[snapshotId]`.
// Quellstand: feat/fibu-modul @ 76ca3380 (`steuern/page.tsx`).
// =============================================================================

import type { SteuerUebersichtAntwortSchema } from '@taxtronik/fibu-contract';
import {
  ABGABE_ART,
  berlinerKalendertag,
  betrag,
  kalendertag,
  LEER,
  SNAPSHOT_STATUS,
  STEUERART,
  text,
  VORANMELDUNG_TURNUS,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import { isElsterConfigured } from '@taxtronik/elster';
import Link from 'next/link';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { elsterPrivacyStatusTx } from '@/server/elster/privacy-notice';
import { FilterForm } from '@/components/filter-form';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuMandantSeite, fibuTenantLesen } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
  type FibuRechte,
} from '../_components/fibu-frame';
import { VatReturnRequestForm } from '../_components/request-forms';
import { SnapshotTable } from '../_components/snapshot-table';
import {
  AndereEntwuerfe,
  NichtFestgeschrieben,
  VorjahressummeOffen,
} from './_components/steuer-hinweise';
import { steuerdatenLesen } from './_components/steuerdaten';
import { ElsterPrivacyPanel, VatAdvanceRequestForm } from './_components/vat-advance-forms';
import { VatAdvanceTable, type Voranmeldungen } from './_components/vat-advance-table';
import type { ElsterState } from './_components/vat-return-state';
import {
  JAHR_MAX,
  JAHR_MIN,
  quartalVorgabe,
  vorgabeZeitraum,
  zeitraumOptionen,
} from './_components/vorgaben';

type SteuerUebersicht = z.output<typeof SteuerUebersichtAntwortSchema>;

function VatAdvanceSection({
  clientId,
  overview,
  snapshots,
  elster,
  rechte,
}: {
  clientId: string;
  overview: Voranmeldungen;
  snapshots: SteuerUebersicht['snapshots'];
  elster: ElsterState;
  rechte: FibuRechte;
}) {
  const vatYear = overview.vatYear;
  const turnus = vatYear?.filingMode === 'MONTHLY' || vatYear?.filingMode === 'QUARTERLY';
  return (
    <Rollbereich labelledBy="fibu-vat-advance-title" className="card">
      <div className="space-y-3 px-4 pt-4">
        <h2 id="fibu-vat-advance-title" className="text-base font-semibold text-primary">
          Umsatzsteuer-Voranmeldungen {overview.year}
        </h2>
        {vatYear ? (
          <p className="text-sm text-secondary">
            Voranmeldungszeitraum {text(VORANMELDUNG_TURNUS, vatYear.filingMode)}
            {vatYear.durationExtension
              ? ', mit Dauerfristverlängerung'
              : ', ohne Dauerfristverlängerung'}
            {vatYear.specialPrepaymentBase
              ? `; erfasste Vorjahressumme ${betrag(vatYear.specialPrepaymentBase)}`
              : ''}
            . Fälligkeiten nach Werktagsverschiebung sind Kontrollvorschläge.
            {overview.holidayNote ? ` ${overview.holidayNote}.` : ''}
          </p>
        ) : null}
        {rechte.admin ? <VorjahressummeOffen clientId={clientId} overview={overview} /> : null}
        {rechte.book && turnus ? (
          <VatAdvanceRequestForm
            key={overview.year}
            clientId={clientId}
            options={zeitraumOptionen(overview.rows)}
            defaultValue={vorgabeZeitraum(overview.rows)}
          />
        ) : null}
        <ElsterPrivacyPanel elster={elster} />
      </div>
      <VatAdvanceTable clientId={clientId} overview={overview} darfVerwalten={rechte.admin} />
      <AndereEntwuerfe
        clientId={clientId}
        jahr={overview.year}
        entwuerfe={overview.otherDrafts}
        snapshots={snapshots}
      />
    </Rollbereich>
  );
}

function FactsTable({ tax }: { tax: SteuerUebersicht }) {
  if (tax.facts.length === 0) {
    return (
      <p className="px-4 py-6 text-sm text-muted">
        Keine Steuerfakten {tax.year}; sie entstehen beim Festschreiben.
      </p>
    );
  }
  return (
    <table className="mt-2 w-full min-w-[44rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th">Zeitraum</th>
          <th className="th">Art</th>
          <th className="th">Kennzahl</th>
          <th className="th">Land</th>
          <th className="th text-right">Bemessungsgrundlage</th>
          <th className="th text-right">Steuer</th>
          <th className="th text-right">Fakten</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {tax.facts.map((fact) => (
          <tr
            key={`${fact.reportingPeriod}:${fact.taxKind}:${fact.formField}:${fact.jurisdiction}`}
          >
            <td className="px-3 py-1 tabular-nums">{fact.reportingPeriod}</td>
            <td className="px-3 py-1">{text(STEUERART, fact.taxKind)}</td>
            <td className="px-3 py-1 font-mono">{fact.formField ?? LEER}</td>
            <td className="px-3 py-1">{fact.jurisdiction}</td>
            <td className="px-3 py-1 text-right tabular-nums">{betrag(fact.netAmount)}</td>
            <td className="px-3 py-1 text-right tabular-nums">{betrag(fact.taxAmount)}</td>
            <td className="px-3 py-1 text-right tabular-nums">{fact.count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CashVat({ tax }: { tax: SteuerUebersicht }) {
  return (
    <section className="card p-4" aria-labelledby="fibu-cash-vat-title">
      <h2 id="fibu-cash-vat-title" className="text-base font-semibold text-primary">
        Ist-Versteuerung
      </h2>
      {tax.cashVatApprovals.length === 0 ? (
        <p className="text-sm text-muted">
          Keine Gestattung erfasst: Es gilt die Soll-Versteuerung (FIBU-CASH-VAT-001).
        </p>
      ) : (
        <ul className="text-sm">
          {tax.cashVatApprovals.map((approval) => (
            <li key={approval.id ?? `${approval.validFrom}:${approval.authorityReference}`}>
              Gestattung {approval.authorityReference || 'ohne Nachweis'} vom{' '}
              {kalendertag(approval.grantedOn)}, gültig ab {kalendertag(approval.validFrom)}
              {approval.validTo ? ` bis ${kalendertag(approval.validTo)}` : ''}
              {approval.authorityReference ? null : (
                <span className="block text-amber-800 dark:text-amber-200">
                  Bescheid oder Aktenzeichen fehlt: Umsätze in diesem Zeitraum lassen sich erst
                  festschreiben, wenn der Nachweis ergänzt ist.
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Warum die Seite ohne Angabe das Vorjahr zeigt, mit dem Weg ins laufende Jahr. */
function VorjahrHinweis({
  clientId,
  jahr,
  laufendesJahr,
}: {
  clientId: string;
  jahr: number;
  laufendesJahr: number | null;
}) {
  if (laufendesJahr === null) return null;
  return (
    <p className="text-sm text-secondary">
      Gezeigt ist {jahr}: Dort liegt der letzte abgelaufene Voranmeldungszeitraum.{' '}
      <Link className="underline" href={fibuHref(clientId, `steuern?year=${laufendesJahr}`)}>
        {laufendesJahr} anzeigen
      </Link>
    </p>
  );
}

function YearForm({ year }: { year: number }) {
  return (
    <FilterForm werte={year} className="flex items-end gap-2">
      <label className="label" htmlFor="fibu-tax-year">
        Jahr
        <input
          id="fibu-tax-year"
          name="year"
          type="number"
          min={JAHR_MIN}
          max={JAHR_MAX}
          className="input mt-1 block w-28"
          defaultValue={year}
        />
      </label>
      <button type="submit" className="btn-secondary">
        Anzeigen
      </button>
    </FilterForm>
  );
}

export default async function FibuSteuernPage({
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
      <FibuMandantZustand clientId={id} section="steuern" title="Steuern" zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="steuern" title="Steuern">
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const {
    jahr: year,
    vat,
    tax,
    laufendesJahr,
  } = await steuerdatenLesen(seite, (await searchParams)['year'], new Date());
  const title = `Steuern ${year}`;
  const gestoert = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="steuern"
      title={title}
      zustand={zustand}
    />
  );
  if (!vat.ok) return gestoert(vat.zustand);
  if (!tax.ok) return gestoert(tax.zustand);
  const { tenantId, staffId } = seite.session.user;
  const privacy = await fibuTenantLesen(seite, (tx) =>
    elsterPrivacyStatusTx(tx, { tenantId, actorId: staffId }),
  );
  const elster: ElsterState = { configured: isElsterConfigured(), ...privacy };

  return (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="steuern"
      title={title}
      lead="Umsatzsteuerliche Meldungen umfassen alle Betriebe des Mandanten."
    >
      {vat.daten === null || tax.daten === null ? (
        <FibuNotSetUp clientId={id} />
      ) : (
        <>
          <YearForm year={year} />
          <VorjahrHinweis clientId={id} jahr={year} laufendesJahr={laufendesJahr} />
          <NichtFestgeschrieben
            clientId={id}
            offen={tax.daten.unpostedTransactions}
            zeitraum={`im Jahr ${year}`}
          />
          <VatAdvanceSection
            clientId={id}
            overview={vat.daten}
            snapshots={tax.daten.snapshots}
            elster={elster}
            rechte={rechte}
          />
          {rechte.book ? (
            <VatReturnRequestForm
              key={year}
              clientId={id}
              defaultYear={year}
              defaultQuarter={quartalVorgabe(year, berlinerKalendertag())}
            />
          ) : null}
          <Rollbereich labelledBy="fibu-facts-title" className="card">
            <h2 id="fibu-facts-title" className="px-4 pt-4 text-base font-semibold text-primary">
              Steuernebenrechnung (festgeschrieben)
            </h2>
            <FactsTable tax={tax.daten} />
          </Rollbereich>
          <SnapshotTable
            title="Erklärungen und Meldungen (Arbeitsstände)"
            snapshots={tax.daten.snapshots}
            olderOmitted={tax.daten.olderSnapshotsOmitted}
          />
          <CashVat tax={tax.daten} />
          <p className="text-xs text-muted">
            {text(ABGABE_ART, 'VAT_ANNUAL')}: Arbeitskopie, nicht übermittelt. Status:{' '}
            <TonBadge zustand={zustand(SNAPSHOT_STATUS, 'DRAFT')} /> bis zur Prüfung.
          </p>
          <FibuDraftNotice />
        </>
      )}
    </FibuFrame>
  );
}
