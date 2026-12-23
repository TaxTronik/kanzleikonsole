// =============================================================================
// Prüferansicht: Konten mit Summen (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Summen rechnet fibu nur über die Buchungszeilen im Umfang der Freigabe
// (`prueferKontenLesen`); Konten ohne Bewegung im Umfang erscheinen nicht. Das
// Kontoblatt liegt unter `konten/[kontoId]`. Quellstand:
// `pruefer/[grantId]/konten/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { betrag } from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuLesen, fibuPrueferSeite } from '@/server/fibu/seite';
import {
  PrueferFrame,
  PrueferZustand,
  ZeitraumFilter,
  prueferHref,
} from '../../_components/pruefer-frame';
import { mandantDerFreigabe, zeitraumAus, type Suchparameter } from '../../_lib/seite';

export default async function FibuPrueferKontenPage({
  params,
  searchParams,
}: {
  params: Promise<{ grantId: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const { grantId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Konten" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const filter = zeitraumAus(await searchParams);
  const mandantName = await mandantDerFreigabe(seite);
  const href = prueferHref(freigabe.id, 'konten');
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferKontenLesen, { query: filter });
  const formular = <ZeitraumFilter action={href} von={filter.von} bis={filter.bis} />;
  if (!gelesen.ok) {
    return (
      <PrueferFrame
        freigabeId={freigabe.id}
        mandantName={mandantName}
        bereich="konten"
        titel="Konten"
      >
        {formular}
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const { accounts } = gelesen.daten;
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="konten"
      titel="Konten"
    >
      {formular}
      {accounts.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Keine Kontenbewegungen im Umfang.</p>
      ) : (
        <Rollbereich label="Konten mit Bewegungen" className="card">
          <table className="w-full min-w-[48rem] text-sm">
            <caption className="sr-only">Konten mit Bewegungen</caption>
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th scope="col" className="th">
                  Konto
                </th>
                <th scope="col" className="th">
                  Bezeichnung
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
              {accounts.map((konto) => (
                <tr key={konto.id}>
                  <td className="px-3 py-1">
                    <Link
                      className="underline-offset-2 hover:underline"
                      href={prueferHref(freigabe.id, `konten/${encodeURIComponent(konto.id)}`, {
                        von: filter.von,
                        bis: filter.bis,
                      })}
                    >
                      {konto.code}
                    </Link>
                  </td>
                  <td className="px-3 py-1">{konto.name}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(konto.debit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(konto.credit)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{betrag(konto.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Rollbereich>
      )}
    </PrueferFrame>
  );
}
