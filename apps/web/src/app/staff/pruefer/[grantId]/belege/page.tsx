// =============================================================================
// Prüferansicht: Belege der sichtbaren Buchungen (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-NACHWEIS-001 (ungeprüfte Entwürfe)
//
// Welche Belege im Umfang liegen, entscheidet fibu (`prueferBelegeLesen`):
// Referenzen auf Dokumente der Konsole (Dokument, Fassung, SHA-256) mit ihren
// Zuordnungen. Titel und Datei kommen aus der Konsole, nur für Dokumente, die
// fibu für diese Freigabe gerade liefert (Download: `belege/[dokumentId]`). Je
// Seite kommen höchstens 500 Belege (FP-A9-08). Woher der Betrag einer Zuordnung
// stammt oder warum er fehlt, nennt fibu (`amountStatus`); die Seite sagt es, statt
// einen leeren Betrag zu zeigen (`zuordnungsbetrag`).
// Quellstand: `pruefer/[grantId]/belege/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import type { z } from 'zod';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { betrag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { belegartText } from '@/components/fibu/belegart';
import { referenzSchluessel } from '@/app/staff/(protected)/clients/[id]/fibu/belege/dokumente';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { fibuLesen, fibuPrueferSeite } from '@/server/fibu/seite';
import {
  Blaettern,
  PrueferFrame,
  PrueferZustand,
  Seitenzahl,
  ZeitraumFilter,
  prueferDateiHref,
  prueferHref,
} from '../../_components/pruefer-frame';
import {
  gebundeneDokumente,
  mandantDerFreigabe,
  seitenAbfrageAus,
  type Suchparameter,
} from '../../_lib/seite';
import { steuerangabe } from '../../_lib/steuerangabe';

type Zuordnung = z.output<
  typeof ENDPUNKTE.prueferBelegeLesen.antwortSchema
>['documents'][number]['allocations'][number];

const BETRAG_JE_STATUS = {
  RECORDED: ({ grossAmount, taxAmount }) =>
    `brutto ${betrag(grossAmount)}, Steuer ${betrag(taxAmount)}`,
  LINE: ({ grossAmount }) => `Betrag der Zeile ${betrag(grossAmount)}, Steuer nicht erfasst`,
  MULTIPLE_DOCUMENTS: () => 'Sammelzahlung für mehrere Belege, Betrag je Beleg nicht erfasst',
  UNDETERMINED: () => 'Betrag nicht bestimmbar: brutto oder netto ist offen',
} as const satisfies Readonly<Record<Zuordnung['amountStatus'], (zuordnung: Zuordnung) => string>>;

/** Betrag einer Zuordnung oder warum er fehlt. */
const zuordnungsbetrag = (zuordnung: Zuordnung): string =>
  BETRAG_JE_STATUS[zuordnung.amountStatus](zuordnung);

export default async function FibuPrueferBelegePage({
  params,
  searchParams,
}: {
  params: Promise<{ grantId: string }>;
  searchParams: Promise<Suchparameter>;
}) {
  const { grantId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Belege" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const abfrage = seitenAbfrageAus(await searchParams);
  const mandantName = await mandantDerFreigabe(seite);
  const formular = (
    <ZeitraumFilter
      action={prueferHref(freigabe.id, 'belege')}
      von={abfrage.von}
      bis={abfrage.bis}
    />
  );
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferBelegeLesen, { query: abfrage });
  if (!gelesen.ok) {
    return (
      <PrueferFrame
        freigabeId={freigabe.id}
        mandantName={mandantName}
        bereich="belege"
        titel="Belege"
      >
        {formular}
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const { documents } = gelesen.daten;
  const ablage = await gebundeneDokumente(
    seite,
    documents.map((beleg) => beleg.beleg),
  );
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="belege"
      titel="Belege"
    >
      {formular}
      <Seitenzahl liste={gelesen.daten} einheit={['Beleg', 'Belege']} />
      {documents.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Keine Belege im Umfang.</p>
      ) : (
        <ul className="space-y-3">
          {documents.map((eintrag) => {
            const dokumentId = eintrag.beleg.dokumentId.toLowerCase();
            const name = ablage.get(referenzSchluessel(eintrag.beleg))?.titel;
            return (
              <li
                key={`${dokumentId}:${eintrag.beleg.versionId}`}
                className="card space-y-1 p-4 text-sm"
              >
                <p className="font-medium text-primary">
                  {name ?? 'Beleg'}{' '}
                  <span className="badge-gray">{belegartText(eintrag.documentType)}</span>
                </p>
                {eintrag.logicalReference ? (
                  <p className="text-secondary">Referenz {eintrag.logicalReference}</p>
                ) : null}
                <p className="break-all text-xs text-muted">
                  SHA-256 der Fassung: {eintrag.beleg.sha256}
                </p>
                {name ? (
                  <p>
                    <a
                      className="underline underline-offset-2"
                      href={prueferDateiHref(freigabe.id, 'belege', dokumentId)}
                    >
                      Herunterladen
                    </a>
                  </p>
                ) : (
                  <p className="text-xs text-muted">Datei in der Konsole nicht abrufbar.</p>
                )}
                <ul className="text-secondary">
                  {eintrag.allocations.map((zuordnung, index) => (
                    <li key={`${zuordnung.reference}:${zuordnung.position}:${index}`}>
                      {kalendertag(zuordnung.postingDate)} · {zuordnung.reference} · Zeile{' '}
                      {zuordnung.position} · {zuordnungsbetrag(zuordnung)}
                      {zuordnung.taxCode ? ` · Steuer: ${steuerangabe(zuordnung.taxCode)}` : ''}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      <Blaettern
        liste={gelesen.daten}
        bezeichnung="Seiten der Belege"
        hrefFuer={(seite) => prueferHref(freigabe.id, 'belege', { ...abfrage, seite })}
      />
    </PrueferFrame>
  );
}
