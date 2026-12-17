// =============================================================================
// Prüferansicht: vorhandene Exporte im Umfang (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-EXPORT-GOBD-001 (ungeprüfte Entwürfe)
//
// Welche Exporte ein Prüfer sieht, entscheidet fibu (`prueferExporteLesen`:
// abgeschlossen, Zeitraum und Betrieb ganz im Umfang, Prüfdossier nur mit
// Freigabe). Das Archiv ist ein Dokument der Konsole; fibu liefert nur die
// Referenz (`dokument`). Download: `exporte/[dokumentId]`. Quellstand:
// `pruefer/[grantId]/exporte/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { EXPORT_ART, text, zeitpunktBerlin, zeitraum } from '@taxtronik/fibu-contract/anzeige';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { fibuLesen, fibuPrueferSeite } from '@/server/fibu/seite';
import { PrueferFrame, PrueferZustand, prueferDateiHref } from '../../_components/pruefer-frame';
import { dokumentTitel, mandantDerFreigabe } from '../../_lib/seite';

export default async function FibuPrueferExportePage({
  params,
}: {
  params: Promise<{ grantId: string }>;
}) {
  const { grantId } = await params;
  const seite = await fibuPrueferSeite(grantId);
  if (!seite.ok) return <PrueferZustand titel="Exporte" zustand={seite.zustand} />;
  const freigabe = seite.freigabe!;
  const mandantName = await mandantDerFreigabe(seite);
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferExporteLesen);
  if (!gelesen.ok) {
    return (
      <PrueferFrame
        freigabeId={freigabe.id}
        mandantName={mandantName}
        bereich="exporte"
        titel="Exporte"
      >
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </PrueferFrame>
    );
  }
  const { exports } = gelesen.daten;
  const titel = await dokumentTitel(
    seite,
    exports.flatMap((auftrag) => (auftrag.dokument ? [auftrag.dokument.dokumentId] : [])),
  );
  return (
    <PrueferFrame
      freigabeId={freigabe.id}
      mandantName={mandantName}
      bereich="exporte"
      titel="Exporte"
    >
      {exports.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Keine Exporte im Umfang.</p>
      ) : (
        <ul className="space-y-3">
          {exports.map((auftrag) => {
            const dokumentId = auftrag.dokument?.dokumentId.toLowerCase() ?? null;
            const abrufbar = dokumentId !== null && titel.has(dokumentId);
            return (
              <li key={auftrag.id} className="card space-y-1 p-4 text-sm">
                <p className="font-medium text-primary">
                  {text(EXPORT_ART, auftrag.exportType)} ·{' '}
                  {zeitraum(auftrag.periodFrom, auftrag.periodTo)}
                </p>
                <p className="text-xs text-secondary">
                  Abgeschlossen: {zeitpunktBerlin(auftrag.completedAt)}
                </p>
                <p className="break-all text-xs text-muted">
                  Archiv SHA-256: {auftrag.archiveSha256 ?? '–'} · Manifest:{' '}
                  {auftrag.manifestHash ?? '–'}
                </p>
                {abrufbar ? (
                  <p>
                    <a
                      className="underline-offset-2 hover:underline"
                      href={prueferDateiHref(freigabe.id, 'exporte', dokumentId)}
                    >
                      Archiv herunterladen
                    </a>
                  </p>
                ) : (
                  <p className="text-xs text-muted">Archiv in der Konsole nicht abrufbar.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PrueferFrame>
  );
}
