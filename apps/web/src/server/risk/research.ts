// =============================================================================
// Rechercheauftrag → n8n (anonymisiert) + Ergebnis-Zuordnung.
//
// previewResearch: baut den berater-gesteuerten Auftrag, anonymisiert ihn und
//   gibt die Vorschau zurück — OHNE zu persistieren/senden.
// sendResearchToN8n: re-anonymisiert alle (ggf. editierten) Vorschaufelder noch
//   einmal als Sicherheitsnetz, persistiert RiskResearchRequest (mit Mapping für die
//   spätere De-Anonymisierung) und reiht das n8n-Event ein.
// receiveResearchResult / receiveTenantResearchResult: Inbound von n8n —
//   Korrelation → automatische Zuordnung + De-Anonymisierung; sonst NEU in der
//   Ablage.
// assignResultToMarkingTx: Zuordnung von Hand (Vorschläge dafür: ./suggest).
// =============================================================================

import {
  readBooleanTenantModules,
  withTenantContext,
  withSystemContext,
  type TenantContext,
  type TxClient,
} from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { requireWritableRiskAnalysisTx } from '@taxtronik/db/risk-analysis';
import { filterStaffAccessClientTx } from '@taxtronik/db/staff-client-access';
import { prismaOwner } from '@/server/db/prisma-owner';
import { enqueueN8nEvent, type N8nEnqueueResult } from '@/server/n8n/outbox';
import {
  claimN8nCallbackReceipt,
  setN8nCallbackReceiptResult,
  type N8nCallbackReceiptKey,
} from '@/server/n8n/callback-receipts';
import { evidenceService } from '@/server/container';
import { ActionError } from '@/server/actions/action-error';
import { notify } from '@/server/notifications/service';
import {
  createAnonymizer,
  deanonymize,
  type AnonymizeClient,
  type AnonymizeContact,
} from './anonymize';
import { fmtRecordStamp } from '@/lib/fmt';
import { formatTaxNumber } from '@/lib/tax-registration';
import { reflowProse } from './reflow';

export type SachverhaltMode = 'custom' | 'excerpt' | 'full';

export interface ResearchInput {
  analysisId: string;
  /** Per-Markierung (Rechtsfrage + Auszug) ODER null = allgemeine Recherchefrage. */
  markingId?: string | null;
  /** Titel der Recherche — leer/null = auto "Recherche vom [Datum], [Uhrzeit]". */
  title?: string | null;
  sachverhalt: SachverhaltMode;
  snippets?: string[];
  prompt?: string | null;
}

/** Auto-Titel, wenn der Berater keinen vergibt — macht mehrere Einzelrecherchen
 *  zum selben Sachverhalt unterscheidbar. */
export function defaultResearchTitle(now = new Date()): string {
  return `Recherche vom ${fmtRecordStamp(now)}`;
}

export interface ResearchPreview {
  rechtsfrage: string;
  normAnker: string[];
  governanceTyp: string | null;
  anonymizedText: string;
  anonymizedPrompt: string | null;
  heuristicHits: string[];
}

/**
 * RISK-EXTERNAL-ANONYMIZATION-001: Textstelle mit Umfeld. Ein halber Name oder
 * eine halbe Kennnummer am Rand bliebe unerkannt. Der Auszug beginnt und endet
 * deshalb an einer Satzgrenze, notfalls zwischen zwei Wörtern, nie in einer
 * Zifferngruppe oder Silbentrennung.
 */
function excerpt(text: string, start: number, end: number, pad: number | undefined = 500): string {
  let a = Math.max(0, start - pad);
  let b = Math.min(text.length, end + pad);
  if (a > 0) {
    const before = text.slice(a, start);
    const sentence = /(?<=[^\d\s][.!?])\s+|(?<!-)\n\s*/.exec(before.slice(0, pad / 2));
    const gap = sentence ?? /(?<!-)\s+(?=[^\s\d])/.exec(before);
    a = gap ? a + gap.index + gap[0].length : start;
  }
  if (b < text.length) {
    const after = text.slice(end, b);
    const sentence = /^[^]*(?:[^\d\s][.!?](?=\s)|[^-](?=\n))/.exec(after)?.[0].length ?? 0;
    const word = /^[^]*[^\s\d-](?=\s)/.exec(after)?.[0].length ?? 0;
    b = end + (sentence > pad / 2 ? sentence : word);
  }
  return (a > 0 ? '… ' : '') + text.slice(a, b).trim() + (b < text.length ? ' …' : '');
}

/**
 * Rechtelage der auftraggebenden Person — vom Guard gesetzt, NIE aus dem
 * Client-Payload. Steuert, wie viel Sachverhalt in den Auftrag darf.
 */
export interface ResearchScope {
  /** Volle Bearbeitungsrechte am Mandanten (Admin/Partner/Berufsträger). */
  volleAkteneinsicht: boolean;
}

const OFFEN: ResearchScope = { volleAkteneinsicht: true };

/**
 * Alle zum Mandanten strukturiert erfassten Personen und Kennnummern: frühere
 * Kontakte und Steuerverbindungen stehen ebenso im Sachverhalt wie aktuelle.
 * Stabile Reihenfolge, damit Vorschau und Versand gleich nummerieren.
 */
async function loadKnownDataTx(
  tx: TxClient,
  tenantId: string,
  clientId: string,
): Promise<{ client: AnonymizeClient; contacts: AnonymizeContact[] }> {
  const byId = { orderBy: { id: 'asc' } } as const;
  const person = { ...byId, select: { fullName: true } } as const;
  const row = await tx.client.findFirst({
    where: { id: clientId, tenantId },
    select: {
      name: true,
      kind: true,
      datevNo: true,
      addisonNo: true,
      vatId: true,
      steuernummer: true,
      invoiceEmail: true,
      street: true,
      postalCode: true,
      city: true,
      contacts: { ...byId, select: { fullName: true, email: true, phone: true } },
      taxRegistrations: { ...byId, select: { numberElster: true, stateCode: true } },
      gwgChecks: {
        ...byId,
        select: { registerNumber: true, representatives: person, beneficialOwners: person },
      },
      poas: { ...byId, select: { signerName: true, signerEmail: true } },
    },
  });
  if (!row) throw new ActionError('Mandant nicht gefunden.');
  const { contacts, taxRegistrations, gwgChecks, poas, steuernummer, invoiceEmail, ...client } =
    row;
  return {
    client: {
      ...client,
      email: invoiceEmail,
      registerNumbers: gwgChecks.map((check) => check.registerNumber),
      taxNumbers: [
        ...taxRegistrations.flatMap(({ numberElster, stateCode }) =>
          numberElster ? [[formatTaxNumber(numberElster, stateCode), numberElster]] : [],
        ),
        ...(steuernummer ? [[steuernummer]] : []),
      ],
    },
    contacts: [
      ...contacts,
      ...gwgChecks.flatMap((check) => [...check.representatives, ...check.beneficialOwners]),
      ...poas.map((poa) => ({ fullName: poa.signerName, email: poa.signerEmail })),
    ],
  };
}

/** Lädt Analyse (+ optional Markierung) + Mandant/Kontakte und baut den ROHEN
 *  (sensiblen) Auftragstext. Unterstützt per-Markierung und ganzen Fall. */
async function buildRaw(
  tx: TxClient,
  tenantId: string,
  input: ResearchInput,
  scope: ResearchScope,
) {
  const analysis = await tx.riskAnalysis.findFirst({
    where: { id: input.analysisId, tenantId },
    select: {
      id: true,
      clientId: true,
      sourceText: true,
      katalogVersion: true,
      vertraulich: true,
    },
  });
  if (!analysis) throw new ActionError('Analyse nicht gefunden.');
  const clientId = analysis.clientId;
  if (!clientId) throw new ActionError('Recherche erfordert einen Mandantenbezug der Analyse.');

  const known = await loadKnownDataTx(tx, tenantId, clientId);

  let marking: {
    id: string;
    begriff: string;
    normAnker: string[];
    governanceTyp: string | null;
    start: number;
    end: number;
  } | null = null;
  if (input.markingId) {
    marking = await tx.riskMarking.findFirst({
      where: { id: input.markingId, analysisId: analysis.id },
      select: {
        id: true,
        begriff: true,
        normAnker: true,
        governanceTyp: true,
        start: true,
        end: true,
      },
    });
    if (!marking) throw new ActionError('Markierung nicht gefunden.');
  }

  const parts: string[] = [];
  if (marking) {
    parts.push(`Rechtsfrage: ${marking.begriff}`);
    if (marking.normAnker.length > 0) parts.push(`Normanker: ${marking.normAnker.join(', ')}`);
    if (marking.governanceTyp) parts.push(`Governance-Typ: ${marking.governanceTyp}`);
  }
  if (input.sachverhalt === 'full') {
    // Kein doppeltes Label, wenn der erfasste Sachverhalt selbst schon mit
    // "Sachverhalt:" beginnt ("Sachverhalt:\nSachverhalt: ..." im Payload).
    const prose = reflowProse(analysis.sourceText);
    parts.push(/^\s*sachverhalt\s*:/i.test(prose) ? prose : 'Sachverhalt:\n' + prose);
  } else if (input.sachverhalt === 'excerpt' && marking) {
    // Bei einer vertraulichen Analyse darf eine nur zugewiesene Person den
    // Sachverhalt nicht sehen — dann darf der Auszug auch keinen Kontext
    // mitschicken, sondern ausschliesslich die markierte Stelle selbst. Ohne
    // das ginge über den Umweg „Auszug an die KI" genau der Text nach draussen,
    // den die Ansicht gerade zurückhält.
    const pad = analysis.vertraulich && !scope.volleAkteneinsicht ? 0 : undefined;
    parts.push(
      'Sachverhalt-Auszug:\n' +
        reflowProse(excerpt(analysis.sourceText, marking.start, marking.end, pad)),
    );
  }
  const snippets = (input.snippets ?? []).map((snippet) => snippet.trim()).filter(Boolean);
  if (input.sachverhalt === 'custom' && snippets.length > 0) {
    parts.push('Sachverhalt für diese Recherche:\n' + snippets.join('\n\n'));
  }
  return {
    analysis,
    marking,
    known,
    rawText: parts.join('\n\n'),
    rechtsfrage: marking ? marking.begriff : 'Allgemeine Recherchefrage',
    normAnker: marking?.normAnker ?? [],
    governanceTyp: marking?.governanceTyp ?? null,
  };
}

/** Same allocation order for preview and send; edited text adds new tokens. */
function anonymizeResearch(raw: Awaited<ReturnType<typeof buildRaw>>, input: ResearchInput) {
  const anonymizeField = createAnonymizer(raw.known);
  const text = anonymizeField(raw.rawText);
  const prompt = input.prompt?.trim() ? anonymizeField(input.prompt.trim()) : null;
  const rechtsfrage = anonymizeField(raw.rechtsfrage);
  const norms = raw.normAnker.map((value) => anonymizeField(value));
  const governance = raw.governanceTyp ? anonymizeField(raw.governanceTyp) : null;
  const fields = [text, prompt, rechtsfrage, ...norms, governance].filter(
    (value) => value !== null,
  );
  return {
    anonymizeField,
    preview: {
      rechtsfrage: rechtsfrage.text,
      normAnker: norms.map((value) => value.text),
      governanceTyp: governance?.text ?? null,
      anonymizedText: text.text,
      anonymizedPrompt: prompt?.text ?? null,
      heuristicHits: [...new Set(fields.flatMap((value) => value.heuristicHits))],
    },
  };
}

/** Baut + anonymisiert den Auftrag, OHNE zu persistieren/senden (Vorschau). */
export async function previewResearch(
  ctx: TenantContext,
  input: ResearchInput,
  scope: ResearchScope = OFFEN,
): Promise<ResearchPreview> {
  return withTenantContext(ctx, async (tx) => {
    const raw = await buildRaw(tx, ctx.tenantId, input, scope);
    return anonymizeResearch(raw, input).preview;
  });
}

/** Vom Berater geprüfte/editierte Vorschau — alle Freitextfelder des Payloads. */
export interface ResearchFinalFields {
  finalText: string;
  finalPrompt: string | null;
  finalRechtsfrage: string;
  finalNormAnker: string[];
  finalGovernanceTyp: string | null;
}

/**
 * Persistiert den Auftrag (anonymisiert) + Mapping und reiht das n8n-Event ein.
 * Gesendet werden ausschließlich die `final…`-Felder, nie der Stand der Markierung:
 * Sonst bliebe eine Schwärzung aus der Vorschau dort wirkungslos. Sie werden VOR
 * dem Senden nochmals durch die Anonymisierung geschickt (Sicherheitsnetz gegen
 * versehentlich wieder eingefügte Klartextdaten).
 */
export async function sendResearchToN8n(
  ctx: TenantContext,
  input: ResearchInput & ResearchFinalFields,
  scope: ResearchScope = OFFEN,
): Promise<{ requestId: string; sentText: string; delivery: N8nEnqueueResult }> {
  const prepared = await withTenantContext(ctx, async (tx) => {
    await requireWritableRiskAnalysisTx(tx, ctx.tenantId, input.analysisId);
    const raw = await buildRaw(tx, ctx.tenantId, input, scope);
    const { analysis, marking } = raw;
    // RISK-EXTERNAL-ANONYMIZATION-001: Preserve preview tokens and allocate
    // new originals across every outbound field without overwriting mappings.
    const { anonymizeField } = anonymizeResearch(raw, input);
    const optionalField = (value: string | null) =>
      value?.trim() ? anonymizeField(value.trim()).text : null;
    const anonymizedText = anonymizeField(input.finalText).text;
    const auftrag = optionalField(input.finalPrompt);
    const normAnker = input.finalNormAnker.map(optionalField).filter((norm) => norm !== null);
    const governanceTyp = optionalField(input.finalGovernanceTyp);
    // Das Mapping wächst mit jedem Feld; vollständig ist es erst beim letzten.
    const { text: rechtsfrage, mapping } = anonymizeField(input.finalRechtsfrage.trim());

    const payload = {
      rechtsfrage,
      normAnker,
      governanceTyp,
      /** Recherche-Frage des Beraters, separat und anonymisiert (null, wenn keine erfasst). */
      auftrag,
      anonymizedText,
      katalogVersion: analysis.katalogVersion,
    };

    const req = await tx.riskResearchRequest.create({
      data: {
        tenantId: ctx.tenantId,
        analysisId: analysis.id,
        markingId: marking?.id ?? null,
        title: input.title?.trim() || defaultResearchTitle(),
        prompt: input.prompt?.trim() || null,
        includeSachverhalt: input.sachverhalt !== 'custom',
        anonymizedPayload: payload as object,
        mapping: mapping as object,
        createdById: ctx.actorId ?? analysis.id, // actorId ist für STAFF gesetzt
      },
      select: { id: true },
    });

    // Audit: WAS gesendet wurde (Metadaten) — NICHT der anonymisierte Volltext
    // und NIE das mapping (Datenminimierung; das mapping ist bereits RLS-geschützt
    // am Request gespeichert).
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'risk.research.sent',
      resourceType: 'risk_research_request',
      resourceId: req.id,
      after: {
        analysisId: analysis.id,
        markingId: marking?.id ?? null,
        sachverhalt: input.sachverhalt,
        normAnker,
        governanceTyp,
      },
    });

    return { requestId: req.id, payload, sentText: anonymizedText };
  });

  // Event NACH dem Commit einreihen. researchRequestId = opaker Korrelations-
  // Token; der Payload enthält KEINE Klartext-Mandantendaten.
  const delivery = await enqueueN8nEvent(
    'risk.research_requested',
    { researchRequestId: prepared.requestId, ...prepared.payload },
    { tenantId: ctx.tenantId },
  );

  // Der explizite Benutzerbefehl darf UNROUTED/SKIPPED nicht als erfolgreich
  // darstellen. Der Auftrag bleibt als nachvollziehbare Historie erhalten,
  // bekommt aber einen ehrlichen FAILED-Status; die Action zeigt die konkrete
  // Setup-Ursache an. PENDING ist bereits durable und wird ggf. reconciled.
  if (delivery.status !== 'PENDING') {
    await withTenantContext(ctx, (tx) =>
      tx.riskResearchRequest.update({
        where: { id: prepared.requestId },
        data: { status: 'FAILED' },
      }),
    );
  }

  return { requestId: prepared.requestId, sentText: prepared.sentText, delivery };
}

// --- Inbound (von n8n) -------------------------------------------------------

export interface InboundResult {
  researchRequestId?: string | null;
  tenantId?: string | null;
  title?: string | null;
  body: string;
  source?: string | null;
}

const RESEARCH_CORRELATION_SELECT = {
  tenantId: true,
  markingId: true,
  title: true,
  mapping: true,
  createdById: true,
  analysisId: true,
  analysis: { select: { clientId: true } },
} as const;

interface ResearchCorrelation {
  tenantId: string;
  markingId: string | null;
  title: string | null;
  mapping: unknown;
  createdById: string;
  analysisId: string;
  analysis: { clientId: string | null } | null;
}

async function mayNotifyResearchRecipient(
  tx: TxClient,
  tenantId: string,
  resultId: string,
  correlation: ResearchCorrelation | null,
): Promise<boolean> {
  // Ohne Auftrag und Mandantenbezug ist der Eingang kanzleiweit.
  if (!correlation) return true;
  const { createdById, analysis } = correlation;
  if (analysis?.clientId) {
    const allowed = await filterStaffAccessClientTx(tx, tenantId, [createdById], analysis.clientId);
    if (!allowed.has(createdById)) return false;
  }
  // Ein OPEN-Mandat kann eine separat vertrauliche Analyse enthalten. Die
  // Notification-RLS wendet dieselbe Detailprüfung bei jedem späteren Abruf an.
  const [scope] = await tx.$queryRaw<Array<{ visible: boolean }>>`
    SELECT app.risk_research_notification_visible(${tenantId}::uuid, ${resultId}, ${createdById}::uuid) AS visible
  `;
  return scope?.visible === true;
}

/**
 * Nimmt ein n8n-Ergebnis über den Legacy-Callback entgegen (ohne
 * authentifizierten Tenant, ohne User-Session). Korrelation über
 * researchRequestId: automatische Zuordnung + De-Anonymisierung. Ohne
 * Korrelation: NEU in der Ablage (Tenant aus Payload).
 */
export async function receiveResearchResult(
  input: InboundResult,
  callbackReceipt?: N8nCallbackReceiptKey,
): Promise<{ resultId: string; duplicate: boolean } | null> {
  // S-01: Der Legacy-Callback kennt den Tenant erst über die Korrelations-ID;
  // diese mandantenübergreifende Auflösung liest der Owner-Client (BYPASSRLS).
  const correlation = input.researchRequestId
    ? await prismaOwner.riskResearchRequest.findUnique({
        where: { id: input.researchRequestId },
        select: RESEARCH_CORRELATION_SELECT,
      })
    : null;
  return storeResearchResult(input, correlation, callbackReceipt);
}

/**
 * Nimmt ein n8n-Ergebnis für den bereits authentifizierten Tenant entgegen
 * (v1-Callback). S-01: Die Korrelation liest die App-Rolle im SYSTEM-Kontext
 * dieses Tenants; eine unbekannte oder tenantfremde Korrelations-ID ist nicht
 * zuordenbar (`null`).
 */
export async function receiveTenantResearchResult(
  tenantId: string,
  input: InboundResult,
  callbackReceipt?: N8nCallbackReceiptKey,
): Promise<{ resultId: string; duplicate: boolean } | null> {
  const researchRequestId = input.researchRequestId;
  let correlation: ResearchCorrelation | null = null;
  if (researchRequestId) {
    correlation = await withSystemContext(tenantId, (tx) =>
      tx.riskResearchRequest.findFirst({
        where: { id: researchRequestId, tenantId },
        select: RESEARCH_CORRELATION_SELECT,
      }),
    );
    if (!correlation) return null;
  }
  return storeResearchResult({ ...input, tenantId }, correlation, callbackReceipt);
}

async function storeResearchResult(
  input: InboundResult,
  correlation: ResearchCorrelation | null,
  callbackReceipt?: N8nCallbackReceiptKey,
): Promise<{ resultId: string; duplicate: boolean } | null> {
  let tenantId = input.tenantId ?? null;
  let markingId: string | null = null;
  let body = input.body;
  let title = input.title ?? null;
  // Notify-on-arrival: Empfänger + Sprungziel (nur im Korrelationsfall bekannt).
  let recipientStaffId: string | null = null;
  let hrefClientId: string | null = null;
  let hrefAnalysisId: string | null = null;

  if (correlation) {
    tenantId = correlation.tenantId;
    markingId = correlation.markingId;
    body = deanonymize(input.body, (correlation.mapping as Record<string, string>) ?? {});
    recipientStaffId = correlation.createdById;
    hrefAnalysisId = correlation.analysisId;
    hrefClientId = correlation.analysis?.clientId ?? null;
    // Liefert der Workflow keinen eigenen Titel, erbt das Ergebnis den
    // Recherche-Titel — so bleiben mehrere Einzelrecherchen unterscheidbar.
    if (!title && correlation.title) title = correlation.title;
  }

  if (!tenantId) return null; // ohne Tenant nicht zuordenbar

  // Dieser Callback ist ein eigener mutierender Einstieg (ohne Staff-Session).
  // Deshalb muss er den tenantweiten Schalter selbst erzwingen; ein versteckter
  // Navigationspunkt oder der Action-Guard der Subsumtions-Seiten reicht hier
  // nicht aus. `null` wird von beiden Callback-Routen als nicht zuordenbar
  // abgelehnt, ohne Status oder Ergebnis zu persistieren. S-01: gelesen über
  // die App-Rolle im SYSTEM-Kontext des Tenants.
  const modules = await withSystemContext(tenantId, (tx) => readBooleanTenantModules(tx, tenantId));
  if (!modules.risk) return null;

  // Schreiben unter SYSTEM-Kontext → RLS-WITH-CHECK greift (Defense in Depth).
  const result = await withSystemContext(tenantId, async (tx) => {
    if (callbackReceipt) {
      const receipt = await claimN8nCallbackReceipt(tx, {
        ...callbackReceipt,
        tenantId,
      });
      if (receipt.duplicate) {
        if (!receipt.resultId) {
          throw new Error('completed research callback receipt has no result id');
        }
        return { id: receipt.resultId, duplicate: true };
      }
    }

    if (input.researchRequestId) {
      await tx.riskResearchRequest.updateMany({
        where: { id: input.researchRequestId, tenantId },
        data: { status: 'ANSWERED' },
      });
    }
    const created = await tx.riskResearchResult.create({
      data: {
        tenantId,
        researchRequestId: input.researchRequestId ?? null,
        markingId,
        title,
        body,
        source: input.source ?? 'n8n',
        status: markingId ? 'ZUGEORDNET' : 'NEU',
      },
      select: { id: true },
    });
    if (callbackReceipt) {
      await setN8nCallbackReceiptResult(tx, { ...callbackReceipt, tenantId }, created.id);
    }
    // Inbound von n8n — kein User. SYSTEM-Akteur in unserer Chain.
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'risk.research.received',
      resourceType: 'risk_research_result',
      resourceId: created.id,
      after: {
        researchRequestId: input.researchRequestId ?? null,
        markingId,
        source: input.source ?? 'n8n',
        autoAssigned: markingId != null,
      },
    });

    // Notify-on-arrival: Ein n8n-Ergebnis kann Stunden nach dem Auftrag
    // eintreffen. Inzwischen kann die Kanzlei auf RESTRICTED gewechselt oder
    // der Mandant vertraulich geworden sein. Der damalige Auftraggeber bleibt
    // historisch gespeichert, bekommt ohne JETZIGEN Zugriff aber weder Titel
    // noch Quellenangabe. Unkorrelierte Ergebnisse ohne Mandantenbezug bleiben
    // wie bisher eine kanzleiweite Eingangsmeldung.
    if (await mayNotifyResearchRecipient(tx, tenantId, created.id, correlation)) {
      await notify(tx, {
        tenantId,
        staffId: recipientStaffId,
        kind: 'REQUEST_RESPONDED',
        title: `Rechercheergebnis eingegangen${title ? ': ' + title : ''}`,
        body: input.source ? `Quelle: ${input.source}` : null,
        href:
          hrefClientId && hrefAnalysisId
            ? `/staff/clients/${hrefClientId}/subsumtion/${hrefAnalysisId}?view=recherche`
            : null,
        resourceType: 'risk_research_result',
        resourceId: created.id,
      });
    }
    return { id: created.id, duplicate: false };
  });
  return { resultId: result.id, duplicate: result.duplicate };
}

/** Ordnet ein Ergebnis manuell einer Markierung zu. */
export async function assignResultToMarkingTx(
  tx: TxClient,
  ctx: TenantContext,
  resultId: string,
  markingId: string,
): Promise<void> {
  await tx.riskResearchResult.update({
    where: { id: resultId },
    data: { markingId, status: 'ZUGEORDNET' },
  });
  await resolveNotificationsTx(tx, {
    tenantId: ctx.tenantId,
    resources: [{ resourceType: 'risk_research_result', resourceId: resultId }],
  });
  await evidenceService.record(tx, {
    tenantId: ctx.tenantId,
    actorType: 'STAFF',
    actorId: ctx.actorId,
    action: 'risk.research.assigned',
    resourceType: 'risk_research_result',
    resourceId: resultId,
    after: { markingId },
  });
}
