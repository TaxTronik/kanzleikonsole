// Fachkatalog: FIBU-NACHWEIS-001, FIBU-AKTEUR-001
// FP-A9-10: „Erneut übergeben“ und „Erledigt“ der Arbeitsliste, FP-A7-17: „Erledigt“ an
// einem Hinweis zu einem Kontoauszug. Alle laufen über
// fibuKanzleiAktion (Gate mit Modul, Zugriff auf den Mandanten), verlangen ein
// Recht der Finanzbuchführung und rufen fibu nicht. Was vermerkt wird, prüft
// uebergabe-db.test.ts an der Datenbank.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  akteur: vi.fn(),
  rufe: vi.fn(),
  anfordern: vi.fn(),
  erledigen: vi.fn(),
  hinweisErledigen: vi.fn(),
  revalidate: vi.fn(),
  tx: {},
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }));
vi.mock('@/server/actions/staff-action', async (original) => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    ...(await original<typeof import('@/server/actions/staff-action')>()),
    staffAction: createActionRunner(async () => ({
      ok: true,
      session: {},
      ctx: { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' },
      tenantId: TENANT,
      staffId: STAFF,
    })),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(m.tx),
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({ rufe: m.rufe }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  kanzleiAkteurTx: m.akteur,
}));
vi.mock('@/server/fibu/uebergabe', () => ({
  uebergabeAnfordernTx: m.anfordern,
  ablehnungErledigenTx: m.erledigen,
  auszugshinweisErledigenTx: m.hinweisErledigen,
}));

import { ActionError } from '@/server/actions/action-error';
import { FibuAkteurVerweigert } from '@/server/fibu/akteur';
import { FIBU_AKTION_TEXTE, FIBU_KEIN_RECHT } from '@/server/fibu/zustand';
import {
  auszugshinweisErledigenAction,
  belegErledigenAction,
  belegErneutUebergebenAction,
} from '../actions';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const BINDUNG = '44444444-4444-4444-8444-444444444444';
const BEZUG = { tenantId: TENANT, mandantId: MANDANT, bindungId: BINDUNG };

function formular(bindungId = BINDUNG): FormData {
  const daten = new FormData();
  daten.set('bindungId', bindungId);
  return daten;
}

beforeEach(() => {
  vi.resetAllMocks();
  m.akteur.mockResolvedValue({ rechte: ['buchen'], cli: { id: MANDANT } });
});

describe('Aktionen an nicht übergebenen Belegen', () => {
  it('vermerkt am Beleg des geprüften Mandanten und lädt die Arbeitsliste neu, ohne fibu zu rufen', async () => {
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toEqual({ ok: true });
    expect(m.akteur).toHaveBeenCalledWith(m.tx, expect.anything(), { mandantId: MANDANT });
    expect(m.anfordern).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({ staffId: STAFF }),
      BEZUG,
    );
    expect(await belegErledigenAction(MANDANT, null, formular())).toEqual({ ok: true });
    expect(m.erledigen).toHaveBeenCalledWith(m.tx, expect.objectContaining({ staffId: STAFF }), {
      ...BEZUG,
      personId: STAFF,
    });
    expect(await auszugshinweisErledigenAction(MANDANT, null, formular())).toEqual({ ok: true });
    expect(m.hinweisErledigen).toHaveBeenCalledWith(m.tx, expect.anything(), {
      ...BEZUG,
      personId: STAFF,
    });
    expect(m.revalidate).toHaveBeenCalledWith('/staff/fibu', 'layout');
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('ohne fibu-Recht, ohne Zugriff auf den Mandanten oder mit ungültiger Kennung: kein Vermerk', async () => {
    m.akteur.mockResolvedValueOnce({ rechte: [], cli: { id: MANDANT } });
    expect(await belegErledigenAction(MANDANT, null, formular())).toMatchObject({
      ok: false,
      error: FIBU_KEIN_RECHT.RECHT_FEHLT,
    });
    m.akteur.mockResolvedValueOnce({ rechte: [], cli: { id: MANDANT } });
    expect(await auszugshinweisErledigenAction(MANDANT, null, formular())).toMatchObject({
      ok: false,
    });
    m.akteur.mockRejectedValueOnce(new FibuAkteurVerweigert('KEIN_MANDANTENZUGRIFF'));
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toMatchObject({
      ok: false,
      error: FIBU_AKTION_TEXTE.keinZugriff,
    });
    expect(await belegErneutUebergebenAction(MANDANT, null, formular('x'))).toMatchObject({
      ok: false,
    });
    expect(m.anfordern).not.toHaveBeenCalled();
    expect(m.erledigen).not.toHaveBeenCalled();
    expect(m.hinweisErledigen).not.toHaveBeenCalled();
  });

  it('zeigt den überholten Stand als Meldung', async () => {
    m.anfordern.mockRejectedValueOnce(new ActionError('Dieser Beleg hat einen anderen Stand.'));
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toMatchObject({
      ok: false,
      error: 'Dieser Beleg hat einen anderen Stand.',
    });
  });
});
