// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Prüferkonten der Konsole (server/fibu/prueferkonto.ts) für den
// Prüferzugang von fibu (Vertragsregel FIBU-AUDITOR-ACCESS-001). Geprüft:
// Kontoart FIBU_AUDITOR ohne Rollen und Einzelrechte, ein Mitarbeiterkonto
// wird nie zum Prüferkonto, deaktivierte Prüferkonten werden nicht
// wiederverwendet, das erste Passwort entsteht nur beim Anlegen, passt zum
// gespeicherten bcrypt-Hash (Kosten wie Staff-Konten), erscheint genau einmal
// in der Rückgabe und nie im Audit-Ereignis. Die Trigger der Kontoart prüft
// packages/db (staff-account-kind.test.ts) gegen PostgreSQL.
import { compare, getRounds } from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findMany: vi.fn(),
  create: vi.fn(),
  audit: vi.fn(),
  ctx: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/actions/audit', () => ({ audit: m.audit }));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.ctx.push(ctx);
    return fn(TX);
  },
}));

import { ActionError } from '@/server/actions/action-error';
import { STAFF_PASSWORD_HASH_COST } from '@/server/auth/staff-password';
import {
  erstpasswortErzeugen,
  erstzugangErzeugen,
  PRUEFERKONTO_AUDIT_AKTION,
  PRUEFERKONTO_TEXTE,
  prueferkontenLesenTx,
  prueferkontoAnlegen,
  prueferkontoPlanenTx,
} from '../prueferkonto';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const PRUEFER = '44444444-4444-4444-8444-444444444444';
const FREIGABE = '55555555-5555-4555-8555-555555555555';
const CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' as const };
const TX = {
  staffUser: {
    findFirst: (...a: unknown[]) => m.findFirst(...a),
    findMany: (...a: unknown[]) => m.findMany(...a),
    create: (...a: unknown[]) => m.create(...a),
  },
};
const tx = TX as never;
const ANGABEN = { email: 'pruefer@finanzamt.example', name: 'Erika Beispiel' };

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.length = 0;
  m.create.mockImplementation(async (args: { data: { id: string } }) => ({ id: args.data.id }));
});

describe('prueferkontoPlanenTx', () => {
  it('ohne Konto zur Adresse: neue ID, Konto entsteht hier noch nicht', async () => {
    m.findFirst.mockResolvedValue(null);
    const plan = await prueferkontoPlanenTx(tx, TENANT, ANGABEN);
    expect(plan).toMatchObject({ art: 'NEU', name: 'Erika Beispiel', email: ANGABEN.email });
    expect(plan.id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await prueferkontoPlanenTx(tx, TENANT, ANGABEN)).id).not.toBe(plan.id);
    expect(m.findFirst).toHaveBeenCalledWith({
      where: { tenantId: TENANT, email: ANGABEN.email },
      select: { id: true, fullName: true, accountKind: true, active: true },
    });
    expect(m.create).not.toHaveBeenCalled();
  });

  it('vorhandenes aktives Prüferkonto: dessen ID und gespeicherter Name', async () => {
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: ' Max Mustermann ',
      accountKind: 'FIBU_AUDITOR',
      active: true,
    });
    expect(await prueferkontoPlanenTx(tx, TENANT, ANGABEN)).toEqual({
      art: 'VORHANDEN',
      id: PRUEFER,
      name: 'Max Mustermann',
    });
  });

  it('ein Mitarbeiterkonto wird nie zum Prüferkonto; deaktivierte Prüferkonten nicht wiederverwenden', async () => {
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Anna Muster',
      accountKind: 'STAFF',
      active: true,
    });
    const mitarbeiter = await prueferkontoPlanenTx(tx, TENANT, ANGABEN).catch((e: unknown) => e);
    expect(mitarbeiter).toBeInstanceOf(ActionError);
    expect(mitarbeiter).toMatchObject({
      message: PRUEFERKONTO_TEXTE.mitarbeiterkonto,
      errorCode: 'CONFLICT',
    });
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Max Mustermann',
      accountKind: 'FIBU_AUDITOR',
      active: false,
    });
    await expect(prueferkontoPlanenTx(tx, TENANT, ANGABEN)).rejects.toMatchObject({
      message: PRUEFERKONTO_TEXTE.deaktiviert,
    });
  });
});

describe('prueferkontoAnlegen', () => {
  it('Kontoart FIBU_AUDITOR mit der geplanten ID, ohne Rollen und Einzelrechte; Passwort passt zum Hash', async () => {
    const plan = { art: 'NEU' as const, id: PRUEFER, name: 'Erika Beispiel', email: ANGABEN.email };
    const zugang = await erstzugangErzeugen();
    const angelegt = await prueferkontoAnlegen(
      CTX,
      plan,
      { mandantId: MANDANT, freigabeId: FREIGABE },
      zugang,
    );
    expect(m.ctx).toEqual([CTX]);
    expect(angelegt.id).toBe(PRUEFER);
    const { data, select } = m.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
      select: unknown;
    };
    expect(Object.keys(data).sort()).toEqual(
      ['accountKind', 'active', 'email', 'fullName', 'id', 'passwordHash', 'tenantId'].sort(),
    );
    expect(data).toMatchObject({
      id: PRUEFER,
      tenantId: TENANT,
      email: ANGABEN.email,
      fullName: 'Erika Beispiel',
      active: true,
      accountKind: 'FIBU_AUDITOR',
    });
    expect(select).toEqual({ id: true });
    const hash = data['passwordHash'] as string;
    expect(hash).not.toBe(angelegt.erstpasswort);
    expect(getRounds(hash)).toBe(STAFF_PASSWORD_HASH_COST);
    expect(await compare(angelegt.erstpasswort, hash)).toBe(true);
    expect(m.audit).toHaveBeenCalledTimes(1);
    const [, auditCtx, ereignis] = m.audit.mock.calls[0]!;
    expect(auditCtx).toBe(CTX);
    expect(ereignis).toEqual({
      action: PRUEFERKONTO_AUDIT_AKTION,
      resourceType: 'staff_user',
      resourceId: PRUEFER,
      after: {
        fullName: 'Erika Beispiel',
        email: ANGABEN.email,
        accountKind: 'FIBU_AUDITOR',
        clientId: MANDANT,
        fibuGrantId: FREIGABE,
      },
    });
    expect(JSON.stringify(ereignis)).not.toContain(angelegt.erstpasswort);
  });

  it('erstes Passwort: 144 Bit base64url, jedes Mal neu', () => {
    const a = erstpasswortErzeugen();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(erstpasswortErzeugen()).not.toBe(a);
  });
});

describe('prueferkontenLesenTx', () => {
  it('liest nur Prüferkonten des Tenants und nur gültige IDs', async () => {
    m.findMany.mockResolvedValue([
      { id: PRUEFER, fullName: 'Max Mustermann', email: 'max@example.test', active: false },
    ]);
    const konten = await prueferkontenLesenTx(tx, TENANT, [PRUEFER.toUpperCase(), 'x', PRUEFER]);
    expect(m.findMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: { in: [PRUEFER] }, accountKind: 'FIBU_AUDITOR' },
      select: { id: true, fullName: true, email: true, active: true },
    });
    expect(konten.get(PRUEFER)).toEqual({
      name: 'Max Mustermann',
      email: 'max@example.test',
      aktiv: false,
    });
    expect((await prueferkontenLesenTx(tx, TENANT, ['x'])).size).toBe(0);
    expect(m.findMany).toHaveBeenCalledTimes(1);
  });
});
