// =============================================================================
// Buchungswerkbank eines Stapels (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-POST-BALANCE-001,
// FIBU-POST-FOUREYES-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `buchungen/[batchId]/page.tsx`).
// Daten aus fibu: `stapelLesen` (Stapel, Buchungen, Transaktionen, Belege als
// Referenz, Vier-Augen-Angaben, Berichtigungskandidaten) und
// `buchungskatalogLesen` für das Wirtschaftsjahr des Stapels (sonst das Jahr
// des Zeitraumbeginns, sonst das Berliner Kalenderjahr wie im Quellstand),
// bei Bedarf `gesellschafterLesen` und `anlagenLesen` (`zuordnungenLesen`). Die
// Titel der Belege liest die Seite aus der Konsole (`belegtitel.ts`). Die
// Werkbank schreibt nur über `_aktionen/buchen.ts`.
// =============================================================================

import Link from 'next/link';
import {
  ENDPUNKTE,
  KONTOMERKMAL_ANLAGEGUT,
  KONTOMERKMAL_GESELLSCHAFTER,
} from '@taxtronik/fibu-contract';
import {
  berlinerKalendertag,
  kalendertag,
  STAPEL_STATUS,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import { TonBadge } from '@/components/fibu/zustand';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuLesen, fibuMandantSeite, type FibuMandantSeite } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from '../../_components/fibu-frame';
import type { FibuRechte } from '../../_components/pfade';
import { belegtitelLesen } from './belegtitel';
import { Workbench } from './_workbench/workbench';
import type { Buchungskatalog, StapelDetail, Zuordnungen } from './_workbench/typen';

const TITEL = 'Buchungsstapel';

/** Jahr des Buchungskatalogs (Quellstand `catalogYearOf`). */
function katalogjahr(detail: StapelDetail, heute: string): number {
  const { fiscalYear, periodFrom } = detail.batch;
  return fiscalYear ?? Number((periodFrom ?? heute).slice(0, 4));
}

/** Referenzen mit Version, die die Werkbank zeigt: zuordenbare und gebuchte Belege. */
function belegReferenzen(detail: StapelDetail) {
  return [
    ...detail.documents.map((beleg) => beleg.beleg),
    ...detail.entries.flatMap((buchung) => buchung.documents),
  ];
}

/**
 * Gesellschafter und Anlagegüter für Zeilen auf Privat- und Anlagekonten
 * (FP-A4-03): nur, wenn im Stapel gebucht wird und der Kontenrahmen solche Konten
 * hat, oder wenn eine Buchung schon eine Zuordnung zeigt. Scheitert eine Liste,
 * bleibt die Werkbank nutzbar; das Feld nennt den Grund. `wege` führt zum Anlegen
 * dessen, was noch fehlt (C5).
 */
async function zuordnungenLesen(
  seite: FibuMandantSeite,
  detail: StapelDetail,
  katalog: Buchungskatalog,
  rechte: FibuRechte,
): Promise<Zuordnungen> {
  // Zu einem festgeschriebenen Storno ist die Neubuchung noch möglich.
  const offen =
    rechte.book &&
    (detail.batch.status !== 'POSTED' ||
      detail.entries.some((buchung) => buchung.reversalOfId !== null));
  const komponenten = detail.entries.flatMap((buchung) => buchung.components);
  const noetig = (merkmal: string, feld: 'shareholderId' | 'assetId') =>
    (offen && katalog.accounts.some((konto) => konto.tags.includes(merkmal))) ||
    komponenten.some((komponente) => komponente[feld] !== null);
  const [gesellschafter, anlagen] = await Promise.all([
    noetig(KONTOMERKMAL_GESELLSCHAFTER, 'shareholderId')
      ? fibuLesen(seite, ENDPUNKTE.gesellschafterLesen)
      : null,
    noetig(KONTOMERKMAL_ANLAGEGUT, 'assetId') ? fibuLesen(seite, ENDPUNKTE.anlagenLesen) : null,
  ]);
  return {
    gesellschafter: gesellschafter?.ok
      ? gesellschafter.daten.shareholders.map((person) => ({
          id: person.id,
          name: `${person.code} ${person.displayName}${person.validTo ? ` (bis ${kalendertag(person.validTo)})` : ''}`,
        }))
      : null,
    // Stillgelegte und Anlagegüter anderer Betriebe lehnt fibu ab.
    anlagen: anlagen?.ok
      ? anlagen.daten.assets
          .filter(
            (anlage) =>
              anlage.retiredAt === null && anlage.businessUnitId === detail.batch.businessUnitId,
          )
          .map((anlage) => ({ id: anlage.id, name: `${anlage.inventoryNumber} ${anlage.name}` }))
      : null,
    wege: {
      gesellschafter: rechte.admin ? fibuHref(seite.mandantId, 'gesellschafter') : null,
      anlagen: rechte.book
        ? `${fibuHref(seite.mandantId, 'anlagen/neu')}?betrieb=${encodeURIComponent(detail.batch.businessUnitId)}`
        : null,
    },
  };
}

export default async function FibuBatchPage({
  params,
}: {
  params: Promise<{ id: string; batchId: string }>;
}) {
  const { id, batchId } = await params;
  const seite = await fibuMandantSeite(id);
  notFoundUnlessUuid(batchId);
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
  const stapel = await fibuLesen(seite, ENDPUNKTE.stapelLesen, {
    params: { stapelId: batchId.toLowerCase() },
  });
  if (!stapel.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section="buchungen"
        title={TITEL}
        zustand={stapel.zustand}
      />
    );
  }
  const detail = stapel.daten;
  const heute = berlinerKalendertag();
  const [katalog, titel] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.buchungskatalogLesen, {
      query: { jahr: String(katalogjahr(detail, heute)) },
    }),
    belegtitelLesen(seite, belegReferenzen(detail)),
  ]);
  if (!katalog.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section="buchungen"
        title={detail.batch.label}
        zustand={katalog.zustand}
      />
    );
  }

  const zuordnungen = await zuordnungenLesen(seite, detail, katalog.daten, rechte);

  return (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="buchungen"
      title={detail.batch.label}
      actions={
        <Link className="btn-secondary" href={fibuHref(id, 'buchungen')}>
          Alle Stapel
        </Link>
      }
    >
      <Workbench
        clientId={id}
        detail={detail}
        catalog={katalog.daten}
        titel={titel}
        zuordnungen={zuordnungen}
        rechte={rechte}
        statusBadge={<TonBadge zustand={zustand(STAPEL_STATUS, detail.batch.status)} />}
        today={heute}
        buchungenHref={fibuHref(id, 'buchungen')}
      />
      <FibuDraftNotice />
    </FibuFrame>
  );
}
