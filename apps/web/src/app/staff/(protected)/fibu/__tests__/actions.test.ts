// Fachkatalog: FIBU-NACHWEIS-001, FIBU-AKTEUR-001
// FP-A9-10: „Erneut übergeben“ und „Erledigt“ der Arbeitsliste, FP-A7-17: „Erledigt“ an
// einem Hinweis zu einem Kontoauszug. Alle laufen über
// fibuKanzleiAktion (Gate mit Modul, Zugriff auf den Mandanten), verlangen ein
// Recht der Finanzbuchführung und rufen fibu nicht. „Erneut übergeben“ stellt nach dem
// Vermerk den Auftrag an den Worker, auch ohne Redis gelingt die Aktion (D2). Was
// vermerkt wird, prüft uebergabe-db.test.ts an der Datenbank.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  akteur: vi.fn(),
  rufe: vi.fn(),
  anfordern: vi.fn(),
  erledigen: vi.fn(),
  hinweisErledigen: vi.fn(),
  revalidate: vi.fn(),
  inTransaktion: false,
  add: vi.fn(),
  remove: vi.fn(),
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
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.inTransaktion = true;
    try {
      return await fn(m.tx);
    } finally {
      m.inTransaktion = false;
    }
  },
}));
vi.mock('@/server/jobs/bullmq', () => ({
  WEB_QUEUE_TIMEOUT_MS: 20,
  getWebQueue: () => ({ add: m.add, remove: m.remove }),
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
const AUFTRAG = {
  tenantId: TENANT,
  mandantId: MANDANT,
  dokumentId: '55555555-5555-4555-8555-555555555555',
  versionId: '66666666-6666-4666-8666-666666666666',
  sha256: 'ab'.repeat(32),
  zweck: 'TAXONE_EINGANG',
  vonArt: 'MANDANT',
  vonId: '77777777-7777-4777-8777-777777777777',
};
const JOB_ID = `fibu-beleg-${AUFTRAG.versionId}-TAXONE_EINGANG`;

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

  it('D2: „Erneut übergeben“ startet die Übergabe sofort, nach dem Vermerk und nur für diesen Beleg', async () => {
    m.anfordern.mockResolvedValueOnce(AUFTRAG);
    const schritte: string[] = [];
    m.remove.mockImplementation(async () => {
      schritte.push(m.inTransaktion ? 'remove in der Transaktion' : 'remove');
      return 1;
    });
    m.add.mockImplementation(async () => {
      schritte.push(m.inTransaktion ? 'add in der Transaktion' : 'add');
    });
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toEqual({ ok: true });
    // Der gescheiterte Auftrag mit derselben ID hielte den neuen sonst sieben Tage auf.
    expect(schritte).toEqual(['remove', 'add']);
    expect(m.remove).toHaveBeenCalledWith(JOB_ID);
    expect(m.add).toHaveBeenCalledWith(
      'einreichen',
      AUFTRAG,
      expect.objectContaining({ jobId: JOB_ID, attempts: 8 }),
    );
    expect(await belegErledigenAction(MANDANT, null, formular())).toEqual({ ok: true });
    expect(m.add).toHaveBeenCalledTimes(1);
  });

  it('D2: ohne Redis gelingt die Aktion, der Vermerk reicht für den nächsten Lauf', async () => {
    m.anfordern.mockResolvedValue(AUFTRAG);
    m.remove.mockRejectedValueOnce(new Error('Redis fort'));
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toEqual({ ok: true });
    // Redis antwortet gar nicht.
    m.remove.mockResolvedValueOnce(1);
    m.add.mockReturnValueOnce(new Promise(() => undefined));
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toEqual({ ok: true });
    expect(m.anfordern).toHaveBeenCalledTimes(2);
    expect(m.revalidate).toHaveBeenCalledWith('/staff/fibu', 'layout');
  });

  it('D2: ohne Urheber gibt es keinen Auftrag, ohne Vermerk auch nicht', async () => {
    m.anfordern.mockResolvedValueOnce(null);
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toEqual({ ok: true });
    m.anfordern.mockRejectedValueOnce(new ActionError('Dieser Beleg hat einen anderen Stand.'));
    expect(await belegErneutUebergebenAction(MANDANT, null, formular())).toMatchObject({
      ok: false,
    });
    expect(m.remove).not.toHaveBeenCalled();
    expect(m.add).not.toHaveBeenCalled();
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
