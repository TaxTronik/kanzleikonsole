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
// (Kontonummer), `q` (Suche), `used=1`, `seite` (Seite des Kontoblatts).
//
// Abweichung vom Quellstand: `kontenLesen` kennt keinen Jahresparameter und
// liefert die Konten des Wirtschaftsjahres, das den Berliner Tag enthält. Das
// gewählte Wirtschaftsjahr gilt deshalb nur für das Kontoblatt (Bericht F6).
// Suche (Nummer beginnt mit / Name enthält) und „nur bebuchte Konten“ filtern
// die Liste wie der Quellstand, hier in der Seite.
// =============================================================================

import Link from 'next/link';
import {
  ENDPUNKTE,
  KontoblattPfadSchema,
  type KontoblattAntwortSchema,
} from '@taxtronik/fibu-contract';
import {
  berlinerKalendertag,
  betrag,
  kalendertag,
  vorgewaehltesWirtschaftsjahr,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { FilterForm } from '@/components/filter-form';
import { listenSeite, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import { fibuLesen, fibuLesenOptional, fibuMandantSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
} from '../_components/fibu-frame';
import { Kuerzungshinweis, ListenSeiten } from '../_components/listen-seiten';
import { kontenFiltern, NULL_SUMME } from './filter';

type Search = Record<string, string | string[] | undefined>;
type Kontoblatt = z.output<typeof KontoblattAntwortSchema>;

const TITEL = 'Konten';
const MAX_ZEILEN = 400;

const einzeln = (wert: string | string[] | undefined) => (typeof wert === 'string' ? wert : '');

function LedgerTable({
  ledger,
  clientId,
  abfrage,
}: {
  ledger: Kontoblatt;
  clientId: string;
  /** Auswahl der Adresse, die beim Blättern bestehen bleibt. */
  abfrage: Readonly<Record<string, string | undefined>>;
}) {
  // Der Übertrag ist der Saldo vor der ersten Zeile dieser Seite.
  const uebertrag = (ledger.page ?? 1) > 1 ? ledger.openingBalance : undefined;
  return (
    <section className="card overflow-x-auto" aria-labelledby="fibu-ledger-title">
      <h2 id="fibu-ledger-title" className="px-4 pt-4 text-base font-semibold text-primary">
        Kontoblatt {ledger.accountCode} {ledger.accountName} · Wirtschaftsjahr{' '}
        {ledger.fiscalYear.year} ({kalendertag(ledger.fiscalYear.startsOn)}–
        {kalendertag(ledger.fiscalYear.endsOn)})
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
    </section>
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
  const [uebersicht, konten] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.kontenLesen),
  ]);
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
  if (!konten.ok) return zustandSeite(konten.zustand);
  const stamm = uebersicht.daten;
  if (stamm.ledger === null) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="konten" title={TITEL}>
        <FibuNotSetUp clientId={id} />
      </FibuFrame>
    );
  }

  const fiscalYear =
    stamm.fiscalYears.find((fy) => fy.id === einzeln(search['fy'])) ??
    vorgewaehltesWirtschaftsjahr(stamm.fiscalYears, berlinerKalendertag());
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
  const accounts = kontenFiltern(konten.daten.accounts, suche, nurBebucht);
  const jahrId = fiscalYear?.id ?? '';
  const fiscalYearParam = fiscalYear ? `&fy=${encodeURIComponent(fiscalYear.id)}` : '';

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="konten" title={TITEL}>
      <FilterForm
        werte={[jahrId, suche, nurBebucht]}
        className="card flex flex-wrap items-end gap-3 p-4"
      >
        <label className="label" htmlFor="fibu-accounts-fy">
          Wirtschaftsjahr (Kontoblatt)
          <select id="fibu-accounts-fy" name="fy" className="input mt-1" defaultValue={jahrId}>
            {stamm.fiscalYears.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.year} ({kalendertag(fy.startsOn)}–{kalendertag(fy.endsOn)})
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
          clientId={id}
          abfrage={{
            account: ledger.accountCode,
            fy: jahrId,
            q: suche,
            used: nurBebucht ? '1' : undefined,
          }}
        />
      ) : null}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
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
            {accounts.slice(0, MAX_ZEILEN).map((account) => (
              <tr key={account.code} className="hover:bg-gray-50">
                <td className="px-3 py-1 font-mono">
                  <Link
                    className="hover:underline"
                    href={`${fibuHref(id, 'konten')}?account=${encodeURIComponent(account.code)}${fiscalYearParam}`}
                  >
                    {account.code}
                  </Link>
                </td>
                <td className="px-3 py-1">{account.name}</td>
                <td className="px-3 py-1 text-xs text-muted">{account.kind}</td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(account.postedDebit)}</td>
                <td className="px-3 py-1 text-right tabular-nums">
                  {betrag(account.postedCredit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {accounts.length > MAX_ZEILEN ? (
          <p className="px-4 py-2 text-xs text-muted">
            {accounts.length} Konten; die ersten {MAX_ZEILEN} werden gezeigt. Bitte die Suche
            nutzen.
          </p>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        Konten des laufenden Wirtschaftsjahres. Kontenrahmen {stamm.chartId}: eigene Bezeichnungen
        mit {stamm.chartId.replace('TT-', '')}-kompatiblen Nummern (FIBU-CHART-001).
      </p>
    </FibuFrame>
  );
}
