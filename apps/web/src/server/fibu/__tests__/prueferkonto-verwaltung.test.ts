// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-STAFF-PERMISSION-001
//
// E18 (K-R17): Prüferkonten-Verwaltung ohne Datenbank. Geprüft: Liste und
// Änderungen nur für Konten der Kontoart FIBU_AUDITOR im Tenant (ein Konto der
// Kanzlei ist „nicht gefunden“), Sperren beendet Sitzungen, ohne Änderung kein
// Prüfeintrag; Zugang neu: neues erstes Passwort (passend zum Hash, nie im
// Prüfeintrag), zweiter Faktor und Sperrzähler zurückgesetzt, Sitzungen
// beendet, Aktivstatus bleibt; unbekanntes Konto ohne bcrypt; „Nur
// Sicherheitsschlüssel“ wird abgewiesen. Das Recht prüft der Guard der Aktionen
// (prueferkonten/__tests__/actions.test.ts) und der Trigger
// (packages/db staff-auditor-account-guard.test.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  audit: vi.fn(),
  hash: vi.fn(),
  revoke: vi.fn(),
  reihenfolge: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/password-hash-pool', async (original) => ({
  ...(await original<typeof import('@/server/auth/password-hash-pool')>()),
  hashPassword: async (wert: string, kosten: number) => {
    m.reihenfolge.push('bcrypt');
    m.hash(wert, kosten);
    return `hash:${wert}`;
  },
}));
vi.mock('@/server/actions/audit', () => ({
  audit: async (...args: unknown[]) => {
    m.reihenfolge.push('audit');
    return m.audit(...args);
  },
}));
vi.mock('@/server/auth/revocation', () => ({
  revokeAllSessions: async (...args: unknown[]) => {
    m.reihenfolge.push('sitzungen');
    return m.revoke(...args);
  },
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      staffUser: {
        findMany: m.findMany,
        findFirst: async (...args: unknown[]) => {
          m.reihenfolge.push('laden');
          return m.findFirst(...args);
        },
        updateMany: async (...args: unknown[]) => {
          m.reihenfolge.push('schreiben');
          return m.updateMany(...args);
        },
      },
    }),
}));

import { Prisma } from '@taxtronik/db/prisma-client';
import {
  PRUEFERKONTO_VERWALTUNG_TEXTE,
  prueferkontenListeTx,
  prueferkontoAktivSetzen,
  prueferkontoZugangNeu,
} from '../prueferkonto-verwaltung';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const PRUEFER = '44444444-4444-4444-8444-444444444444';
const CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' as const };
const KONTO = {
  id: PRUEFER,
  fullName: 'Erika Beispiel',
  email: 'pruefer@finanzamt.example',
  active: true,
  totpEnrolledAt: new Date('2026-12-18T23:30:00.000Z'),
  lastLoginAt: new Date('2026-12-18T23:45:00.000Z'),
  createdAt: new Date('2026-12-01T08:00:00.000Z'),
  hardwareOnlyEnabledAt: null as Date | null,
};
const NUR_PRUEFER = { id: PRUEFER, tenantId: TENANT, accountKind: 'FIBU_AUDITOR' };

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge.length = 0;
  m.findFirst.mockResolvedValue(KONTO);
  m.updateMany.mockResolvedValue({ count: 1 });
});

describe('prueferkontenListeTx', () => {
  it('liest nur Prüferkonten des Tenants, aktive zuerst', async () => {
    m.findMany.mockResolvedValue([
      KONTO,
      { ...KONTO, id: 'x', active: false, totpEnrolledAt: null },
    ]);
    const tx = { staffUser: { findMany: m.findMany } } as never;
    const zeilen = await prueferkontenListeTx(tx, TENANT);
    expect(m.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: TENANT, accountKind: 'FIBU_AUDITOR' },
        orderBy: [{ active: 'desc' }, { fullName: 'asc' }, { id: 'asc' }],
      }),
    );
    expect(zeilen[0]).toEqual({
      id: PRUEFER,
      name: 'Erika Beispiel',
      email: 'pruefer@finanzamt.example',
      aktiv: true,
      zweiterFaktor: true,
      letzteAnmeldung: KONTO.lastLoginAt,
      angelegt: KONTO.createdAt,
    });
    expect(zeilen[1]).toMatchObject({ aktiv: false, zweiterFaktor: false });
  });
});

describe('prueferkontoAktivSetzen', () => {
  it('sperrt: Sitzungen enden vor dem Schreiben, Prüfeintrag mit vorher und nachher', async () => {
    expect(await prueferkontoAktivSetzen(CTX, PRUEFER, false)).toEqual({ geaendert: true });
    expect(m.reihenfolge).toEqual(['laden', 'sitzungen', 'schreiben', 'audit']);
    expect(m.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: NUR_PRUEFER }));
    expect(m.revoke).toHaveBeenCalledWith('staff', PRUEFER);
    expect(m.updateMany).toHaveBeenCalledWith({ where: NUR_PRUEFER, data: { active: false } });
    expect(m.audit).toHaveBeenCalledWith(
      expect.anything(),
      CTX,
      expect.objectContaining({
        action: 'fibu.auditor.account_deactivate',
        resourceType: 'staff_user',
        resourceId: PRUEFER,
        before: { active: true },
        after: { active: false, accountKind: 'FIBU_AUDITOR' },
      }),
    );
  });

  it('entsperrt ohne Sitzungsende, eigener Prüfeintrag', async () => {
    m.findFirst.mockResolvedValue({ ...KONTO, active: false });
    expect(await prueferkontoAktivSetzen(CTX, PRUEFER, true)).toEqual({ geaendert: true });
    expect(m.revoke).not.toHaveBeenCalled();
    expect(m.audit).toHaveBeenCalledWith(
      expect.anything(),
      CTX,
      expect.objectContaining({ action: 'fibu.auditor.account_activate' }),
    );
  });

  it('ohne Änderung: kein Schreiben, kein Prüfeintrag', async () => {
    expect(await prueferkontoAktivSetzen(CTX, PRUEFER, true)).toEqual({ geaendert: false });
    expect(m.updateMany).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('Konto der Kanzlei oder fremder Tenant: nicht gefunden, nichts geschrieben', async () => {
    m.findFirst.mockResolvedValue(null);
    await expect(prueferkontoAktivSetzen(CTX, PRUEFER, false)).rejects.toMatchObject({
      message: PRUEFERKONTO_VERWALTUNG_TEXTE.nichtGefunden,
      errorCode: 'NOT_FOUND',
    });
    expect(m.revoke).not.toHaveBeenCalled();
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});

describe('prueferkontoZugangNeu', () => {
  it('neues erstes Passwort, zweiter Faktor zurück, Sitzungen beendet, Aktivstatus bleibt', async () => {
    const { erstpasswort } = await prueferkontoZugangNeu(CTX, PRUEFER);
    expect(erstpasswort).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(m.reihenfolge).toEqual(['laden', 'bcrypt', 'laden', 'sitzungen', 'schreiben', 'audit']);
    expect(m.hash).toHaveBeenCalledWith(erstpasswort, 12);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { ...NUR_PRUEFER, hardwareOnlyEnabledAt: null },
      data: {
        passwordHash: `hash:${erstpasswort}`,
        totpSecretEnc: null,
        totpEnrolledAt: null,
        totpSetupStartedAt: null,
        totpBackupCodes: Prisma.DbNull,
        failedLoginCount: 0,
        lockedUntil: null,
        authRevision: { increment: 1 },
      },
    });
    const daten = (m.updateMany.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(daten).not.toHaveProperty('active');
    expect(m.revoke).toHaveBeenCalledWith('staff', PRUEFER);
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain(erstpasswort);
    expect(m.audit).toHaveBeenCalledWith(
      expect.anything(),
      CTX,
      expect.objectContaining({
        action: 'fibu.auditor.account_reset',
        resourceId: PRUEFER,
        before: { zweiterFaktor: true, active: true },
        after: { erstpasswortNeu: true, zweiterFaktor: false, active: true },
      }),
    );
  });

  it('unbekanntes Konto oder Konto der Kanzlei: nicht gefunden, kein bcrypt', async () => {
    m.findFirst.mockResolvedValue(null);
    await expect(prueferkontoZugangNeu(CTX, PRUEFER)).rejects.toMatchObject({
      errorCode: 'NOT_FOUND',
    });
    expect(m.hash).not.toHaveBeenCalled();
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('„Nur Sicherheitsschlüssel“: abgewiesen ohne bcrypt und ohne Schreiben', async () => {
    m.findFirst.mockResolvedValue({ ...KONTO, hardwareOnlyEnabledAt: new Date() });
    await expect(prueferkontoZugangNeu(CTX, PRUEFER)).rejects.toMatchObject({
      message: PRUEFERKONTO_VERWALTUNG_TEXTE.schluessel,
      errorCode: 'CONFLICT',
    });
    expect(m.hash).not.toHaveBeenCalled();
    expect(m.revoke).not.toHaveBeenCalled();
  });

  it('Schlüsselmodus zwischen Prüfung und Schreiben: Abbruch ohne Prüfeintrag', async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    await expect(prueferkontoZugangNeu(CTX, PRUEFER)).rejects.toMatchObject({
      errorCode: 'CONFLICT',
    });
    expect(m.audit).not.toHaveBeenCalled();
  });
});
