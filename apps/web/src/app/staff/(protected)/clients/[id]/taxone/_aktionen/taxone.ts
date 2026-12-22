'use server';

// =============================================================================
// Server-Actions der Kanzlei für taxone in der Mandantenakte (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001; im Dienst FIBU-CATALOG-001,
// FIBU-UNIT-001, FIBU-BANK-001
//
// Freischaltung von taxone im Portal, Bankkonten mit Geldkonto, Leistungskatalog
// mit Freigabe, steuerliche Rahmendaten und Betriebe, Antworten auf Fragen der
// Mandantin. Jede Action läuft über fibuKanzleiAktion (server/fibu/aktion.ts):
// Gate mit Modul `fibu`, Mandantenzugriff (`cli` nur nach
// canStaffAccessClientTx), Dienstaufruf außerhalb jeder Transaktion. Rechte
// (Buchen, Verwalten) prüft fibu am Endpunkt; wer freigibt oder antwortet,
// steht in fibu aus der Akteursbestätigung fest (`nam`), nie aus dem Formular.
// Die Seiten binden die Mandanten-ID als erstes Argument
// (`action.bind(null, mandantId)`).
//
// Stammdaten (Hinweis der Koordination): fibu kennt einen Mandanten erst nach
// `mandantStammdatenSetzen`. Freischalten, Rahmendaten und Betriebe übermitteln
// sie deshalb vorher wie `einrichtenAction` (fibu/_aktionen/einrichtung.ts),
// nur mit dem Recht „Verwalten“ (das diese Endpunkte ohnehin verlangen).
// Ohne eingerichtete Buchhaltung antworten alle taxone-Endpunkte mit 404; die
// Seiten zeigen dann den Hinweis auf die Einrichtung.
//
// Fachliche Ablehnungen des taxone-Kerns zeigen den Text des Kerns
// (TAXONE_ABGELEHNT, Entscheidung F6 in server/fibu/taxone/aktion.ts).
// Quellstand: 76ca3380, staff/(protected)/clients/[id]/taxone/actions.ts.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import {
  MAX_ANSWER_CHARS,
  type AdvisorSettingsInput,
  type BusinessUnitInput,
  type CatalogInput,
} from '@taxone/core';
import {
  BankkontoBodySchema,
  ENDPUNKTE,
  GeldkontoBodySchema,
  PortalFreischaltungBodySchema,
  TaxoneDatenSchema,
  UuidSchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import type {
  ActionFailure,
  ActionParseResult,
  ActionRunResult,
} from '@/server/actions/action-runner';
import { parseActionInput } from '@/server/actions/form-data';
import { staffAction } from '@/server/actions/staff-action';
import { fibuKanzleiAktion, type FibuDienst } from '@/server/fibu/aktion';
import { fibuStammdatenTx, type FibuStammdaten } from '@/server/fibu/stammdaten';
import {
  jsonWert,
  taxoneAbgelehnt,
  taxoneFehlschlag,
  TAXONE_TEXTE,
} from '@/server/fibu/taxone/aktion';
import { taxoneKanzleiBasis } from '@/server/fibu/taxone/pfade';
import {
  antwortSpeichern,
  antwortVorpruefenTx,
  RUECKFRAGE_TEXTE,
} from '@/server/fibu/taxone/rueckfragen';
import { alsAntwort } from '@/server/fibu/taxone/sichten';
import { hasStaffPermission } from '@/server/auth/rbac';
import { sendInboxClientActivityMail } from '@/server/inbox/client-notification';
import { log } from '@/server/logger';

interface KanzleiSpec<TData, TRun> {
  parse?: () => ActionParseResult<TData>;
  /** Stammdaten des Mandanten vorher übermitteln (mit dem Recht „Verwalten“). */
  stammdaten?: boolean;
  aufruf: (dienst: FibuDienst, daten: TData) => Promise<TRun>;
}

interface Vorbereitet {
  mandantId: string | null;
  stammdaten: FibuStammdaten | null;
}

function istFehlschlag(wert: unknown): boolean {
  return typeof wert === 'object' && wert !== null && (wert as { ok?: unknown }).ok === false;
}

/** taxone-Aktion der Kanzlei für genau diesen Mandanten (Ablauf im Kopf). */
function taxoneKanzlei<TData = undefined, TRun extends ActionRunResult = void>(
  mandantId: string,
  spec: KanzleiSpec<TData, TRun>,
) {
  return fibuKanzleiAktion<TData, Vorbereitet, TRun | ActionFailure>({
    mandantId,
    ...(spec.parse ? { parse: spec.parse } : {}),
    vorbereiten: async (tx, k) => ({
      mandantId: k.mandantId,
      stammdaten:
        spec.stammdaten && k.mandantId !== null && (k.akteur.rechte ?? []).includes('verwalten')
          ? await fibuStammdatenTx(tx, k.g.tenantId, k.mandantId)
          : null,
    }),
    aufruf: async (dienst, daten, v) => {
      try {
        if (v.stammdaten) {
          await dienst.rufe(ENDPUNKTE.mandantStammdatenSetzen, { body: v.stammdaten });
        }
        const ergebnis = await spec.aufruf(dienst, daten);
        // fibuKanzleiAktion revalidiert den fibu-Bereich; dieser Bereich hier zusätzlich.
        if (!istFehlschlag(ergebnis) && v.mandantId !== null) {
          revalidatePath(taxoneKanzleiBasis(v.mandantId), 'layout');
        }
        return ergebnis;
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
    },
  });
}

/** Absage mit festem Text hinter dem Gate (Sitzung, Modul `fibu`). */
function absage(text: string) {
  return staffAction<ActionFailure>({
    guard: { module: 'fibu' },
    run: async () => taxoneFehlschlag(text),
  });
}

function eingabe<S extends z.ZodType>(schema: S, wert: unknown): ActionParseResult<z.output<S>> {
  return parseActionInput(schema, wert);
}

// ----- Freischaltung und Bankkonten --------------------------------------------------

/** Schaltet taxone im Portal für den Mandanten frei oder ab. */
export async function setTaxonePortal(mandantId: string, enabled: boolean) {
  return taxoneKanzlei(mandantId, {
    stammdaten: true,
    parse: () => eingabe(PortalFreischaltungBodySchema, { enabled }),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.taxonePortalSetzen, { body })).daten,
    }),
  });
}

/** Bankkonto der Bankquelle anlegen oder ändern. */
export async function saveBankAccount(mandantId: string, input: unknown) {
  return taxoneKanzlei(mandantId, {
    parse: () => eingabe(BankkontoBodySchema, jsonWert(input ?? {})),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.bankkontoSpeichern, { body })).daten,
    }),
  });
}

/** Geldkonto eines Bankkontos; erst damit werden seine Kontobuchungen buchbar. */
export async function assignMoneyAccount(
  mandantId: string,
  bankAccountId: string,
  moneyAccountKey: string | null,
) {
  return taxoneKanzlei(mandantId, {
    parse: () =>
      eingabe(
        z.object({
          params: z.object({ bankkontoId: UuidSchema }).strict(),
          body: GeldkontoBodySchema,
        }),
        {
          params: { bankkontoId: bankAccountId },
          body: { moneyAccountKey: moneyAccountKey || null },
        },
      ),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.bankkontoGeldkontoSetzen, e);
    },
  });
}

// ----- Leistungskatalog ---------------------------------------------------------------

export async function saveCatalogItem(mandantId: string, input: CatalogInput) {
  return taxoneKanzlei(mandantId, {
    parse: () => eingabe(TaxoneDatenSchema, jsonWert(input ?? {})),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.taxoneLeistungSpeichern, { body });
      return { data: alsAntwort('taxoneLeistungSpeichern', daten) };
    },
  });
}

/**
 * Fachliche Freigabe einer Leistung. Den Namen der freigebenden Person setzt
 * fibu aus der Akteursbestätigung; der Wert aus der Oberfläche wird verworfen.
 */
export async function approveCatalogItem(mandantId: string, itemId: string, _by: string) {
  return taxoneKanzlei(mandantId, {
    parse: () =>
      eingabe(z.object({ params: z.object({ leistungId: UuidSchema }).strict() }), {
        params: { leistungId: itemId },
      }),
    aufruf: async (dienst, e) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.taxoneLeistungFreigeben, e);
      return { data: alsAntwort('taxoneLeistungFreigeben', daten) };
    },
  });
}

// ----- Rahmendaten und Betriebe ---------------------------------------------------------

export async function saveAdvisorSettings(mandantId: string, input: AdvisorSettingsInput) {
  return taxoneKanzlei(mandantId, {
    stammdaten: true,
    parse: () => eingabe(TaxoneDatenSchema, jsonWert(input ?? {})),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.taxoneBetreuungSetzen, { body });
    },
  });
}

export async function saveBusinessUnit(mandantId: string, input: BusinessUnitInput) {
  return taxoneKanzlei(mandantId, {
    stammdaten: true,
    parse: () => eingabe(TaxoneDatenSchema, jsonWert(input ?? {})),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.taxoneBetriebSpeichern, { body });
      return { data: alsAntwort('taxoneBetriebSpeichern', daten) };
    },
  });
}

// ----- Fragen der Mandantin ----------------------------------------------------------------

const AntwortEingabe = z
  .object({
    frageId: UuidSchema,
    text: z.string().trim().min(1).max(MAX_ANSWER_CHARS),
  })
  .strict();

/**
 * Antwort auf eine Frage der Mandantin (oder Berichtigung der Antwort), E3/K-T01:
 * Der Text geht als Nachricht der Kanzlei in den Thread der Frage im Postfach;
 * fibu vermerkt nur die ID dieser Nachricht und den Namen aus der Bestätigung
 * (Ablauf in server/fibu/taxone/rueckfragen.ts). Das Postfach verlangt das
 * Recht für Mandantenpost (wie /staff/inbox).
 */
export async function answerQuestion(mandantId: string, questionId: string, text: string) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => eingabe(AntwortEingabe, { frageId: questionId, text }),
    vorbereiten: async (tx, k, daten) => {
      if (!hasStaffPermission(k.g.session, 'PORTAL_INBOX_MANAGE')) {
        return { ok: false as const, text: RUECKFRAGE_TEXTE.ohnePostfachRecht };
      }
      const pruefung = await antwortVorpruefenTx(tx, {
        tenantId: k.g.tenantId,
        mandantId: k.mandantId ?? mandantId,
        frageId: daten.frageId,
      });
      if (!pruefung.ok) return pruefung;
      return { ok: true as const, g: k.g, mandantId: k.mandantId };
    },
    aufruf: async (dienst, daten, v) => {
      if (!v.ok) return taxoneFehlschlag(v.text, 'CONFLICT');
      const nachrichtId = randomUUID();
      try {
        await dienst.rufe(ENDPUNKTE.taxoneFrageBeantworten, {
          params: { frageId: daten.frageId },
          body: { nachrichtId },
        });
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
      const gespeichert = await antwortSpeichern(v.g.ctx, v.g.session, {
        frageId: daten.frageId,
        nachrichtId,
        text: daten.text,
      });
      if (!gespeichert) {
        return taxoneFehlschlag(RUECKFRAGE_TEXTE.antwortNichtGespeichert, 'INTERNAL_ERROR');
      }
      // Wie jede Antwort im Postfach: neutraler Hinweis an die Kontakte nach dem
      // Commit. Scheitert er, bleibt die Antwort gesendet; der Fehler steht im Log.
      await sendInboxClientActivityMail({
        context: v.g.ctx,
        tenantId: v.g.tenantId,
        clientId: gespeichert.clientId,
        staffId: v.g.staffId,
        threadId: daten.frageId,
        messageId: gespeichert.messageId,
      }).catch((fehler: unknown) =>
        log.error(
          {
            component: 'taxone-antwort-hinweis',
            tenantId: v.g.tenantId,
            threadId: daten.frageId,
            messageId: gespeichert.messageId,
            errorType: fehler instanceof Error ? fehler.name : typeof fehler,
          },
          'taxone: Antwort gespeichert, Hinweis an die Kontakte gescheitert',
        ),
      );
      if (v.mandantId !== null) revalidatePath(taxoneKanzleiBasis(v.mandantId), 'layout');
    },
  });
}

/** Fragen stellt nur die Mandantin; in der Mandantenakte gibt es das nicht. */
export async function askAdvisor(_mandantId: string, _input: unknown) {
  return absage(TAXONE_TEXTE.fragenNurMandantin);
}

export async function withdrawQuestion(_mandantId: string, _questionId: string) {
  return absage(TAXONE_TEXTE.zuruecknehmenNurMandantin);
}

/** „Gesehen“ vermerkt nur die Mandantin; für die Kanzlei ohne Wirkung. */
export async function markAnswersSeen(_mandantId: string) {
  return staffAction({ guard: { module: 'fibu' }, run: async () => undefined });
}
