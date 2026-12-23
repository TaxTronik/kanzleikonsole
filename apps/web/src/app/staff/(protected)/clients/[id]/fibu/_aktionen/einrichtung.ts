'use server';

// =============================================================================
// Server-Actions der Einrichtung einer Buchhaltung (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst
// FIBU-UNIT-001, FIBU-CHART-001, FIBU-POST-STEPUP-001
//
// Jede Action läuft über `fibuKanzleiAktion` (server/fibu/aktion.ts): Gate
// mit Modul `fibu`, Mandantenzugriff (`cli` nur nach canStaffAccessClientTx),
// bei DATEV-Nummern die erneute Anmeldung FIBU_SETTINGS (laut Vertrag
// `stpBedingung` von `buchhaltungEinrichten` und `betriebAnlegen`), der
// Dienstaufruf außerhalb jeder Transaktion. Rechte, Status und Sperren prüft
// fibu; die Konsole bildet die Antwort mit festen Texten ab.
// =============================================================================

import {
  BetriebBodySchema,
  EinrichtungBodySchema,
  ENDPUNKTE,
  KontenstammBodySchema,
  UmsatzsteuerjahrBodySchema,
  WirtschaftsjahrBodySchema,
  WirtschaftsjahrSperreBodySchema,
  setztDatevNummern,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';
import { fibuStammdatenTx } from '@/server/fibu/stammdaten';

/**
 * Buchhaltung einrichten. Davor übermittelt die Aktion die Stammdaten des
 * Mandanten (Name, Steuerregion; server/fibu/stammdaten.ts), aber nur mit dem
 * Recht „Verwalten“: Ohne es weist fibu die Einrichtung ohnehin ab.
 */
export async function einrichtenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: (daten) => (setztDatevNummern(daten.businessUnit) ? 'FIBU_SETTINGS' : null),
    parse: () => parseActionInput(EinrichtungBodySchema, input),
    vorbereiten: (tx, k) =>
      (k.akteur.rechte ?? []).includes('verwalten') && k.mandantId !== null
        ? fibuStammdatenTx(tx, k.g.tenantId, k.mandantId)
        : Promise.resolve(null),
    aufruf: async (dienst, daten, stammdaten) => {
      if (stammdaten) await dienst.rufe(ENDPUNKTE.mandantStammdatenSetzen, { body: stammdaten });
      const { daten: ergebnis } = await dienst.rufe(ENDPUNKTE.buchhaltungEinrichten, {
        body: daten,
      });
      return ergebnis;
    },
  });
}

export async function betriebAnlegenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: (daten) => (setztDatevNummern(daten) ? 'FIBU_SETTINGS' : null),
    parse: () => parseActionInput(BetriebBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.betriebAnlegen, { body: daten })).daten,
  });
}

export async function wirtschaftsjahrAnlegenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(WirtschaftsjahrBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.wirtschaftsjahrAnlegen, { body: daten })).daten,
  });
}

const SperreEingabe = z
  .object({ wirtschaftsjahrId: z.uuid(), sperre: WirtschaftsjahrSperreBodySchema })
  .strict();

export async function wirtschaftsjahrSperrenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(SperreEingabe, input),
    aufruf: async (dienst, daten) => {
      await dienst.rufe(ENDPUNKTE.wirtschaftsjahrSperren, {
        params: { wirtschaftsjahrId: daten.wirtschaftsjahrId },
        body: daten.sperre,
      });
    },
  });
}

const UmsatzsteuerjahrEingabe = z
  .object({
    jahr: z.string().regex(/^\d{4}$/),
    angaben: UmsatzsteuerjahrBodySchema,
  })
  .strict();

export async function umsatzsteuerjahrSetzenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(UmsatzsteuerjahrEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.umsatzsteuerjahrSetzen, {
          params: { jahr: daten.jahr },
          body: daten.angaben,
        })
      ).daten,
  });
}

export async function kontenstammAbgleichenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(KontenstammBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.kontenstammAbgleichen, { body: daten })).daten,
  });
}
