// =============================================================================
// Prüferansicht: Übersicht einer Freigabe (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Einstieg `fibuPrueferSeite(grantId)`: Prüfersitzung, eigene nutzbare
// Freigabe, Mandant im Tenant und nicht anonymisiert, Akteur mit `pfg`. Umfang
// und Zahlen liefert fibu (`prueferUebersichtLesen`), den Mandantennamen die
// Konsole. Quellstand: `pruefer/[grantId]/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import {
  freigabeUmfangText,
  kalendertag,
  steuerbereichText,
  zeitraum,
} from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { fibuLesen, fibuPrueferSeite } from '@/server/fibu/seite';
import { PrueferFrame, PrueferZustand, prueferHref } from '../_components/pruefer-frame';
import { mandantDerFreigabe } from '../_lib/seite';

function Zahl({ label, wert, href }: { label: string; wert: number; href: string }) {
  return (
    <Link href={href} className="card block p-4 hover:bg-gray-50">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums text-primary">{wert}</p>
    </Link>
  );
}

export default async function FibuPrueferUebersichtPage({
  params,
}: {
  params: Promise<{ grantId: string }>;
}) {
  const { grantId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Übersicht" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const mandantName = await mandantDerFreigabe(seite);
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferUebersichtLesen);
  if (!gelesen.ok) {
    return (
      <PrueferFrame freigabeId={freigabe.id} mandantName={mandantName} bereich="" titel="Übersicht">
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const uebersicht = gelesen.daten;
  // Fail closed: Die Antwort muss genau zur Freigabe der Seite gehören.
  if (
    uebersicht.grant.id.toLowerCase() !== freigabe.id ||
    uebersicht.grant.mandantId.toLowerCase() !== freigabe.mandantId
  ) {
    notFound();
  }
  const { grant } = uebersicht;
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich=""
      titel="Übersicht"
      lead={
        <>
          {freigabeUmfangText(grant)} · {steuerbereichText(grant.taxScopes)} · gültig{' '}
          {kalendertag(grant.validFrom)} bis {kalendertag(grant.validUntil)}
        </>
      }
    >
      <section aria-labelledby="pruefer-zahlen" className="space-y-3">
        <h2 id="pruefer-zahlen" className="sr-only">
          Umfang der Freigabe
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Zahl
            label="Festgeschriebene Buchungen"
            wert={uebersicht.entries}
            href={prueferHref(freigabe.id, 'journal')}
          />
          <Zahl
            label="Belege"
            wert={uebersicht.documents}
            href={prueferHref(freigabe.id, 'belege')}
          />
          <Zahl
            label="Exporte"
            wert={uebersicht.exports}
            href={prueferHref(freigabe.id, 'exporte')}
          />
        </div>
        <dl className="card p-4 text-sm">
          <dt className="text-muted">Buchungsdaten im Umfang</dt>
          <dd className="text-primary">
            {uebersicht.firstPostingDate
              ? zeitraum(uebersicht.firstPostingDate, uebersicht.lastPostingDate)
              : 'keine'}
          </dd>
        </dl>
      </section>
    </PrueferFrame>
  );
}
