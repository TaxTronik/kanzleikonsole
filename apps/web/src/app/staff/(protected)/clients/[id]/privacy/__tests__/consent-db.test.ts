// =============================================================================
// Einwilligungen der Kanzlei gegen PostgreSQL: die echten Actions mit App-Rolle,
// RLS und Audit. Ersetzt sind nur die Anmeldung, next/cache und das Log.
//
// Belegt:
//   - Ein Formular, das auf einem überholten Nachweis beruht (inzwischen
//     widerrufen), schreibt keinen neuen Nachweis.
//   - Zwei gleichzeitige Speicherungen auf demselben Stand: Nur eine zählt.
//   - Speichern und Widerruf warten auf einen laufenden Schreibvorgang zum selben
//     Mandanten und werten danach den dabei entstandenen Stand aus.
//   - Leere Zeilen bei Empfängern und Spezialdienstleistern verhindern das
//     Speichern nicht; eine Zeile ohne Namen wird mit klarer Meldung abgelehnt.
//
//   DB_TESTS=1 pnpm exec vitest run --config vitest.db.config.ts \
//     'src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts'
// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { emptyConsent, parseConsent, type ConsentSelections } from '@/server/privacy/consent';

const m = vi.hoisted(() => ({ staff: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.staff }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { lockClientConsentTx } from '@/server/privacy/consent-lock';
import { revokeAllConsentAction, saveConsentAction } from '../actions';

const enabled = process.env.CLIENT_CONSENT_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'CLIENT_CONSENT_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const STALE =
  'Der Einwilligungsstand wurde inzwischen geändert. Bitte Seite neu laden und die Auswahl erneut prüfen.';

function consent(patch: Partial<ConsentSelections> = {}): ConsentSelections {
  return { ...emptyConsent(), ...patch };
}

function phoneConsent(): ConsentSelections {
  const value = emptyConsent();
  value.communication.phone = true;
  value.marketing.emailNewsletter = true;
  return value;
}

(enabled ? describe : describe.skip)('Einwilligungen gegen PostgreSQL', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';

  const client = async () =>
    (
      await owner.client.create({
        data: { tenantId, kind: 'NATPERS', name: 'Anna Muster', allowActive: false },
      })
    ).id;

  const history = (clientId: string) =>
    owner.clientConsent.findMany({ where: { clientId }, orderBy: { createdAt: 'desc' } });

  const audits = (clientId: string, action: string) =>
    owner.auditLog.count({
      where: { tenantId, action, after: { path: ['clientId'], equals: clientId } },
    });

  function save(clientId: string, basedOn: string | null, value: unknown) {
    const form = new FormData();
    form.set('clientId', clientId);
    form.set('basedOnConsentId', basedOn ?? '');
    form.set('consentsJson', JSON.stringify(value));
    form.set('signedByName', 'Anna Muster');
    return saveConsentAction(null, form);
  }

  function revoke(clientId: string) {
    const form = new FormData();
    form.set('clientId', clientId);
    form.set('signedByName', 'Anna Muster');
    return revokeAllConsentAction(null, form);
  }

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `consent-${randomUUID()}`, name: 'Einwilligungstest' },
      })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `consent-${randomUUID()}@example.test`,
          fullName: 'Ada Admin',
          passwordHash: 'synthetic',
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'privacy.notice',
        value: {
          responsibleBody: 'Muster Steuerberatung, Musterweg 1, 10115 Berlin',
          supervisoryAuthority: 'Musterbehörde für Datenschutz',
          privacyContact: 'datenschutz@example.test',
        },
      },
    });
    m.staff = {
      user: {
        id: staffId,
        email: 'ada@example.test',
        name: 'Ada Admin',
        fullName: 'Ada Admin',
        tenantId,
        staffId,
        roles: ['ADMIN'],
        permissions: [],
      },
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    };
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  it('erteilt widerrufene Einwilligungen nicht über ein überholtes Formular neu', async () => {
    const clientId = await client();
    expect(await save(clientId, null, phoneConsent())).toEqual({ ok: true });
    const [granted] = await history(clientId);
    expect(await revoke(clientId)).toEqual({ ok: true });

    expect(await save(clientId, granted!.id, phoneConsent())).toEqual({ ok: false, error: STALE });
    // Auch ein Formular ohne Vorstand (angezeigt: „noch keine Erklärung“) ist überholt.
    expect(await save(clientId, null, phoneConsent())).toEqual({ ok: false, error: STALE });

    const rows = await history(clientId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ isRevocation: true });
    expect(await audits(clientId, 'privacy.consent.grant')).toBe(1);

    expect(await save(clientId, rows[0]!.id, phoneConsent())).toEqual({ ok: true });
    expect(await history(clientId)).toHaveLength(3);
  });

  it('lässt von zwei gleichzeitigen Speicherungen auf demselben Stand nur eine zu', async () => {
    const clientId = await client();
    const results = await Promise.all([
      save(clientId, null, phoneConsent()),
      save(clientId, null, consent()),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, error: STALE });
    expect(await history(clientId)).toHaveLength(1);
  });

  /** Führt `action` aus, während ein anderer Vorgang seinen neuen Stand noch nicht abgeschlossen hat. */
  async function duringPendingConsent<T>(
    clientId: string,
    pending: { consents: ConsentSelections; isRevocation: boolean },
    action: () => Promise<T>,
  ): Promise<T> {
    let running!: Promise<T>;
    await owner.$transaction(async (tx) => {
      await lockClientConsentTx(tx, clientId);
      await tx.clientConsent.create({
        data: {
          tenantId,
          clientId,
          noticeVersion: 1,
          noticeSnapshot: 'Datenschutzhinweise',
          source: 'PORTAL',
          signedByName: 'Anna Muster',
          isRevocation: pending.isRevocation,
          consents: pending.consents,
        },
      });
      running = action();
      const state = await Promise.race([
        running.then(() => 'fertig' as const),
        waitForBlockedBackend(tx),
      ]);
      expect(state).toBe('wartet');
    });
    return running;
  }

  /** Wartet, bis eine andere Verbindung auf eine Sperre dieser Transaktion wartet. */
  async function waitForBlockedBackend(
    tx: Pick<PrismaClient, '$queryRaw'>,
  ): Promise<'wartet' | 'wartet nicht'> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [row] = await tx.$queryRaw<{ blocked: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
           WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))
        ) AS blocked`;
      if (row!.blocked) return 'wartet';
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return 'wartet nicht';
  }

  it('übergeht beim Speichern keinen Widerruf, der gerade geschrieben wird', async () => {
    const clientId = await client();
    expect(await save(clientId, null, phoneConsent())).toEqual({ ok: true });
    const [granted] = await history(clientId);

    const result = await duringPendingConsent(
      clientId,
      { consents: emptyConsent(), isRevocation: true },
      () => save(clientId, granted!.id, phoneConsent()),
    );

    expect(result).toEqual({ ok: false, error: STALE });
    expect((await history(clientId)).map((row) => row.isRevocation)).toEqual([true, false]);
  });

  it('widerruft auch eine Einwilligung, die gerade erst geschrieben wird', async () => {
    const clientId = await client();

    const result = await duringPendingConsent(
      clientId,
      { consents: phoneConsent(), isRevocation: false },
      () => revoke(clientId),
    );

    expect(result).toEqual({ ok: true });
    const [latest] = await history(clientId);
    expect(latest).toMatchObject({ isRevocation: true });
    expect(parseConsent(latest!.consents).communication.phone).toBe(false);
  });

  it('speichert trotz leer gelassener Empfänger- und Spezialdienstleisterzeile', async () => {
    const clientId = await client();
    const bank = { recipient: 'Musterbank', purpose: 'Kredit', data: 'BWA', channel: 'Portal' };
    const value = {
      ...phoneConsent(),
      thirdParties: [{ recipient: '', purpose: '', data: '', channel: '' }, bank],
      specialists: [{ entity: '  ', service: '', accessType: '', requirements: '' }],
    };

    expect(await save(clientId, null, value)).toEqual({ ok: true });

    const [row] = await history(clientId);
    const stored = parseConsent(row!.consents);
    expect(stored.thirdParties).toEqual([bank]);
    expect(stored.specialists).toEqual([]);
    expect(stored.communication.phone).toBe(true);
  });

  it('verwirft eine ausgefüllte Zeile ohne Namen nicht stillschweigend', async () => {
    const clientId = await client();

    expect(
      await save(clientId, null, {
        ...phoneConsent(),
        thirdParties: [{ recipient: ' ', purpose: 'Kredit', data: '', channel: '' }],
      }),
    ).toEqual({
      ok: false,
      error:
        'Bei der Übermittlung an Dritte fehlt ein Empfänger. Bitte ergänzen oder die Zeile entfernen.',
    });
    expect(
      await save(clientId, null, {
        ...phoneConsent(),
        specialists: [{ entity: '', service: 'Gutachten', accessType: '', requirements: '' }],
      }),
    ).toEqual({
      ok: false,
      error:
        'Bei den Spezialdienstleistern fehlt eine Person oder Stelle. Bitte ergänzen oder die Zeile entfernen.',
    });
    expect(await history(clientId)).toHaveLength(0);
  });
});
