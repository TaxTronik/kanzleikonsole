// Felder der schreibenden n8n-Callbacks, gemeinsam für die v1-Schnittstelle und
// die Legacy-Routen. Die Texte stammen aus fremden Mails und Rechercheläufen;
// Steuerzeichen entfallen wie beim Postfachabruf (@taxtronik/mail), ein danach
// leerer Pflichttext wird abgewiesen.
import { cleanLine, cleanText } from '@taxtronik/mail/foreign-text';
import { z } from 'zod';
import { FORMULARGRENZEN } from '@/lib/anfragegrenzen';

/**
 * Höchstgröße eines schreibenden Callbacks, wie jeder Inhalt ohne Dateien. Die Legacy-Routen lesen
 * den Inhalt, bevor die Signatur geprüft ist.
 */
export const N8N_CALLBACK_MAX_BODY_BYTES = FORMULARGRENZEN.zeichen;

const foreignText = (max: number) =>
  z
    .string()
    .max(max)
    .transform(cleanText)
    .refine((text) => text.trim() !== '', 'Ohne Text.');

/** Einzeilige Angabe; leer gilt als nicht angegeben. */
const foreignLine = (max: number) =>
  z
    .string()
    .max(max)
    .transform((text) => cleanLine(text, max).trim() || undefined)
    .optional();

export const INBOUND_MAIL_FIELDS = {
  requestId: z.string().uuid(),
  fromEmail: z.string().email().max(320),
  message: foreignText(5000),
};

export const RESEARCH_RESULT_FIELDS = {
  researchRequestId: z.string().uuid().optional(),
  title: foreignLine(500),
  body: foreignText(100_000),
  source: foreignLine(100),
};
