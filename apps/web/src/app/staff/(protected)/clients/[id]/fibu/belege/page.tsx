// =============================================================================
// Belege der Buchhaltung (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001 (Konsole); im Dienst
// FIBU-SOURCE-IMPORT-001, FIBU-POST-IMMUTABLE-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, belege/page.tsx). fibu liefert die
// Belege als Referenzen mit Belegart, logischer Referenz und Zuordnungen
// (`belegeLesen`); Titel und Download kommen aus der Ablage der Konsole
// (`./dokumente.ts`: nur Dokumente mit Bindung in `fibu_document_reference`).
// Zugeordnet wird beim Buchen. Ob die Buchhaltung eingerichtet ist, sagt
// `uebersichtLesen` (`ledger`).
//
// Die Liste kommt seitenweise (500 je Seite) und lässt sich nach Eingangstag
// eingrenzen (`von`, `bis`, `seite`). Mit Suchtext (`suche`) sucht die Konsole in den
// Titeln, die fibu nicht kennt (`./titelsuche.tsx`).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE, type BelegeAntwortSchema } from '@taxtronik/fibu-contract';
import { text, zeitpunktBerlin, ZUORDNUNG_STAND } from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { listenSeite, seitenAbfrage, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import {
  fibuLesen,
  fibuMandantSeite,
  fibuTenantLesen,
  type FibuLeseErgebnis,
  type FibuMandantSeite,
} from '@/server/fibu/seite';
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
  belegeNachTitelTx,
  dokumentDownloadHref,
  dokumentHref,
  dokumenteZuReferenzenTx,
  referenzSchluessel,
  type KonsoleDokument,
  type Titeltreffer,
} from './dokumente';
import { belegartText } from '@/components/fibu/belegart';
import { Rollbereich } from '@/components/fibu/rollbereich';
import {
  belegfilter,
  DocumentFilter,
  NoDocuments,
  TitleMatches,
  type Belegfilter,
} from './titelsuche';

type Belegliste = z.output<typeof BelegeAntwortSchema>;

const TITEL = 'Belege';
const LEAD =
  'Belege werden beim Buchen einer Transaktion zugeordnet und auf die Buchungszeilen aufgeteilt.';

/** Belege zur Adresse: mit Suchtext aus den Titeln der Konsole, sonst aus fibu. */
async function belegeLaden(
  seite: FibuMandantSeite,
  { suche, von, bis }: Belegfilter,
  wunsch: number,
): Promise<
  | { ok: true; umfang: Titeltreffer; treffer: Titeltreffer['treffer'] }
  | { ok: true; umfang: Belegliste; treffer: null }
  | Extract<FibuLeseErgebnis<never>, { ok: false }>
> {
  if (suche !== undefined) {
    const bezug = { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId };
    const { daten } = await vorhandeneSeiteLesen(wunsch, async (nr) => ({
      ok: true as const,
      daten: await fibuTenantLesen(seite, (tx) =>
        belegeNachTitelTx(tx, bezug, { suche, von, bis, seite: nr, mitAusgangsrechnungen: true }),
      ),
    }));
    return { ok: true, umfang: daten, treffer: daten.treffer };
  }
  const belege = await vorhandeneSeiteLesen(wunsch, (nr) =>
    fibuLesen(seite, ENDPUNKTE.belegeLesen, {
      query: { ...(von ? { von } : {}), ...(bis ? { bis } : {}), ...seitenAbfrage(nr) },
    }),
  );
  return belege.ok ? { ok: true, umfang: belege.daten, treffer: null } : belege;
}

function DocumentsTable({
  documents,
  ablage,
}: {
  documents: Belegliste['documents'];
  ablage: Map<string, KonsoleDokument>;
}) {
  return (
    <table className="w-full min-w-[56rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th">Beleg</th>
          <th className="th">Art</th>
          <th className="th">Referenz</th>
          <th className="th">Eingang</th>
          <th className="th">Zuordnung</th>
          <th className="th">SHA-256 (Original)</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {documents.map((document) => {
          const dokument = ablage.get(referenzSchluessel(document.beleg));
          return (
            <tr key={referenzSchluessel(document.beleg)}>
              <td className="px-3 py-2 text-primary">
                {dokument ? (
                  <>
                    <Link className="hover:underline" href={dokumentHref(dokument)}>
                      {dokument.titel}
                    </Link>
                    <a
                      className="ml-2 text-xs text-secondary underline"
                      href={dokumentDownloadHref(dokument)}
                    >
                      Herunterladen
                    </a>
                  </>
                ) : (
                  <span className="text-muted">Nicht in der Ablage gefunden</span>
                )}
              </td>
              <td className="px-3 py-2 text-secondary">{belegartText(document.documentType)}</td>
              <td className="px-3 py-2 font-mono text-xs">{document.logicalReference ?? '–'}</td>
              <td className="px-3 py-2 text-xs text-muted">
                {zeitpunktBerlin(document.receivedAt)}
              </td>
              <td className="px-3 py-2 text-xs text-secondary">
                {document.allocations} Aufteilung(en), davon {document.postedAllocations}{' '}
                festgeschrieben
                {document.matches.map((match) => (
                  <span key={match.disposition} className="badge-gray ml-1">
                    {text(ZUORDNUNG_STAND, match.disposition)}: {match.count}
                  </span>
                ))}
              </td>
              <td className="px-3 py-2 font-mono text-xs text-muted">
                {`${document.beleg.sha256.slice(0, 16)}…`}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default async function FibuDocumentsPage({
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
      <FibuMandantZustand clientId={id} section="belege" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="belege" title={TITEL} lead={LEAD}>
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const adresse = await searchParams;
  const filter = belegfilter(adresse);
  const [uebersicht, belege] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    belegeLaden(seite, filter, listenSeite(adresse['seite'])),
  ]);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="belege"
      title={TITEL}
      zustand={zustand}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!belege.ok) return zustandSeite(belege.zustand);
  if (uebersicht.daten.ledger === null) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="belege" title={TITEL} lead={LEAD}>
        <FibuNotSetUp clientId={id} />
      </FibuFrame>
    );
  }
  const documents = belege.treffer === null ? belege.umfang.documents : [];
  const ablage = await fibuTenantLesen(seite, (tx) =>
    dokumenteZuReferenzenTx(
      tx,
      { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId },
      documents.map((d) => d.beleg),
    ),
  );
  const leer = (belege.treffer ?? documents).length === 0;

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="belege" title={TITEL} lead={LEAD}>
      <DocumentFilter filter={filter} />
      <Kuerzungshinweis umfang={belege.umfang} einheit="Belegen" />
      <Rollbereich label="Belege" className="card">
        {leer ? (
          <NoDocuments
            clientId={id}
            gefiltert={Object.values(filter).some((wert) => wert !== undefined)}
          />
        ) : belege.treffer ? (
          <TitleMatches clientId={id} treffer={belege.treffer} />
        ) : (
          <DocumentsTable documents={documents} ablage={ablage} />
        )}
        <ListenSeiten
          umfang={belege.umfang}
          basis={fibuHref(id, 'belege')}
          abfrage={{ ...filter }}
        />
      </Rollbereich>
    </FibuFrame>
  );
}
