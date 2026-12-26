// =============================================================================
// Ein Anlagegut mit AfA-Plan (C2, C3, C4, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001,
// FIBU-EUER-001 (ungeprüfte Entwürfe)
//
// Angaben und Plan kommen aus `anlageLesen`, die Wirtschaftsjahre aus
// `uebersichtLesen`. Wer buchen darf, ändert von hier aus, erfasst oder widerruft den
// Abgang, löscht und bucht offene AfA. Für die AfA-Buchung lädt die Seite je offenem
// Jahr die Konten des Buchungskatalogs und die Entwürfe des Betriebs.
// =============================================================================

import { ENDPUNKTE, KONTOMERKMAL_ANLAGEGUT } from '@taxtronik/fibu-contract';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuLesen, fibuMandantSeite, type FibuMandantSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from '../../_components/fibu-frame';
import { AfaBuchen, type Jahresauswahl } from '../afa-buchen';
import { buchbareJahre, planNachJahren, type BuchbaresJahr } from '../afa-plan';
import { AnlageAktionen } from '../anlage-dialoge';
import { ursprungsbelegLesen } from '../belegvorrat';
import { AfaPlan, Angaben, Hinweise } from './angaben';

const TITEL = 'Anlagegut';

/**
 * Konten und Entwürfe je buchbarem Jahr. Ein Jahr, dessen Katalog nicht zu laden ist,
 * entfällt; `gestoert` sagt es.
 */
async function auswahlLesen(
  seite: FibuMandantSeite,
  businessUnitId: string,
  jahre: readonly BuchbaresJahr[],
): Promise<{ jahre: readonly Jahresauswahl[]; gestoert: boolean }> {
  if (jahre.length === 0) return { jahre: [], gestoert: false };
  const [entwuerfe, kataloge] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.stapelListeLesen, { query: { status: 'DRAFT', businessUnitId } }),
    Promise.all(
      jahre.map(async (jahr) => ({
        jahr,
        katalog: await fibuLesen(seite, ENDPUNKTE.buchungskatalogLesen, {
          query: { jahr: String(jahr.jahr.year) },
        }),
      })),
    ),
  ]);
  const auswahl = kataloge.flatMap(({ jahr, katalog }): Jahresauswahl[] => {
    if (!katalog.ok) return [];
    const konten = katalog.daten.accounts;
    const alsKonto = ({ code, name }: (typeof konten)[number]) => ({ code, name });
    return [
      {
        jahr,
        anlagekonten: konten
          .filter((konto) => konto.tags.includes(KONTOMERKMAL_ANLAGEGUT))
          .map(alsKonto),
        aufwandskonten: konten.filter((konto) => konto.kind === 'EXPENSE').map(alsKonto),
        entwuerfe: (entwuerfe.ok ? entwuerfe.daten.batches : [])
          .filter(({ fiscalYear }) => fiscalYear === null || fiscalYear === jahr.jahr.year)
          .map(({ id, label, periodFrom, periodTo }) => ({ id, label, periodFrom, periodTo })),
      },
    ];
  });
  return { jahre: auswahl, gestoert: auswahl.length < jahre.length };
}

export default async function FibuAssetPage({
  params,
}: {
  params: Promise<{ id: string; anlageId: string }>;
}) {
  const { id, anlageId } = await params;
  const seite = await fibuMandantSeite(id);
  notFoundUnlessUuid(anlageId);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="anlagen" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const rahmen = (inhalt: ReactNode, titel = TITEL, actions?: ReactNode) => (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={titel}
      actions={
        <>
          <Link className="btn-secondary" href={fibuHref(id, 'anlagen')}>
            Alle Anlagegüter
          </Link>
          {actions}
        </>
      }
    >
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={TITEL}
      zustand={zustand}
    />
  );
  const [uebersicht, antwort] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.anlageLesen, { params: { anlageId: anlageId.toLowerCase() } }),
  ]);
  if (!antwort.ok) return zustandSeite(antwort.zustand);
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);

  const { lines, ...anlage } = antwort.daten;
  const { units, fiscalYears } = uebersicht.daten;
  const plan = planNachJahren(
    lines,
    fiscalYears.filter((jahr) => jahr.businessUnitId === anlage.businessUnitId),
    units.find((betrieb) => betrieb.id === anlage.businessUnitId)?.fiscalYearStartMonth ?? 1,
  );
  const heute = berlinerKalendertag();
  const [ursprungsbeleg, afa] = await Promise.all([
    ursprungsbelegLesen(seite, anlage.sourceDocumentId),
    auswahlLesen(seite, anlage.businessUnitId, rechte.book ? buchbareJahre(plan) : []),
  ]);
  const aenderbar = anlage.retiredAt === null && anlage.disposal === null;

  return rahmen(
    <>
      <Hinweise clientId={id} anlage={anlage} buchen={rechte.book} />
      <Angaben anlage={anlage} ursprungsbeleg={ursprungsbeleg} />
      {rechte.book ? (
        <div className="flex flex-wrap gap-2">
          {aenderbar ? (
            <Link className="btn-secondary" href={fibuHref(id, `anlagen/${anlage.id}/aendern`)}>
              Angaben ändern
            </Link>
          ) : null}
          <AnlageAktionen clientId={id} anlage={anlage} heute={heute} leitung={rechte.lead} />
        </div>
      ) : null}
      {anlage.retiredAt === null ? <AfaPlan clientId={id} plan={plan} /> : null}
      {afa.jahre.length > 0 ? (
        <AfaBuchen clientId={id} anlage={anlage} jahre={afa.jahre} heute={heute} />
      ) : null}
      {afa.gestoert ? (
        <p className="alert-warning" role="status">
          Die Konten für die AfA-Buchung konnten nicht vollständig geladen werden. Bitte laden Sie
          die Seite neu.
        </p>
      ) : null}
      <FibuDraftNotice />
    </>,
    `${anlage.inventoryNumber} ${anlage.name}`,
  );
}
