// =============================================================================
// Prüferansicht: Kontoblatt eines Kontos (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Zeilen, Summen und Saldo rechnet fibu nur über die Buchungszeilen im Umfang
// der Freigabe (`prueferKontoblattLesen`). Lange Kontoblätter kommen seitenweise
// (2000 Zeilen, FP-A9-08); Summen und Saldo gelten für alle Seiten. Zu einem Konto
// des Mandanten ohne Zeile im Umfang liefert fibu ein leeres Blatt mit Nummer und
// Namen. Beides gehört nicht zum Umfang: Die Seite zeigt es nicht, sondern
// „Konto nicht im Umfang“ wie zu einem unbekannten Konto (404).
// Quellstand: `pruefer/[grantId]/konten/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { betrag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuLesenOptional, fibuPrueferSeite } from '@/server/fibu/seite';
import {
  Blaettern,
  PrueferFrame,
  PrueferZustand,
  Seitenzahl,
  ZeitraumFilter,
  prueferHref,
} from '../../../_components/pruefer-frame';
import { mandantDerFreigabe, seitenAbfrageAus, type Suchparameter } from '../../../_lib/seite';

export default async function FibuPrueferKontoblattPage({
  params,
  searchParams,
}: {
  params: Promise<{ grantId: string; kontoId: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const { grantId, kontoId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  notFoundUnlessUuid(kontoId);
  if (!seite.ok) return <PrueferZustand titel="Kontoblatt" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const abfrage = seitenAbfrageAus(await searchParams);
  const mandantName = await mandantDerFreigabe(seite);
  const kontenHref = prueferHref(freigabe.id, 'konten', {
    von: abfrage.von,
    bis: abfrage.bis,
  });
  const bereich = `konten/${encodeURIComponent(kontoId)}`;
  const href = prueferHref(freigabe.id, bereich);
  const gelesen = await fibuLesenOptional(seite, ENDPUNKTE.prueferKontoblattLesen, {
    params: { kontoId: kontoId.toLowerCase() },
    query: abfrage,
  });
  const kopf = (
    <>
      <Link className="back-link" href={kontenHref}>
        ← Alle Konten
      </Link>
      <ZeitraumFilter action={href} von={abfrage.von} bis={abfrage.bis} />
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
  const blatt = gelesen.daten?.total ? gelesen.daten : null;
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="konten"
      titel="Kontoblatt"
    >
      {kopf}
      {blatt === null ? (
        <p className="card p-6 text-sm text-muted">
          Konto nicht im Umfang.
          {abfrage.von || abfrage.bis
            ? ' Vielleicht blendet der gewählte Zeitraum seine Buchungen aus.'
            : ''}
        </p>
      ) : (
        <>
          <Seitenzahl liste={blatt} einheit={['Buchungszeile', 'Buchungszeilen']} />
          <Rollbereich label="Kontoblatt" className="card">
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
                    {blatt.pages > 1 ? 'Summe aller Seiten' : 'Summe'}
                  </th>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.totalDebit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.totalCredit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(blatt.balance)}</td>
                </tr>
              </tfoot>
            </table>
          </Rollbereich>
          <Blaettern
            liste={blatt}
            bezeichnung="Seiten des Kontoblatts"
            hrefFuer={(seite) => prueferHref(freigabe.id, bereich, { ...abfrage, seite })}
          />
        </>
      )}
    </PrueferFrame>
  );
}
