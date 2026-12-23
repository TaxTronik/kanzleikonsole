// =============================================================================
// Einstellungen der Buchhaltung (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-UNIT-001,
// FIBU-CHART-001, FIBU-EXPORT-DATEV-001, FIBU-SHOP-FEED-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, einstellungen/page.tsx): Betriebe
// mit DATEV-Kopfdaten, Umsatzsteuerjahre, Abgleich des Kontenstamms
// (`uebersichtLesen`). Neu: Stand und Bedienung der Shop-Anbindung
// (`shopStandLesen`; der Quellstand hatte dafür nur Actions) und die
// Bankkonten des Mandanten zur Ansicht (`bankkontenLesen`; gepflegt in den
// taxone-Einstellungen des Mandanten, eine ungültige IBAN ist
// gekennzeichnet). Die Gesellschafter haben eine eigene Seite. Das Ändern der
// DATEV-Kopfdaten eines bestehenden Betriebs hatte schon der Quellstand nicht.
// Das Formular „Umsatzsteuerjahr“ zeigt die Angaben des gewählten Jahres. Die
// Vorjahressumme der Sondervorauszahlung nennt fibu nur in `voranmeldungenLesen`;
// die Seite liest sie für die Jahre, in denen sie gelten kann (FP-A9-05).
// Seit dem Vertrag `fd8688c` nennt der Stand der Shop-Anbindung auch den Rückstand
// beim Abruf der Rechnungsbelege (FP-A6-02).
// =============================================================================

import { ENDPUNKTE, type ShopStandAntwortSchema } from '@taxtronik/fibu-contract';
import {
  berlinerKalendertag,
  GELDKONTO,
  kalendertag,
  MONATE,
  text,
  zeitpunktBerlin,
} from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { fibuLesen, fibuLesenOptional, fibuMandantSeite } from '@/server/fibu/seite';
import { bankkontenHref, betreuungHref } from '@/server/fibu/taxone/pfade';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { freieBetriebsart } from '../_components/bezeichnungen';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuRechte,
  type FibuRechte,
} from '../_components/fibu-frame';
import {
  mitSondervorauszahlung,
  umsatzsteuerjahrText,
  type Umsatzsteuerjahr,
} from '../_components/umsatzsteuerjahr';
import { VatYearForm } from '../_components/vat-year-form';
import { berlinerJahr } from '../jahresabschluss/vorgaben';
import { steuerjahr } from '../steuern/_components/vorgaben';
import { BusinessUnitForm, MasterDataSyncForm } from './settings-forms';
import { ShopAbrufForm, ShopAnbindungForm, ShopEntsperrenForm } from './shop-forms';

type ShopStand = z.output<typeof ShopStandAntwortSchema>;

const TITEL = 'Einstellungen';

const zahl = (wert: number) => wert.toLocaleString('de-DE');
const rechnungen = (wert: number) => `${zahl(wert)} ${wert === 1 ? 'Rechnung' : 'Rechnungen'}`;

/** Rechnungen aus dem Shop, zu denen fibu noch nicht alle Belege (PDF, XML) hat. */
function ShopBelegstand({ belege }: { belege: NonNullable<ShopStand['belege']> }) {
  const { offen, faellig, abweichend, aeltesterSeit } = belege;
  if (offen === 0) return <>Alle Belege sind abgerufen.</>;
  const wartend = offen - faellig;
  return (
    <>
      <span className="badge-yellow">{rechnungen(offen)} ohne vollständige Belege</span>
      {aeltesterSeit ? (
        <span>
          , älteste empfangen am {kalendertag(berlinerKalendertag(new Date(aeltesterSeit)))}
        </span>
      ) : null}
      <span className="block text-xs text-secondary">
        {zahl(faellig)} beim nächsten Abruf
        {wartend > 0 ? `, ${zahl(wartend)} nach einer Wartezeit` : ''}
      </span>
      {abweichend > 0 ? (
        <span className="mt-1 block text-xs text-red-700">
          Bei {rechnungen(abweichend)} hat der Shop einen Beleg geliefert, der nicht angenommen
          wurde: Prüfsumme, Größe oder Dateityp passt nicht zur Rechnung. Bitte im Shop prüfen.
        </span>
      ) : null}
    </>
  );
}

function ShopSection({
  clientId,
  stand,
  rechte,
}: {
  clientId: string;
  stand: ShopStand;
  rechte: FibuRechte;
}) {
  const { endpoint, cursor } = stand;
  return (
    <section className="card space-y-3 p-4" aria-labelledby="fibu-shop-title">
      <h2 id="fibu-shop-title" className="text-base font-semibold text-primary">
        Shop-Anbindung
      </h2>
      {endpoint === null ? (
        <p className="text-sm text-muted">Keine Shop-Anbindung eingerichtet.</p>
      ) : (
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">Basis-URL</dt>
          <dd className="font-mono text-xs">{endpoint.baseUrl}</dd>
          <dt className="text-muted">Umgebung · Revision</dt>
          <dd>
            {endpoint.expectedProducerEnv} · {endpoint.revision}
            {endpoint.active ? null : <span className="badge-gray ml-2">inaktiv</span>}
          </dd>
          <dt className="text-muted">Schlüssel</dt>
          <dd className="font-mono text-xs">
            HMAC {endpoint.hmacKeyIds.join(', ') || '–'} · Feed{' '}
            {endpoint.feedKeyIds.join(', ') || '–'} · Signatur{' '}
            {endpoint.signerKeyIds.join(', ') || '–'}
          </dd>
          <dt className="text-muted">Geändert</dt>
          <dd>{zeitpunktBerlin(endpoint.updatedAt)}</dd>
          {stand.belege ? (
            <>
              <dt className="text-muted">Belege</dt>
              <dd>
                <ShopBelegstand belege={stand.belege} />
              </dd>
            </>
          ) : null}
          {cursor ? (
            <>
              <dt className="text-muted">Letzter Lauf · Folgenummer</dt>
              <dd>
                {zeitpunktBerlin(cursor.lastRunAt)} · {cursor.lastSeq}
              </dd>
              {cursor.blockedAt ? (
                <>
                  <dt className="text-muted">Gesperrt</dt>
                  <dd>
                    <span className="badge-red">seit {zeitpunktBerlin(cursor.blockedAt)}</span>{' '}
                    {cursor.blockedReason}
                  </dd>
                </>
              ) : null}
            </>
          ) : null}
        </dl>
      )}
      {endpoint !== null && rechte.book ? <ShopAbrufForm clientId={clientId} /> : null}
      {cursor?.blockedAt && rechte.admin ? <ShopEntsperrenForm clientId={clientId} /> : null}
      {rechte.admin ? (
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm font-medium text-primary">
            {endpoint === null ? 'Shop-Anbindung einrichten' : 'Neue Revision speichern'}
          </summary>
          <ShopAnbindungForm
            clientId={clientId}
            vorgaben={
              endpoint === null
                ? null
                : {
                    baseUrl: endpoint.baseUrl,
                    expectedProducerEnv: endpoint.expectedProducerEnv,
                    hmacKeyIds: endpoint.hmacKeyIds,
                    pageLimit: endpoint.pageLimit,
                    active: endpoint.active,
                  }
            }
          />
        </details>
      ) : null}
    </section>
  );
}

type Seite = Extract<Awaited<ReturnType<typeof fibuMandantSeite>>, { ok: true }>;

/** Umsatzsteuerjahre mit erfasster Vorjahressumme, wo sie gelten kann. */
async function umsatzsteuerjahreLesen(seite: Seite, jahre: readonly Umsatzsteuerjahr[]) {
  const gelesen = await Promise.all(
    jahre.map(async (jahr) => {
      if (!mitSondervorauszahlung(jahr)) return { ok: true as const, jahr };
      const antwort = await fibuLesenOptional(seite, ENDPUNKTE.voranmeldungenLesen, {
        query: { jahr: String(jahr.year) },
      });
      if (!antwort.ok) return antwort;
      return { ok: true as const, jahr: { ...jahr, ...antwort.daten?.vatYear } };
    }),
  );
  const gescheitert = gelesen.find((antwort) => !antwort.ok);
  if (gescheitert) return gescheitert;
  return {
    ok: true as const,
    jahre: gelesen.flatMap((antwort) => (antwort.ok ? [antwort.jahr] : [])),
  };
}

export default async function FibuSettingsPage({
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
        section="einstellungen"
        title={TITEL}
        zustand={seite.zustand}
      />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const rahmen = (inhalt: ReactNode) => (
    <FibuFrame clientId={id} clientName={mandant.name} section="einstellungen" title={TITEL}>
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  const [uebersicht, shop, bank] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.shopStandLesen),
    fibuLesen(seite, ENDPUNKTE.bankkontenLesen),
  ]);
  const zustandSeite = (fehler: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="einstellungen"
      title={TITEL}
      zustand={fehler}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!shop.ok) return zustandSeite(shop.zustand);
  if (!bank.ok) return zustandSeite(bank.zustand);
  const stamm = uebersicht.daten;
  if (stamm.ledger === null) return rahmen(<FibuNotSetUp clientId={id} />);
  const betriebName = new Map(stamm.units.map((unit) => [unit.id, unit.name]));
  const jahr = berlinerJahr(berlinerKalendertag());
  // Hinweise führen mit `?ustjahr=` zum fehlenden Umsatzsteuerjahr.
  const ustJahr = steuerjahr((await searchParams)['ustjahr'], new Date());
  const ustJahre = await umsatzsteuerjahreLesen(seite, stamm.vatYears);
  if (!ustJahre.ok) return zustandSeite(ustJahre.zustand);

  return rahmen(
    <>
      <section className="card space-y-3 p-4" aria-labelledby="fibu-units-title">
        <h2 id="fibu-units-title" className="text-base font-semibold text-primary">
          Betriebe
        </h2>
        <ul className="divide-y divide-border-subtle text-sm">
          {stamm.units.map((unit) => (
            <li key={unit.id} className="py-2">
              <span className="font-medium text-primary">{unit.name}</span>
              {freieBetriebsart(unit.kind) ? (
                <span className="text-muted"> · {unit.kind}</span>
              ) : null}
              {!unit.active ? <span className="badge-gray ml-2">inaktiv</span> : null}
              <span className="block text-xs text-secondary">
                Wirtschaftsjahr ab 1. {MONATE[unit.fiscalYearStartMonth - 1]} · DATEV-Beraternummer{' '}
                {unit.datevConsultantNumber ?? '–'} · Mandantennummer{' '}
                {unit.datevClientNumber ?? '–'} · Sachkontenlänge {unit.datevAccountLength}
              </span>
            </li>
          ))}
        </ul>
        {rechte.admin ? (
          <>
            <p className="text-xs text-muted">
              Name, Art und Beginn des Wirtschaftsjahres ändern Sie unter{' '}
              <Link href={betreuungHref(id)} className="underline">
                Betreuung
              </Link>
              .
            </p>
            <BusinessUnitForm clientId={id} />
          </>
        ) : null}
      </section>
      <section
        id="umsatzsteuerjahre"
        className="card scroll-mt-20 space-y-3 p-4"
        aria-labelledby="fibu-vat-title"
      >
        <h2 id="fibu-vat-title" className="text-base font-semibold text-primary">
          Umsatzsteuerjahre (alle Betriebe)
        </h2>
        <ul className="text-sm">
          {ustJahre.jahre.map((vatYear) => (
            <li key={vatYear.year}>
              {vatYear.year}: {umsatzsteuerjahrText(vatYear)}
            </li>
          ))}
        </ul>
        {rechte.admin ? (
          <VatYearForm key={ustJahr} clientId={id} defaultYear={ustJahr} jahre={ustJahre.jahre} />
        ) : null}
      </section>
      <section className="card space-y-3 p-4" aria-labelledby="fibu-master-title">
        <h2 id="fibu-master-title" className="text-base font-semibold text-primary">
          Kontenrahmen und Steuerkatalog
        </h2>
        <p className="text-sm text-secondary">
          {stamm.accountCount} aktive Konten ({stamm.chartId}, eigene Bezeichnungen). Der
          Kontenrahmen wurde bei der Einrichtung gewählt und bleibt für alle Jahre gleich.
        </p>
        {rechte.admin ? <MasterDataSyncForm clientId={id} defaultYear={jahr} /> : null}
      </section>
      <ShopSection clientId={id} stand={shop.daten} rechte={rechte} />
      <section className="card space-y-2 p-4" aria-labelledby="fibu-bank-title">
        <h2 id="fibu-bank-title" className="text-base font-semibold text-primary">
          Bankkonten
        </h2>
        {bank.daten.accounts.length === 0 ? (
          <p className="text-sm text-muted">Keine Bankkonten hinterlegt.</p>
        ) : (
          <ul className="divide-y divide-border-subtle text-sm">
            {bank.daten.accounts.map((konto) => (
              <li key={konto.id} className="py-2">
                <span className="font-medium text-primary">{konto.label}</span>
                {konto.isDefault ? <span className="badge-green ml-2">Standard</span> : null}
                {konto.archived ? <span className="badge-gray ml-2">archiviert</span> : null}
                <span className="block font-mono text-xs text-secondary">
                  {konto.iban ?? '–'}
                  {konto.bic ? ` · ${konto.bic}` : ''}
                  {konto.bankName ? ` · ${konto.bankName}` : ''}
                  {konto.moneyAccountKey
                    ? ` · Geldkonto ${text(GELDKONTO, konto.moneyAccountKey)}`
                    : ''}
                  {konto.businessUnitId
                    ? ` · Betrieb ${betriebName.get(konto.businessUnitId) ?? '–'}`
                    : ''}
                </span>
                {konto.ibanValid === false ? (
                  <span className="badge-red mt-1">
                    IBAN ungültig: Prüfziffer oder Länge stimmt nicht
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted">
          Gepflegt werden Bankkonten in den{' '}
          <Link href={bankkontenHref(id)} className="underline">
            taxone-Einstellungen des Mandanten
          </Link>
          .
        </p>
      </section>
    </>,
  );
}
