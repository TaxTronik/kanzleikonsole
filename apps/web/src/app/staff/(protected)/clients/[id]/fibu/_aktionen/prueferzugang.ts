'use server';

// =============================================================================
// Server-Actions des Prüferzugangs (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, auditor-actions.ts):
// grantFibuAuditorAction, revokeFibuAuditorAction. Beide verlangen laut
// Vertrag die erneute Anmeldung FIBU_AUDITOR_GRANT; das Recht „verwalten“
// (FIBU_ADMIN, Leitung) prüft fibu. Die Freigabe erteilt und widerruft fibu;
// die Konsole besitzt nur das Prüferkonto (server/fibu/prueferkonto.ts, dort
// Reihenfolge und Fehlerfälle).
//
// Erteilen: Ein Prüferkonto legt die Konsole selbst an. Deshalb prüft sie vor
// dem Nachschlagen der E-Mail-Adresse das eigene Recht „verwalten“ aus der
// Akteursbestätigung (wie im Quellstand FIBU_ADMIN) und begrenzt die Zahl der
// Freigaben je Person (20 je Stunde, Quellstand). Beides wirft in der
// Transaktion der erneuten Anmeldung, die dann offen bleibt. Das Konto entsteht
// erst, nachdem fibu die Freigabe angenommen hat; das erste Passwort geht
// genau einmal in der Antwort an die Oberfläche.
//
// E18 (K-R17): Ein NEUES Prüferkonto verlangt zusätzlich das Einzelrecht
// FIBU_AUDITOR_MANAGE (Leitung implizit, sonst zugewiesen); geprüft nach der
// Planung und vor fibu, die erneute Anmeldung bleibt dann offen. Für eine
// Freigabe an ein vorhandenes, aktives Prüferkonto genügt weiter „verwalten“.
// =============================================================================

import {
  ENDPUNKTE,
  FreigabeErteilenBodySchema,
  FreigabeWiderrufenBodySchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';
import type { ActionParseResult } from '@/server/actions/action-runner';
import { parseActionInput } from '@/server/actions/form-data';
import { hasStaffPermission } from '@/server/auth/rbac';
import { fibuKanzleiAktion, revalidiereFibuMandant } from '@/server/fibu/aktion';
import {
  PRUEFERKONTO_RECHT,
  PRUEFERKONTO_TEXTE,
  PrueferEmailSchema,
  PrueferNameSchema,
  erstzugangErzeugen,
  prueferkontoAnlegen,
  prueferkontoPlanenTx,
} from '@/server/fibu/prueferkonto';
import { FIBU_KEIN_RECHT } from '@/server/fibu/zustand';
import { log } from '@/server/logger';
import { checkRateLimit } from '@/server/rate-limit';

/** Platzhalter für die Vorprüfung des Umfangs; die echte Konto-ID setzt die Aktion. */
const PRUEFER_PLATZHALTER = '00000000-0000-4000-8000-000000000000';

const KontoEingabe = z
  .object({ auditorEmail: PrueferEmailSchema, auditorName: PrueferNameSchema })
  .strict();

type Umfang = Omit<z.output<typeof FreigabeErteilenBodySchema>, 'pruefer'>;

interface ErteilenDaten {
  konto: { email: string; name: string };
  umfang: Umfang;
}

/**
 * Eingabe wie im Quellstand: E-Mail-Adresse und Name des Prüfers und der
 * Umfang der Freigabe (Body des Vertrags ohne `pruefer`). Der Umfang wird mit
 * dem Schema des Vertrags geprüft, bevor irgendetwas nachgeschlagen wird.
 */
function erteilenParse(input: unknown): ActionParseResult<ErteilenDaten> {
  const roh =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const { auditorEmail, auditorName, ...rest } = roh;
  const konto = parseActionInput(KontoEingabe, { auditorEmail, auditorName });
  if (!konto.ok) return konto;
  const freigabe = parseActionInput(FreigabeErteilenBodySchema, {
    ...rest,
    pruefer: { id: PRUEFER_PLATZHALTER, name: konto.data.auditorName },
  });
  if (!freigabe.ok) return freigabe;
  const { pruefer: _platzhalter, ...umfang } = freigabe.data;
  return {
    ok: true,
    data: { konto: { email: konto.data.auditorEmail, name: konto.data.auditorName }, umfang },
  };
}

/** Prüferzugang erteilen; legt das Prüferkonto bei Bedarf an. */
export async function prueferfreigabeErteilenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_AUDITOR_GRANT',
    parse: () => erteilenParse(input),
    vorbereiten: async (tx, k, daten) => {
      if (!(k.akteur.rechte ?? []).includes('verwalten')) {
        throw new ActionError(FIBU_KEIN_RECHT.RECHT_FEHLT, 'FORBIDDEN');
      }
      const limit = await checkRateLimit(`fibu-auditor-grant:${k.g.staffId}`, {
        max: 20,
        windowSec: 3600,
      });
      if (!limit.ok) throw new ActionError('Zu viele Freigaben in kurzer Zeit.', 'RATE_LIMITED');
      const plan = await prueferkontoPlanenTx(tx, k.g.tenantId, daten.konto);
      if (plan.art === 'NEU' && !hasStaffPermission(k.g.session, PRUEFERKONTO_RECHT)) {
        throw new ActionError(PRUEFERKONTO_TEXTE.anlegenOhneRecht, 'FORBIDDEN');
      }
      return { plan, ctx: k.g.ctx, mandantId: k.mandantId ?? mandantId };
    },
    aufruf: async (dienst, daten, { plan, ctx, mandantId: mandant }) => {
      const zugang = plan.art === 'NEU' ? await erstzugangErzeugen() : null;
      const { daten: antwort } = await dienst.rufe(ENDPUNKTE.prueferfreigabeErteilen, {
        body: { pruefer: { id: plan.id, name: plan.name }, ...daten.umfang },
      });
      if (plan.art === 'VORHANDEN' || zugang === null) {
        return { grantId: antwort.grantId, initialPassword: null };
      }
      try {
        const angelegt = await prueferkontoAnlegen(
          ctx,
          plan,
          { mandantId: mandant, freigabeId: antwort.grantId },
          zugang,
        );
        return { grantId: antwort.grantId, initialPassword: angelegt.erstpasswort };
      } catch (fehler) {
        // Freigabe in fibu ohne Konto: niemand kann sich mit der ID anmelden.
        // Die Seite zeigt sie als „Prüferkonto fehlt“; widerrufen und neu erteilen.
        log.warn(
          {
            component: 'fibu-prueferkonto',
            freigabeId: antwort.grantId,
            fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
          },
          'Prüferkonto nach erteilter Freigabe nicht angelegt',
        );
        revalidiereFibuMandant(mandant);
        throw new ActionError(PRUEFERKONTO_TEXTE.kontoFehlt, 'CONFLICT');
      }
    },
  });
}

const WiderrufEingabe = z
  .object({ grantId: z.uuid(), widerruf: FreigabeWiderrufenBodySchema })
  .strict();

/** Prüferzugang sofort widerrufen (Begründung Pflicht). */
export async function prueferfreigabeWiderrufenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_AUDITOR_GRANT',
    parse: () => parseActionInput(WiderrufEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.prueferfreigabeWiderrufen, {
          params: { freigabeId: daten.grantId },
          body: daten.widerruf,
        })
      ).daten,
  });
}
