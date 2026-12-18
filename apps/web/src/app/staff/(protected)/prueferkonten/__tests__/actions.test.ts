// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-STAFF-PERMISSION-001
//
// E18 (K-R17): Aktionen der Prüferkonten-Verwaltung über das echte Staff-Gate
// (staffActionGuard mit hasStaffPermission). Ohne FIBU_AUDITOR_MANAGE abgewiesen
// – auch mit FIBU_ADMIN –, mit dem Recht oder als Leitung (ADMIN, PARTNER)
// erlaubt; ohne Sitzung und als Prüferkonto (staffAuth() liefert dann keine
// Staff-Sitzung) nie. Abgewiesen wird vor Eingabeprüfung und Dienst.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: null as null | { user: Record<string, unknown> },
  aktivSetzen: vi.fn(),
  zugangNeu: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/fibu/prueferkonto-verwaltung', () => ({
  prueferkontoAktivSetzen: m.aktivSetzen,
  prueferkontoZugangNeu: m.zugangNeu,
}));

import { prueferkontoAktivSetzenAction, prueferkontoZugangNeuAction } from '../actions';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const PRUEFER = '44444444-4444-4444-8444-444444444444';
const OHNE_RECHT = 'Prüferkonten verwaltet nur, wer das Recht „Prüferkonten“ hat.';
const CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' };

function sitzung(roles: string[], permissions: string[]) {
  m.session = { user: { tenantId: TENANT, staffId: STAFF, roles, permissions } };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.session = null;
  m.aktivSetzen.mockResolvedValue({ geaendert: true });
  m.zugangNeu.mockResolvedValue({ erstpasswort: 'Ab3-einmalig' });
});

describe('Prüferkonten-Verwaltung: Recht FIBU_AUDITOR_MANAGE', () => {
  it('weist ohne das Recht ab, auch mit FIBU_ADMIN und den übrigen fibu-Rechten', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_BOOK', 'FIBU_POST', 'FIBU_ADMIN', 'PAYROLL_MANAGE']);
    expect(await prueferkontoAktivSetzenAction({ userId: PRUEFER, active: false })).toEqual({
      ok: false,
      error: OHNE_RECHT,
    });
    expect(await prueferkontoZugangNeuAction({ userId: PRUEFER })).toEqual({
      ok: false,
      error: OHNE_RECHT,
    });
    expect(m.aktivSetzen).not.toHaveBeenCalled();
    expect(m.zugangNeu).not.toHaveBeenCalled();
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('weist ohne Sitzung ab; ein Prüferkonto hat keine Staff-Sitzung', async () => {
    expect(await prueferkontoAktivSetzenAction({ userId: PRUEFER, active: true })).toEqual({
      ok: false,
      error: 'Nicht eingeloggt.',
    });
    expect(await prueferkontoZugangNeuAction({ userId: PRUEFER })).toEqual({
      ok: false,
      error: 'Nicht eingeloggt.',
    });
    expect(m.aktivSetzen).not.toHaveBeenCalled();
    expect(m.zugangNeu).not.toHaveBeenCalled();
  });

  it('erlaubt einer Mitarbeiterin mit dem zugewiesenen Recht', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_AUDITOR_MANAGE']);
    expect(await prueferkontoAktivSetzenAction({ userId: PRUEFER, active: false })).toEqual({
      ok: true,
    });
    expect(m.aktivSetzen).toHaveBeenCalledWith(CTX, PRUEFER, false);
    expect(await prueferkontoZugangNeuAction({ userId: PRUEFER })).toEqual({
      ok: true,
      initialPassword: 'Ab3-einmalig',
    });
    expect(m.zugangNeu).toHaveBeenCalledWith(CTX, PRUEFER);
    expect(m.revalidate).toHaveBeenCalledWith('/staff/prueferkonten');
    expect(m.revalidate).toHaveBeenCalledWith('/staff/admin/users');
  });

  it('erlaubt der Leitung (ADMIN, PARTNER) ohne Einzelrecht', async () => {
    for (const rolle of ['ADMIN', 'PARTNER']) {
      vi.clearAllMocks();
      m.aktivSetzen.mockResolvedValue({ geaendert: true });
      sitzung([rolle], []);
      expect(await prueferkontoAktivSetzenAction({ userId: PRUEFER, active: true }), rolle).toEqual(
        { ok: true },
      );
      expect(m.aktivSetzen, rolle).toHaveBeenCalledTimes(1);
    }
  });

  it('prüft die Eingabe erst nach dem Gate und nie weiter als das Schema', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_AUDITOR_MANAGE']);
    for (const falsch of [
      { userId: 'keine-id', active: false },
      { userId: PRUEFER, active: 'nein' },
      { userId: PRUEFER, active: false, tenantId: TENANT },
    ]) {
      expect(await prueferkontoAktivSetzenAction(falsch)).toMatchObject({ ok: false });
    }
    expect(await prueferkontoZugangNeuAction({ userId: PRUEFER, passwort: 'x' })).toMatchObject({
      ok: false,
    });
    expect(m.aktivSetzen).not.toHaveBeenCalled();
    expect(m.zugangNeu).not.toHaveBeenCalled();
  });

  it('gibt Fachfehler des Dienstes als Meldung zurück', async () => {
    sitzung(['EMPLOYEE'], ['FIBU_AUDITOR_MANAGE']);
    const { ActionError } = await import('@/server/actions/action-error');
    m.zugangNeu.mockRejectedValue(new ActionError('Prüferkonto nicht gefunden.', 'NOT_FOUND'));
    expect(await prueferkontoZugangNeuAction({ userId: PRUEFER })).toEqual({
      ok: false,
      error: 'Prüferkonto nicht gefunden.',
      errorCode: 'NOT_FOUND',
    });
  });
});
