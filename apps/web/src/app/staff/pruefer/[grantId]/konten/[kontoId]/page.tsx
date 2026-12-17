// =============================================================================
// Prüferansicht: Kontoblatt eines Kontos (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Zeilen, Summen und Saldo rechnet fibu nur über die Buchungszeilen im Umfang
// der Freigabe (`prueferKontoblattLesen`). Ein Konto ohne Bewegung im Umfang
// meldet fibu mit 404; die Seite zeigt dann „Konto nicht im Umfang“ wie im
// Quellstand (`pruefer/[grantId]/konten/page.tsx`, feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { betrag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { isUuid } from '@/lib/uuid';
import { fibuLesenOptional, fibuPrueferSeite } from '@/server/fibu/seite';
import {
  PrueferFrame,
  PrueferZustand,
  ZeitraumFilter,
  prueferHref,
} from '../../../_components/pruefer-frame';
import { mandantDerFreigabe, zeitraumAus, type Suchparameter } from '../../../_lib/seite';

export default async function FibuPrueferKontoblattPage({
  params,
  searchParams,
}: {
  params: Promise<{ grantId: string; kontoId: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const { grantId, kontoId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Kontoblatt" zustand={seite.zustand} />;
  if (!isUuid(kontoId)) notFound();
  const freigabe = seite.freigabe!;
  const filter = zeitraumAus(await searchParams);
  const mandantName = await mandantDerFreigabe(seite);
  const kontenHref = prueferHref(freigabe.id, 'konten', { von: filter.von, bis: filter.bis });
  const href = prueferHref(freigabe.id, `konten/${encodeURIComponent(kontoId)}`);
  const gelesen = await fibuLesenOptional(seite, ENDPUNKTE.prueferKontoblattLesen, {
    params: { kontoId: kontoId.toLowerCase() },
    query: filter,
  });
  const kopf = (
    <>
      <Link className="back-link" href={kontenHref}>
        ← Alle Konten
      </Link>
      <ZeitraumFilter action={href} von={filter.von} bis={filter.bis} />
    </>
  );
  if (!gelesen.ok) {
    return (
      <PrueferFrame
        freigabeId={freigabe.id}
        mandantName={mandantName}
        bereich="konten"
        titel="Kontoblatt"
      >
        {kopf}
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const blatt = gelesen.daten;
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="konten"
      titel="Kontoblatt"
    >
      {kopf}
      {blatt === null ? (
        <p className="card p-6 text-sm text-muted">Konto nicht im Umfang.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <caption className="p-3 text-left font-semibold text-primary">
              {blatt.code} {blatt.name}
            </caption>
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th scope="col" className="th">
                  Nr.
                </th>
                <th scope="col" className="th">
                  Buchungsdatum
                </th>
                <th scope="col" className="th">
                  Beleg
                </th>
                <th scope="col" className="th">
                  Text
                </th>
                <th scope="col" className="th text-right">
                  Soll
                </th>
                <th scope="col" className="th text-right">
                  Haben
                </th>
                <th scope="col" className="th text-right">
                  Saldo
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {blatt.lines.map((zeile, index) => (
                <tr key={`${zeile.entryId}:${index}`}>
                  <td className="px-3 py-1">{zeile.journalNumber ?? '–'}</td>
                  <td className="px-3 py-1">{kalendertag(zeile.postingDate)}</td>
                  <td className="px-3 py-1">{zeile.reference}</td>
                  <td className="px-3 py-1">{zeile.description}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(zeile.debit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(zeile.credit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(zeile.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={4} className="th">
                  Summe
                </th>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.totalDebit)}</td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.totalCredit)}</td>
                <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.balance)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </PrueferFrame>
  );
}
