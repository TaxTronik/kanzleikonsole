'use server';

// =============================================================================
// Server-Actions der Voranmeldung: als geprüft vermerken, über ELSTER prüfen
// bzw. übermitteln, Rückmeldung an fibu nachholen (F6, ADR 0016 Punkt 5).
// Das Anfordern eines Entwurfs (`abgabeAnfordernAction`) liegt in
// `./auswertungen.ts`.
// Fachkatalog: FIBU-ELSTER-USTVA-001, ELSTER-PRIVACY-NOTICE-001,
// FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-USTVA-001, FIBU-POST-STEPUP-001
//
// Jede Action läuft über `fibuKanzleiAktion` (server/fibu/aktion.ts): Gate mit
// Modul `fibu`, Mandantenzugriff, Dienstaufruf außerhalb jeder Transaktion.
// Rechte (FIBU_POST für Prüfvermerk und ELSTER), Status und Zeitraum prüft
// fibu.
//
// ELSTER (`elsterUebermittelnAction`): erneute Anmeldung FIBU_ELSTER_SUBMIT
// (laut Vertrag an `elsterVorgangEroeffnen`), davor ohne Verbrauch der
// Bestätigung: Bridge konfiguriert (Eingabeprüfung), Drossel,
// Datenschutzhinweis und Steuerdaten der Konsole (in der Transaktion der
// Bestätigung, die bei einer Ablehnung zurückrollt). Ablauf und Fehlerfälle:
// server/fibu/elster.ts. Eine Echtübermittlung gibt es nicht.
// Quellstand: feat/fibu-modul @ 76ca3380 (`reviewReturnSnapshotAction`,
// `elsterSubmissionAction`).
// =============================================================================

import { withTenantContext } from '@taxtronik/db/tenant-context';
import { ElsterBridgeClient, isElsterConfigured } from '@taxtronik/elster';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { parseActionInput } from '@/server/actions/form-data';
import { evidenceService } from '@/server/container';
import { fibuKanzleiAktion, type FibuKanzleiKontext } from '@/server/fibu/aktion';
import {
  ELSTER_TEXTE,
  ElsterNachholenEingabeSchema,
  ElsterUebermittlungEingabeSchema,
  elsterDrosseln,
  elsterRueckmeldungNachholen,
  elsterUebermitteln,
  elsterVorbereitenTx,
  offeneRueckmeldungTx,
  type ElsterAblaufDeps,
} from '@/server/fibu/elster';

const AbgabeEingabe = z.object({ abgabeId: z.uuid() }).strict();

/** Kontext der Konsole-Transaktionen nach dem Akteur (Mandant ist geprüft). */
function konsole(k: FibuKanzleiKontext) {
  // Programmierfehler: Jede Aktion dieser Datei ist an einen Mandanten gebunden.
  if (k.mandantId === null) throw new Error('fibu-abgaben: Aktion ohne Mandant');
  return { ctx: k.g.ctx, staffId: k.g.staffId, tenantId: k.g.tenantId, mandantId: k.mandantId };
}

function protokollDeps(
  ctx: FibuKanzleiKontext['g']['ctx'],
): Pick<ElsterAblaufDeps, 'inTx' | 'audit'> {
  return {
    inTx: (arbeit) => withTenantContext(ctx, arbeit),
    audit: (tx, eintrag) => evidenceService.record(tx, eintrag),
  };
}

/** Prüfvermerk zum Entwurf (DRAFT → REVIEWED); danach ist er unveränderlich. */
export async function pruefvermerkSetzenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(AbgabeEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.abgabePruefvermerkSetzen, {
          params: { abgabeId: daten.abgabeId },
        })
      ).daten,
  });
}

/**
 * Voranmeldung oder Sondervorauszahlung lokal in der eric-bridge prüfen
 * (VALIDATE) oder mit Testmerker an die Clearingstelle geben (TEST).
 */
export async function elsterUebermittelnAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_ELSTER_SUBMIT',
    // Vor der Transaktion: Ohne Bridge wird die Bestätigung nicht eingelöst.
    parse: () =>
      isElsterConfigured()
        ? parseActionInput(ElsterUebermittlungEingabeSchema, input)
        : { ok: false, error: ELSTER_TEXTE.nichtKonfiguriert, errorCode: 'FORBIDDEN' },
    vorbereiten: async (tx, k) => {
      await elsterDrosseln(k.g);
      return elsterVorbereitenTx(tx, konsole(k));
    },
    aufruf: (dienst, daten, vorbereitet) =>
      elsterUebermitteln(
        {
          dienst,
          ...protokollDeps(vorbereitet.ctx),
          bridge: { ustva: (angaben, modus) => new ElsterBridgeClient().ustva(angaben, modus) },
          jetzt: () => new Date(),
        },
        daten,
        vorbereitet,
      ),
  });
}

/**
 * Rückmeldung eines protokollierten Ergebnisses an fibu nachholen (Dienst war
 * bei der Übermittlung nicht erreichbar). Ohne erneute Anmeldung: Es entsteht
 * keine neue Übermittlung.
 */
export async function elsterRueckmeldungNachholenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(ElsterNachholenEingabeSchema, input),
    vorbereiten: (tx, k, daten) => offeneRueckmeldungTx(tx, konsole(k), daten.uebermittlungId),
    aufruf: async (dienst, _daten, offen) => {
      const { rueckmeldung } = await elsterRueckmeldungNachholen(
        { dienst, ...protokollDeps(offen.ctx) },
        offen,
      );
      if (rueckmeldung === 'AUSSTEHEND') {
        return {
          ok: false as const,
          error: ELSTER_TEXTE.nachholenOffen,
          errorCode: 'INTERNAL_ERROR' as const,
        };
      }
      return { rueckmeldung };
    },
  });
}
