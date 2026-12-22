'use server';

// E-Mail-Versand: SMTP-Konfiguration (+ Test-Mail) und Dispatch-Modus
// (App / App+n8n). Aus der früheren settings/actions.ts-God-Datei herausgelöst.

import { z } from 'zod';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import {
  readKeptSmtpPasswordTx,
  readSmtpFormConfigTx,
  writeSmtpConfigTx,
  deleteSmtpConfigTx,
  type SmtpConfig,
} from '@/server/settings/smtp';
import { sendTestMail } from '@/server/mail/send';
import { writeMailDispatchTx, type MailDispatchConfig } from '@/server/settings/mail-dispatch';
import { lockTenantSettingFormTx } from '@/server/settings/form-lock';
import { ActionError } from '@/server/actions/action-error';
import { staffAction, type ActionResult } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { formDefault, formFlag, parseFormData } from '@/server/actions/form-data';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { log } from '@/server/logger';

/** Bekannte Nodemailer-Fehlercodes des SMTP-Tests. */
const SMTP_TEST_MESSAGES: Readonly<Record<string, string>> = {
  EAUTH: 'Anmeldung am SMTP-Server abgelehnt — Benutzer und Passwort prüfen.',
  ECONNECTION: 'SMTP-Server nicht erreichbar — Host und Port prüfen.',
  ESOCKET: 'Keine Verbindung zum SMTP-Server — Host, Port und Verschlüsselung prüfen.',
  ETIMEDOUT: 'SMTP-Server hat nicht rechtzeitig geantwortet.',
  EDNS: 'SMTP-Host ist nicht auflösbar.',
  ETLS: 'TLS-Verbindung zum SMTP-Server fehlgeschlagen — Verschlüsselung prüfen.',
  EENVELOPE: 'Absender oder Empfänger wurde vom SMTP-Server abgelehnt.',
};

/**
 * F-03: SMTP-Testfehler über Fehlercode und SMTP-Antwortcode statt Rohtext
 * (der Server-Text kann interne Hosts enthalten); Details im Server-Log.
 */
function smtpTestErrorMessage(error: unknown): string {
  const fields = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const code = typeof fields.code === 'string' ? fields.code : null;
  const responseCode = typeof fields.responseCode === 'number' ? fields.responseCode : null;
  log.warn(
    {
      component: 'smtp-test',
      code,
      responseCode,
      err: error instanceof Error ? error.message : String(error),
    },
    'SMTP-Test fehlgeschlagen',
  );
  const smtpStatus = responseCode ? ` (SMTP ${responseCode})` : '';
  const known = code ? SMTP_TEST_MESSAGES[code] : undefined;
  if (known) return `${known}${smtpStatus}`;
  return `unbekannter Fehler${smtpStatus || (code ? ` (${code})` : '')}. Details stehen im Server-Log.`;
}

const SmtpSchema = z.object({
  host: z.string().min(1).max(255),
  port: z.coerce.number().int().min(1).max(65535),
  secure: formFlag(),
  user: formDefault('', z.string().max(255).optional().or(z.literal(''))),
  password: formDefault('', z.string().max(500).optional().or(z.literal(''))),
  from: z.string().min(1).max(255),
  replyTo: formDefault('', z.string().max(255).optional().or(z.literal(''))),
  /** Wenn `true`: bestehendes Passwort aus DB beibehalten (Form schickt leer). */
  keepPassword: formFlag('on', z.boolean().default(false)),
  expectedRevision: z.string().optional().nullable(),
});

const TestMailSchema = SmtpSchema.extend({
  testTo: z.string().email().max(255),
});

/** Eingaben ohne Passwort; für „beibehalten“ siehe keptPassword. */
function smtpConfigFrom(data: z.infer<typeof SmtpSchema>): SmtpConfig {
  return {
    host: data.host.trim(),
    port: data.port,
    secure: data.secure,
    user: (data.user ?? '').trim(),
    password: data.keepPassword ? '' : (data.password ?? ''),
    from: data.from.trim(),
    replyTo: (data.replyTo ?? '').trim(),
  };
}

/** Gespeichertes Passwort; es gehört nur zum gespeicherten Server und Benutzernamen. */
async function keptPassword(tx: TxClient, tenantId: string, cfg: SmtpConfig) {
  const kept = await readKeptSmtpPasswordTx(tx, tenantId, cfg);
  if (kept.state === 'OTHER_ACCOUNT') {
    throw new ActionError(
      'Server oder Benutzername weichen vom gespeicherten Zugang ab. Bitte das Passwort neu eingeben; das gespeicherte wird nicht an einen anderen Zugang gesendet.',
    );
  }
  return kept;
}

export async function saveSmtpAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { revision?: string }> {
  return staffAction({
    guard: { requireAdmin: true },
    run: async (g) => {
      const { ctx } = g;
      const parsed = parseFormData(SmtpSchema, formData, {
        absentAsNull: true,
        errorMessage: (issues) => issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
      if (!parsed.ok) return parsed;

      const cfg = smtpConfigFrom(parsed.data);
      const revision = await withTenantContext(ctx, async (tx) => {
        await lockTenantSettingFormTx(tx, ctx.tenantId, 'smtp');
        assertFormRevision(
          parsed.data.expectedRevision,
          { smtp: await readSmtpFormConfigTx(tx, ctx.tenantId) },
          'Die Angaben zum E-Mail-Versand',
        );
        const kept = parsed.data.keepPassword ? await keptPassword(tx, ctx.tenantId, cfg) : null;
        await writeSmtpConfigTx(tx, ctx, cfg, kept?.passwordEncrypted);
        await audit(tx, g, {
          action: 'tenant.settings.smtp.update',
          resourceType: 'tenant_setting',
          resourceId: 'mail.smtp',
          after: {
            host: cfg.host,
            port: cfg.port,
            secure: cfg.secure,
            user: cfg.user || null,
            from: cfg.from,
            replyTo: cfg.replyTo || null,
            password: (kept ? kept.state !== 'NONE' : cfg.password) ? '***' : null,
          },
        });
        return formRevision({ smtp: await readSmtpFormConfigTx(tx, ctx.tenantId) });
      });
      return { revision };
    },
    revalidate: ['/staff/admin/settings/mail', '/staff/admin'],
  });
}

export async function resetSmtpAction(): Promise<ActionResult> {
  return staffAction({
    guard: { requireAdmin: true },
    run: async (g) => {
      const { ctx } = g;
      await withTenantContext(ctx, async (tx) => {
        await deleteSmtpConfigTx(tx, ctx);
        await audit(tx, g, {
          action: 'tenant.settings.smtp.reset',
          resourceType: 'tenant_setting',
          resourceId: 'mail.smtp',
          after: null,
        });
      });
    },
    revalidate: ['/staff/admin/settings/mail', '/staff/admin'],
  });
}

export async function sendTestMailAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    guard: { requireAdmin: true },
    run: async ({ ctx }) => {
      const parsed = parseFormData(TestMailSchema, formData, {
        absentAsNull: true,
        errorMessage: (issues) => issues.map((i) => i.message).join('; '),
      });
      if (!parsed.ok) return parsed;

      const cfg = smtpConfigFrom(parsed.data);
      if (parsed.data.keepPassword) {
        const kept = await withTenantContext(ctx, (tx) => keptPassword(tx, ctx.tenantId, cfg));
        if (kept.state === 'UNREADABLE') {
          return {
            ok: false,
            error:
              'Das gespeicherte SMTP-Passwort ist nicht lesbar. Bitte neu eingeben oder den früheren Schlüssel wiederherstellen.',
          };
        }
        cfg.password = kept.password;
      }

      try {
        await sendTestMail(cfg, parsed.data.testTo);
      } catch (e) {
        return { ok: false, error: `Versand fehlgeschlagen: ${smtpTestErrorMessage(e)}` };
      }
    },
  });
}

// ----------------------------------------------------------------------------
// Mail-Dispatch (App / App + n8n parallel)
// ----------------------------------------------------------------------------

const MailDispatchSchema = z.object({
  mode: z.enum(['APP', 'BOTH']),
});

export async function saveMailDispatchAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    guard: { requireAdmin: true },
    run: async (g) => {
      const { ctx } = g;
      const parsed = parseFormData(MailDispatchSchema, formData, {
        absentAsNull: true,
        errorMessage: 'Validierungsfehler.',
      });
      if (!parsed.ok) return parsed;

      const cfg: MailDispatchConfig = parsed.data;
      await withTenantContext(ctx, async (tx) => {
        await writeMailDispatchTx(tx, ctx, cfg);
        await audit(tx, g, {
          action: 'tenant.settings.mail_dispatch.update',
          resourceType: 'tenant_setting',
          resourceId: 'mail.dispatch',
          after: cfg,
        });
      });
    },
    revalidate: '/staff/admin/settings/n8n',
  });
}
