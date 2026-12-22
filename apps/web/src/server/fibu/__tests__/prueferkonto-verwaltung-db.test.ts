// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001
// E18 (K-R17, Prüfbericht 2026-12-17-fibu-abschluss.md): Prüferkonten anlegen,
// sperren und Zugang neu vergeben nur mit FIBU_AUDITOR_MANAGE (ADMIN und
// PARTNER implizit). Gegen echtes PostgreSQL über die App-Rolle (RLS) mit den
// Funktionen, die Aktion und Freigabe nutzen (prueferkontoAnlegen,
// prueferkontoAktivSetzen, prueferkontoZugangNeu): Ruft ein Weg sie ohne das
// Recht auf (die Aktionen prüfen es vorher selbst), weist die Datenbank ab
// (Trigger staff_user_auditor_account_guard), auch mit FIBU_ADMIN und als
// Prüferkonto. Mit dem Recht oder als Leitung: Konto ohne Rollen und Rechte,
// Status und Zugang geändert, Prüfeinträge geschrieben. Konten der Kanzlei
// sind für die Verwaltung „nicht gefunden“ (Gegenprobe).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient, TenantContext } from '@taxtronik/db';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';

const revoke = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: revoke }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { erstzugangErzeugen, prueferkontoAnlegen } from '../prueferkonto';
import {
  PRUEFERKONTO_VERWALTUNG_TEXTE,
  prueferkontoAktivSetzen,
  prueferkontoZugangNeu,
} from '../prueferkonto-verwaltung';

const enabled = process.env.PRUEFERKONTO_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'PRUEFERKONTO_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const ABGEWIESEN = {
  sqlState: '42501',
  meldung: 'auditor accounts require FIBU_AUDITOR_MANAGE',
} as const;

(enabled ? describe : describe.skip)('E18: Prüferkonten nur mit FIBU_AUDITOR_MANAGE', () => {
  let owner!: PrismaClient;
  let tenantId = '';
  const k: Record<string, string> = {};

  function ctx(akteur: string): TenantContext {
    return { tenantId, actorId: k[akteur]!, actorType: 'STAFF' };
  }

  async function konto(
    key: string,
    daten: {
      accountKind?: 'STAFF' | 'FIBU_AUDITOR';
      role?: 'ADMIN' | 'PARTNER' | 'EMPLOYEE';
      rechte?: Array<'FIBU_ADMIN' | 'FIBU_AUDITOR_MANAGE'>;
    } = {},
  ) {
    k[key] = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `e18-${key}-${randomUUID()}@example.test`,
          fullName: `Person ${key}`,
          passwordHash: 'synthetic',
          accountKind: daten.accountKind ?? 'STAFF',
          ...(daten.role ? { roles: { create: [{ role: daten.role }] } } : {}),
          ...(daten.rechte
            ? { permissions: { create: daten.rechte.map((permission) => ({ permission })) } }
            : {}),
        },
      })
    ).id;
  }

  function plan(name: string) {
    return {
      art: 'NEU' as const,
      id: randomUUID(),
      name: `Prüfer ${name}`,
      email: `e18-neu-${name}-${randomUUID()}@example.test`,
    };
  }

  async function auditAnzahl(action: string, resourceId: string) {
    return owner.auditLog.count({ where: { tenantId, action, resourceId } });
  }

  beforeAll(async () => {
    ({ prismaOwner: owner } = await import('@taxtronik/db'));
    tenantId = (
      await owner.tenant.create({ data: { slug: `e18-${randomUUID()}`, name: 'E18 Prüferkonten' } })
    ).id;
    await konto('leitung', { role: 'ADMIN' });
    await konto('partner', { role: 'PARTNER' });
    await konto('fibuAdmin', { role: 'EMPLOYEE', rechte: ['FIBU_ADMIN'] });
    await konto('beauftragt', { role: 'EMPLOYEE', rechte: ['FIBU_AUDITOR_MANAGE'] });
    await konto('kanzlei', { role: 'EMPLOYEE' });
    await konto('pruefer', { accountKind: 'FIBU_AUDITOR' });
    await konto('pruefer2', { accountKind: 'FIBU_AUDITOR' });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
  });

  it('Anlegen nach der Freigabe: ohne das Recht abgewiesen, auch mit FIBU_ADMIN und als Prüfer', async () => {
    for (const akteur of ['fibuAdmin', 'kanzlei', 'pruefer']) {
      const neu = plan(akteur);
      await dbAbgewiesen(
        prueferkontoAnlegen(
          ctx(akteur),
          neu,
          { mandantId: randomUUID(), freigabeId: randomUUID() },
          await erstzugangErzeugen(),
        ),
        ABGEWIESEN,
        akteur,
      );
      expect(await owner.staffUser.count({ where: { id: neu.id } }), akteur).toBe(0);
      expect(await auditAnzahl('fibu.auditor.account_create', neu.id), akteur).toBe(0);
    }
  });

  it('Anlegen: mit dem Recht und als Leitung ein Prüferkonto ohne Rollen und Rechte', async () => {
    for (const akteur of ['beauftragt', 'leitung', 'partner']) {
      const neu = plan(akteur);
      const { id, erstpasswort } = await prueferkontoAnlegen(
        ctx(akteur),
        neu,
        { mandantId: randomUUID(), freigabeId: randomUUID() },
        await erstzugangErzeugen(),
      );
      expect(erstpasswort, akteur).toMatch(/^[A-Za-z0-9_-]{24}$/);
      const zeile = await owner.staffUser.findUniqueOrThrow({
        where: { id },
        select: { accountKind: true, active: true, roles: true, permissions: true },
      });
      expect(zeile, akteur).toEqual({
        accountKind: 'FIBU_AUDITOR',
        active: true,
        roles: [],
        permissions: [],
      });
      expect(await auditAnzahl('fibu.auditor.account_create', id), akteur).toBe(1);
    }
  });

  it('Sperren: ohne das Recht abgewiesen, mit dem Recht gesperrt und wieder entsperrt', async () => {
    await dbAbgewiesen(prueferkontoAktivSetzen(ctx('fibuAdmin'), k['pruefer']!, false), ABGEWIESEN);
    await dbAbgewiesen(prueferkontoAktivSetzen(ctx('pruefer2'), k['pruefer']!, false), ABGEWIESEN);
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer'] } })).active).toBe(
      true,
    );
    expect(await auditAnzahl('fibu.auditor.account_deactivate', k['pruefer']!)).toBe(0);

    revoke.mockClear();
    expect(await prueferkontoAktivSetzen(ctx('beauftragt'), k['pruefer']!, false)).toEqual({
      geaendert: true,
    });
    expect(revoke).toHaveBeenCalledWith('staff', k['pruefer']);
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer'] } })).active).toBe(
      false,
    );
    expect(await prueferkontoAktivSetzen(ctx('partner'), k['pruefer']!, true)).toEqual({
      geaendert: true,
    });
    expect(await auditAnzahl('fibu.auditor.account_deactivate', k['pruefer']!)).toBe(1);
    expect(await auditAnzahl('fibu.auditor.account_activate', k['pruefer']!)).toBe(1);
  });

  it('Zugang neu: ohne das Recht abgewiesen, mit dem Recht neues Passwort und 2FA zurück', async () => {
    await owner.staffUser.update({
      where: { id: k['pruefer2'] },
      data: {
        totpEnrolledAt: new Date('2026-12-18T23:30:00.000Z'),
        totpSecretEnc: 'synthetic-secret',
        failedLoginCount: 3,
      },
    });
    await dbAbgewiesen(prueferkontoZugangNeu(ctx('fibuAdmin'), k['pruefer2']!), ABGEWIESEN);
    const vorher = await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer2'] } });
    expect(vorher.passwordHash).toBe('synthetic');

    const { erstpasswort } = await prueferkontoZugangNeu(ctx('leitung'), k['pruefer2']!);
    const nachher = await owner.staffUser.findUniqueOrThrow({ where: { id: k['pruefer2'] } });
    const { compare } = await import('bcryptjs');
    expect(await compare(erstpasswort, nachher.passwordHash)).toBe(true);
    expect(nachher).toMatchObject({
      totpEnrolledAt: null,
      totpSecretEnc: null,
      failedLoginCount: 0,
      active: true,
      authRevision: vorher.authRevision + 1,
    });
    const eintrag = await owner.auditLog.findFirstOrThrow({
      where: { tenantId, action: 'fibu.auditor.account_reset', resourceId: k['pruefer2'] },
    });
    expect(JSON.stringify([eintrag.before, eintrag.after])).not.toContain(erstpasswort);
    expect(eintrag.after).toEqual({ erstpasswortNeu: true, zweiterFaktor: false, active: true });
  });

  it('Gegenprobe: ein Konto der Kanzlei ist für die Verwaltung nicht gefunden', async () => {
    await anwendungAbgewiesen(
      prueferkontoAktivSetzen(ctx('leitung'), k['kanzlei']!, false),
      PRUEFERKONTO_VERWALTUNG_TEXTE.nichtGefunden,
    );
    await anwendungAbgewiesen(
      prueferkontoZugangNeu(ctx('leitung'), k['kanzlei']!),
      PRUEFERKONTO_VERWALTUNG_TEXTE.nichtGefunden,
    );
    expect((await owner.staffUser.findUniqueOrThrow({ where: { id: k['kanzlei'] } })).active).toBe(
      true,
    );
  });
});
