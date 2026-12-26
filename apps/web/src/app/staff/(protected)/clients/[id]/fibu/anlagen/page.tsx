// =============================================================================
// Anlagenverzeichnis (F6, C2, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfte Entwürfe)
//
// Anlagegüter aller Betriebe mit Methode, Anschaffung, berechneter und gebuchter AfA
// und Restbuchwert (`anlagenLesen`). fibu liefert die Liste ganz; Suche, Stand und
// Seite stehen in der Adresse. Ein offenes „beweglich“ oder „selbständig nutzbar“ macht
// das Anlagegut prüfpflichtig; das steht über der Liste, weil daran die EÜR des
// Betriebs hängt. Anlegen kann, wer buchen darf (`neu/page.tsx`).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import type { ReactNode } from 'react';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { firstListParam } from '@/lib/list-page';
import { listenAusschnitt, listenSeite } from '@/server/fibu/blaettern';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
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
import {
  anlagenfilter,
  AnlagenFilterForm,
  anlagenFiltern,
  AnlagenTabelle,
  istPruefpflichtig,
} from './bestand';

const TITEL = 'Anlagen';
const LEAD =
  'Anlagegüter mit ihrem AfA-Plan. Jede Buchung auf einem Anlagekonto nennt ein Anlagegut dieser Liste.';
const JE_SEITE = 50;

function KeineAnlagen({
  clientId,
  gefiltert,
  buchen,
}: {
  clientId: string;
  gefiltert: boolean;
  buchen: boolean;
}) {
  return (
    <p className="px-6 py-10 text-center text-sm text-muted">
      {gefiltert ? (
        <>
          Keine Anlagegüter zu dieser Auswahl.{' '}
          <Link className="underline" href={fibuHref(clientId, 'anlagen')}>
            Alle Anlagegüter anzeigen
          </Link>
        </>
      ) : (
        <>
          Noch keine Anlagegüter erfasst.
          {buchen
            ? ' Legen Sie ein Anlagegut an, bevor Sie seinen Kauf auf ein Anlagekonto buchen.'
            : ' Anlegen kann sie, wer buchen darf.'}
        </>
      )}
    </p>
  );
}

function Pruefhinweis({ clientId, anzahl }: { clientId: string; anzahl: number }) {
  if (anzahl === 0) return null;
  return (
    <p className="alert-warning" role="status">
      {anzahl === 1
        ? 'Ein Anlagegut ist prüfpflichtig'
        : `${String(anzahl)} Anlagegüter sind prüfpflichtig`}
      : Es fehlt, ob sie beweglich und selbständig nutzbar sind. Bis das feststeht, lässt sich die
      EÜR des Betriebs nicht berechnen.{' '}
      <Link className="underline" href={fibuHref(clientId, 'anlagen?stand=pruefen')}>
        Prüfpflichtige anzeigen
      </Link>
    </p>
  );
}

export default async function FibuAssetsPage({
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
      <FibuMandantZustand clientId={id} section="anlagen" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const rahmen = (inhalt: ReactNode, actions?: ReactNode) => (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={TITEL}
      lead={LEAD}
      actions={actions}
    >
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  const adresse = await searchParams;
  const [uebersicht, anlagen] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.anlagenLesen),
  ]);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={TITEL}
      zustand={zustand}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!anlagen.ok) return zustandSeite(anlagen.zustand);
  if (uebersicht.daten.ledger === null) return rahmen(<FibuNotSetUp clientId={id} />);

  const { assets } = anlagen.daten;
  const filter = anlagenfilter(adresse);
  const gefiltert = filter.suche !== undefined || filter.stand !== undefined;
  const { umfang, eintraege } = listenAusschnitt(
    anlagenFiltern(assets, filter),
    listenSeite(adresse['seite']),
    JE_SEITE,
  );

  return rahmen(
    <>
      {firstListParam(adresse['entfernt']) === '1' ? (
        <p className="alert-success-sm" role="status">
          Das Anlagegut ist entfernt.
        </p>
      ) : null}
      {firstListParam(adresse['stillgelegt']) === '1' ? (
        <p className="alert-success-sm" role="status">
          Das Anlagegut ist stillgelegt. Es bleibt wegen seiner stornierten Buchungen in der Liste,
          hat aber keinen AfA-Plan und ist nicht mehr buchbar.
        </p>
      ) : null}
      <Pruefhinweis clientId={id} anzahl={assets.filter(istPruefpflichtig).length} />
      {assets.length > 0 ? <AnlagenFilterForm filter={filter} /> : null}
      <Kuerzungshinweis umfang={umfang} einheit="Anlagegütern" />
      <Rollbereich label="Anlagen" className="card">
        {eintraege.length === 0 ? (
          <KeineAnlagen clientId={id} gefiltert={gefiltert} buchen={rechte.book} />
        ) : (
          <AnlagenTabelle clientId={id} anlagen={eintraege} />
        )}
        <ListenSeiten umfang={umfang} basis={fibuHref(id, 'anlagen')} abfrage={{ ...filter }} />
      </Rollbereich>
    </>,
    rechte.book ? (
      <Link className="btn-primary" href={fibuHref(id, 'anlagen/neu')}>
        Anlagegut anlegen
      </Link>
    ) : null,
  );
}
