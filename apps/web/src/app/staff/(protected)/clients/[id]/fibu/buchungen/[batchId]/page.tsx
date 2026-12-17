// =============================================================================
// Buchungswerkbank eines Stapels (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-POST-BALANCE-001,
// FIBU-POST-FOUREYES-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `buchungen/[batchId]/page.tsx`).
// Daten aus fibu: `stapelLesen` (Stapel, Buchungen, Transaktionen, Belege als
// Referenz, Vier-Augen-Angaben, Berichtigungskandidaten) und
// `buchungskatalogLesen` für das Wirtschaftsjahr des Stapels (sonst das Jahr
// des Zeitraumbeginns, sonst das Berliner Kalenderjahr wie im Quellstand). Die
// Titel der Belege liest die Seite aus der Konsole (`belegtitel.ts`). Die
// Werkbank schreibt nur über `_aktionen/buchen.ts`.
// =============================================================================

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { berlinerKalendertag, STAPEL_STATUS, zustand } from '@taxtronik/fibu-contract/anzeige';
import { z } from 'zod';
import { TonBadge } from '@/components/fibu/zustand';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from '../../_components/fibu-frame';
import { belegtitelLesen } from './belegtitel';
import { Workbench } from './_workbench/workbench';
import type { StapelDetail } from './_workbench/typen';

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

export default async function FibuBatchPage({
  params,
}: {
  params: Promise<{ id: string; batchId: string }>;
}) {
  const { id, batchId } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="buchungen" title={TITEL} zustand={seite.zustand} />
    );
  }
  if (!z.uuid().safeParse(batchId).success) notFound();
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
        rechte={rechte}
        statusBadge={<TonBadge zustand={zustand(STAPEL_STATUS, detail.batch.status)} />}
        today={heute}
        buchungenHref={fibuHref(id, 'buchungen')}
      />
      <FibuDraftNotice />
    </FibuFrame>
  );
}
