// =============================================================================
// Jahresabschluss: Wirtschaftsjahre, EÜR und Exporte (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001 (Konsole); im Dienst
// FIBU-UNIT-001, FIBU-PERIOD-LOCK-001, FIBU-EUER-001, FIBU-EXPORT-DATEV-001,
// FIBU-EXPORT-GOBD-001, FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, jahresabschluss/page.tsx).
// Wirtschaftsjahre je Betrieb (`uebersichtLesen`) mit offenen Stapeln und
// Sperre (`jahresabschlussLesen`), die EÜR je Betrieb, Exporte als Aufträge an
// den Worker von fibu. Ein fertiger Export liegt nach der Abholung als
// Dokument in der Ablage der Konsole: Die Exportzeile nennt es (`dokument`),
// die Seite zeigt Titel und Download nur mit Bindung in
// `fibu_document_reference` (`../belege/dokumente.ts`). Dateien, die die
// Konsole bei der Abholung endgültig abgewiesen hat, listet
// `abholungAbweisungenLesen`. Ein gescheiterter Exportauftrag zeigt seit E3 den
// festen Text zu seinem Fehlercode aus dem Vertrag (`fehlercode`,
// `auftragFehlerText` in server/fibu/zustand.ts), nie einen Text des Dienstes.
// Vorbelegungen: `./vorgaben.ts`.
// =============================================================================

import {
  ENDPUNKTE,
  type ExporteAntwortSchema,
  type JahresabschlussAntwortSchema,
  type UebersichtAntwortSchema,
} from '@taxtronik/fibu-contract';
import {
  ABWEISUNGSGRUND,
  AUFTRAG_STATUS,
  berlinerKalendertag,
  EXPORT_ART,
  kalendertag,
  text,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { auftragFehlerText } from '@/server/fibu/zustand';
import {
  fibuLesen,
  fibuLesenOptional,
  fibuMandantSeite,
  fibuTenantLesen,
} from '@/server/fibu/seite';
import { listenSeite, seitenAbfrage, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { CreateFiscalYearForm, LockFiscalYearButton } from '../_components/fiscal-year-forms';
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
import { Kuerzungshinweis, ListenSeiten } from '../_components/listen-seiten';
import { EuerRequestForm, ExportRequestForm, type UnitOption } from '../_components/request-forms';
import { SnapshotTable } from '../_components/snapshot-table';
import {
  dokumentDownloadHref,
  dokumentHref,
  dokumenteZuReferenzenTx,
  referenzSchluessel,
  type KonsoleDokument,
} from '../belege/dokumente';
import { AbweisungenTable, type Abweisung } from './abweisungen';
import { euerJahrVorgabe, exportZeitraumVorgabe, neuesWirtschaftsjahrVorgabe } from './vorgaben';

type Uebersicht = z.output<typeof UebersichtAntwortSchema>;
type Jahresabschluss = z.output<typeof JahresabschlussAntwortSchema>;
type Exporte = z.output<typeof ExporteAntwortSchema>;
type ExportZeile = Exporte['exports'][number];

const TITEL = 'Jahresabschluss und Exporte';

function FiscalYears({
  clientId,
  stamm,
  abschluss,
  rechte,
}: {
  clientId: string;
  stamm: Uebersicht;
  abschluss: Jahresabschluss;
  rechte: FibuRechte;
}) {
  const unitName = new Map(stamm.units.map((unit) => [unit.id, unit.name]));
  const status = new Map(abschluss.fiscalYearStatus.map((row) => [row.fiscalYearId, row]));
  return (
    <section className="card overflow-x-auto" aria-labelledby="fibu-fy-title">
      <h2 id="fibu-fy-title" className="px-4 pt-4 text-base font-semibold text-primary">
        Wirtschaftsjahre
      </h2>
      <table className="mt-2 w-full min-w-[56rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Betrieb</th>
            <th className="th">Jahr</th>
            <th className="th">Zeitraum</th>
            <th className="th text-right">Offene Stapel</th>
            <th className="th text-right">Festgeschriebene Buchungen</th>
            <th className="th">Sperre</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {stamm.fiscalYears.map((fiscalYear) => (
            <tr key={fiscalYear.id}>
              <td className="px-3 py-2">{unitName.get(fiscalYear.businessUnitId) ?? '–'}</td>
              <td className="px-3 py-2 tabular-nums">{fiscalYear.year}</td>
              <td className="px-3 py-2 tabular-nums">
                {kalendertag(fiscalYear.startsOn)}–{kalendertag(fiscalYear.endsOn)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {status.get(fiscalYear.id)?.openBatches ?? 0}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {status.get(fiscalYear.id)?.postedEntries ?? 0}
              </td>
              <td className="px-3 py-2">
                {fiscalYear.lockedAt ? (
                  <span className="badge-gray" title={fiscalYear.lockReason ?? undefined}>
                    gesperrt
                  </span>
                ) : rechte.admin ? (
                  <LockFiscalYearButton
                    clientId={clientId}
                    fiscalYearId={fiscalYear.id}
                    label={`${fiscalYear.year}`}
                  />
                ) : (
                  <span className="badge-green">offen</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ExportArchiv({
  job,
  dokument,
}: {
  job: ExportZeile;
  dokument: KonsoleDokument | undefined;
}) {
  if (dokument) {
    return (
      <>
        <a className="underline" href={dokumentDownloadHref(dokument)}>
          Herunterladen
        </a>
        <a className="ml-2 text-muted underline" href={dokumentHref(dokument)}>
          {dokument.titel}
        </a>
      </>
    );
  }
  if (job.abweisung) {
    return (
      <span className="badge-red" title={zeitpunktBerlin(job.abweisung.abgewiesenAm)}>
        Archiv abgewiesen ({text(ABWEISUNGSGRUND, job.abweisung.grund)})
      </span>
    );
  }
  if (job.dokument) return <span className="text-muted">Nicht in der Ablage gefunden</span>;
  return <span className="text-muted">{job.archiveSha256 ? 'Ablage ausstehend' : '–'}</span>;
}

function ExportsTable({
  exports,
  unitName,
  ablage,
}: {
  exports: readonly ExportZeile[];
  unitName: Map<string, string>;
  ablage: Map<string, KonsoleDokument>;
}) {
  if (exports.length === 0) {
    return <p className="px-4 py-6 text-sm text-muted">Noch keine Exporte angefordert.</p>;
  }
  return (
    <table className="mt-2 w-full min-w-[60rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th">Export</th>
          <th className="th">Zeitraum</th>
          <th className="th">Status</th>
          <th className="th">Angefordert</th>
          <th className="th">Archiv (SHA-256)</th>
          <th className="th">Ablage</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {exports.map((job) => (
          <tr key={job.id}>
            <td className="px-3 py-2">
              {text(EXPORT_ART, job.exportType)}
              {job.businessUnitId ? (
                <span className="block text-xs text-muted">
                  {unitName.get(job.businessUnitId) ?? ''}
                </span>
              ) : null}
            </td>
            <td className="px-3 py-2 tabular-nums">
              {kalendertag(job.periodFrom)}–{kalendertag(job.periodTo)}
            </td>
            <td className="px-3 py-2">
              <TonBadge zustand={zustand(AUFTRAG_STATUS, job.status)} />
              {job.fehlercode ? (
                <span className="mt-1 block text-xs text-red-700" data-fehlercode={job.fehlercode}>
                  {auftragFehlerText(job.fehlercode)}
                </span>
              ) : null}
            </td>
            <td className="px-3 py-2 text-xs text-muted">
              {zeitpunktBerlin(job.createdAt)}
              {job.createdBy?.name ? ` · ${job.createdBy.name}` : ''}
            </td>
            <td className="px-3 py-2 font-mono text-xs text-muted">
              {job.archiveSha256 ? `${job.archiveSha256.slice(0, 16)}…` : '–'}
            </td>
            <td className="px-3 py-2 text-xs">
              <ExportArchiv
                job={job}
                dokument={job.dokument ? ablage.get(referenzSchluessel(job.dokument)) : undefined}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function unitOptions(stamm: Uebersicht): UnitOption[] {
  return stamm.units.map((unit) => ({
    id: unit.id,
    name: unit.name,
    datevReady: Boolean(unit.datevConsultantNumber && unit.datevClientNumber),
  }));
}

function YearEnd({
  clientId,
  stamm,
  abschluss,
  exporte,
  abweisungen,
  ablage,
  rechte,
}: {
  clientId: string;
  stamm: Uebersicht;
  abschluss: Jahresabschluss;
  exporte: Exporte;
  abweisungen: readonly Abweisung[];
  ablage: Map<string, KonsoleDokument>;
  rechte: FibuRechte;
}) {
  const heute = berlinerKalendertag();
  const units = unitOptions(stamm);
  const unitName = new Map(units.map((unit) => [unit.id, unit.name]));
  const zeitraum = exportZeitraumVorgabe(stamm.fiscalYears, heute);
  return (
    <>
      <FiscalYears clientId={clientId} stamm={stamm} abschluss={abschluss} rechte={rechte} />
      {rechte.admin ? (
        <section className="card p-4" aria-label="Wirtschaftsjahr anlegen">
          <CreateFiscalYearForm
            clientId={clientId}
            units={units}
            defaultYear={neuesWirtschaftsjahrVorgabe(heute)}
          />
        </section>
      ) : null}
      <section className="card space-y-3 p-4" aria-labelledby="fibu-euer-title">
        <h2 id="fibu-euer-title" className="text-base font-semibold text-primary">
          Einnahmenüberschussrechnung
        </h2>
        <p className="text-xs text-muted">
          Je Betrieb über dessen Wirtschaftsjahr, nach Zahlungstagen. Die Zeilen der Anlage EÜR sind
          bewusst nicht belegt (FIBU-EUER-001).
        </p>
        {rechte.book ? (
          <EuerRequestForm
            clientId={clientId}
            units={units}
            defaultYear={euerJahrVorgabe(stamm.fiscalYears, units[0]?.id, heute)}
          />
        ) : null}
      </section>
      <SnapshotTable title="EÜR-Arbeitsstände" snapshots={abschluss.euerSnapshots} />
      <section className="card space-y-3 p-4" aria-labelledby="fibu-export-title">
        <h2 id="fibu-export-title" className="text-base font-semibold text-primary">
          Exporte
        </h2>
        {rechte.post ? (
          <ExportRequestForm
            clientId={clientId}
            units={units}
            defaultFrom={zeitraum.von}
            defaultTo={zeitraum.bis}
          />
        ) : (
          <p className="text-xs text-muted">Exporte fordert an, wer festschreiben darf.</p>
        )}
        <Kuerzungshinweis umfang={exporte} einheit="Exporten" />
        <div className="overflow-x-auto">
          <ExportsTable exports={exporte.exports} unitName={unitName} ablage={ablage} />
        </div>
        <ListenSeiten umfang={exporte} basis={fibuHref(clientId, 'jahresabschluss')} />
        <p className="text-xs text-muted">
          Transparente Arbeitsformate, keine zertifizierten Formate. Fertige Archive liegen nach der
          Abholung in der Ablage des Mandanten; maßgeblich ist der SHA-256 des Archivs.
        </p>
      </section>
      <AbweisungenTable eintraege={abweisungen} />
      <FibuDraftNotice />
    </>
  );
}

export default async function FibuYearEndPage({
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
      <FibuMandantZustand
        clientId={id}
        section="jahresabschluss"
        title={TITEL}
        zustand={seite.zustand}
      />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="jahresabschluss" title={TITEL}>
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const wunsch = listenSeite((await searchParams)['seite']);
  // Beide Abrufe antworten ohne Buchhaltung mit 404 (→ null). `jahresabschlussLesen`
  // nennt nur die neuesten Exporte; alle blättert `exporteLesen`.
  const [uebersicht, abschluss, exporte, abweisungen] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesenOptional(seite, ENDPUNKTE.jahresabschlussLesen),
    vorhandeneSeiteLesen(wunsch, (nr) =>
      fibuLesenOptional(seite, ENDPUNKTE.exporteLesen, { query: seitenAbfrage(nr) }),
    ),
    fibuLesen(seite, ENDPUNKTE.abholungAbweisungenLesen),
  ]);
  const zustandSeite = (fehler: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="jahresabschluss"
      title={TITEL}
      zustand={fehler}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!abschluss.ok) return zustandSeite(abschluss.zustand);
  if (!exporte.ok) return zustandSeite(exporte.zustand);
  if (!abweisungen.ok) return zustandSeite(abweisungen.zustand);
  if (uebersicht.daten.ledger === null || abschluss.daten === null || exporte.daten === null) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="jahresabschluss" title={TITEL}>
        <FibuNotSetUp clientId={id} />
      </FibuFrame>
    );
  }
  const { exports } = exporte.daten;
  const ablage = await fibuTenantLesen(seite, (tx) =>
    dokumenteZuReferenzenTx(
      tx,
      { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId },
      exports.flatMap((job) => (job.dokument ? [job.dokument] : [])),
    ),
  );

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="jahresabschluss" title={TITEL}>
      <YearEnd
        clientId={id}
        stamm={uebersicht.daten}
        abschluss={abschluss.daten}
        exporte={exporte.daten}
        abweisungen={abweisungen.daten.eintraege}
        ablage={ablage}
        rechte={rechte}
      />
    </FibuFrame>
  );
}
