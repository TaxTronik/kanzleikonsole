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
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { text, zeitpunktBerlin, ZUORDNUNG_STAND } from '@taxtronik/fibu-contract/anzeige';
import { fibuLesen, fibuMandantSeite, fibuTenantLesen } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuRechte,
} from '../_components/fibu-frame';
import {
  dokumentDownloadHref,
  dokumentHref,
  dokumenteZuReferenzenTx,
  referenzSchluessel,
} from './dokumente';

const TITEL = 'Belege';
const LEAD =
  'Belege werden beim Buchen einer Transaktion zugeordnet und auf die Buchungszeilen aufgeteilt.';

export default async function FibuDocumentsPage({ params }: { params: Promise<{ id: string }> }) {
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
  const [uebersicht, belege] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.belegeLesen),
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
  const documents = belege.daten.documents;
  const ablage = await fibuTenantLesen(seite, (tx) =>
    dokumenteZuReferenzenTx(
      tx,
      { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId },
      documents.map((d) => d.beleg),
    ),
  );

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="belege" title={TITEL} lead={LEAD}>
      <div className="card overflow-x-auto">
        {documents.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted">Noch keine Belege erfasst.</p>
        ) : (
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
                    <td className="px-3 py-2 text-secondary">{document.documentType}</td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {document.logicalReference ?? '–'}
                    </td>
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
        )}
      </div>
    </FibuFrame>
  );
}
