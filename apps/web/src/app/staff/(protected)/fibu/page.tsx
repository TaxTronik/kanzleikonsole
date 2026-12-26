// =============================================================================
// Finanzbuchführung: Arbeitsliste über alle Mandanten (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-POST-FOUREYES-001
// (ungeprüfter Entwurf)
//
// Quellstand (feat/fibu-modul @ 76ca3380, staff/(protected)/fibu/page.tsx).
// Einstieg `fibuKanzleiSeite()`: Modul `fibu`, Dienst eingerichtet, Akteur
// ohne Mandant und die Liste der Mandanten, auf die die Person nach den Regeln
// der Konsole zugreifen darf (`accessibleClientsWhereFor`). fibu zählt je
// Mandant mit Buchhaltung, was zu tun ist (`arbeitslisteLesen`, Body = diese
// Liste): offene Transaktionen, Transaktionen ohne Stapel, Stapel im Entwurf und in Prüfung, Stapel, die
// die Person nach dem Vier-Augen-Prinzip freigeben dürfte, fehlgeschlagene
// Exporte, abgewiesene Dateien der Abholung (neu) und offene Prüfbefunde.
// Namen der Mandanten ergänzt die Konsole. Darüber stehen Belege, die fibu
// nicht übernommen hat (FP-A9-10, FIBU-NACHWEIS-001), und Hinweise zu Kontoauszügen
// (FP-A7-17) – aus der Konsole, also auch, wenn fibu nicht antwortet.
// =============================================================================

import Link from 'next/link';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import type { ReactNode } from 'react';
import { AuszugshinweiseListe } from './_components/auszugshinweise';
import { NichtUebergebeneBelegeListe } from './_components/nicht-uebergebene-belege';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuKanzleiSeite, fibuLesen, fibuTenantLesen } from '@/server/fibu/seite';
import { auszugshinweiseTx, nichtUebergebeneBelegeTx } from '@/server/fibu/uebergabe';

const TITEL = 'Finanzbuchführung';

function Rahmen({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-7xl space-y-6 p-4 sm:p-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Mandatsarbeit</p>
        <h1 className="page-title">{TITEL}</h1>
        <p className="text-sm text-secondary">
          Mandanten mit eingerichteter Buchhaltung und ihre offenen Arbeiten. Einrichten lässt sich
          die Buchhaltung in der Mandantenakte unter „Finanzbuchführung“.
        </p>
      </div>
      {children}
    </div>
  );
}

function Count({ value, tone }: { value: number; tone: 'yellow' | 'red' | 'brand' }) {
  if (value === 0) return <span className="text-muted">0</span>;
  return <span className={`badge-${tone}`}>{value}</span>;
}

/** Berliner Kalendertag eines Zeitpunkts als TT.MM.JJJJ (wie im Quellstand nur das Datum). */
function tagBerlin(zeitpunkt: string | null): string {
  return zeitpunkt ? kalendertag(berlinerKalendertag(new Date(zeitpunkt))) : '–';
}

const mandantHref = (mandantId: string, abschnitt = '') =>
  `/staff/clients/${encodeURIComponent(mandantId)}/fibu${abschnitt}`;

export default async function FibuWorklistPage() {
  const seite = await fibuKanzleiSeite();
  if (!seite.ok) {
    return (
      <Rahmen>
        <FibuZustandHinweis zustand={seite.zustand} />
      </Rahmen>
    );
  }
  const rechte = new Set(seite.akteur.rechte ?? []);
  if (rechte.size === 0) {
    return (
      <Rahmen>
        <p className="alert-warning" role="status">
          Für die Finanzbuchführung fehlt Ihnen ein Recht (Buchen, Festschreiben oder Verwalten).
        </p>
      </Rahmen>
    );
  }
  const { tenantId } = seite.session.user;
  const belege = await fibuTenantLesen(seite, async (tx) => {
    const bezug = { tenantId, mandantIds: seite.liste.mandantIds };
    return {
      nichtUebergeben: await nichtUebergebeneBelegeTx(tx, bezug),
      hinweise: await auszugshinweiseTx(tx, bezug),
    };
  });
  const belegabschnitte = (
    <>
      <NichtUebergebeneBelegeListe daten={belege.nichtUebergeben} />
      <AuszugshinweiseListe daten={belege.hinweise} />
    </>
  );
  const liste = await fibuLesen(seite, ENDPUNKTE.arbeitslisteLesen);
  if (!liste.ok) {
    return (
      <Rahmen>
        {belegabschnitte}
        <FibuZustandHinweis zustand={liste.zustand} />
      </Rahmen>
    );
  }
  const ids = liste.daten.rows.map((row) => row.mandantId.toLowerCase());
  const namen = await fibuTenantLesen(seite, async (tx) => {
    if (ids.length === 0) return new Map<string, string>();
    const mandanten = await tx.client.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(mandanten.map((m) => [m.id, m.name]));
  });
  // Nur Mandanten, die die Konsole kennt (fibu antwortet ohnehin nur zur gebundenen Liste).
  const rows = liste.daten.rows
    .map((row) => ({ ...row, name: namen.get(row.mandantId.toLowerCase()) }))
    .filter((row): row is typeof row & { name: string } => row.name !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name, 'de-DE'));

  return (
    <Rahmen>
      {belegabschnitte}
      {rows.length === 0 ? (
        <p className="card p-6 text-sm text-muted">
          Noch keine Buchhaltung eingerichtet oder kein Zugriff auf einen Mandanten mit Buchhaltung.
        </p>
      ) : (
        <Rollbereich label="Mandanten mit Buchhaltung" className="card">
          <table className="w-full min-w-[66rem] text-sm">
            <thead>
              <tr className="border-b border-default bg-gray-50">
                <th className="th">Mandant</th>
                <th className="th text-right">Zur Freigabe</th>
                <th className="th text-right">In Prüfung</th>
                <th className="th text-right">Entwürfe</th>
                <th className="th text-right">Offene Transaktionen</th>
                <th className="th text-right">Ohne Stapel</th>
                <th className="th text-right">Fehlgeschlagene Exporte</th>
                <th className="th text-right">Abgewiesene Dateien</th>
                <th className="th text-right">Offene Befunde</th>
                <th className="th">Zuletzt festgeschrieben</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {rows.map((row) => (
                <tr key={row.mandantId} className="hover:bg-gray-50">
                  <td className="px-3 py-2">
                    <Link
                      className="font-medium text-primary hover:underline"
                      href={mandantHref(row.mandantId)}
                    >
                      {row.name}
                    </Link>
                    <span className="block text-xs text-muted">{row.businessUnits} Betrieb(e)</span>
                    {row.cashVatApprovalsWithoutEvidence ? (
                      <Link
                        className="block text-xs text-amber-800 hover:underline dark:text-amber-200"
                        href={mandantHref(row.mandantId, '/steuern')}
                      >
                        Nachweis der Ist-Versteuerung fehlt
                      </Link>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      className="hover:underline"
                      href={mandantHref(row.mandantId, '/buchungen?status=REVIEW')}
                    >
                      <Count value={row.reviewableByViewer} tone="brand" />
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Count value={row.reviewBatches} tone="yellow" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Count value={row.draftBatches} tone="yellow" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Count value={row.openWorkItems} tone="yellow" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      className="hover:underline"
                      href={mandantHref(row.mandantId, '/buchungen')}
                    >
                      <Count value={row.freeTransactions ?? 0} tone="yellow" />
                    </Link>
                    {row.possibleDuplicates ? (
                      <span className="block text-xs text-muted">
                        {row.possibleDuplicates} vielleicht doppelt
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Count value={row.failedExports} tone="red" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      className="hover:underline"
                      href={mandantHref(row.mandantId, '/jahresabschluss')}
                    >
                      <Count value={row.rejectedPickups} tone="red" />
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Count value={row.openFindings} tone="red" />
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{tagBerlin(row.lastPostedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Rollbereich>
      )}
      <p className="text-xs text-muted">
        „Zur Freigabe“: Stapel in Prüfung, die Sie weder erstellt noch zur Prüfung gegeben haben
        (Vier-Augen-Prinzip). „Ohne Stapel“: eingelesene Transaktionen, die noch kein Stapel
        übernommen hat; sie fehlen in Büchern und Meldungen. „Vielleicht doppelt“: Transaktionen,
        die schon in einem anderen Auszug gestanden haben können und auf die Antwort der Mandantin
        warten; sie zählen nicht zu „Ohne Stapel“. Die Regeln der Finanzbuchführung sind ungeprüfte
        fachliche Entwürfe.
      </p>
    </Rahmen>
  );
}
