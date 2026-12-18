// Fachkatalog: TENANT-DISPLAY-NAME-001, MAIL-OUTBOX-001
// E21: Jede Vorlagen-Mail kennt {{tenant.name}} als angezeigten Namen der
// Instanz (zentral aus @taxtronik/db/instanz-name), escapt ihn im Markdown-Teil
// und reicht ihn nicht an das n8n-Ereignis weiter.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  sendMail: vi.fn(),
  emitN8nEvent: vi.fn(),
  readMailDispatch: vi.fn(),
  emailTemplateFindFirst: vi.fn(),
  tenantFindUnique: vi.fn(),
  contexts: [] as string[],
}));

vi.mock('../send', () => ({ sendMail: m.sendMail }));
vi.mock('../n8n-emitter', () => ({
  emitViaConfiguredN8n: m.emitN8nEvent,
  assertN8nEmitterRegistered: vi.fn(),
}));
vi.mock('../dispatch-settings', () => ({ readMailDispatch: m.readMailDispatch }));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (tenantId: string, fn: (tx: unknown) => unknown) => {
    m.contexts.push(tenantId);
    return fn({
      tenant: { findUnique: m.tenantFindUnique },
      tenantSetting: { findUnique: async () => null },
      emailTemplate: { findFirst: m.emailTemplateFindFirst },
      clientContact: { findMany: async () => [] },
      client: { findFirst: async () => null },
    });
  },
}));
vi.mock('../logger', () => ({ mailLog: () => ({ error: vi.fn(), warn: vi.fn() }) }));

import { mitInstanzName, sendTemplateMail } from '../dispatch';
import { REQUEST_OPENED_FALLBACK } from '../request-opened';
import { TCMS_MAIL_VORLAGEN, TCMS_VORLAGEN_PLATZHALTER } from '../tcms-vorlagen';

function gesendet(): { subject: string; text: string; html: string } {
  return m.sendMail.mock.calls.at(-1)![0];
}

beforeEach(() => {
  vi.clearAllMocks();
  m.contexts.length = 0;
  m.readMailDispatch.mockResolvedValue({ mode: 'APP' });
  m.emailTemplateFindFirst.mockResolvedValue(null);
  m.tenantFindUnique.mockResolvedValue({ name: 'Muster Steuerberatung' });
  m.sendMail.mockResolvedValue({});
});

describe('{{tenant.name}} im Mail-Versand (E21)', () => {
  it('setzt den Namen in Betreff und Text einer gespeicherten Vorlage', async () => {
    m.emailTemplateFindFirst.mockResolvedValue({
      subject: 'Antwort von {{tenant.name}}: {{request.title}}',
      bodyMd:
        'Guten Tag,\n\n{{tenant.name}} hat geantwortet.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
    });

    const result = await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'request-staff-replied',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: { request: { title: 'Belege 2026' } },
    });

    expect(result).toMatchObject({ ok: true, sentViaTemplate: true });
    expect(gesendet().subject).toBe('Antwort von Muster Steuerberatung: Belege 2026');
    expect(gesendet().text).toBe(
      'Guten Tag,\n\nMuster Steuerberatung hat geantwortet.\n\nMit freundlichen Grüßen\nMuster Steuerberatung',
    );
    expect(m.tenantFindUnique).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      select: { name: true },
    });
    // Vorlage und Name in einem Systemkontext desselben Tenants.
    expect(m.contexts).toEqual(['tenant-1']);
  });

  it('setzt den Namen auch im Ersatztext ohne gespeicherte Vorlage', async () => {
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'request-opened',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: { request: { title: 'Belege 2026', description: '' }, portalUrl: '' },
      fallback: REQUEST_OPENED_FALLBACK,
    });

    expect(gesendet().subject).toBe('Neue Anforderung von Muster Steuerberatung: Belege 2026');
  });

  it('überschreibt einen vom Aufrufer mitgegebenen tenant.name mit dem zentralen Wert', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: '  Muster\r\nSteuerberatung  ' });
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'magic-link',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: { tenant: { name: 'Roh vom Aufrufer', slug: 'muster' } },
      fallback: { subject: 'Login – {{tenant.name}}', bodyMd: '{{tenant.name}} ({{tenant.slug}})' },
    });

    expect(gesendet().subject).toBe('Login – Muster Steuerberatung');
    expect(gesendet().text).toBe('Muster Steuerberatung (muster)');
  });

  it('fällt ohne Namen auf „Kanzlei“ zurück', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: '' });
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'x',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: {},
      fallback: { subject: 'Nachricht von {{tenant.name}}', bodyMd: 'Gruß\n{{tenant.name}}' },
    });

    expect(gesendet().subject).toBe('Nachricht von Kanzlei');
  });

  it('escapt Markdown und Links im Namen im Text, nicht im Betreff', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: '**Muster** <b>x</b> https://evil.example' });
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'x',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: {},
      fallback: { subject: 'Von {{tenant.name}}', bodyMd: 'Gruß\n{{tenant.name}}' },
    });

    const mail = gesendet();
    expect(mail.subject).toBe('Von **Muster** <b>x</b> https://evil.example');
    expect(mail.html).not.toContain('<strong>');
    expect(mail.html).not.toContain('<b>x</b>');
    expect(mail.html).not.toContain('href="https://evil.example"');
  });

  it('kürzt lange Namen zentral auf 80 Zeichen', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: 'M'.repeat(200) });
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'x',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars: {},
      fallback: { subject: '{{tenant.name}}', bodyMd: 'x' },
    });

    expect(gesendet().subject).toBe(`${'M'.repeat(79)}…`);
  });

  it('reicht den Namen nicht an das n8n-Ereignis weiter (Variablen des Aufrufers)', async () => {
    m.readMailDispatch.mockResolvedValue({ mode: 'BOTH' });
    const vars = { request: { title: 'Belege 2026' } };
    await sendTemplateMail({
      tenantId: 'tenant-1',
      slug: 'request-opened',
      to: 'kontakt@example.test',
      subjectSuffix: '',
      vars,
      n8nEvent: 'request.opened',
      fallback: REQUEST_OPENED_FALLBACK,
    });

    expect(m.emitN8nEvent).toHaveBeenCalledWith('request.opened', vars, { tenantId: 'tenant-1' });
  });
});

describe('mitInstanzName', () => {
  it('ergänzt tenant.name und behält weitere Felder', () => {
    expect(mitInstanzName({ a: 1, tenant: { slug: 's' } }, 'Muster')).toEqual({
      a: 1,
      tenant: { slug: 's', name: 'Muster' },
    });
    expect(mitInstanzName({ tenant: 'kaputt' }, 'Muster')).toEqual({ tenant: { name: 'Muster' } });
  });
});

describe('Ersatztexte an Mandantinnen ohne Gattungswort „Kanzlei“', () => {
  it('Anforderung eröffnet nennt den Namen der Instanz', () => {
    expect(REQUEST_OPENED_FALLBACK.subject).toContain('{{tenant.name}}');
    expect(`${REQUEST_OPENED_FALLBACK.subject}${REQUEST_OPENED_FALLBACK.bodyMd}`).not.toMatch(
      /Kanzlei/i,
    );
  });

  it('Tax-CMS-Mitteilungen grüßen mit dem Namen der Instanz', () => {
    for (const vorlage of Object.values(TCMS_MAIL_VORLAGEN)) {
      expect(vorlage.bodyMd).toMatch(/Mit freundlichen Grüßen\n\{\{tenant\.name\}\}$/);
      expect(`${vorlage.subject}${vorlage.bodyMd}`).not.toMatch(/Kanzlei/i);
      expect(TCMS_VORLAGEN_PLATZHALTER[vorlage.slug].map((p) => p.name)).toContain('tenant.name');
    }
  });
});
