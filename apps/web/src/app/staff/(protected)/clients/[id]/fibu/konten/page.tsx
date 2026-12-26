// =============================================================================
// Kontenplan und Kontoblatt (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-CHART-001,
// FIBU-POST-IMMUTABLE-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, konten/page.tsx). Konten des eigenen
// Kontenrahmens mit festgeschriebenen Summen (`kontenLesen`); das Kontoblatt
// zeigt die festgeschriebenen Zeilen eines Wirtschaftsjahres mit laufendem
// Saldo (`kontoblattLesen`), 1000 je Seite; Summen und Endsaldo gelten für das ganze
// Wirtschaftsjahr. Auswahl über die Adresse (GET): `fy` (Wirtschaftsjahr), `account`
// (Kontonummer), `q` (Suche), `used=1`, `seite` (Seite des Kontoblatts), `liste` (Seite
// der Kontenliste).
//
// Ein Wirtschaftsjahr gehört zu einem Betrieb (FIBU-UNIT-001). Kontenliste und Kontoblatt
// gelten für dasselbe Jahr und nennen es mit seinem Betrieb (FP-A2-14). Suche (Nummer
// beginnt mit / Name enthält) und „nur bebuchte Konten“ filtern die Liste wie der
// Quellstand, hier in der Seite; geblättert wird im Ergebnis.
// =============================================================================

import Link from 'next/link';
import {
  ENDPUNKTE,
  KontoblattPfadSchema,
  type KontenAntwortSchema,
  type KontoblattAntwortSchema,
} from '@taxtronik/fibu-contract';
import { berlinerKalendertag, betrag, kalendertag, text } from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { FilterForm } from '@/components/filter-form';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { listenAusschnitt, listenSeite, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import { fibuLesen, fibuLesenOptional, fibuMandantSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { fmtNumber } from '@/lib/fmt';
import { KONTO_ART } from '../_components/bezeichnungen';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
} from '../_components/fibu-frame';
import { Kuerzungshinweis, ListenSeiten } from '../_components/listen-seiten';
import { kontenFiltern, NULL_SUMME, wirtschaftsjahrText, wirtschaftsjahrWaehlen } from './filter';

type Search = Record<string, string | string[] | undefined>;
type Kontoblatt = z.output<typeof KontoblattAntwortSchema>;
type Konten = z.output<typeof KontenAntwortSchema>;

const TITEL = 'Konten';
const ZEILEN_JE_SEITE = 200;

const einzeln = (wert: string | string[] | undefined) => (typeof wert === 'string' ? wert : '');

function LedgerTable({
  ledger,
  betrieb,
  clientId,
  abfrage,
}: {
  ledger: Kontoblatt;
  /** Betrieb des Wirtschaftsjahres. */
  betrieb: string | undefined;
  clientId: string;
  /** Auswahl der Adresse, die beim Blättern bestehen bleibt. */
  abfrage: Readonly<Record<string, string | undefined>>;
}) {
  // Der Übertrag ist der Saldo vor der ersten Zeile dieser Seite.
  const uebertrag = (ledger.page ?? 1) > 1 ? ledger.openingBalance : undefined;
  return (
    <Rollbereich labelledBy="fibu-ledger-title" className="card">
      <h2 id="fibu-ledger-title" className="px-4 pt-4 text-base font-semibold text-primary">
        Kontoblatt {ledger.accountCode} {ledger.accountName} · Wirtschaftsjahr{' '}
        {wirtschaftsjahrText({ ...ledger.fiscalYear, businessUnitName: betrieb })}
      </h2>
      <div className="px-4 pt-2 empty:hidden">
        <Kuerzungshinweis umfang={ledger} einheit="Buchungszeilen" />
      </div>
      {ledger.lines.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted">Keine festgeschriebenen Buchungen.</p>
      ) : (
        <table className="mt-2 w-full min-w-[52rem] text-sm">
          <thead>
            <tr className="border-b border-default bg-gray-50">
              <th className="th">Nr.</th>
              <th className="th">Datum</th>
              <th className="th">Beleg</th>
              <th className="th">Text</th>
              <th className="th text-right">Soll</th>
              <th className="th text-right">Haben</th>
              <th className="th text-right">Saldo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {uebertrag !== undefined ? (
              <tr className="text-secondary">
                <td className="px-3 py-1" colSpan={6}>
                  Übertrag von der vorigen Seite
                </td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(uebertrag)}</td>
              </tr>
            ) : null}
            {ledger.lines.map((line, index) => (
              <tr key={`${line.entryId}:${index}`}>
                <td className="px-3 py-1 tabular-nums">{line.journalNumber ?? '–'}</td>
                <td className="px-3 py-1 tabular-nums">{kalendertag(line.postingDate)}</td>
                <td className="px-3 py-1 font-mono text-xs">
                  <Link
                    className="hover:underline"
                    href={fibuHref(clientId, `buchungen/${encodeURIComponent(line.batchId)}`)}
                  >
                    {line.reference}
                  </Link>
                </td>
                <td className="px-3 py-1">
                  {line.description}
                  {line.reversal ? <span className="badge-purple ml-2">Storno</span> : null}
                </td>
                <td className="px-3 py-1 text-right tabular-nums">
                  {line.debit !== NULL_SUMME ? betrag(line.debit) : ''}
                </td>
                <td className="px-3 py-1 text-right tabular-nums">
                  {line.credit !== NULL_SUMME ? betrag(line.credit) : ''}
                </td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(line.balance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-default font-semibold">
              <td className="px-3 py-2" colSpan={4}>
                Summe des Wirtschaftsjahres
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{betrag(ledger.totalDebit)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{betrag(ledger.totalCredit)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{betrag(ledger.balance)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <ListenSeiten umfang={ledger} basis={fibuHref(clientId, 'konten')} abfrage={abfrage} />
    </Rollbereich>
  );
}

/** Kontenliste des gewählten Wirtschaftsjahres, seitenweise. */
function Kontenliste({
  konten,
  clientId,
  auswahl,
  gewuenschteSeite,
}: {
  konten: Konten;
  clientId: string;
  auswahl: { fy: string; q: string; nurBebucht: boolean; account: string | undefined };
  gewuenschteSeite: number;
}) {
  const { umfang, eintraege } = listenAusschnitt(
    kontenFiltern(konten.accounts, auswahl.q, auswahl.nurBebucht),
    gewuenschteSeite,
    ZEILEN_JE_SEITE,
  );
  const filter = { fy: auswahl.fy, q: auswahl.q, used: auswahl.nurBebucht ? '1' : '' };
  const kontoblattHref = (code: string) => {
    const ziel = new URLSearchParams({ account: code });
    for (const [name, wert] of Object.entries(filter)) if (wert) ziel.set(name, wert);
    if ((umfang.page ?? 1) > 1) ziel.set('liste', String(umfang.page));
    return `${fibuHref(clientId, 'konten')}?${ziel}`;
  };
  return (
    <Rollbereich labelledBy="fibu-accounts-title" className="card">
      <h2 id="fibu-accounts-title" className="px-4 pt-4 text-base font-semibold text-primary">
        {konten.fiscalYear
          ? `Konten · Wirtschaftsjahr ${wirtschaftsjahrText(konten.fiscalYear)}`
          : 'Konten'}
      </h2>
      <p className="px-4 pt-1 text-sm text-muted">
        {konten.fiscalYear
          ? 'Soll und Haben sind die festgeschriebenen Summen dieses Wirtschaftsjahres und Betriebs.'
          : 'Noch kein Wirtschaftsjahr angelegt; festgeschriebene Summen gibt es erst danach.'}
      </p>
      <div className="px-4 pt-2 empty:hidden">
        <Kuerzungshinweis umfang={umfang} einheit="Konten" />
      </div>
      {konten.truncated ? (
        <p className="alert-warning-sm mx-4 mt-2" role="status">
          Die Finanzbuchführung führt {fmtNumber(konten.total)} Konten in diesem Jahr und liefert
          davon {fmtNumber(konten.accounts.length)}. Suche und Liste sind deshalb unvollständig.
        </p>
      ) : null}
      {eintraege.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted">
          Kein Konto passt zu dieser Auswahl. Ändern Sie die Suche oder zeigen Sie auch Konten ohne
          Buchungen.
        </p>
      ) : (
        <table className="mt-2 w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-default bg-gray-50">
              <th className="th">Konto</th>
              <th className="th">Bezeichnung</th>
              <th className="th">Art</th>
              <th className="th text-right">Soll (festgeschrieben)</th>
              <th className="th text-right">Haben (festgeschrieben)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {eintraege.map((account) => (
              <tr key={account.code} className="hover:bg-gray-50">
                <td className="px-3 py-1 font-mono">
                  <Link className="hover:underline" href={kontoblattHref(account.code)}>
                    {account.code}
                  </Link>
                </td>
                <td className="px-3 py-1">{account.name}</td>
                <td className="px-3 py-1 text-xs text-muted">{text(KONTO_ART, account.kind)}</td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(account.postedDebit)}</td>
                <td className="px-3 py-1 text-right tabular-nums">
                  {betrag(account.postedCredit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ListenSeiten
        umfang={umfang}
        basis={fibuHref(clientId, 'konten')}
        abfrage={{ account: auswahl.account, ...filter }}
        param="liste"
      />
    </Rollbereich>
  );
}

export default async function FibuAccountsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="konten" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="konten" title={TITEL}>
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const search = await searchParams;
  const suche = einzeln(search['q']).slice(0, 80);
  const nurBebucht = einzeln(search['used']) === '1';
  const uebersicht = await fibuLesen(seite, ENDPUNKTE.uebersichtLesen);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="konten"
      title={TITEL}
      zustand={zustand}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  const stamm = uebersicht.daten;
  if (stamm.ledger === null) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="konten" title={TITEL}>
        <FibuNotSetUp clientId={id} />
      </FibuFrame>
    );
  }

  const fiscalYear = wirtschaftsjahrWaehlen(stamm, einzeln(search['fy']), berlinerKalendertag());
  const konten = await fibuLesen(seite, ENDPUNKTE.kontenLesen, {
    query: fiscalYear ? { wirtschaftsjahrId: fiscalYear.id } : {},
  });
  if (!konten.ok) return zustandSeite(konten.zustand);
  const betriebName = new Map(stamm.units.map((unit) => [unit.id, unit.name]));
  const konto = KontoblattPfadSchema.shape.kontoCode.safeParse(einzeln(search['account']));
  let ledger: Kontoblatt | null = null;
  let kontoUnbekannt = false;
  if (konto.success && fiscalYear) {
    // Auch die erste Seite mit `seite`: ohne käme das ganze Blatt in einer Antwort.
    const blatt = await vorhandeneSeiteLesen(listenSeite(search['seite']), (nr) =>
      fibuLesenOptional(seite, ENDPUNKTE.kontoblattLesen, {
        params: { kontoCode: konto.data },
        query: { wirtschaftsjahrId: fiscalYear.id, seite: String(nr) },
      }),
    );
    if (!blatt.ok) return zustandSeite(blatt.zustand);
    ledger = blatt.daten;
    kontoUnbekannt = blatt.daten === null;
  }
  const jahrId = fiscalYear?.id ?? '';

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="konten" title={TITEL}>
      <FilterForm
        werte={[jahrId, suche, nurBebucht]}
        className="card flex flex-wrap items-end gap-3 p-4"
      >
        <label className="label" htmlFor="fibu-accounts-fy">
          Wirtschaftsjahr
          <select id="fibu-accounts-fy" name="fy" className="input mt-1" defaultValue={jahrId}>
            {stamm.fiscalYears.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {wirtschaftsjahrText({
                  ...fy,
                  businessUnitName:
                    stamm.units.length > 1 ? betriebName.get(fy.businessUnitId) : undefined,
                })}
              </option>
            ))}
          </select>
        </label>
        {konto.success ? <input type="hidden" name="account" value={konto.data} /> : null}
        <label className="label" htmlFor="fibu-accounts-q">
          Konto suchen
          <input
            id="fibu-accounts-q"
            name="q"
            className="input mt-1"
            defaultValue={suche}
            placeholder="Nummer oder Name"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-secondary">
          <input type="checkbox" name="used" value="1" defaultChecked={nurBebucht} />
          nur bebuchte Konten
        </label>
        <button type="submit" className="btn-secondary">
          Anzeigen
        </button>
      </FilterForm>
      {kontoUnbekannt ? (
        <p className="alert-info" role="status">
          Zu dieser Kontonummer gibt es im gewählten Wirtschaftsjahr kein Kontoblatt.
        </p>
      ) : null}
      {ledger ? (
        <LedgerTable
          ledger={ledger}
          betrieb={fiscalYear ? betriebName.get(fiscalYear.businessUnitId) : undefined}
          clientId={id}
          abfrage={{
            account: ledger.accountCode,
            fy: jahrId,
            q: suche,
            used: nurBebucht ? '1' : undefined,
          }}
        />
      ) : null}
      <Kontenliste
        konten={konten.daten}
        clientId={id}
        auswahl={{ fy: jahrId, q: suche, nurBebucht, account: konto.data }}
        gewuenschteSeite={listenSeite(search['liste'])}
      />
      <p className="text-xs text-muted">
        Kontenrahmen {stamm.chartId}: eigene Bezeichnungen mit {stamm.chartId.replace('TT-', '')}
        -kompatiblen Nummern (FIBU-CHART-001).
      </p>
    </FibuFrame>
  );
}
