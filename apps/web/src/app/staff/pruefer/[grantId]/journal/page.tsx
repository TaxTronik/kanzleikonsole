// =============================================================================
// Prüferansicht: Journal der festgeschriebenen Buchungen (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Sichtbar ist, was fibu im Umfang der Freigabe liefert (`prueferJournalLesen`,
// je Seite höchstens 100 Buchungen mit ihren Zeilen). Zeitraum und Seite kommen
// aus der Adresse und werden vor dem Abruf mit dem Schema des Vertrags geprüft;
// Ungültiges entfällt. Quellstand: `pruefer/[grantId]/journal/page.tsx`
// (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { betrag, centAus, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { fibuLesen, fibuPrueferSeite } from '@/server/fibu/seite';
import {
  PrueferFrame,
  PrueferZustand,
  ZeitraumFilter,
  prueferHref,
} from '../../_components/pruefer-frame';
import { journalAbfrageAus, mandantDerFreigabe, type Suchparameter } from '../../_lib/seite';

/** Betrag einer Seite (Soll/Haben); 0,00 € bleibt leer wie im Quellstand. */
function seitenbetrag(wert: string): string {
  return centAus(wert) === 0 ? '' : betrag(wert);
}

export default async function FibuPrueferJournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ grantId: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const { grantId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Journal" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const abfrage = journalAbfrageAus(await searchParams);
  const mandantName = await mandantDerFreigabe(seite);
  const href = prueferHref(freigabe.id, 'journal');
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferJournalLesen, { query: abfrage });
  const filter = <ZeitraumFilter action={href} von={abfrage.von} bis={abfrage.bis} />;
  if (!gelesen.ok) {
    return (
      <PrueferFrame
        freigabeId={freigabe.id}
        mandantName={mandantName}
        bereich="journal"
        titel="Journal"
      >
        {filter}
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const journal = gelesen.daten;
  const seitenHref = (nummer: number) =>
    prueferHref(freigabe.id, 'journal', {
      von: abfrage.von,
      bis: abfrage.bis,
      seite: String(nummer),
    });
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="journal"
      titel="Journal"
    >
      {filter}
      <p className="text-sm text-secondary">
        {journal.total} Buchungen · Seite {journal.page} von {Math.max(journal.pages, 1)}
      </p>
      {journal.entries.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Keine Buchungen im Umfang.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <caption className="sr-only">Journal</caption>
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th scope="col" className="th">
                  Nr.
                </th>
                <th scope="col" className="th">
                  Buchungsdatum
                </th>
                <th scope="col" className="th">
                  Belegdatum
                </th>
                <th scope="col" className="th">
                  Beleg
                </th>
                <th scope="col" className="th">
                  Konto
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
                <th scope="col" className="th">
                  Steuer
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {journal.entries.flatMap((buchung) =>
                buchung.lines.map((zeile, index) => (
                  <tr key={`${buchung.id}:${zeile.position}`}>
                    <td className="px-3 py-1">
                      {index === 0
                        ? `${buchung.journalNumber ?? '–'}${buchung.fiscalYear ? ` (${buchung.fiscalYear})` : ''}`
                        : ''}
                    </td>
                    <td className="px-3 py-1">
                      {index === 0 ? kalendertag(buchung.postingDate) : ''}
                    </td>
                    <td className="px-3 py-1">
                      {index === 0 ? kalendertag(buchung.documentDate) : ''}
                    </td>
                    <td className="px-3 py-1">
                      {index === 0 ? buchung.reference : ''}
                      {index === 0 && buchung.reversal ? (
                        <span className="badge-gray ml-1">Storno</span>
                      ) : null}
                      {index === 0 && buchung.correction ? (
                        <span className="badge-gray ml-1">Neubuchung</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1">
                      {zeile.accountCode} {zeile.accountName}
                    </td>
                    <td className="px-3 py-1">
                      {zeile.description ?? (index === 0 ? buchung.description : '')}
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums">
                      {seitenbetrag(zeile.debit)}
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums">
                      {seitenbetrag(zeile.credit)}
                    </td>
                    <td className="px-3 py-1">{zeile.taxCode ?? ''}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {journal.pages > 1 ? (
        <nav aria-label="Seiten des Journals" className="flex gap-3 text-sm">
          {journal.page > 1 ? (
            <Link href={seitenHref(journal.page - 1)}>← Vorherige Seite</Link>
          ) : null}
          {journal.page < journal.pages ? (
            <Link href={seitenHref(journal.page + 1)}>Nächste Seite →</Link>
          ) : null}
        </nav>
      ) : null}
    </PrueferFrame>
  );
}
