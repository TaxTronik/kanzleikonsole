// =============================================================================
// Quantenlos — beweisbar blinde Compliance-Stichprobe (Engine ≥ 1.3.1).
//
// Zwei Rahmen-Typen:
//  * `subsumtion` — RiskAnalysis-IDs eines Zeitraums (Risk-Review): je
//    Treffer entsteht eine Review-Aufgabe als ClientReminder.
//  * `audit` — Audit-Log-IDs eines Zeitraums (Betriebs-Nachschau): blinde
//    Nachschau-Probe über ALLE Chain-Ereignisse — der Review-Gegenstand ist
//    das protokollierte Handeln selbst (das OPEN-Zugriffsmodell stützt sich
//    auf die Chain als Kontrolle; die blinde Probe ist das Review-Glied
//    dazu). Keine automatischen Aufgaben: die Treffer werden direkt in der
//    Ergebnisliste geprüft.
// In beiden Fällen NUR opake IDs an die Engine — kein Falltext, kein
// Mandantendatum (§203). Der zurückkommende Nachweis (Commitment, Entropie-
// Provenienz, Ableitung) wird als Audit-Event in der Hash-Chain verankert:
// die Chain ist der manipulationsevidente Ort, und `after` trägt Nachweis +
// Rahmen für die spätere Re-Verifikation (pruefeLosNachweis liest dort).
// Welle 15 (P-11): Dasselbe INSERT legt per Trigger eine unveränderliche Zeile
// in `risk_los_ziehung` an (Migration 20261012100000, Guard gegen das
// Audit-Ereignis); die Los-Liste liest nur diese Tabelle statt audit_log.
//
// Analysen ohne Mandantenbezug bekommen keine Wiedervorlage (ClientReminder
// verlangt clientId) → Hinweis im Ergebnis.
//
// `ibmToken`: der zentral in der Konsole verwaltete IBM-Quantum-Zugang
// (verschlüsselt in `quantenlos.ibm`, s. settings/quantenlos.ts) wird von der
// Action-Schicht gelesen und hier nur DURCHGEREICHT — bewusst als expliziter
// Parameter statt Settings-Import: die Fachlogik bleibt speicher-agnostisch.
//
// QPU-Queue („wartet"): job_id + Rahmen landen als TenantSetting
// (`quantenlos.pending`, ein Job pro Kanzlei) — Abholen manuell per Button
// (das Repo hat kein generisches Poll-Muster für Engine-Jobs; BullMQ wäre
// hier Overkill für einen Admin-seitigen, seltenen Vorgang).
//
// Reihenfolge wie in catalog-norms.ts: kurze Lese-Tx → Engine-Call AUSSERHALB
// jeder Tx → Erfolgs-Tx (Aufgaben + Audit atomar). Scheitert die Engine, wird
// nichts geschrieben.
// =============================================================================

import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { readTenantSettingValue, writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  RiskLayerClient,
  LosNachweisSchema,
  type LosBackend,
  type LosNachweis,
} from '@taxtronik/risk-layer';
import { evidenceService } from '@/server/container';
import { ActionError } from '@/server/actions/action-error';
import { ACTION_LABELS } from '@/server/audit/labels';
import { berlinDayEndUtc, berlinDayStartUtc, berlinYmdAfterDays } from '@/lib/fmt';
import { loadListPage, type ListPage, type ListParam } from '@/lib/list-page';
import { VERTRAULICHER_TITEL } from '@/lib/subsumtion-redaction';
import { log } from '@/server/logger';
import {
  claimLosPendingTx,
  claimLosStartTx,
  reserveLosStartTx,
  saveLosStartResponseTx,
  LOS_PENDING_KEY,
  LOS_START_KEY,
  LosStateConflictError,
} from './los-state';

// P3-29c: Struktur-Validierung des JSONB-Settings statt roher Cast — ein
// beschädigter/veralteter Eintrag ergibt null statt eines TypeError später.
const PendingLosSchema = z
  .object({
    jobId: z.string(),
    backend: z.string(),
    commitment: z.string(),
    k: z.number(),
    rahmen: z.array(z.string()),
    rahmenTyp: z.string().optional(),
    zeitraum: z.object({}).passthrough(),
    beantragtAm: z.string(),
    beantragtVon: z.string().nullable(),
  })
  .passthrough();

/** Minimale Client-Verträge für DI/Tests. */
export type LosZiehClient = Pick<RiskLayerClient, 'losZiehen'>;
export type LosAbholClient = Pick<RiskLayerClient, 'losAbholen'>;
export type LosPruefClient = Pick<RiskLayerClient, 'losPruefen'>;

const PENDING_KEY = LOS_PENDING_KEY;
const REVIEW_DUE_DAYS = 14;
// Obergrenze für den Audit-Rahmen: die ID-Liste wandert als JSON zur Engine —
// jenseits davon den Zeitraum verkürzen statt Multi-Megabyte-Payloads bauen.
const MAX_AUDIT_RAHMEN = 50_000;

/** Worauf committet die Ziehung? */
export type LosRahmenTyp = 'subsumtion' | 'audit';

export interface LosZeitraum {
  /** YYYY-MM-DD (inklusive). */
  von: string;
  bis: string;
}

/** Wartender QPU-Job (TenantSetting `quantenlos.pending`). */
export interface PendingLos {
  jobId: string;
  backend: string;
  commitment: string;
  k: number;
  /** Der committete Rahmen — wird beim Abholen UNVERÄNDERT mitgesendet. */
  rahmen: string[];
  /** Fehlt bei Alt-Einträgen (vor Audit-Nachschau) ⇒ 'subsumtion'. */
  rahmenTyp?: LosRahmenTyp;
  zeitraum: LosZeitraum;
  beantragtAm: string;
  beantragtVon: string | null;
}

const LosStartSchema = z.object({
  attemptId: z.string().uuid(),
  backend: z.enum(['qpu', 'simulator', 'csprng']),
  k: z.number().int().positive(),
  rahmen: z.array(z.string()).min(1),
  rahmenTyp: z.enum(['subsumtion', 'audit']),
  zeitraum: z.object({ von: z.string().date(), bis: z.string().date() }),
  beantragtAm: z.string().datetime(),
  beantragtVon: z.string(),
  engineResponse: z.record(z.string(), z.unknown()).optional(),
});
export type LosStart = z.infer<typeof LosStartSchema>;

export async function getLosStart(ctx: TenantContext): Promise<LosStart | null> {
  const value = await withTenantContext(ctx, (tx) =>
    readTenantSettingValue(tx, ctx.tenantId, LOS_START_KEY),
  );
  if (value === undefined) return null;
  // Invalid reservations must fail closed, never silently open another draw.
  return LosStartSchema.parse(value);
}

/** Stichproben-Eintrag (Rahmen-Typ `subsumtion`), mit Anzeige-Daten. */
export interface LosStichprobeEintrag {
  analysisId: string;
  titel: string | null;
  clientId: string | null;
  /** true = Analyse existiert nicht mehr (seit der Ziehung gelöscht). */
  geloescht: boolean;
}

/** Nachschau-Treffer (Rahmen-Typ `audit`), mit Anzeige-Daten aus der Chain. */
export interface LosNachschauEintrag {
  auditId: string;
  action: string;
  label: string;
  occurredAt: string | null;
  actorType: string | null;
  actorId: string | null;
  resourceType: string | null;
  /** Chain-Einträge sind unlöschbar — true wäre ein Befund für sich. */
  fehlt: boolean;
}

/** Abgeschlossene Ziehung — Anzeige-DTO aus dem Audit-Event. */
export interface LosZiehung {
  /** Audit-Log-ID des Nachweis-Events (Anker für „Nachweis prüfen"). */
  auditId: string;
  rahmenTyp: LosRahmenTyp;
  gezogenAm: string;
  zeitraum: LosZeitraum | null;
  backend: string;
  quelleKlasse: string;
  jobId: string | null;
  commitment: string;
  n: number;
  k: number;
  /** Befüllt bei Rahmen-Typ `subsumtion`, sonst leer. */
  stichprobe: LosStichprobeEintrag[];
  /** Befüllt bei Rahmen-Typ `audit`, sonst leer. */
  nachschau: LosNachschauEintrag[];
  rohCountsSha256: string | null;
  extraktor: string;
  drbg: string;
  /** z. B. Einträge ohne Mandantenbezug (keine Review-Aufgabe möglich). */
  hinweise: string[];
}

export type LosZiehungErgebnis =
  { status: 'fertig'; ziehung: LosZiehung } | { status: 'wartet'; pending: PendingLos };

export class LosRahmenLeerError extends ActionError {
  constructor(typ: LosRahmenTyp = 'subsumtion') {
    super(
      typ === 'audit'
        ? 'Im gewählten Zeitraum gibt es keine Audit-Ereignisse — der Rahmen ist leer.'
        : 'Im gewählten Zeitraum gibt es keine Subsumtionen — der Rahmen ist leer.',
    );
    this.name = 'LosRahmenLeerError';
  }
}

export class LosNachweisInkonsistentError extends ActionError {
  constructor(detail: string) {
    super(`Der Engine-Nachweis ist inkonsistent: ${detail}`);
    this.name = 'LosNachweisInkonsistentError';
  }
}

/**
 * Baut den Rahmen, aufsteigend sortiert (deterministische Reihenfolge →
 * reproduzierbares Commitment):
 *  * `subsumtion` — RiskAnalysis-IDs des Zeitraums (createdAt).
 *  * `audit` — Audit-Log-IDs des Zeitraums (occurredAt), als Dezimal-Strings.
 *    ALLE Chain-Ereignisse, keine Ausnahmen — eine gefilterte Nachschau wäre
 *    wieder eine menschliche Vorauswahl.
 */
export async function buildLosRahmen(
  ctx: TenantContext,
  zeitraum: LosZeitraum,
  typ: LosRahmenTyp = 'subsumtion',
): Promise<string[]> {
  z.object({ von: z.string().date(), bis: z.string().date() })
    .refine((v) => v.von <= v.bis, { message: 'Zeitraum: Beginn muss vor oder am Ende liegen.' })
    .parse(zeitraum);
  if (typ === 'audit') {
    const rows = await withTenantContext(ctx, (tx) =>
      tx.auditLog.findMany({
        where: { occurredAt: berlinerTage(zeitraum) },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: MAX_AUDIT_RAHMEN + 1,
      }),
    );
    if (rows.length > MAX_AUDIT_RAHMEN) {
      throw new ActionError(
        `Der Audit-Rahmen übersteigt ${MAX_AUDIT_RAHMEN.toLocaleString('de-DE')} Ereignisse — bitte den Zeitraum verkürzen.`,
      );
    }
    return rows.map((r) => String(r.id));
  }
  const rows = await withTenantContext(ctx, (tx) =>
    tx.riskAnalysis.findMany({
      where: { createdAt: berlinerTage(zeitraum) },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
  return rows.map((r) => r.id);
}

/**
 * Zieht eine blinde Review-Stichprobe: Rahmen bauen → Engine → Nachweis in die
 * Hash-Chain + je Treffer eine Review-Wiedervorlage. `wartet` (QPU-Queue) ⇒
 * job_id persistieren; Abholen via `holeLosAb`.
 */
export async function zieheLosStichprobe(
  ctx: TenantContext,
  input: {
    zeitraum: LosZeitraum;
    k: number;
    backend: LosBackend;
    rahmenTyp?: LosRahmenTyp;
    /** Zentral verwalteter IBM-Zugang (Action-Schicht liest, hier nur Durchreichung). */
    ibmToken?: string;
  },
  client?: LosZiehClient,
): Promise<LosZiehungErgebnis> {
  const rahmenTyp = input.rahmenTyp ?? 'subsumtion';
  const rahmen = await buildLosRahmen(ctx, input.zeitraum, rahmenTyp);
  if (rahmen.length === 0) throw new LosRahmenLeerError(rahmenTyp);
  if (input.k < 1 || input.k > rahmen.length) {
    throw new ActionError(`k muss zwischen 1 und ${rahmen.length} (Rahmengröße) liegen.`);
  }

  if (!ctx.actorId) throw new Error('Quantenlos erfordert einen Staff-Kontext (actorId).');
  const start = LosStartSchema.parse({
    attemptId: randomUUID(),
    backend: input.backend,
    k: input.k,
    rahmen,
    rahmenTyp,
    zeitraum: input.zeitraum,
    beantragtAm: new Date().toISOString(),
    beantragtVon: ctx.actorId,
  });
  await withTenantContext(ctx, (tx) => reserveLosStartTx(tx, ctx.tenantId, start, ctx.actorId!));

  const c = client ?? new RiskLayerClient();
  // No automatic release on an ambiguous remote error: the engine may have
  // accepted this draw. Admin recovery polls a known job, never redraws it.
  const res = await c.losZiehen({
    rahmen,
    k: input.k,
    backend: input.backend,
    ...(input.ibmToken ? { ibmToken: input.ibmToken } : {}),
  });
  await withTenantContext(ctx, (tx) => saveLosStartResponseTx(tx, ctx.tenantId, start, res));
  start.engineResponse = res;

  if (res.status === 'wartet') {
    if (input.backend !== 'qpu' || res.k !== input.k)
      throw new LosNachweisInkonsistentError(
        'Die wartende Stichprobengröße oder Quellenklasse weicht vom Auftrag ab.',
      );
    const pending: PendingLos = {
      jobId: res.job_id,
      backend: res.backend,
      commitment: res.commitment,
      k: res.k,
      rahmen,
      rahmenTyp,
      zeitraum: input.zeitraum,
      beantragtAm: new Date().toISOString(),
      beantragtVon: ctx.actorId,
    };
    await withTenantContext(ctx, async (tx) => {
      await claimLosStartTx(tx, ctx.tenantId, start.attemptId, start);
      await writeTenantSettingValue(tx, {
        tenantId: ctx.tenantId,
        key: PENDING_KEY,
        value: pending as object,
        updatedBy: ctx.actorId,
      });
      // Auch die BEANTRAGUNG ist chain-verankert (wer hat wann mit welchem
      // Commitment gezogen) — der Nachweis folgt beim Abholen.
      await evidenceService.record(tx, {
        tenantId: ctx.tenantId,
        actorType: ctx.actorType,
        actorId: ctx.actorId,
        action: 'risk.los.beantragt',
        resourceType: 'quantenlos',
        resourceId: res.commitment,
        after: {
          jobId: res.job_id,
          backend: res.backend,
          k: res.k,
          n: rahmen.length,
          zeitraum: input.zeitraum,
          rahmenTyp,
          attemptId: start.attemptId,
        },
      });
    });
    return { status: 'wartet', pending };
  }

  const ziehung = await finalisiereZiehung(
    ctx,
    res.nachweis,
    rahmen,
    input.zeitraum,
    { start },
    rahmenTyp,
  );
  return { status: 'fertig', ziehung };
}

/** Liest den wartenden QPU-Job (oder null). */
export async function getPendingLos(ctx: TenantContext): Promise<PendingLos | null> {
  const value = await withTenantContext(ctx, (tx) =>
    readTenantSettingValue(tx, ctx.tenantId, PENDING_KEY),
  );
  if (value === undefined) return null;
  const parsed = PendingLosSchema.safeParse(value);
  if (!parsed.success) {
    log.warn(
      { component: 'los', tenantId: ctx.tenantId },
      'getPendingLos: ungültiger pending-Eintrag verworfen',
    );
    return null;
  }
  return parsed.data as unknown as PendingLos;
}

/**
 * Holt das Ergebnis des wartenden QPU-Jobs ab. Fertig ⇒ Nachweis verankern,
 * Review-Aufgaben anlegen, Pending löschen. Wartet weiter ⇒ unverändert.
 */
export async function holeLosAb(
  ctx: TenantContext,
  client?: LosAbholClient,
  opts: { ibmToken?: string } = {},
): Promise<LosZiehungErgebnis> {
  const pending = await getPendingLos(ctx);
  if (!pending) throw new ActionError('Kein wartender Quantenlos-Job vorhanden.');

  const c = client ?? new RiskLayerClient();
  const res = await c.losAbholen({
    jobId: pending.jobId,
    rahmen: pending.rahmen,
    k: pending.k,
    ...(opts.ibmToken ? { ibmToken: opts.ibmToken } : {}),
  });

  if (res.status === 'wartet') return { status: 'wartet', pending };

  const ziehung = await finalisiereZiehung(
    ctx,
    res.nachweis,
    pending.rahmen,
    pending.zeitraum,
    { pending },
    pending.rahmenTyp ?? 'subsumtion',
  );
  return { status: 'fertig', ziehung };
}

/** Operator recovery: poll the identified remote job against the ORIGINAL frame. */
export async function resumeLosStart(
  ctx: TenantContext,
  input: { attemptId: string; jobId: string; ibmToken?: string },
  client?: LosAbholClient,
): Promise<LosZiehungErgebnis> {
  const start = await getLosStart(ctx);
  if (!start || start.attemptId !== input.attemptId) throw new LosStateConflictError();
  if (start.backend !== 'qpu')
    throw new LosNachweisInkonsistentError(
      'Nur ein QPU-Auftrag kann über eine Remote-Job-ID wiederaufgenommen werden.',
    );
  assertRecoveredJob(start, input.jobId);
  const c = client ?? new RiskLayerClient();
  const res = await c.losAbholen({
    jobId: input.jobId,
    rahmen: start.rahmen,
    k: start.k,
    ...(input.ibmToken ? { ibmToken: input.ibmToken } : {}),
  });
  if (res.status === 'wartet') {
    if (res.job_id !== input.jobId || res.k !== start.k)
      throw new LosNachweisInkonsistentError(
        'Job-ID oder Stichprobengröße passen nicht zum wiederaufgenommenen Auftrag.',
      );
    const pending: PendingLos = {
      jobId: res.job_id,
      backend: res.backend,
      commitment: res.commitment,
      k: start.k,
      rahmen: start.rahmen,
      rahmenTyp: start.rahmenTyp,
      zeitraum: start.zeitraum,
      beantragtAm: start.beantragtAm,
      beantragtVon: start.beantragtVon,
    };
    await withTenantContext(ctx, async (tx) => {
      await claimLosStartTx(tx, ctx.tenantId, start.attemptId, start);
      await writeTenantSettingValue(tx, {
        tenantId: ctx.tenantId,
        key: PENDING_KEY,
        value: pending,
        updatedBy: ctx.actorId,
      });
      await evidenceService.record(tx, {
        tenantId: ctx.tenantId,
        actorType: ctx.actorType,
        actorId: ctx.actorId,
        action: 'risk.los.beantragt',
        resourceType: 'quantenlos',
        resourceId: res.commitment,
        after: { ...pending, recoveredAttemptId: start.attemptId },
      });
    });
    return { status: 'wartet', pending };
  }
  if (res.nachweis.entropie.job_id !== input.jobId)
    throw new LosNachweisInkonsistentError('Nachweis gehört zu einer anderen Remote-Job-ID.');
  assertRecoveredProof(start, res.nachweis);
  const ziehung = await finalisiereZiehung(
    ctx,
    res.nachweis,
    start.rahmen,
    start.zeitraum,
    { start },
    start.rahmenTyp,
  );
  return { status: 'fertig', ziehung };
}

/** Release only after an operator has verified and documented non-execution. */
export async function releaseLosStart(
  ctx: TenantContext,
  input: { attemptId: string; reason: string; confirmedNotExecuted: true },
): Promise<void> {
  if (input.confirmedNotExecuted !== true || input.reason.trim().length < 30)
    throw new ActionError('Nichtausführung bestätigen und mit mindestens 30 Zeichen begründen.');
  const start = await getLosStart(ctx);
  if (!start || start.attemptId !== input.attemptId) throw new LosStateConflictError();
  if (start.engineResponse !== undefined) {
    throw new LosNachweisInkonsistentError(
      'Eine gespeicherte Engine-Antwort belegt die Annahme. Diesen Auftrag wiederaufnehmen, nicht als unausgeführt freigeben.',
    );
  }
  await withTenantContext(ctx, async (tx) => {
    await claimLosStartTx(tx, ctx.tenantId, start.attemptId, start);
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'risk.los.start_released',
      resourceType: 'quantenlos',
      resourceId: start.attemptId,
      before: start,
      after: { reason: input.reason.trim(), confirmedNotExecuted: true },
    });
  });
}

/** Recover a completed response retained by the operator; verify, never redraw. */
export async function resumeLosStartProof(
  ctx: TenantContext,
  input: { attemptId: string; proof: unknown },
  client?: LosPruefClient,
): Promise<LosZiehungErgebnis> {
  const start = await getLosStart(ctx);
  if (!start || start.attemptId !== input.attemptId) throw new LosStateConflictError();
  const nachweis = LosNachweisSchema.parse(input.proof);
  assertRecoveredProof(start, nachweis);
  const checked = await (client ?? new RiskLayerClient()).losPruefen({
    nachweis,
    rahmen: start.rahmen,
    online: false,
  });
  if (!checked.gueltig)
    throw new LosNachweisInkonsistentError(
      'Der wiederhergestellte Nachweis wurde vom Risk-Layer abgelehnt.',
    );
  return {
    status: 'fertig',
    ziehung: await finalisiereZiehung(
      ctx,
      nachweis,
      start.rahmen,
      start.zeitraum,
      { start },
      start.rahmenTyp,
    ),
  };
}

function assertRecoveredProof(start: LosStart, proof: LosNachweis) {
  const saved = start.engineResponse;
  if (saved?.status === 'fertig' && !isDeepStrictEqual(saved.nachweis, proof)) {
    throw new LosNachweisInkonsistentError(
      'Nachweis weicht von der bereits gespeicherten Engine-Antwort ab.',
    );
  }
  if (
    saved?.status === 'wartet' &&
    (proof.entropie.job_id !== saved.job_id || proof.rahmen.commitment !== saved.commitment)
  ) {
    throw new LosNachweisInkonsistentError(
      'Nachweis passt nicht zum bereits gespeicherten Remote-Job.',
    );
  }
  const drawnAt = new Date(proof.gezogen_am).getTime();
  // The engine does not echo our attempt UUID. This rejects stale/future
  // evidence while allowing small clock skew; operator attribution is still
  // required and is not a cryptographic attempt binding.
  const clockSkew = 5 * 60 * 1000;
  if (
    !Number.isFinite(drawnAt) ||
    drawnAt < new Date(start.beantragtAm).getTime() - clockSkew ||
    drawnAt > Date.now() + clockSkew
  ) {
    throw new LosNachweisInkonsistentError(
      'Zeitpunkt des Nachweises passt nicht zum gespeicherten Auftrag.',
    );
  }
}

function assertRecoveredJob(start: LosStart, jobId: string) {
  const saved = start.engineResponse;
  if (!saved) return;
  const proof = LosNachweisSchema.safeParse(saved.nachweis);
  const expectedJob =
    saved.status === 'wartet' ? saved.job_id : proof.success ? proof.data.entropie.job_id : null;
  if (expectedJob !== jobId)
    throw new LosNachweisInkonsistentError(
      'Job-ID weicht von der bereits gespeicherten Engine-Antwort ab.',
    );
}

/**
 * Gemeinsamer Erfolgs-Pfad: Plausibilität (Stichprobe ⊆ Rahmen, k/n) → EINE Tx:
 * Review-Wiedervorlagen + Audit-Event (Nachweis + Rahmen im `after`) + Pending-
 * Cleanup. Atomar — halbe Ziehungen (Aufgaben ohne Nachweis o. u.) gibt es nicht.
 */
async function finalisiereZiehung(
  ctx: TenantContext,
  nachweis: LosNachweis,
  rahmen: string[],
  zeitraum: LosZeitraum,
  claim: { pending: PendingLos } | { start: LosStart },
  rahmenTyp: LosRahmenTyp,
): Promise<LosZiehung> {
  const rahmenSet = new Set(rahmen);
  const expectedK = 'pending' in claim ? claim.pending.k : claim.start.k;
  if (
    nachweis.k !== expectedK ||
    nachweis.stichprobe.length !== expectedK ||
    new Set(nachweis.stichprobe).size !== expectedK
  ) {
    throw new LosNachweisInkonsistentError(
      'Stichprobengröße und eindeutige Treffer passen nicht zum Auftrag.',
    );
  }
  if ('pending' in claim && nachweis.rahmen.commitment !== claim.pending.commitment) {
    throw new LosNachweisInkonsistentError('Commitment weicht vom wartenden Auftrag ab.');
  }
  const source = 'pending' in claim ? 'qpu' : claim.start.backend;
  if (
    nachweis.entropie.quelle_klasse !== source ||
    (source === 'qpu' && !nachweis.entropie.job_id)
  ) {
    throw new LosNachweisInkonsistentError(
      'Entropiequelle oder QPU-Job-ID passt nicht zum Auftrag.',
    );
  }
  if ('pending' in claim && nachweis.entropie.job_id !== claim.pending.jobId) {
    throw new LosNachweisInkonsistentError('Nachweis gehört zu einer anderen Remote-Job-ID.');
  }
  const fremd = nachweis.stichprobe.filter((id) => !rahmenSet.has(id));
  if (fremd.length > 0) {
    throw new LosNachweisInkonsistentError(
      `Stichproben-Einträge außerhalb des Rahmens (${fremd.length}).`,
    );
  }
  if (nachweis.rahmen.n !== rahmen.length) {
    throw new LosNachweisInkonsistentError(
      `n=${nachweis.rahmen.n} ≠ Rahmengröße ${rahmen.length}.`,
    );
  }
  const staffId = ctx.actorId;
  if (!staffId) throw new Error('Quantenlos erfordert einen Staff-Kontext (actorId).');

  const hinweise: string[] = [];

  const { auditId, eintraege, nachschau } = await withTenantContext(ctx, async (tx) => {
    if ('pending' in claim) await claimLosPendingTx(tx, ctx.tenantId, claim.pending);
    else await claimLosStartTx(tx, ctx.tenantId, claim.start.attemptId, claim.start);
    let eintraege: LosStichprobeEintrag[] = [];
    let nachschau: LosNachschauEintrag[] = [];
    const reminderIds: string[] = [];

    if (rahmenTyp === 'audit') {
      // Betriebs-Nachschau: Treffer sind Chain-Ereignisse — direkt in der
      // Ergebnisliste reviewen, keine automatischen Aufgaben (es gibt keinen
      // Mandanten-Anker, und der Review-Gegenstand ist das Protokoll selbst).
      nachschau = await ladeNachschauEintraege(tx, nachweis.stichprobe);
      hinweise.push(
        'Betriebs-Nachschau: die gezogenen Chain-Ereignisse direkt hier reviewen — es werden keine Wiedervorlagen angelegt.',
      );
    } else {
      const analysen = await tx.riskAnalysis.findMany({
        where: { id: { in: nachweis.stichprobe } },
        select: { id: true, clientId: true, title: true, vertraulich: true },
      });
      const byId = new Map(analysen.map((a) => [a.id, a]));

      eintraege = nachweis.stichprobe.map((id) => {
        const a = byId.get(id);
        return {
          analysisId: id,
          titel: a?.title ?? null,
          clientId: a?.clientId ?? null,
          geloescht: !a,
        };
      });

      // Review-Aufgabe je Treffer — als ClientReminder (Repo-Muster für interne
      // Aufgaben). Ohne Mandantenbezug keine Wiedervorlage möglich → Hinweis.
      // Fällig ist ein Kalendertag in Berlin (DATE-Spalte), kein Zeitpunkt.
      const dueDate = new Date(berlinYmdAfterDays(new Date(), REVIEW_DUE_DAYS));
      for (const e of eintraege) {
        if (!e.clientId) {
          hinweise.push(
            e.geloescht
              ? `Analyse ${e.analysisId.slice(0, 8)}… existiert nicht mehr — keine Review-Aufgabe angelegt.`
              : `Analyse ${e.analysisId.slice(0, 8)}… hat keinen Mandantenbezug — keine Review-Aufgabe angelegt.`,
          );
          continue;
        }
        // Die Wiedervorlage lesen alle mit Mandantenzugriff: der Titel einer
        // vertraulichen Analyse gehört nicht hinein.
        const titel = byId.get(e.analysisId)?.vertraulich
          ? VERTRAULICHER_TITEL
          : (e.titel ?? `Subsumtion ${e.analysisId.slice(0, 8)}…`);
        const r = await tx.clientReminder.create({
          data: {
            tenantId: ctx.tenantId,
            clientId: e.clientId,
            dueDate,
            subject: `Quantenlos-Review: ${titel}`.slice(0, 200),
            notes:
              `Blind gezogene Compliance-Stichprobe (Quantenlos, Commitment ${nachweis.rahmen.commitment.slice(0, 16)}…). ` +
              `Bitte fachlich reviewen: /staff/clients/${e.clientId}/subsumtion/${e.analysisId}`,
            createdByStaff: staffId,
            assignees: { create: { staffId } },
          },
          select: { id: true },
        });
        reminderIds.push(r.id);
      }
    }

    // Nachweis + Rahmen in die Hash-Chain. Der Rahmen (nur IDs) MUSS mit ins
    // `after`: ohne ihn ist der Nachweis später nicht re-verifizierbar
    // (das Commitment bindet an genau diese ID-Liste).
    const ev = await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'risk.los.gezogen',
      resourceType: 'quantenlos',
      resourceId: nachweis.rahmen.commitment,
      after: {
        nachweis,
        rahmen,
        zeitraum,
        rahmenTyp,
        reviewAufgaben: reminderIds,
        ...('start' in claim
          ? { attemptId: claim.start.attemptId }
          : { jobId: claim.pending.jobId }),
      },
    });

    return { auditId: ev.id, eintraege, nachschau };
  });

  return toZiehung(String(auditId), rahmenTyp, nachweis, zeitraum, eintraege, nachschau, hinweise);
}

const ZIEHUNGEN_PRO_SEITE = 10;

/**
 * Eine Seite der Ziehungen aus `risk_los_ziehung`, neueste zuerst (Welle 15, P-11):
 * eine Zeile je Audit-Event `risk.los.gezogen`, angelegt im selben INSERT (Trigger)
 * und vom Guard an dieses Event gebunden. Alle Ziehungen bleiben erreichbar: Treffer
 * der Audit-Nachschau stehen nur hier, ohne Wiedervorlage.
 */
export async function listLosZiehungen(
  ctx: TenantContext,
  page?: ListParam,
): Promise<ListPage<LosZiehung>> {
  const load = async (tx: TxClient) => {
    const { rows, ...seite } = await loadListPage(page, ZIEHUNGEN_PRO_SEITE, {
      count: () => tx.riskLosZiehung.count(),
      load: (range) =>
        tx.riskLosZiehung.findMany({
          ...range,
          orderBy: { auditLogId: 'desc' },
          select: { auditLogId: true, nachweis: true, zeitraum: true, rahmenTyp: true },
        }),
    });

    const parsed = rows.flatMap((row) => {
      const nachweis = LosNachweisSchema.safeParse(row.nachweis);
      if (!nachweis.success) return [];
      // Alt-Events (vor Audit-Nachschau) tragen kein rahmenTyp ⇒ 'subsumtion'
      // (die Migration bildet das in rahmen_typ ab).
      const rahmenTyp: LosRahmenTyp = row.rahmenTyp === 'audit' ? 'audit' : 'subsumtion';
      return [
        {
          id: row.auditLogId,
          nachweis: nachweis.data,
          zeitraum: (row.zeitraum ?? null) as LosZeitraum | null,
          rahmenTyp,
        },
      ];
    });

    const analyseIds = [
      ...new Set(
        parsed.filter((p) => p.rahmenTyp === 'subsumtion').flatMap((p) => p.nachweis.stichprobe),
      ),
    ];
    const analysen = analyseIds.length
      ? await tx.riskAnalysis.findMany({
          where: { id: { in: analyseIds } },
          select: { id: true, clientId: true, title: true },
        })
      : [];
    const byId = new Map(analysen.map((a) => [a.id, a]));

    const ziehungen: LosZiehung[] = [];
    for (const p of parsed) {
      if (p.rahmenTyp === 'audit') {
        const nachschau = await ladeNachschauEintraege(tx, p.nachweis.stichprobe);
        ziehungen.push(toZiehung(String(p.id), 'audit', p.nachweis, p.zeitraum, [], nachschau, []));
        continue;
      }
      const eintraege: LosStichprobeEintrag[] = p.nachweis.stichprobe.map((id) => {
        const a = byId.get(id);
        return {
          analysisId: id,
          titel: a?.title ?? null,
          clientId: a?.clientId ?? null,
          geloescht: !a,
        };
      });
      ziehungen.push(
        toZiehung(String(p.id), 'subsumtion', p.nachweis, p.zeitraum, eintraege, [], []),
      );
    }
    return { rows: ziehungen, ...seite };
  };
  return withTenantContext(ctx, load, { isolationLevel: 'RepeatableRead' });
}

export interface LosPruefErgebnis {
  gueltig: boolean;
  geprueft: string[];
  hinweise: string[];
}

/**
 * Verifiziert den Nachweis eines Audit-Events erneut gegen die Engine
 * (`/v1/los/pruefen`). Nachweis UND Rahmen kommen aus der Hash-Chain — geprüft
 * wird also exakt das, was damals verankert wurde.
 */
export async function pruefeLosNachweis(
  ctx: TenantContext,
  auditId: string,
  opts: { online?: boolean; ibmToken?: string } = {},
  client?: LosPruefClient,
): Promise<LosPruefErgebnis> {
  // Welle 15: geprüft wird weiterhin gegen das Audit-Ereignis (Nachweis), nicht
  // gegen die Listen-Tabelle risk_los_ziehung.
  const row = await withTenantContext(ctx, (tx) =>
    tx.auditLog.findFirst({
      where: { id: BigInt(auditId), actorType: 'STAFF', action: 'risk.los.gezogen' },
      select: { after: true },
    }),
  );
  if (!row) throw new ActionError('Ziehung nicht gefunden.');

  const after = row.after as { nachweis?: unknown; rahmen?: unknown } | null;
  const nachweis = LosNachweisSchema.parse(after?.nachweis);
  const rahmen = z.array(z.string()).parse(after?.rahmen ?? []);

  const c = client ?? new RiskLayerClient();
  const res = await c.losPruefen({
    nachweis,
    rahmen,
    online: opts.online,
    ...(opts.ibmToken ? { ibmToken: opts.ibmToken } : {}),
  });
  return { gueltig: res.gueltig, geprueft: res.geprueft, hinweise: res.hinweise };
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/** Anzeige-Daten der Nachschau-Treffer aus der Chain (Rahmen-Typ `audit`). */
async function ladeNachschauEintraege(
  tx: TxClient,
  stichprobe: string[],
): Promise<LosNachschauEintrag[]> {
  const ids = stichprobe.filter((s) => /^\d+$/.test(s));
  const rows = ids.length
    ? await tx.auditLog.findMany({
        where: { id: { in: ids.map((s) => BigInt(s)) } },
        select: {
          id: true,
          action: true,
          occurredAt: true,
          actorType: true,
          actorId: true,
          resourceType: true,
        },
      })
    : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  return stichprobe.map((s) => {
    const r = byId.get(s);
    return {
      auditId: s,
      action: r?.action ?? '',
      label: r ? (ACTION_LABELS[r.action] ?? r.action) : '',
      occurredAt: r ? r.occurredAt.toISOString() : null,
      actorType: r?.actorType ?? null,
      actorId: r?.actorId ?? null,
      resourceType: r?.resourceType ?? null,
      fehlt: !r,
    };
  });
}

function toZiehung(
  auditId: string,
  rahmenTyp: LosRahmenTyp,
  nachweis: LosNachweis,
  zeitraum: LosZeitraum | null,
  stichprobe: LosStichprobeEintrag[],
  nachschau: LosNachschauEintrag[],
  hinweise: string[],
): LosZiehung {
  return {
    auditId,
    rahmenTyp,
    gezogenAm: nachweis.gezogen_am,
    zeitraum,
    backend: nachweis.entropie.backend,
    quelleKlasse: nachweis.entropie.quelle_klasse,
    jobId: nachweis.entropie.job_id ?? null,
    commitment: nachweis.rahmen.commitment,
    n: nachweis.rahmen.n,
    k: nachweis.k,
    stichprobe,
    nachschau,
    rohCountsSha256: nachweis.entropie.roh_counts_sha256 ?? null,
    extraktor: nachweis.ableitung.extraktor,
    drbg: nachweis.ableitung.drbg,
    hinweise,
  };
}

/** Zeitraum in Berliner Kalendertagen, Beginn und Ende eingeschlossen. */
function berlinerTage({ von, bis }: LosZeitraum): { gte: Date; lte: Date } {
  // `buildLosRahmen` hat beide Werte als Kalendertage geprüft.
  return { gte: berlinDayStartUtc(von)!, lte: berlinDayEndUtc(bis)! };
}
