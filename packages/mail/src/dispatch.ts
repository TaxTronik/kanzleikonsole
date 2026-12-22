// =============================================================================
// Mail-Dispatch — App-Versand über EmailTemplate + optional n8n-Side-Effect
//
// Zentrale Stelle, an der die App ausgehende Mails verschickt. Lädt die
// passende Vorlage aus der DB (nach `slug`), substituiert `{{var.path}}`-
// Platzhalter im Subject + Body und versendet via App-SMTP. Wenn der Tenant
// `mail.dispatch = 'BOTH'` konfiguriert hat, wird zusätzlich ein n8n-Event
// emittiert — primärer Versand bleibt aber immer die App.
//
// Fallback: Wenn die Vorlage zum slug nicht existiert oder deaktiviert
// wurde, gibt es einen optionalen `fallback` mit hartcodiertem
// subject + body — keine Verlorene Mail nur weil ein Admin
// versehentlich gelöscht hat.
//
// S-01: Vorlage, Mandant und Kontakte liest der Versand über die App-Rolle im
// SYSTEM-Kontext des Tenants (withSystemContext, RLS), nicht über den
// Owner-Client; die Abfragen behalten ihre ausdrücklichen Tenant-Filter.
// =============================================================================

import { withSystemContext } from '@taxtronik/db';
import { leseInstanzNameTx } from '@taxtronik/db/instanz-name';
import type { N8nEventName } from '@taxtronik/n8n-shared';
import { sendMail, type MailAttachment } from './send';
import { readMailDispatch } from './dispatch-settings';
import { mailLog } from './logger';
import {
  assertN8nEmitterRegistered,
  emitViaConfiguredN8n,
  type MailN8nEmitOptions,
} from './n8n-emitter';
import { renderSafeMarkdown, escapeMarkdownVariable } from './markdown';
import {
  keineSmtpVerbindung,
  mailFehlerFelder,
  versandausgangUnklar,
  versandVorSmtpAbgebrochen,
  vorSmtpKontakt,
} from './mail-fehler';

export interface TemplateFallback {
  subject: string;
  bodyMd: string;
}

export interface DispatchOptions {
  tenantId: string;
  /** Mandant, dessen Kontext bei mehrfach belegter Empfängeradresse in den Betreff gehört. */
  clientId?: string;
  /** System-Slug der EmailTemplate (z. B. 'magic-link', 'handover-ready') */
  slug: string;
  /**
   * Bevorzugte Vorlage der Kanzlei (z. B. die des Rechnungstyps). Fehlt sie oder
   * ist sie deaktiviert, gilt `slug`.
   */
  templateId?: string;
  /** Variablen für die `{{path.to.var}}`-Substitution */
  vars: Record<string, unknown>;
  /** Empfänger-Adresse */
  to: string;
  /** Optional: Reply-To überschreiben */
  replyTo?: string;
  /** Optionaler Mandanten-/Profilkontext, der dem Betreff angehängt wird. */
  subjectSuffix?: string;
  /** n8n-Event-Name (falls Dispatch-Modus BOTH ist) */
  n8nEvent?: N8nEventName;
  /** n8n-Payload (zusätzlich zu vars; falls n8n eine andere Struktur erwartet) */
  n8nPayload?: Record<string, unknown>;
  /**
   * F-08: Dedupe-Schlüssel des n8n-Ereignisses. Der Mail-Outbox-Worker setzt
   * ihn je Versandauftrag, damit ein erneuter Versuch kein zweites Ereignis
   * erzeugt.
   */
  n8nDedupeKey?: string;
  /** Fallback wenn Template nicht in DB ist */
  fallback?: TemplateFallback;
  /** Optionale Datei-Anhänge (z. B. PDF-Rechnung) */
  attachments?: MailAttachment[];
}

export interface ContactNotificationResult {
  /** Mindestens ein Mail-Einzelversuch wurde vom SMTP-Provider angenommen. */
  ok: boolean;
  /** Zahl der vom SMTP-Provider angenommenen Einzelversuche. */
  recipients: number;
  /** Zahl der adressierten Kontakte. */
  attempted: number;
  /**
   * Ein nachgelagerter, nicht empfängerbezogener Side-Effect (derzeit n8n)
   * wurde erfolgreich ausgelöst. Bei Mail-Totalfehler darf dann nicht blind
   * erneut versucht werden, weil der externe Workflow bereits gelaufen ist.
   */
  externalSideEffectOccurred: boolean;
  /**
   * Mindestens ein SMTP-Versuch brach nach dem Verbindungsaufbau ohne explizite
   * Provider-Ablehnung ab. Nach moeglicher Annahme darf ein Aufrufer dann nicht
   * automatisch erneut senden.
   */
  uncertainFailure: boolean;
  /**
   * A7: Mindestens ein Einzelversuch brach vor jedem SMTP-Kontakt ab, weil die
   * Tenant-SMTP-Konfiguration nicht lesbar oder ungültig war. Solche Versuche
   * sind eindeutig nicht versendet (kein `uncertainFailure`). Fehlt das Feld,
   * gab es keinen solchen Abbruch.
   */
  smtpConfigUnavailable?: true;
  /**
   * Für mindestens einen Einzelversuch kam keine gesicherte Verbindung zum
   * Mailserver zustande (Namensauflösung, Verbindungsaufbau, Zertifikat). Auch
   * das ist eindeutig nicht versendet (kein `uncertainFailure`).
   */
  smtpUnreachable?: true;
}

export interface TemplateMailResult {
  ok: boolean;
  sentViaTemplate: boolean;
  /** Siehe `ContactNotificationResult.uncertainFailure`. */
  uncertainFailure: boolean;
  /** Siehe `ContactNotificationResult.smtpConfigUnavailable`. */
  smtpConfigUnavailable?: true;
  /** Siehe `ContactNotificationResult.smtpUnreachable`. */
  smtpUnreachable?: true;
}

export type ContactDispatchOptions = Omit<DispatchOptions, 'to'> & {
  clientId: string;
};

interface ContactRecipient {
  fullName: string;
  email: string;
}

interface ContactProfile {
  email: string;
  clientId: string;
}

/**
 * System-generierte URL-Variablen (Portal-Links, Magic-Links). Diese Werte
 * stammen ausschließlich aus portalBaseUrl + App-Routen — sie dürfen NICHT
 * durch escapeMarkdownVariable laufen: dessen Anti-Phishing-Sentinel (U+E005
 * zwischen `https:` und `//`) würde (a) den Autolink im HTML-Teil bewusst
 * deaktivieren (kein klickbarer Link) und (b) im text/plain-Teil ein
 * unsichtbares Zeichen mitten im URL-Schema hinterlassen — Mail-Clients und
 * Link-Rewriter (Outlook, SafeLinks) erzeugen daraus kaputte URLs → 404.
 */
const TRUSTED_URL_VARS: ReadonlySet<string> = new Set(['link', 'portalUrl']);
const SAFE_ABSOLUTE_URL = /^https?:\/\/[^\s<>"'`]+$/;

/**
 * Mustache-light: ersetzt `{{path.to.var}}` mit dem entsprechenden Wert aus
 * `vars`. Verschachtelte Objekte werden punktiert dereferenziert.
 * Fehlende Werte werden als leerer String ersetzt (keine harte Fehler-
 * meldung, damit ein vergessenes Feld nicht die ganze Mail verliert).
 *
 * M-2: `forMarkdown=true` escapt Variablen-Werte vor der Substitution, sodass
 * Mandanten-Inputs (z. B. „**Beispiel**" als Firmenname) NICHT vom
 * Markdown-Renderer interpretiert werden. Subject-Pfad braucht das nicht
 * (plain-text), Body-Pfad schon. Existierende Caller dieser Funktion ohne
 * Flag verhalten sich unverändert.
 *
 * Ausnahme: Variablen aus TRUSTED_URL_VARS, deren Wert eine wohlgeformte
 * absolute http(s)-URL ist, bleiben unescapt, damit der Autolinker im
 * HTML-Teil einen echten Hyperlink erzeugt und der Text-Teil sauber bleibt.
 * Werte, die NICHT wie eine URL aussehen, werden trotzdem escapt
 * (fail-closed, falls je User-Input unter diesen Namen landet).
 */
export function renderTemplate(
  source: string,
  vars: Record<string, unknown>,
  opts: { forMarkdown?: boolean } = {},
): string {
  return source.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => {
    const parts = path.split('.');
    let value: unknown = vars;
    for (const p of parts) {
      if (value && typeof value === 'object' && p in (value as Record<string, unknown>)) {
        value = (value as Record<string, unknown>)[p];
      } else {
        return '';
      }
    }
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (!opts.forMarkdown) return str;
    if (TRUSTED_URL_VARS.has(path) && SAFE_ABSOLUTE_URL.test(str)) return str;
    return escapeMarkdownVariable(str);
  });
}

/**
 * Bereinigt den text/plain-Teil vor dem Versand: interne Sentinel-/PUA-Zeichen
 * entfernen und Markdown-Backslash-Escapes zurücknehmen. Der HTML-Pfad macht
 * das im Renderer selbst; der Text-Teil ging bisher roh raus — mit U+E005 im
 * URL-Schema und `\_` in base64url-Tokens (kaputte Links in Plaintext-Clients).
 */
export function plainTextBody(bodyMd: string): string {
  return bodyMd.replace(/[-]/g, '').replace(/\\([\\*_[\]])/g, '$1');
}

/**
 * E21: setzt `tenant.name` auf den angezeigten Namen der Instanz
 * (@taxtronik/db/instanz-name). Weitere Felder unter `tenant` bleiben erhalten.
 */
export function mitInstanzName(
  vars: Record<string, unknown>,
  instanzName: string,
): Record<string, unknown> {
  const tenant =
    vars.tenant && typeof vars.tenant === 'object' && !Array.isArray(vars.tenant)
      ? (vars.tenant as Record<string, unknown>)
      : {};
  return { ...vars, tenant: { ...tenant, name: instanzName } };
}

function n8nEmitOptions(
  opts: Pick<DispatchOptions, 'tenantId' | 'n8nDedupeKey'>,
): MailN8nEmitOptions {
  return opts.n8nDedupeKey
    ? { tenantId: opts.tenantId, dedupeKey: opts.n8nDedupeKey }
    : { tenantId: opts.tenantId };
}

// W-4: markdownToHtml + safeHref sind in @/server/markdown ausgelagert, weil
// auch die UI (z. B. Form-Template-Intro) den safe Renderer benutzt. Lokal
// referenzieren wir nur das Re-Export.
const markdownToHtml = renderSafeMarkdown;

async function resolveProfileSubjectSuffix(opts: DispatchOptions): Promise<string | undefined> {
  const clientId = opts.clientId;
  if (!clientId) return undefined;

  const { client, profiles } = await withSystemContext(opts.tenantId, async (tx) => ({
    client: await tx.client.findFirst({
      where: { id: clientId, tenantId: opts.tenantId },
      select: { name: true },
    }),
    profiles: await tx.clientContact.findMany({
      where: {
        tenantId: opts.tenantId,
        email: opts.to.toLowerCase(),
        active: true,
        client: { allowActive: true, anonymizedAt: null },
      },
      select: { clientId: true },
    }),
  }));
  if (!client) return undefined;

  // Auch Einladungs-/Rechnungsadressen koennen vor dem ersten Kontakt-Datensatz
  // versendet werden. Der aktuelle Mandant zaehlt deshalb explizit mit.
  const clientIds = new Set(profiles.map((profile) => profile.clientId));
  clientIds.add(clientId);
  return clientIds.size > 1 ? client.name : undefined;
}

interface PreparedTemplateMail {
  /** n8n-Ereignis des Aufrufers, wenn der Dispatch-Modus es vorsieht. */
  n8nEvent: N8nEventName | undefined;
  /** null: weder aktive Vorlage noch Ersatztext. */
  mail: { subject: string; text: string; html: string; sentViaTemplate: boolean } | null;
}

/** Aktive Vorlage: die bevorzugte per ID, sonst die zum System-Slug. */
async function findTemplateTx(
  tx: Parameters<Parameters<typeof withSystemContext>[1]>[0],
  { tenantId, slug, templateId }: Pick<DispatchOptions, 'tenantId' | 'slug' | 'templateId'>,
) {
  const select = { subject: true, bodyMd: true } as const;
  const preferred = templateId
    ? await tx.emailTemplate.findFirst({
        where: { tenantId, id: templateId, active: true },
        select,
      })
    : null;
  return (
    preferred ??
    (await tx.emailTemplate.findFirst({ where: { tenantId, slug, active: true }, select }))
  );
}

/** Einstellungen, Vorlage und Text der Mail; ohne jeden externen Kontakt. */
async function prepareTemplateMail(opts: DispatchOptions): Promise<PreparedTemplateMail> {
  const dispatch = await readMailDispatch({
    tenantId: opts.tenantId,
    actorId: null,
    actorType: 'SYSTEM',
  });
  const n8nEvent = dispatch.mode === 'BOTH' ? opts.n8nEvent : undefined;
  // K-10: ohne registrierten Emitter vor jedem externen Versand abbrechen,
  // statt das n8n-Ereignis nach dem SMTP-Versand still auszulassen.
  if (n8nEvent) assertN8nEmitterRegistered(n8nEvent);

  const { tpl, instanzName } = await withSystemContext(opts.tenantId, async (tx) => ({
    tpl: await findTemplateTx(tx, opts),
    instanzName: await leseInstanzNameTx(tx, opts.tenantId),
  }));
  // E21: {{tenant.name}} ist in jeder Vorlage der angezeigte Name der Instanz,
  // auch wenn ein Aufrufer selbst einen Wert mitgibt. Das n8n-Ereignis bleibt
  // bei den Variablen des Aufrufers (keine Anreicherung externer Payloads).
  const vars = mitInstanzName(opts.vars, instanzName);

  let subject: string;
  let bodyMd: string;
  let sentViaTemplate = false;
  // N8: subject hat hier theoretisch CRLF-Injection-Risiko, weil
  // renderTemplate() User-Variablen interpoliert. CRLF-Stripping passiert
  // zentral in sendMail() via stripHeaderInjection — siehe
  // apps/web/src/server/mail/send.ts. Hier nur Template-Rendering, kein
  // zweiter Sanitizer (single source of truth).
  if (tpl) {
    // M-2: bodyMd geht durch den Markdown-Renderer, also Variablen escapen.
    // subject ist plain-text, kein Escape nötig.
    subject = renderTemplate(tpl.subject, vars);
    bodyMd = renderTemplate(tpl.bodyMd, vars, { forMarkdown: true });
    sentViaTemplate = true;
  } else if (opts.fallback) {
    subject = renderTemplate(opts.fallback.subject, vars);
    bodyMd = renderTemplate(opts.fallback.bodyMd, vars, { forMarkdown: true });
  } else {
    return { n8nEvent, mail: null };
  }

  const subjectSuffix = (
    opts.subjectSuffix !== undefined ? opts.subjectSuffix : await resolveProfileSubjectSuffix(opts)
  )?.trim();
  if (
    subjectSuffix &&
    !subject.toLocaleLowerCase('de-DE').includes(subjectSuffix.toLocaleLowerCase('de-DE'))
  ) {
    subject = `${subject} (${subjectSuffix})`;
  }
  return {
    n8nEvent,
    mail: { subject, text: plainTextBody(bodyMd), html: markdownToHtml(bodyMd), sentViaTemplate },
  };
}

/**
 * Wirft nur vor dem SMTP-Kontakt mit dem Merkmal `beforeSmtpContact`
 * (versandVorSmtpAbgebrochen): dann ist die Mail nachweislich nicht versendet.
 * Eine Ausnahme ohne Merkmal kommt vom n8n-Ereignis nach dem Versandversuch.
 */
export async function sendTemplateMail(opts: DispatchOptions): Promise<TemplateMailResult> {
  const { n8nEvent, mail } = await vorSmtpKontakt(() => prepareTemplateMail(opts));
  const emit = async () => {
    if (!n8nEvent) return;
    await emitViaConfiguredN8n(n8nEvent, opts.n8nPayload ?? opts.vars, n8nEmitOptions(opts));
  };
  if (!mail) {
    // Weder Template noch Fallback — Mail nicht versendet, n8n trotzdem
    // ansprechen falls aktiv (nutzt bestehende Workflows).
    await emit();
    return { ok: false, sentViaTemplate: false, uncertainFailure: false };
  }

  try {
    await sendMail({
      tenantId: opts.tenantId,
      to: opts.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: opts.replyTo,
      attachments: opts.attachments,
    });
  } catch (err) {
    // RT3B-K-03: nie den Fehlertext des Providers – er kann den Inhalt der
    // Mail (Code, Link, Adresse) zurückgeben; nur Klasse, Code, responseCode.
    mailLog().error({ slug: opts.slug, ...mailFehlerFelder(err) }, 'mail: template send failed');
    // n8n trotzdem ansprechen — der könnte Slack-Ping o.ä. auslösen
    await emit();
    return failedTemplateMailResult(err, mail.sentViaTemplate);
  }

  await emit();
  return { ok: true, sentViaTemplate: mail.sentViaTemplate, uncertainFailure: false };
}

/** Ergebnis eines gescheiterten sendMail-Aufrufs. */
function failedTemplateMailResult(error: unknown, sentViaTemplate: boolean): TemplateMailResult {
  // A7: Eine nicht lesbare oder ungültige SMTP-Konfiguration bricht vor jedem
  // SMTP-Kontakt ab (SmtpConfigUnavailableError) — die Mail ist nachweislich
  // nicht übergeben. Dasselbe gilt, wenn keine Verbindung zustande kam.
  const smtpConfigUnavailable = versandVorSmtpAbgebrochen(error);
  const smtpUnreachable = !smtpConfigUnavailable && keineSmtpVerbindung(error);
  return {
    ok: false,
    sentViaTemplate,
    uncertainFailure: versandausgangUnklar(error),
    ...(smtpConfigUnavailable ? { smtpConfigUnavailable: true as const } : {}),
    ...(smtpUnreachable ? { smtpUnreachable: true as const } : {}),
  };
}

function profileClientIdsByEmail(profiles: ContactProfile[]): Map<string, Set<string>> {
  const profileCountByEmail = new Map<string, Set<string>>();
  for (const profile of profiles) {
    const emailKey = profile.email.toLowerCase();
    const clientIds = profileCountByEmail.get(emailKey) ?? new Set<string>();
    clientIds.add(profile.clientId);
    profileCountByEmail.set(emailKey, clientIds);
  }
  return profileCountByEmail;
}

function existingClientVars(opts: ContactDispatchOptions): Record<string, unknown> {
  return opts.vars.client &&
    typeof opts.vars.client === 'object' &&
    !Array.isArray(opts.vars.client)
    ? (opts.vars.client as Record<string, unknown>)
    : {};
}

async function loadContactProfileContext(
  opts: ContactDispatchOptions,
  contacts: ContactRecipient[],
): Promise<{
  clientName: string | undefined;
  profileCountByEmail: Map<string, Set<string>>;
}> {
  const emailKeys = Array.from(new Set(contacts.map((contact) => contact.email.toLowerCase())));
  const { client, profilesWithSameEmail } = await withSystemContext(opts.tenantId, async (tx) => ({
    client: await tx.client.findFirst({
      where: { id: opts.clientId, tenantId: opts.tenantId },
      select: { name: true },
    }),
    profilesWithSameEmail: await tx.clientContact.findMany({
      where: {
        tenantId: opts.tenantId,
        email: { in: emailKeys },
        active: true,
        client: { allowActive: true, anonymizedAt: null },
      },
      select: { email: true, clientId: true },
    }),
  }));
  return {
    clientName: client?.name,
    profileCountByEmail: profileClientIdsByEmail(profilesWithSameEmail),
  };
}

interface ContactSendTotals {
  okCount: number;
  uncertainFailure: boolean;
  smtpConfigUnavailable: boolean;
  smtpUnreachable: boolean;
}

/**
 * Versand an einen Kontakt. Scheitert schon das Vorbereiten, zählt nur dieser
 * Kontakt als nicht versendet; bereits angenommene Mails bleiben gezählt.
 */
async function sendContactMail(opts: DispatchOptions): Promise<TemplateMailResult> {
  try {
    return await sendTemplateMail(opts);
  } catch (error) {
    if (!versandVorSmtpAbgebrochen(error)) throw error;
    mailLog().error(
      { slug: opts.slug, ...mailFehlerFelder(error) },
      'mail: template send aborted before SMTP',
    );
    return { ok: false, sentViaTemplate: false, uncertainFailure: false };
  }
}

async function sendContactTemplateMails(
  opts: ContactDispatchOptions,
  contacts: ContactRecipient[],
  context: Awaited<ReturnType<typeof loadContactProfileContext>>,
): Promise<ContactSendTotals> {
  const clientVars = existingClientVars(opts);
  const totals: ContactSendTotals = {
    okCount: 0,
    uncertainFailure: false,
    smtpConfigUnavailable: false,
    smtpUnreachable: false,
  };

  for (const contact of contacts) {
    const hasMultipleProfiles =
      (context.profileCountByEmail.get(contact.email.toLowerCase())?.size ?? 0) > 1;
    const result = await sendContactMail({
      ...opts,
      // Der vorgangsbezogene Side-Effect wird nach der Schleife einmalig
      // ausgelöst; sendTemplateMail darf ihn nicht je Kontakt emittieren.
      n8nEvent: undefined,
      n8nPayload: undefined,
      n8nDedupeKey: undefined,
      to: contact.email,
      subjectSuffix: opts.subjectSuffix ?? (hasMultipleProfiles ? context.clientName : ''),
      vars: {
        ...opts.vars,
        client: { ...clientVars, name: context.clientName ?? '' },
        contact: { fullName: contact.fullName, email: contact.email },
      },
    });
    if (result.ok) totals.okCount++;
    if (result.uncertainFailure) totals.uncertainFailure = true;
    if (result.smtpConfigUnavailable) totals.smtpConfigUnavailable = true;
    if (result.smtpUnreachable) totals.smtpUnreachable = true;
  }

  return totals;
}

/** Empfänger, Dispatch-Modus und Profilkontext; ohne jeden externen Kontakt. */
async function prepareContactMails(opts: ContactDispatchOptions) {
  const contacts = await withSystemContext(opts.tenantId, (tx) =>
    tx.clientContact.findMany({
      where: {
        tenantId: opts.tenantId,
        clientId: opts.clientId,
        active: true,
        notificationsEnabled: true,
        lastLoginAt: { not: null },
        client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
      },
      select: { fullName: true, email: true },
    }),
  );

  // Das n8n-Ereignis beschreibt den fachlichen Vorgang, nicht einen einzelnen
  // Empfänger. Es wird deshalb je Aufruf genau einmal emittiert, auch wenn kein
  // aktiver Mailkontakt existiert. `attempted = 0` bleibt davon getrennt die
  // wahrheitsgemaesse Aussage ueber den SMTP-Pfad.
  const aggregateDispatch = opts.n8nEvent
    ? await readMailDispatch({
        tenantId: opts.tenantId,
        actorId: null,
        actorType: 'SYSTEM',
      })
    : null;
  // K-10: vor dem ersten Kontaktversand prüfen (siehe prepareTemplateMail).
  if (aggregateDispatch?.mode === 'BOTH' && opts.n8nEvent) {
    assertN8nEmitterRegistered(opts.n8nEvent);
  }
  const context = contacts.length > 0 ? await loadContactProfileContext(opts, contacts) : null;
  return { contacts, aggregateDispatch, context };
}

async function emitAggregateContactEvent(
  opts: ContactDispatchOptions,
  aggregateDispatch: Awaited<ReturnType<typeof readMailDispatch>> | null,
): Promise<boolean> {
  if (aggregateDispatch?.mode !== 'BOTH' || !opts.n8nEvent) return false;
  await emitViaConfiguredN8n(opts.n8nEvent, opts.n8nPayload ?? opts.vars, n8nEmitOptions(opts));
  return true;
}

/**
 * Versendet eine Template-Mail an alle aktiven Kontakte eines Mandanten mit
 * eingeschaltetem `notificationsEnabled`. Pro Kontakt werden die Vars
 * mit `contact.fullName` + `contact.email` ergänzt.
 *
 * Skippt den SMTP-Pfad, wenn der Mandant keinen aktiven, bereits per
 * erfolgreichem Portal-Login bestätigten Kontakt mit Mail-Opt-in hat. Ein
 * konfiguriertes vorgangsbezogenes n8n-Ereignis wird davon getrennt weiterhin
 * einmal ausgelöst. Der Einladungsversand bleibt ein eigener Pfad; fachliche
 * Mails gehen nicht an eine lediglich eingetragene, unbestätigte Adresse.
 *
 * Ausnahmen wie bei sendTemplateMail: mit dem Merkmal `beforeSmtpContact` wurde
 * an keinen Kontakt etwas versendet; ohne Merkmal ist der Ausgang unklar.
 */
export async function notifyClientContacts(
  opts: ContactDispatchOptions,
): Promise<ContactNotificationResult> {
  const { contacts, aggregateDispatch, context } = await vorSmtpKontakt(() =>
    prepareContactMails(opts),
  );
  if (!context) {
    const externalSideEffectOccurred = await emitAggregateContactEvent(opts, aggregateDispatch);
    return {
      ok: true,
      recipients: 0,
      attempted: 0,
      externalSideEffectOccurred,
      uncertainFailure: false,
    };
  }

  const { okCount, uncertainFailure, smtpConfigUnavailable, smtpUnreachable } =
    await sendContactTemplateMails(opts, contacts, context);
  const externalSideEffectOccurred = await emitAggregateContactEvent(opts, aggregateDispatch);

  // `recipients` bleibt aus Kompatibilitaetsgruenden die Zahl der vom
  // Provider angenommenen Einzelversuche. `attempted` macht erstmals
  // unterscheidbar, ob gar kein Empfaenger vorhanden war, alle Versuche
  // scheiterten oder nur ein Teil angenommen wurde.
  return {
    ok: okCount > 0,
    recipients: okCount,
    attempted: contacts.length,
    externalSideEffectOccurred,
    uncertainFailure,
    ...(smtpConfigUnavailable ? { smtpConfigUnavailable: true as const } : {}),
    ...(smtpUnreachable ? { smtpUnreachable: true as const } : {}),
  };
}
