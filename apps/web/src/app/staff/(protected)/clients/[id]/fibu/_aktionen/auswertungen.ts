'use server';

// =============================================================================
// Server-Actions der Aufträge an den Worker von fibu: Erklärungen und
// Meldungen, Exporte, simulierte Betriebsprüfung (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-RETURN-VAT-ANNUAL-001,
// FIBU-RETURN-OSS-001, FIBU-RETURN-ZM-001, FIBU-EUER-001,
// FIBU-EXPORT-DATEV-001, FIBU-EXPORT-GOBD-001, FIBU-BP-SIM-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, actions.ts):
// requestReturnSnapshotAction, requestExportAction,
// requestSimulatedAuditAction. Jede Action läuft über `fibuKanzleiAktion`
// (server/fibu/aktion.ts): Gate mit Modul `fibu`, Mandantenzugriff, beim
// Export die erneute Anmeldung FIBU_EXPORT (laut Vertrag `stp` von
// `exportAnfordern`), der Dienstaufruf außerhalb jeder Transaktion. Rechte
// (buchen bzw. festschreiben) und Zeiträume prüft fibu; den Auftrag führt der
// Worker von fibu im Namen der anfordernden Person aus.
// =============================================================================

import {
  AbgabeAnfordernBodySchema,
  ENDPUNKTE,
  ExportAnfordernBodySchema,
  PruefungAnfordernBodySchema,
} from '@taxtronik/fibu-contract';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';

/** Arbeitsstand einer Erklärung oder Meldung berechnen lassen (auch EÜR je Betrieb). */
export async function abgabeAnfordernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(AbgabeAnfordernBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.abgabeAnfordern, { body: daten })).daten,
  });
}

/** Export (DATEV, Z3, Prüfdossier) anfordern; verlangt die erneute Anmeldung. */
export async function exportAnfordernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_EXPORT',
    parse: () => parseActionInput(ExportAnfordernBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.exportAnfordern, { body: daten })).daten,
  });
}

/** Simulierte Betriebsprüfung (Schnell- oder Vollprüfung) für einen Zeitraum. */
export async function pruefungAnfordernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(PruefungAnfordernBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.pruefungAnfordern, { body: daten })).daten,
  });
}
