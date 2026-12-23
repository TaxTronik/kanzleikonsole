'use server';

// =============================================================================
// Gesellschafter bzw. Inhaber erfassen, berichtigen und austragen (C1, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-EUER-001
// (ungeprüfte Entwürfe)
//
// Jede Zeile auf einem Privatkonto nennt die Person, der sie zuzurechnen ist. Recht
// „Verwalten“, Eindeutigkeit des Kürzels und die Sperre nach der ersten Buchung
// prüft fibu; eine erneute Anmeldung verlangt der Vertrag hier nicht.
// =============================================================================

import {
  ENDPUNKTE,
  GesellschafterAendernBodySchema,
  GesellschafterAnlegenBodySchema,
  GesellschafterAustrittBodySchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';

export async function gesellschafterAnlegenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(GesellschafterAnlegenBodySchema, input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.gesellschafterAnlegen, { body });
    },
  });
}

const AendernEingabe = z
  .object({ gesellschafterId: z.uuid(), body: GesellschafterAendernBodySchema })
  .strict();

export async function gesellschafterAendernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(AendernEingabe, input),
    aufruf: async (dienst, { gesellschafterId, body }) => {
      await dienst.rufe(ENDPUNKTE.gesellschafterAendern, { params: { gesellschafterId }, body });
    },
  });
}

const AustrittEingabe = z
  .object({ gesellschafterId: z.uuid(), body: GesellschafterAustrittBodySchema })
  .strict();

export async function gesellschafterAustragenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(AustrittEingabe, input),
    aufruf: async (dienst, { gesellschafterId, body }) => {
      await dienst.rufe(ENDPUNKTE.gesellschafterAustragen, { params: { gesellschafterId }, body });
    },
  });
}
