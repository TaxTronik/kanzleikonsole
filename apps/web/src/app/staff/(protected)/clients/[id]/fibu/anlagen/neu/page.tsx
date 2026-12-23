// =============================================================================
// Anlagegut anlegen (C2, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfte Entwürfe)
//
// Die Werkbank verweist hierher, wenn für eine Zeile auf einem Anlagekonto das
// Anlagegut fehlt, und nennt den Betrieb des Stapels. Vorbelegt ist nur, was
// feststeht: dieser oder der einzige aktive Betrieb und die betriebliche Nutzung von
// 100 Prozent, die auch der Vertrag annimmt.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
} from '../../_components/fibu-frame';
import { AnlageAnlegenForm, type Betriebswahl } from '../anlage-form';
import { belegvorratLesen } from '../belegvorrat';

const TITEL = 'Anlagegut anlegen';

/** Der Betrieb aus der Werkbank, sonst der einzige; bei mehreren wählt die Person. */
function vorgewaehlt(betriebe: readonly Betriebswahl[], gewuenscht: unknown): string {
  const treffer = betriebe.find((betrieb) => betrieb.id === gewuenscht);
  return (treffer ?? (betriebe.length === 1 ? betriebe[0] : undefined))?.id ?? '';
}

export default async function FibuNewAssetPage({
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
  const rahmen = (inhalt: ReactNode) => (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={TITEL}
      lead="Mit dem Anlagegut entsteht sein AfA-Plan. Danach buchen Sie den Kauf auf das Anlagekonto und wählen dort dieses Anlagegut."
      actions={
        <Link className="btn-secondary" href={fibuHref(id, 'anlagen')}>
          Alle Anlagegüter
        </Link>
      }
    >
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  if (!rechte.book) {
    return rahmen(<p className="alert-info">Anlagegüter anlegen kann, wer buchen darf.</p>);
  }
  const [uebersicht, belege] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    belegvorratLesen(seite, null),
  ]);
  if (!uebersicht.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section="anlagen"
        title={TITEL}
        zustand={uebersicht.zustand}
      />
    );
  }
  if (uebersicht.daten.ledger === null) return rahmen(<FibuNotSetUp clientId={id} />);
  const betriebe = uebersicht.daten.units
    .filter((betrieb) => betrieb.active)
    .map((betrieb) => ({ id: betrieb.id, name: betrieb.name }));
  return rahmen(
    <>
      <AnlageAnlegenForm
        clientId={id}
        betriebe={betriebe}
        betrieb={vorgewaehlt(betriebe, (await searchParams)['betrieb'])}
        belege={belege}
        heute={berlinerKalendertag()}
        leitung={rechte.lead}
      />
      <FibuDraftNotice />
    </>,
  );
}
