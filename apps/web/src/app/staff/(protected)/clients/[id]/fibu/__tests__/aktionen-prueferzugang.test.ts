// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
// F6 (ADR 0016): Server-Actions des Prüferzugangs über fibuKanzleiAktion mit
// gemocktem Dienst (Vertragsregeln FIBU-AUDITOR-ACCESS-001 und
// FIBU-POST-STEPUP-001 von fibu). Geprüft: erneute Anmeldung
// FIBU_AUDITOR_GRANT an genau dem Aufruf, Pfad-IDs (Mandant aus dem Pfad,
// Freigabe beim Widerruf), Body des Vertrags mit `pruefer: { id, name }`;
// Reihenfolge beim Erteilen (Konto planen in der Transaktion → fibu erteilt →
// erst dann Konto anlegen) und die Fehlerfälle: kein Recht „verwalten“,
// Mitarbeiterkonto zur Adresse, fibu lehnt ab (kein Konto, kein Passwort),
// Konto scheitert nach der Annahme (feste Meldung, Bereich neu geladen).
// E18 (K-R17): Ein NEUES Prüferkonto nur mit FIBU_AUDITOR_MANAGE (ADMIN und
// PARTNER implizit); FIBU_ADMIN allein reicht nur für vorhandene Prüferkonten.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: { user: {} as Record<string, unknown> },
  reihenfolge: [] as string[],
  rufe: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  erneuteAnmeldungTx: vi.fn(),
  rateLimit: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  audit: vi.fn(),
  revalidate: vi.fn(),
  hash: vi.fn(),
  tx: {} as Record<string, unknown>,
}));

vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({
  audit: async (...args: unknown[]) => {
    m.reihenfolge.push('audit');
    return m.audit(...args);
  },
}));
vi.mock('@/server/rate-limit', () => ({ checkRateLimit: m.rateLimit }));
vi.mock('@/server/auth/password-hash-pool', async (original) => ({
  ...(await original<typeof import('@/server/auth/password-hash-pool')>()),
  hashPassword: m.hash,
}));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    staffAction: createActionRunner(async () => ({
      ok: true,
      session: m.session,
      ctx: STAFF_CTX,
      tenantId: TENANT,
      staffId: STAFF,
    })),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.reihenfolge.push('tx');
    return fn(m.tx);
  },
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({
    rufe: async (...args: unknown[]) => {
      m.reihenfolge.push('rufe');
      return m.rufe(...args);
    },
  }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  kanzleiAkteurTx: m.kanzleiAkteurTx,
}));
vi.mock('@/server/fibu/erneute-anmeldung', () => ({ erneuteAnmeldungTx: m.erneuteAnmeldungTx }));

import { FibuNichtBerechtigt } from '@taxtronik/fibu-client';
import { PasswordHashPoolSaturatedError } from '@/server/auth/password-hash-pool';
import { PRUEFERKONTO_TEXTE } from '@/server/fibu/prueferkonto';
import { FIBU_KEIN_RECHT } from '@/server/fibu/zustand';
import {
  prueferfreigabeErteilenAction,
  prueferfreigabeWiderrufenAction,
} from '../_aktionen/prueferzugang';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const PRUEFER = '44444444-4444-4444-8444-444444444444';
const FREIGABE = '55555555-5555-4555-8555-555555555555';
const GRANT = '77777777-7777-4777-8777-777777777777';
const BETRIEB = '88888888-8888-4888-8888-888888888888';
const STAFF_CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' };
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: ['verwalten'],
  ltg: false,
  cli: { id: MANDANT },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const EINGABE = {
  auditorEmail: ' Pruefer@Finanzamt.Example ',
  auditorName: 'Erika Beispiel',
  scopeKind: 'PERIOD',
  periodFrom: '2025-01-01',
  periodTo: '2025-12-31',
  businessUnitIds: [BETRIEB],
  taxScopes: ['VAT_ADVANCE', 'EUER'],
  includeInternalAuditCases: false,
  validFrom: '2027-01-01',
  validUntil: '2027-03-31',
  reason: 'Prüfungsanordnung vom 01.12.2026',
};

const UMFANG = {
  scopeKind: 'PERIOD',
  periodFrom: '2025-01-01',
  periodTo: '2025-12-31',
  businessUnitIds: [BETRIEB],
  fiscalYearIds: [],
  taxScopes: ['VAT_ADVANCE', 'EUER'],
  includeInternalAuditCases: false,
  validFrom: '2027-01-01',
  validUntil: '2027-03-31',
  reason: 'Prüfungsanordnung vom 01.12.2026',
};

/** Sitzung einer Mitarbeiterin (EMPLOYEE) mit den genannten Einzelrechten. */
function sitzung(permissions: string[], roles: string[] = ['EMPLOYEE']) {
  m.session = { user: { tenantId: TENANT, staffId: STAFF, roles, permissions } };
}

beforeEach(() => {
  vi.clearAllMocks();
  sitzung(['FIBU_ADMIN', 'FIBU_AUDITOR_MANAGE']);
  m.reihenfolge.length = 0;
  m.tx = { staffUser: { findFirst: m.findFirst, create: m.create } };
  m.kanzleiAkteurTx.mockImplementation(async () => {
    m.reihenfolge.push('akteur');
    return AKTEUR;
  });
  m.erneuteAnmeldungTx.mockImplementation(async (_tx, _g, akteur: object, akt: string) => {
    m.reihenfolge.push(`stp:${akt}`);
    return { ...akteur, stp: { akt, gid: GRANT, zt: 1_800_000_000 } };
  });
  m.rateLimit.mockResolvedValue({ ok: true });
  m.hash.mockImplementation(async (wert: string) => {
    m.reihenfolge.push('hash');
    return `hash:${wert}`;
  });
  m.findFirst.mockImplementation(async () => {
    m.reihenfolge.push('konto:suchen');
    return null;
  });
  m.create.mockImplementation(async (args: { data: { id: string } }) => {
    m.reihenfolge.push('konto:anlegen');
    return { id: args.data.id };
  });
  m.rufe.mockResolvedValue({ daten: { grantId: FREIGABE }, requestId: 'r', status: 201 });
});

function aufrufe() {
  return m.rufe.mock.calls.map(([endpunkt, eingabe]) => ({
    name: (endpunkt as { name: string }).name,
    params: (eingabe as { params: unknown }).params,
    body: (eingabe as { body?: unknown }).body,
    stp: (eingabe as { akteur: { stp?: { akt: string } } }).akteur.stp?.akt ?? null,
  }));
}

describe('prueferfreigabeErteilenAction', () => {
  it('neues Konto: planen in der Transaktion, fibu erteilt, danach Konto ohne Rollen und erstes Passwort genau einmal', async () => {
    const ergebnis = await prueferfreigabeErteilenAction(MANDANT, EINGABE);
    expect(m.reihenfolge).toEqual([
      'tx',
      'akteur',
      'stp:FIBU_AUDITOR_GRANT',
      'konto:suchen',
      'hash',
      'rufe',
      'tx',
      'konto:anlegen',
      'audit',
    ]);
    const [aufruf] = aufrufe();
    const prueferId = (aufruf!.body as { pruefer: { id: string } }).pruefer.id;
    expect(prueferId).toMatch(UUID);
    expect(aufruf).toEqual({
      name: 'prueferfreigabeErteilen',
      params: { mandantId: MANDANT },
      body: { pruefer: { id: prueferId, name: 'Erika Beispiel' }, ...UMFANG },
      stp: 'FIBU_AUDITOR_GRANT',
    });
    // Suche nach der Adresse im Tenant, klein geschrieben.
    expect(m.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: TENANT, email: 'pruefer@finanzamt.example' } }),
    );
    // Das Konto bekommt genau die an fibu übermittelte ID, keine Rollen, keine Rechte.
    const daten = (m.create.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(daten).toMatchObject({
      id: prueferId,
      tenantId: TENANT,
      email: 'pruefer@finanzamt.example',
      fullName: 'Erika Beispiel',
      active: true,
      accountKind: 'FIBU_AUDITOR',
    });
    expect(daten).not.toHaveProperty('roles');
    expect(daten).not.toHaveProperty('permissions');
    expect(ergebnis).toMatchObject({ ok: true, grantId: FREIGABE });
    const passwort = (ergebnis as { initialPassword: string }).initialPassword;
    expect(passwort).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(daten['passwordHash']).toBe(`hash:${passwort}`);
    // Das Audit-Ereignis nennt Mandant und Freigabe, nie das Passwort.
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain(passwort);
    expect(m.audit).toHaveBeenCalledWith(
      m.tx,
      STAFF_CTX,
      expect.objectContaining({
        action: 'fibu.auditor.account_create',
        resourceType: 'staff_user',
        resourceId: prueferId,
        after: expect.objectContaining({ clientId: MANDANT, fibuGrantId: FREIGABE }),
      }),
    );
  });

  // Der Hash entsteht im begrenzten Thread-Pool und kann abgewiesen werden. Erst
  // nach der Annahme durch fibu gäbe es dann eine Freigabe ohne Konto.
  it('P14: Passwortprüfung ausgelastet – nichts an fibu, kein Konto, Meldung zum Wiederholen', async () => {
    m.hash.mockRejectedValueOnce(new PasswordHashPoolSaturatedError());
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toMatchObject({
      ok: false,
      error: 'Die Passwortprüfung ist ausgelastet. Bitte gleich erneut versuchen.',
    });
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it('vorhandenes aktives Prüferkonto: dessen ID und Name an fibu, kein neues Konto, kein Passwort', async () => {
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Max Mustermann',
      accountKind: 'FIBU_AUDITOR',
      active: true,
    });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: true,
      grantId: FREIGABE,
      initialPassword: null,
    });
    expect(aufrufe()[0]!.body).toMatchObject({ pruefer: { id: PRUEFER, name: 'Max Mustermann' } });
    expect(m.hash).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('Mitarbeiterkonto oder deaktiviertes Prüferkonto zur Adresse: Abbruch vor fibu', async () => {
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Anna Muster',
      accountKind: 'STAFF',
      active: true,
    });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: false,
      error: PRUEFERKONTO_TEXTE.mitarbeiterkonto,
      errorCode: 'CONFLICT',
    });
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Max Mustermann',
      accountKind: 'FIBU_AUDITOR',
      active: false,
    });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toMatchObject({
      ok: false,
      error: PRUEFERKONTO_TEXTE.deaktiviert,
    });
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it('ohne Recht „verwalten“: keine Suche nach der Adresse, kein Aufruf, kein Konto', async () => {
    m.kanzleiAkteurTx.mockResolvedValue({ ...AKTEUR, rechte: ['buchen', 'festschreiben'] });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: false,
      error: FIBU_KEIN_RECHT.RECHT_FEHLT,
      errorCode: 'FORBIDDEN',
    });
    expect(m.findFirst).not.toHaveBeenCalled();
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('E18: neues Prüferkonto nur mit FIBU_AUDITOR_MANAGE – FIBU_ADMIN allein bricht vor fibu ab', async () => {
    sitzung(['FIBU_ADMIN']);
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: false,
      error: PRUEFERKONTO_TEXTE.anlegenOhneRecht,
      errorCode: 'FORBIDDEN',
    });
    // Abbruch nach der Planung in der Transaktion der erneuten Anmeldung (die
    // dann zurückrollt und offen bleibt), vor fibu, ohne Konto und Prüfeintrag.
    expect(m.reihenfolge).toEqual(['tx', 'akteur', 'stp:FIBU_AUDITOR_GRANT', 'konto:suchen']);
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('E18: Gegenprobe – Leitung (ADMIN, PARTNER) ohne Einzelrecht legt das Konto an', async () => {
    for (const rolle of ['ADMIN', 'PARTNER']) {
      vi.clearAllMocks();
      sitzung([], [rolle]);
      const ergebnis = await prueferfreigabeErteilenAction(MANDANT, EINGABE);
      expect(ergebnis, rolle).toMatchObject({ ok: true, grantId: FREIGABE });
      expect((ergebnis as { initialPassword: string }).initialPassword, rolle).toMatch(
        /^[A-Za-z0-9_-]{24}$/,
      );
      expect(m.create, rolle).toHaveBeenCalledTimes(1);
    }
  });

  it('E18: vorhandenes Prüferkonto braucht FIBU_AUDITOR_MANAGE nicht (nur „verwalten“)', async () => {
    sitzung(['FIBU_ADMIN']);
    m.findFirst.mockResolvedValue({
      id: PRUEFER,
      fullName: 'Max Mustermann',
      accountKind: 'FIBU_AUDITOR',
      active: true,
    });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: true,
      grantId: FREIGABE,
      initialPassword: null,
    });
    expect(m.create).not.toHaveBeenCalled();
  });

  it('E18: FIBU_AUDITOR_MANAGE ersetzt „verwalten“ nicht', async () => {
    sitzung(['FIBU_AUDITOR_MANAGE']);
    m.kanzleiAkteurTx.mockResolvedValue({ ...AKTEUR, rechte: [] });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toEqual({
      ok: false,
      error: FIBU_KEIN_RECHT.RECHT_FEHLT,
      errorCode: 'FORBIDDEN',
    });
    expect(m.findFirst).not.toHaveBeenCalled();
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Begrenzung je Person: Abbruch vor der Suche', async () => {
    m.rateLimit.mockResolvedValue({ ok: false });
    expect(await prueferfreigabeErteilenAction(MANDANT, EINGABE)).toMatchObject({
      ok: false,
      errorCode: 'RATE_LIMITED',
    });
    expect(m.rateLimit).toHaveBeenCalledWith(`fibu-auditor-grant:${STAFF}`, {
      max: 20,
      windowSec: 3600,
    });
    expect(m.findFirst).not.toHaveBeenCalled();
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('fibu lehnt ab: kein Konto, kein Passwort, fester Text', async () => {
    m.rufe.mockRejectedValue(
      new FibuNichtBerechtigt({
        status: 403,
        code: 'NICHT_BERECHTIGT',
        meldung: 'x',
        requestId: 'r',
        grund: 'RECHT_FEHLT',
      } as never),
    );
    const ergebnis = await prueferfreigabeErteilenAction(MANDANT, EINGABE);
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'FORBIDDEN' });
    expect(ergebnis).not.toHaveProperty('initialPassword');
    expect(m.create).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('Konto scheitert nach der Annahme: feste Meldung, Bereich neu geladen, kein Passwort', async () => {
    m.create.mockRejectedValue(new Error('unique'));
    const ergebnis = await prueferfreigabeErteilenAction(MANDANT, EINGABE);
    expect(ergebnis).toEqual({
      ok: false,
      error: PRUEFERKONTO_TEXTE.kontoFehlt,
      errorCode: 'CONFLICT',
    });
    expect(m.revalidate).toHaveBeenCalledWith(`/staff/clients/${MANDANT}/fibu`, 'layout');
  });

  it('prüft Konto und Umfang mit dem Schema des Vertrags vor jedem Schritt', async () => {
    for (const falsch of [
      { ...EINGABE, auditorEmail: 'keine-adresse' },
      { ...EINGABE, auditorName: 'E' },
      { ...EINGABE, taxScopes: ['LOHN'] },
      { ...EINGABE, periodTo: undefined },
      { ...EINGABE, scopeKind: 'FISCAL_YEARS' },
      { ...EINGABE, reason: 'kurz' },
      { ...EINGABE, mandantId: MANDANT },
    ]) {
      expect(await prueferfreigabeErteilenAction(MANDANT, falsch)).toMatchObject({ ok: false });
    }
    expect(m.kanzleiAkteurTx).not.toHaveBeenCalled();
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('eine Prüfer-ID aus dem Formular wird ersetzt, nie übernommen', async () => {
    await prueferfreigabeErteilenAction(MANDANT, {
      ...EINGABE,
      pruefer: { id: PRUEFER, name: 'Max Mustermann' },
    });
    const body = aufrufe()[0]!.body as { pruefer: { id: string; name: string } };
    expect(body.pruefer.id).not.toBe(PRUEFER);
    expect(body.pruefer.name).toBe('Erika Beispiel');
  });
});

describe('prueferfreigabeWiderrufenAction', () => {
  it('FIBU_AUDITOR_GRANT, Freigabe und Mandant im Pfad, Begründung im Body', async () => {
    m.rufe.mockResolvedValue({
      daten: { grantId: FREIGABE, revokedAt: '2026-12-31T23:30:00.000Z' },
      requestId: 'r',
      status: 200,
    });
    expect(
      await prueferfreigabeWiderrufenAction(MANDANT, {
        grantId: FREIGABE,
        widerruf: { reason: 'Prüfung abgeschlossen' },
      }),
    ).toEqual({ ok: true, grantId: FREIGABE, revokedAt: '2026-12-31T23:30:00.000Z' });
    expect(aufrufe()).toEqual([
      {
        name: 'prueferfreigabeWiderrufen',
        params: { freigabeId: FREIGABE, mandantId: MANDANT },
        body: { reason: 'Prüfung abgeschlossen' },
        stp: 'FIBU_AUDITOR_GRANT',
      },
    ]);
    expect(m.findFirst).not.toHaveBeenCalled();
  });

  it('weist eine fehlende Begründung oder Freigabe-ID ab', async () => {
    expect(
      await prueferfreigabeWiderrufenAction(MANDANT, {
        grantId: 'keine-id',
        widerruf: { reason: 'Prüfung abgeschlossen' },
      }),
    ).toMatchObject({ ok: false });
    expect(
      await prueferfreigabeWiderrufenAction(MANDANT, {
        grantId: FREIGABE,
        widerruf: { reason: 'kurz' },
      }),
    ).toMatchObject({ ok: false });
    expect(m.rufe).not.toHaveBeenCalled();
  });
});
