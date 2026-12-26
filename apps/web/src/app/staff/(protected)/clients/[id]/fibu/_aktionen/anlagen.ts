'use server';

// =============================================================================
// Anlagegüter anlegen, ändern, löschen, Abgang erfassen und widerrufen (C2, C4,
// ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001,
// FIBU-PERIOD-LOCK-001, FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Berührt eine Änderung die AfA eines Jahres, dessen EÜR schon geprüft oder abgegeben
// ist, verlangt fibu eine Begründung der Leitung (`correctionReason`) und dazu die
// erneute Anmeldung. Ohne Begründung ist keine nötig; das entscheidet
// `berichtigtZeitraum` aus dem Vertrag, hier wie im Dienst.
// =============================================================================

import {
  AnlageAbgangBodySchema,
  AnlageAbgangWiderrufBodySchema,
  AnlageAendernBodySchema,
  AnlageAnlegenBodySchema,
  AnlageLoeschenBodySchema,
  berichtigtZeitraum,
  ENDPUNKTE,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { INZWISCHEN_GEAENDERT, standDer } from '../anlagen/anlage-angaben';

const anmeldungFuer = (body: unknown) =>
  berichtigtZeitraum(body) ? ('FIBU_PERIOD_CORRECTION' as const) : null;

/** Neues Anlagegut; die Antwort nennt es für den Weg zu seinem AfA-Plan. */
export async function anlageAnlegenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: anmeldungFuer,
    parse: () => parseActionInput(AnlageAnlegenBodySchema, input),
    aufruf: async (dienst, body) => ({
      anlageId: (await dienst.rufe(ENDPUNKTE.anlageAnlegen, { body })).daten.id,
    }),
  });
}

const AendernEingabe = z
  .object({ anlageId: z.uuid(), stand: z.string().max(20_000), body: AnlageAendernBodySchema })
  .strict();

const UEBERHOLT: FibuFehlschlag = {
  ok: false,
  error: INZWISCHEN_GEAENDERT,
  errorCode: 'CONFLICT',
  konflikt: 'ZWISCHENZEITLICH_GEAENDERT',
};

/**
 * Alle Angaben ersetzen; fibu rechnet den AfA-Plan neu. `stand` ist `standDer` des
 * geladenen Anlageguts: Weicht der gespeicherte Stand ab, überschriebe das Speichern die
 * Änderung einer anderen Person. Zwischen Lesen und Schreiben bleibt eine kurze Lücke, bis
 * der Vertrag eine Version nennt.
 */
export async function anlageAendernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: ({ body }) => anmeldungFuer(body),
    parse: () => parseActionInput(AendernEingabe, input),
    aufruf: async (dienst, { anlageId, stand, body }) => {
      const params = { anlageId };
      const aktuell = await dienst.rufe(ENDPUNKTE.anlageLesen, { params });
      if (standDer(aktuell.daten) !== stand) return UEBERHOLT;
      const { daten } = await dienst.rufe(ENDPUNKTE.anlageAendern, { params, body });
      return { ok: true as const, stand: standDer(daten) };
    },
  });
}

const LoeschenEingabe = z.object({ anlageId: z.uuid(), body: AnlageLoeschenBodySchema }).strict();

/**
 * Irrtümlich erfasstes Anlagegut entfernen; ein tatsächlicher Abgang ist ein eigener Schritt.
 * `outcome`: ganz entfernt (`DELETED`) oder wegen stornierter Buchungen stillgelegt (`RETIRED`).
 */
export async function anlageLoeschenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: ({ body }) => anmeldungFuer(body),
    parse: () => parseActionInput(LoeschenEingabe, input),
    aufruf: async (dienst, { anlageId, body }) =>
      (await dienst.rufe(ENDPUNKTE.anlageLoeschen, { params: { anlageId }, body })).daten,
  });
}

const AbgangEingabe = z.object({ anlageId: z.uuid(), body: AnlageAbgangBodySchema }).strict();

export async function anlageAbgangErfassenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: ({ body }) => anmeldungFuer(body),
    parse: () => parseActionInput(AbgangEingabe, input),
    aufruf: async (dienst, { anlageId, body }) => {
      await dienst.rufe(ENDPUNKTE.anlageAbgangErfassen, { params: { anlageId }, body });
    },
  });
}

const WiderrufEingabe = z
  .object({ anlageId: z.uuid(), body: AnlageAbgangWiderrufBodySchema })
  .strict();

export async function anlageAbgangWiderrufenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: ({ body }) => anmeldungFuer(body),
    parse: () => parseActionInput(WiderrufEingabe, input),
    aufruf: async (dienst, { anlageId, body }) => {
      await dienst.rufe(ENDPUNKTE.anlageAbgangWiderrufen, { params: { anlageId }, body });
    },
  });
}
