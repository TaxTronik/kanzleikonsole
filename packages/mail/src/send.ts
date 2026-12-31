// =============================================================================
// SMTP-Mail-Helper
//
// Verwendet (falls vorhanden) die tenant-spezifische SMTP-Konfiguration aus
// `tenant_setting.mail.smtp` (verschlüsseltes Passwort, in der UI gepflegt).
// Andernfalls Fallback auf die ENV-Werte (SMTP_HOST/PORT/USER/PASSWORD/FROM).
// F-05: Der Fallback gilt nur, wenn keine (vollständige) Tenant-Konfiguration
// existiert. Ist sie wegen eines DB-Fehlers nicht lesbar, schlägt der Versand
// fehl (SmtpConfigUnavailableError, wiederholbar) — sonst ginge die Mail still
// über einen anderen Server und Absender als vom Mandanten konfiguriert.
// A7: Dasselbe gilt für einen ungültigen Eintrag und ein nicht entschlüsselbares
// Passwort (readSmtpConfigForSend). Alle drei Fälle entstehen vor jedem
// SMTP-Kontakt; sendTemplateMail wertet sie als eindeutigen Fehlschlag.
//
// Im Dev: MailHog (siehe docker-compose) — UI auf http://localhost:8025
//
// Hinweis: n8n übernimmt komplexe Workflows (Reminder-Eskalation, Mahnungen).
// Diese Helper sind für transaktionale Mails, die direkt aus dem App-Code
// versendet werden müssen (z. B. Magic-Link beim Login-Request).
// =============================================================================

import nodemailer, { type Transporter } from 'nodemailer';
import { createHash } from 'node:crypto';
import { env } from '@taxtronik/config';
import { readSmtpConfigForSend, type SmtpConfig } from './smtp-settings';
import { mailLog } from './logger';

/**
 * Die Tenant-SMTP-Konfiguration war nicht lesbar (DB-Fehler) oder für den
 * Versand ungültig (A7: falscher Eintrag, nicht entschlüsselbares Passwort).
 * Vor jedem SMTP-Kontakt geworfen: die Mail wurde nachweislich nicht versendet
 * und kann erneut versucht werden.
 */
export class SmtpConfigUnavailableError extends Error {
  readonly retryable = true;
  /** Kein SMTP-Server wurde kontaktiert; ein Neuversand kann nicht doppelt zustellen. */
  readonly beforeSmtpContact = true;
  readonly tenantId: string;
  constructor(tenantId: string, cause: unknown) {
    super('SMTP-Konfiguration des Mandanten nicht lesbar — Versand abgebrochen.', { cause });
    this.name = 'SmtpConfigUnavailableError';
    this.tenantId = tenantId;
  }
}

let envTransporter: Transporter | null = null;

// LRU-Cache für Tenant-Transporter (N6).
// Map preserviert Insertion-Order; bei put() existing entry → delete+set (move
// to MRU). Bei Überschreitung: ersten Eintrag entfernen (LRU). 32 ist großzügig
// für realistische On-Prem-Setups (eine Kanzlei = 1 Tenant) und limitiert
// zugleich den Worst-Case (Multi-Tenant-Demos, Settings-Hot-Reloads).
const TENANT_TRANSPORTER_LRU_MAX = 32;
const tenantTransporters = new Map<string, { signature: string; t: Transporter }>();

function lruClose(t: Transporter): void {
  try {
    t.close();
  } catch {
    // nodemailer.close ist best-effort; Ressource-Leaks im Crash-Pfad sind
    // akzeptabel
  }
}

function lruEvictIfNeeded(): void {
  if (tenantTransporters.size <= TENANT_TRANSPORTER_LRU_MAX) return;
  // Map.keys() in Insertion-Order → erste Key ist LRU
  const oldest = tenantTransporters.keys().next().value;
  if (!oldest) return;
  const evicted = tenantTransporters.get(oldest);
  tenantTransporters.delete(oldest);
  if (evicted) lruClose(evicted.t);
}

function envSmtp(): SmtpConfig {
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    user: env.SMTP_USER ?? '',
    password: env.SMTP_PASSWORD ?? '',
    from: env.SMTP_FROM,
    replyTo: '',
  };
}

export interface PlaintextMailhogRuntime {
  nodeEnv: string | undefined;
  ci: string | undefined;
  allowInProductionE2e: string | undefined;
}

function currentPlaintextMailhogRuntime(): PlaintextMailhogRuntime {
  return {
    nodeEnv: env.NODE_ENV,
    ci: process.env['CI'],
    allowInProductionE2e: process.env['E2E_ALLOW_PLAINTEXT_SMTP_IN_PRODUCTION'],
  };
}

/**
 * MailHog (Dev-Compose, CI) spricht kein STARTTLS; nur für ihn entfällt
 * requireTLS. Außerhalb von Produktion gilt das für localhost, 127.0.0.1 und
 * den Compose-Dienst `mailhog` auf Port 1025. Im Produktionsbuild nur für den
 * CI-E2E-Lauf gegen den Standalone-Server (ci.yml, e2e-paranoid): zusätzlich
 * CI=true und E2E_ALLOW_PLAINTEXT_SMTP_IN_PRODUCTION=true, und nur über
 * Loopback, damit eine echte Installation nie unverschlüsselt über das Netz
 * einliefert.
 */
export function isPlaintextMailhog(
  cfg: Pick<SmtpConfig, 'host' | 'port'>,
  runtime: PlaintextMailhogRuntime = currentPlaintextMailhogRuntime(),
): boolean {
  if (cfg.port !== 1025) return false;
  const host = cfg.host.toLowerCase();
  if (runtime.nodeEnv !== 'production') {
    return ['localhost', '127.0.0.1', 'mailhog'].includes(host);
  }
  return (
    runtime.ci === 'true' &&
    runtime.allowInProductionE2e === 'true' &&
    ['localhost', '127.0.0.1'].includes(host)
  );
}

function transporterFor(cfg: SmtpConfig): Transporter {
  const isImplicitTls = cfg.secure || cfg.port === 465;
  const isDevMailhog = isPlaintextMailhog(cfg);
  // U-2: STARTTLS erzwingen für Port 587 (Submission). Vorher fiel Nodemailer
  // im opportunistischen Modus auf Klartext zurück, wenn der SMTP-Server kein
  // STARTTLS ankündigt (oder ein MitM die Ankündigung stripped). Folge: AUTH-
  // Header inkl. Passwort plain.
  //   - Port 25: Mail-Relay zwischen Servern. requireTLS würde legitime MX-
  //     Relays brechen — bewusst nicht erzwingen.
  //   - Dev-MailHog auf localhost:1025 spricht absichtlich kein STARTTLS.
  //   - Port 465: Implicit TLS — STARTTLS-Flag irrelevant.
  //   - Port 587 / alles andere: requireTLS=true.
  // tls.minVersion: TLS 1.0/1.1 verbieten — SHA-1/RC4-Ciphers raus.
  const requireTLS = !isImplicitTls && cfg.port !== 25 && !isDevMailhog;
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: isImplicitTls,
    requireTLS,
    auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
    // Nodemailer wartet ohne diese Werte bis zu 10 Minuten auf einen stillen
    // Socket. In einer Server Action heisst das: der Nutzer sieht einen
    // hängenden Request statt einer Fehlermeldung.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: {
      // rejectUnauthorized ist Default true; explizit für die Code-Review.
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    },
  });
}

/** Wie transporterFor verschlüsselt, für die Test-Mail. */
function verschluesselung(cfg: SmtpConfig): string {
  if (cfg.secure || cfg.port === 465) return 'SSL/TLS';
  return cfg.port === 25 ? 'STARTTLS, wenn der Server es anbietet' : 'STARTTLS';
}

function transporterSignature(cfg: SmtpConfig): string {
  // A rotation must invalidate the transporter even when password length is unchanged.
  // Hash a structured tuple: keep credentials out of cache keys and avoid delimiter collisions.
  return createHash('sha256')
    .update(JSON.stringify([cfg.host, cfg.port, cfg.secure, cfg.user, cfg.password, cfg.from]))
    .digest('hex');
}

function getEnvTransporter(): Transporter {
  if (envTransporter) return envTransporter;
  envTransporter = transporterFor(envSmtp());
  return envTransporter;
}

function getTenantTransporter(tenantId: string, cfg: SmtpConfig): Transporter {
  const sig = transporterSignature(cfg);
  const cached = tenantTransporters.get(tenantId);
  if (cached) {
    if (cached.signature === sig) {
      // LRU-Touch: aus Map löschen + neu einfügen → ans Ende (MRU)
      tenantTransporters.delete(tenantId);
      tenantTransporters.set(tenantId, cached);
      return cached.t;
    }
    // Config geändert (Settings-Update) — alten Transporter schließen, sonst
    // bleiben SMTP-Connections offen bis GC.
    lruClose(cached.t);
    tenantTransporters.delete(tenantId);
  }
  const t = transporterFor(cfg);
  tenantTransporters.set(tenantId, { signature: sig, t });
  lruEvictIfNeeded();
  return t;
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface MailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** Datei-Anhänge (z. B. PDF-Rechnung im EXTERNAL-Modus) */
  attachments?: MailAttachment[];
  /**
   * Wenn gesetzt: tenant-spezifische Konfiguration aus `tenant_setting` lesen.
   * Sonst: ENV-Fallback. Empfohlen für Mandanten-spezifische Mails (Magic-
   * Link, PoA-Einladung, Anforderungs-Reminder).
   */
  tenantId?: string;
}

/**
 * Defense in Depth gegen SMTP-Header-Injection (N4): bricht alle CR/LF aus
 * Subject und User-kontrollierten Header-Werten (to, replyTo) heraus. Nodemailer
 * escaped grundsätzlich selbst, aber wir wollen nicht ausschließlich darauf
 * vertrauen — Templates können Variablen mit Zeilenumbruch enthalten.
 */
function stripHeaderInjection(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').trim();
}

export async function sendMail(opts: MailOptions): Promise<void> {
  let dbCfg: SmtpConfig | null = null;
  if (opts.tenantId) {
    try {
      dbCfg = await readSmtpConfigForSend({
        tenantId: opts.tenantId,
        actorId: null,
        actorType: 'SYSTEM',
      });
    } catch (err) {
      mailLog().error(
        {
          component: 'mail',
          tenantId: opts.tenantId,
          errName: err instanceof Error ? err.name : typeof err,
          err: err instanceof Error ? err.message : String(err),
        },
        'mail: Tenant-SMTP-Konfiguration nicht lesbar — kein Fallback auf ENV-SMTP',
      );
      throw new SmtpConfigUnavailableError(opts.tenantId, err);
    }
  }
  const useDb = Boolean(dbCfg && dbCfg.host && dbCfg.from);
  const finalCfg: SmtpConfig = useDb && dbCfg ? dbCfg : envSmtp();
  const t =
    useDb && opts.tenantId ? getTenantTransporter(opts.tenantId, finalCfg) : getEnvTransporter();

  const safeReplyTo = opts.replyTo
    ? stripHeaderInjection(opts.replyTo)
    : finalCfg.replyTo
      ? stripHeaderInjection(finalCfg.replyTo)
      : undefined;

  await t.sendMail({
    // N5: from durch stripHeaderInjection — Tenant-Admin-konfigurierbar via
    // tenant_setting.mail.smtp.from. Ohne Filter könnten CRLF zusätzliche
    // Header (Bcc, MIME) injizieren. Defense-in-Depth, gleiche Behandlung
    // wie alle anderen User-supplied-Adressen.
    from: stripHeaderInjection(finalCfg.from),
    to: stripHeaderInjection(opts.to),
    subject: stripHeaderInjection(opts.subject),
    text: opts.text,
    html: opts.html,
    replyTo: safeReplyTo,
    attachments: opts.attachments?.map((a) => ({
      filename: stripHeaderInjection(a.filename),
      content: a.content,
      contentType: a.contentType,
    })),
  });
}

/**
 * Versendet eine Test-Mail mit der übergebenen Konfiguration, OHNE sie zu
 * speichern. Wird vom Settings-„Test-Mail senden"-Button benutzt, damit der
 * Admin sieht, ob die Eingaben stimmen, bevor er speichert.
 */
export async function sendTestMail(cfg: SmtpConfig, to: string): Promise<void> {
  // Ad-hoc-Transporter (nicht aus dem Tenant-LRU): nach dem Test schließen,
  // sonst bleiben die gepoolten SMTP-Connections bis zum GC offen — pro
  // „Test-Mail senden"-Klick eine weitere.
  const t = transporterFor(cfg);
  try {
    await t.sendMail({
      // N5: gleicher Filter wie in sendMail.
      from: stripHeaderInjection(cfg.from),
      to: stripHeaderInjection(to),
      subject: 'taxtronik — SMTP-Test',
      text:
        `Diese Test-Mail bestätigt, dass die SMTP-Einstellungen funktionieren.\n\n` +
        `Host: ${cfg.host}:${cfg.port}\n` +
        `Verschlüsselung: ${verschluesselung(cfg)}\n` +
        `Absender: ${cfg.from}\n\n` +
        `Wenn diese Mail in einer echten Inbox angekommen ist, können Sie die ` +
        `Einstellungen speichern.\n`,
    });
  } finally {
    t.close();
  }
}
