// =============================================================================
// Finanzbuchführung eines Mandanten: Übersicht und Einrichtung (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-UNIT-001,
// FIBU-POST-FOUREYES-001 (ungeprüfte Entwürfe)
//
// Einstieg `fibuMandantSeite(id)`: Mandantenzugriff, Modul `fibu`, Dienst
// eingerichtet, Akteur mit `cli`. Daten aus `uebersichtLesen` (fibu); ohne
// Buchhaltung (`ledger: null`) zeigt die Seite die Einrichtung für Personen
// mit dem Recht „Verwalten“. Kalenderjahre ohne Umsatzsteuerjahr und eine gestörte
// Prüfkette nennt sie mit dem nächsten Schritt (`uebersicht-hinweise.tsx`).
// Quellstand: feat/fibu-modul @ 76ca3380.
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import {
  berlinerKalendertag,
  FAELLIGKEIT,
  kalendertag,
  MONATE,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import { TonBadge } from '@/components/fibu/zustand';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from './_components/fibu-frame';
import { FreeTransactionsNotice } from './_components/free-transactions';
import { SetupForm } from './_components/setup-form';
import {
  FehlendeUmsatzsteuerjahre,
  GestattungOhneNachweis,
  PruefketteGestoert,
  PruefketteStand,
} from './_components/uebersicht-hinweise';

function Kpi({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Link href={href} className="card block p-4 hover:bg-gray-50">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums text-primary">{value}</p>
    </Link>
  );
}

export default async function FibuOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="" title="Übersicht" zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="" title="Übersicht">
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const gelesen = await fibuLesen(seite, ENDPUNKTE.uebersichtLesen);
  if (!gelesen.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section=""
        title="Übersicht"
        zustand={gelesen.zustand}
      />
    );
  }
  const overview = gelesen.daten;
  const heute = berlinerKalendertag();

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="" title="Übersicht">
      {overview.ledger === null ? (
        rechte.admin ? (
          <SetupForm
            clientId={id}
            clientName={mandant.name}
            defaultYear={Number(heute.slice(0, 4))}
          />
        ) : (
          <p className="alert-info" role="status">
            Die Buchhaltung ist noch nicht eingerichtet. Einrichten darf, wer das Recht „Verwalten“
            hat.
          </p>
        )
      ) : (
        <>
          <PruefketteGestoert clientId={id} stand={overview.auditTrail} />
          <section aria-labelledby="fibu-kpis" className="space-y-3">
            <h2 id="fibu-kpis" className="sr-only">
              Kennzahlen
            </h2>
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-7">
              <Kpi
                label="Stapel im Entwurf"
                value={overview.batches.DRAFT}
                href={fibuHref(id, 'buchungen?status=DRAFT')}
              />
              <Kpi
                label="Stapel in Prüfung"
                value={overview.batches.REVIEW}
                href={fibuHref(id, 'buchungen?status=REVIEW')}
              />
              <Kpi
                label="Festgeschrieben"
                value={overview.batches.POSTED}
                href={fibuHref(id, 'buchungen?status=POSTED')}
              />
              <Kpi
                label="Offene Transaktionen"
                value={overview.openWorkItems}
                href={fibuHref(id, 'buchungen')}
              />
              <Kpi
                label="Ohne Stapel"
                value={overview.freeTransactions?.count ?? 0}
                href={fibuHref(id, 'buchungen')}
              />
              <Kpi label="Belege" value={overview.documents} href={fibuHref(id, 'belege')} />
              <Kpi
                label="Offene Prüfbefunde"
                value={overview.openFindings}
                href={fibuHref(id, 'pruefung')}
              />
            </div>
            <FreeTransactionsNotice clientId={id} daten={overview.freeTransactions} />
            <GestattungOhneNachweis
              clientId={id}
              anzahl={overview.cashVatApprovalsWithoutEvidence}
            />
            {overview.failedJobs > 0 ? (
              <p className="alert-error-sm" role="alert">
                {overview.failedJobs} Export(e) fehlgeschlagen.{' '}
                <Link className="underline" href={fibuHref(id, 'jahresabschluss')}>
                  Zum Jahresabschluss
                </Link>
              </p>
            ) : null}
          </section>

          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="card p-5">
              <h2 className="mb-3 text-base font-semibold text-primary">Betriebe</h2>
              <ul className="divide-y divide-border-subtle text-sm">
                {overview.units.map((unit) => {
                  const years = overview.fiscalYears.filter((fy) => fy.businessUnitId === unit.id);
                  return (
                    <li key={unit.id} className="py-2">
                      <p className="font-medium text-primary">
                        {unit.name}
                        {!unit.active ? <span className="badge-gray ml-2">inaktiv</span> : null}
                      </p>
                      <p className="text-xs text-muted">
                        Wirtschaftsjahr ab 1. {MONATE[unit.fiscalYearStartMonth - 1]} ·{' '}
                        {unit.profitMethod === 'EUER' ? 'EÜR' : unit.profitMethod} · DATEV{' '}
                        {unit.datevConsultantNumber && unit.datevClientNumber
                          ? `${unit.datevConsultantNumber}/${unit.datevClientNumber}`
                          : 'ohne Kopfdaten'}
                      </p>
                      <p className="text-xs text-secondary">
                        {years.length === 0
                          ? 'Kein Wirtschaftsjahr angelegt'
                          : years
                              .map(
                                (fy) =>
                                  `${fy.year}: ${kalendertag(fy.startsOn)}–${kalendertag(fy.endsOn)}${fy.lockedAt ? ' (gesperrt)' : ''}`,
                              )
                              .join(' · ')}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-xs text-muted">
                {overview.accountCount} aktive Konten ({overview.chartId}) ·{' '}
                <Link className="underline" href={fibuHref(id, 'einstellungen')}>
                  Einstellungen
                </Link>
              </p>
            </div>

            <div className="card p-5">
              <h2 className="mb-1 text-base font-semibold text-primary">Nächste Fristen</h2>
              <p className="mb-3 text-xs text-muted">{overview.holidayNote}</p>
              <FehlendeUmsatzsteuerjahre
                clientId={id}
                jahre={overview.vatYearsMissing}
                darfVerwalten={rechte.admin}
              />
              {overview.deadlines.length === 0 ? (
                <p className="text-sm text-muted">Keine Fristen im Zeitraum.</p>
              ) : (
                <Rollbereich label="Nächste Fristen">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-default">
                        <th className="th">Frist</th>
                        <th className="th">Zeitraum</th>
                        <th className="th">Fällig</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {overview.deadlines.map((deadline) => (
                        <tr key={deadline.id}>
                          <td className="px-3 py-2 text-primary">{deadline.label}</td>
                          <td className="px-3 py-2 text-secondary">{deadline.period}</td>
                          <td className="px-3 py-2 tabular-nums">
                            {kalendertag(deadline.dueDate)}{' '}
                            <TonBadge zustand={zustand(FAELLIGKEIT, deadline.timing)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Rollbereich>
              )}
              <p className="mt-3 text-xs text-muted">
                Nur Kalenderdaten; die eigene organisatorische Fristenkontrolle bleibt maßgeblich.
              </p>
            </div>
          </section>
          <PruefketteStand stand={overview.auditTrail} />
          <FibuDraftNotice />
        </>
      )}
    </FibuFrame>
  );
}
