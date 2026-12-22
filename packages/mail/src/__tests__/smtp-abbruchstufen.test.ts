// Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001
//
// Grenze zwischen „nicht versendet“ und „unklar“: Die SMTP-Attrappe stört den
// Dialog an jeder Stelle, mit TLS ab der ersten Zeile und mit STARTTLS. Echt
// sind sendTemplateMail und nodemailer; ersetzt sind Datenbank und Fristen.
// „Nicht versendet“ (wiederholbar) verlangt einen Beweis: eine ausdrückliche
// Ablehnung, keine gesicherte Verbindung oder ein abgelehntes Zertifikat.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Nodemailer from 'nodemailer';

const m = vi.hoisted(() => ({
  smtp: new Map<string, object>(),
  kurzeFristen: new Map<number, object>(),
}));

vi.mock('nodemailer', async (importOriginal) => {
  const { default: actual } = await importOriginal<{ default: typeof Nodemailer }>();
  const createTransport = (opts: { port: number }) =>
    actual.createTransport({ ...opts, ...m.kurzeFristen.get(opts.port) });
  return { default: { ...actual, createTransport } };
});
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async ({ tenantId }: { tenantId: string }, fn: (tx: unknown) => unknown) =>
    fn({ tenantSetting: { findUnique: async () => ({ value: m.smtp.get(tenantId) }) } }),
  withSystemContext: async (_tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      tenant: { findUnique: async () => ({ name: 'Muster Steuerberatung' }) },
      tenantSetting: { findUnique: async () => null },
      emailTemplate: { findFirst: async () => null },
    }),
}));
vi.mock('../dispatch-settings', () => ({ readMailDispatch: async () => ({ mode: 'APP' }) }));
vi.mock('../logger', () => ({ mailLog: () => ({ error: vi.fn(), warn: vi.fn() }) }));

import { randomUUID } from 'node:crypto';
import { encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { sendTemplateMail } from '../dispatch';
import { einmalZertifikat, vertraueZertifikat, type Zertifikat } from './einmal-zertifikat';
import {
  starteSmtpAttrappe,
  type SmtpAttrappe,
  type SmtpStufe,
  type SmtpVerhalten,
} from './smtp-attrappe';

const NICHT_VERSENDET = 'nicht versendet';
const NICHT_ERREICHT = 'nicht versendet (keine Verbindung)';
const UNKLAR = 'unklar';
const VERSENDET = 'versendet';

const VERHALTEN: Record<string, SmtpVerhalten> = {
  schließt: 'SCHLIESSEN',
  trennt: 'TRENNEN',
  verstummt: 'VERSTUMMEN',
  'antwortet 451': { antwort: '451 später' },
  'antwortet 550': { antwort: '550 abgelehnt' },
  'antwortet unverständlich': { antwort: 'was?' },
};
const GEMEINSAM: SmtpStufe[] = ['AUTH', 'MAIL', 'RCPT', 'DATA', 'INHALT', 'INHALTSENDE'];
const DIALOG = {
  465: ['BEGRUESSUNG', 'EHLO', ...GEMEINSAM] satisfies SmtpStufe[],
  587: ['BEGRUESSUNG', 'EHLO', 'STARTTLS', ...GEMEINSAM] satisfies SmtpStufe[],
};

describe('Abbruch an jeder Stelle des SMTP-Dialogs (MAIL-OUTBOX-001)', () => {
  const attrappen: SmtpAttrappe[] = [];
  let bekannt: Zertifikat;

  beforeAll(() => {
    bekannt = einmalZertifikat();
    vertraueZertifikat(bekannt);
  });
  afterAll(async () => {
    await Promise.all(attrappen.map((attrappe) => attrappe.schliessen()));
  });

  /** Versendet eine Mail an eine eigene Attrappe und liefert die Einordnung. */
  async function versende(
    port: 465 | 587,
    stoerung: { stufe: SmtpStufe; verhalten: SmtpVerhalten } | null,
    zertifikat = bekannt,
  ): Promise<{ einordnung: string; attrappe: SmtpAttrappe }> {
    const attrappe = await starteSmtpAttrappe({
      zertifikat,
      implizitesTls: port === 465,
      ...stoerung,
    });
    attrappen.push(attrappe);
    // Auf Klartext mitten in der TLS-Aushandlung wartet OpenSSL ebenfalls bis zur Frist.
    if (stoerung?.verhalten === 'VERSTUMMEN' || stoerung?.stufe === 'STARTTLS_TLS') {
      const imAufbau = stoerung.stufe === 'TLS';
      m.kurzeFristen.set(
        attrappe.port,
        imAufbau ? { connectionTimeout: 500 } : { greetingTimeout: 500, socketTimeout: 500 },
      );
    }
    const tenantId = randomUUID();
    m.smtp.set(tenantId, {
      host: '127.0.0.1',
      port: attrappe.port,
      secure: port === 465,
      user: 'anna',
      passwordEncrypted: encryptSecret(
        'attrappe',
        secretSlotContext(SECRET_SLOTS.smtpPassword, { tenantId }),
      ),
      from: 'kanzlei@example.test',
    });
    const ergebnis = await sendTemplateMail({
      tenantId,
      slug: 'handover-ready',
      to: 'max@example.test',
      subjectSuffix: '',
      vars: {},
      fallback: { subject: 'Abholbereit', bodyMd: 'Belege' },
    });
    const gescheitert = ergebnis.uncertainFailure
      ? UNKLAR
      : ergebnis.smtpUnreachable
        ? NICHT_ERREICHT
        : NICHT_VERSENDET;
    return { einordnung: ergebnis.ok ? VERSENDET : gescheitert, attrappe };
  }

  /** Einordnung jeder Störung an einer Stelle; jede muss dort auch eingetreten sein. */
  async function anStelle(port: 465 | 587, stufe: SmtpStufe): Promise<Record<string, string>> {
    const zeilen = Object.entries(VERHALTEN).map(async ([name, verhalten]) => {
      const { einordnung, attrappe } = await versende(port, { stufe, verhalten });
      expect(attrappe.stoerungErreicht, `${stufe}: ${name}`).toBe(true);
      return [name, einordnung] as const;
    });
    return Object.fromEntries(await Promise.all(zeilen));
  }

  describe.each([465, 587] as const)('Port %i', (port) => {
    it('stellt ohne Störung genau einmal zu', async () => {
      const { einordnung, attrappe } = await versende(port, null);
      expect(einordnung).toBe(VERSENDET);
      expect(attrappe.uebertragen).toBe(1);
    });

    it.concurrent.each(DIALOG[port])(
      '%s: nur eine ausdrückliche Ablehnung ist eindeutig',
      async (stufe) => {
        expect(await anStelle(port, stufe)).toEqual({
          schließt: UNKLAR,
          trennt: UNKLAR,
          verstummt: UNKLAR,
          'antwortet 451': NICHT_VERSENDET,
          'antwortet 550': NICHT_VERSENDET,
          // Auf ein unverständliches EHLO folgt HELO; das lehnt die Attrappe ausdrücklich ab.
          'antwortet unverständlich': port === 465 && stufe === 'EHLO' ? NICHT_VERSENDET : UNKLAR,
        });
      },
    );

    it('ein nicht vertrauenswürdiges Zertifikat verhindert jede Übergabe', async () => {
      const { einordnung, attrappe } = await versende(port, null, einmalZertifikat());
      expect(einordnung).toBe(NICHT_ERREICHT);
      expect(attrappe.uebertragen).toBe(0);
    });
  });

  it('TLS-Aushandlung auf Port 465: nur die abgelaufene Verbindungsfrist ist eindeutig', async () => {
    expect(await anStelle(465, 'TLS')).toEqual({
      schließt: UNKLAR,
      trennt: UNKLAR,
      verstummt: NICHT_ERREICHT,
      'antwortet 451': UNKLAR,
      'antwortet 550': UNKLAR,
      'antwortet unverständlich': UNKLAR,
    });
  });

  it('TLS-Aushandlung nach STARTTLS: der Dialog hat begonnen', async () => {
    expect(new Set(Object.values(await anStelle(587, 'STARTTLS_TLS')))).toEqual(new Set([UNKLAR]));
  });
});
