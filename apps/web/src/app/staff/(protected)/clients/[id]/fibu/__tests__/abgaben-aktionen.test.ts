// Fachkatalog: FIBU-ELSTER-USTVA-001
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
// Fachkatalog: FIBU-AKTEUR-001
//
// F6 (ADR 0016 Punkt 5): Server-Actions der Abgaben (`_aktionen/abgaben.ts`)
// mit dem echten Ablauf von fibuKanzleiAktion und server/fibu/elster.ts. Gate,
// Akteur, erneute Anmeldung und Dienst sind gemockt, ebenso Bridge,
// Datenschutzhinweis, Drossel und Übermittlungsprotokoll. Geprüft:
// - ELSTER: erneute Anmeldung FIBU_ELSTER_SUBMIT in der Transaktion vor
//   Drossel, Datenschutzhinweis und Steuerdaten; genau ein Aufruf mit `stp`
//   (elsterVorgangEroeffnen) und nur `{ mode }` im Body; keine Steuernummer an
//   fibu; Bridge erst nach dem Protokoll und außerhalb jeder Transaktion.
// - Ohne Bridge, ohne Kenntnisnahme, gedrosselt oder ohne Steuernummer: kein
//   Aufruf an fibu (die Transaktion mit der Bestätigung rollt zurück).
// - Prüfvermerk ohne erneute Anmeldung; Nachholen ohne `stp`.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  offeneTx: 0,
  rufe: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  erneuteAnmeldungTx: vi.fn(),
  privacy: vi.fn(),
  rateLimit: vi.fn(),
  elsterKonfiguriert: true,
  ustva: vi.fn(),
  anlegen: vi.fn(),
  ergebnis: vi.fn(),
  rueckmeldung: vi.fn(),
  record: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  tx: {} as Record<string, unknown>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.record } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    staffAction: createActionRunner(async () => ({
      ok: true,
      session: { user: { tenantId: TENANT, staffId: STAFF } },
      ctx: CTX,
      tenantId: TENANT,
      staffId: STAFF,
    })),
  };
});
vi.mock('@/server/actions/portal-action', () => ({ portalAction: vi.fn() }));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.reihenfolge.push(`tx:start:${(ctx as { actorType: string }).actorType}`);
    m.offeneTx += 1;
    try {
      return await fn(m.tx);
    } finally {
      m.offeneTx -= 1;
      m.reihenfolge.push('tx:ende');
    }
  },
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({
    rufe: async (endpunkt: { name: string }, ...rest: unknown[]) => {
      m.reihenfolge.push(`rufe:${endpunkt.name}`);
      return m.rufe(endpunkt, ...rest);
    },
  }),
  assertFibuAktivTx: async () => {
    m.reihenfolge.push('assertFibuAktivTx');
  },
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  kanzleiAkteurTx: async (...args: unknown[]) => {
    m.reihenfolge.push('kanzleiAkteurTx');
    return m.kanzleiAkteurTx(...args);
  },
  erneuteAnmeldungTx: async (...args: unknown[]) => {
    m.reihenfolge.push(`erneuteAnmeldungTx:${String(args[3])}`);
    return m.erneuteAnmeldungTx(...args);
  },
}));
vi.mock('@/server/elster/privacy-notice', () => ({
  requireElsterPrivacyAcknowledgementTx: async (...args: unknown[]) => {
    m.reihenfolge.push('datenschutzhinweis');
    return m.privacy(...args);
  },
}));
vi.mock('@/server/elster/privacy-actions', () => ({}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async (...args: unknown[]) => {
    m.reihenfolge.push('drossel');
    return m.rateLimit(...args);
  },
}));
vi.mock('@/server/settings/tenant-settings', () => ({
  readSellerInfoTx: async () => ({
    name: 'Beispiel GmbH',
    street: 'Musterweg 1',
    postalCode: '12345',
    city: 'Musterstadt',
    phone: null,
    email: null,
  }),
}));
vi.mock('@taxtronik/elster', async (original) => ({
  ...(await original<typeof import('@taxtronik/elster')>()),
  isElsterConfigured: () => m.elsterKonfiguriert,
  ElsterBridgeClient: class {
    async ustva(...args: unknown[]) {
      m.reihenfolge.push(`bridge:tx=${m.offeneTx}`);
      return m.ustva(...args);
    }
  },
}));
vi.mock('@taxtronik/db/elster-uebermittlung', async (original) => ({
  ...(await original<typeof import('@taxtronik/db/elster-uebermittlung')>()),
  legeElsterUebermittlungAn: async (...args: unknown[]) => {
    m.reihenfolge.push('protokoll:anlegen');
    return m.anlegen(...args);
  },
  protokolliereElsterErgebnis: async (...args: unknown[]) => {
    m.reihenfolge.push('protokoll:ergebnis');
    return m.ergebnis(...args);
  },
  protokolliereFibuRueckmeldung: async (...args: unknown[]) => {
    m.reihenfolge.push('protokoll:rueckmeldung');
    return m.rueckmeldung(...args);
  },
}));

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { ActionError } from '@/server/actions/action-error';
import { StepUpRequiredError } from '@/server/auth/step-up-grant';
import { ELSTER_TEXTE } from '@/server/fibu/elster';
import {
  elsterRueckmeldungNachholenAction,
  elsterUebermittelnAction,
  pruefvermerkSetzenAction,
} from '../_aktionen/abgaben';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const ABGABE = '44444444-4444-4444-8444-444444444444';
const VORGANG = '55555555-5555-4555-8555-555555555555';
const UEBERMITTLUNG = '66666666-6666-4666-8666-666666666666';
const REGISTRIERUNG = '77777777-7777-4777-8777-777777777777';
const GRANT = '88888888-8888-4888-8888-888888888888';
const STEUERNUMMER = '9198011310010';
const CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' };
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: ['buchen', 'festschreiben'],
  ltg: false,
  cli: { id: MANDANT },
};
const STP = { akt: 'FIBU_ELSTER_SUBMIT', gid: GRANT, zt: 1_800_000_000 };

const ANTWORTEN: Record<string, unknown> = {
  elsterVorgangEroeffnen: {
    vorgangId: VORGANG,
    snapshotId: ABGABE,
    returnType: 'VAT_ADVANCE',
    period: '2026-11',
    kennzahlen: { Kz81: '1000', Kz83: '190.00' },
    payloadSha256: 'a'.repeat(64),
    hinweise: [],
  },
  elsterErgebnisMelden: { vorgangId: VORGANG, status: 'VALIDATED', snapshotStatus: 'REVIEWED' },
  abgabePruefvermerkSetzen: { status: 'REVIEWED', reviewedAt: '2026-12-17T10:00:00.000Z' },
  abgabeLesen: { elster: [{ id: VORGANG, status: 'REQUESTED' }] },
};

function aufrufe() {
  return m.rufe.mock.calls.map((c) => ({
    name: (c[0] as { name: string }).name,
    ...(c[1] as { params: unknown; body?: unknown; akteur: { stp?: unknown } }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge.length = 0;
  m.offeneTx = 0;
  m.elsterKonfiguriert = true;
  m.tx = {
    clientTaxRegistration: {
      findFirst: vi.fn().mockResolvedValue({ id: REGISTRIERUNG, numberElster: STEUERNUMMER }),
    },
    client: {
      findFirst: vi.fn().mockResolvedValue({
        name: 'Anna Muster',
        street: 'Beispielstraße 2',
        postalCode: '54321',
        city: 'Musterdorf',
      }),
    },
    elsterUebermittlung: { findFirst: vi.fn() },
  };
  m.kanzleiAkteurTx.mockResolvedValue(AKTEUR);
  m.erneuteAnmeldungTx.mockImplementation(async (_tx, _g, akteur: object, akt: string) => ({
    ...akteur,
    stp: { ...STP, akt },
  }));
  m.rateLimit.mockResolvedValue({ ok: true });
  m.rufe.mockImplementation(async (endpunkt: { name: string }) => ({
    daten: ANTWORTEN[endpunkt.name],
    requestId: 'r',
    status: 200,
  }));
  m.ustva.mockResolvedValue({
    ok: true,
    returnCode: 0,
    errorText: null,
    result: null,
    serverantwort: null,
    meldungen: [],
    modus: 'validieren',
    datenartVersion: 'UStVA_2026',
    nutzdatenTicket: 'abc',
  });
  m.anlegen.mockResolvedValue({ id: UEBERMITTLUNG, createdAt: new Date() });
  m.ergebnis.mockResolvedValue({ id: 'e1', erfasstAm: new Date() });
  m.rueckmeldung.mockResolvedValue({ id: 'e2', erfasstAm: new Date() });
});

describe('elsterUebermittelnAction (FIBU-ELSTER-USTVA-001)', () => {
  it('erneute Anmeldung vor den Prüfungen der Konsole; ein Aufruf mit stp; Bridge danach', async () => {
    const ergebnis = await elsterUebermittelnAction(MANDANT, {
      abgabeId: ABGABE,
      mode: 'VALIDATE',
    });
    expect(ergebnis).toMatchObject({
      ok: true,
      status: 'VALIDATED',
      rueckmeldung: 'ANGENOMMEN',
      uebermittlungId: UEBERMITTLUNG,
    });
    expect(m.reihenfolge).toEqual([
      'tx:start:STAFF',
      'assertFibuAktivTx',
      'kanzleiAkteurTx',
      'erneuteAnmeldungTx:FIBU_ELSTER_SUBMIT',
      'drossel',
      'drossel',
      'datenschutzhinweis',
      'tx:ende',
      'rufe:elsterVorgangEroeffnen',
      'tx:start:STAFF',
      'protokoll:anlegen',
      'tx:ende',
      'bridge:tx=0',
      'tx:start:STAFF',
      'protokoll:ergebnis',
      'tx:ende',
      'rufe:elsterErgebnisMelden',
      'tx:start:STAFF',
      'protokoll:rueckmeldung',
      'tx:ende',
    ]);
    const [eroeffnen, melden] = aufrufe();
    expect(eroeffnen).toEqual({
      name: 'elsterVorgangEroeffnen',
      params: { abgabeId: ABGABE, mandantId: MANDANT },
      body: { mode: 'VALIDATE' },
      akteur: { ...AKTEUR, stp: STP },
    });
    expect(melden!.akteur).toEqual(AKTEUR);
    expect(aufrufe().filter((a) => a.akteur.stp !== undefined)).toHaveLength(1);
    expect(JSON.stringify(m.rufe.mock.calls)).not.toContain(STEUERNUMMER);
    // Prüfeinträge über den Audit-Weg der Konsole.
    expect(typeof m.anlegen.mock.calls[0]![1]).toBe('function');
    await m.anlegen.mock.calls[0]![1](m.tx, { action: 'x' });
    expect(m.record).toHaveBeenCalledWith(m.tx, { action: 'x' });
  });

  it('ohne Bridge: weder Bestätigung eingelöst noch fibu gerufen', async () => {
    m.elsterKonfiguriert = false;
    expect(await elsterUebermittelnAction(MANDANT, { abgabeId: ABGABE, mode: 'VALIDATE' })).toEqual(
      { ok: false, error: ELSTER_TEXTE.nichtKonfiguriert, errorCode: 'FORBIDDEN' },
    );
    expect(m.reihenfolge).toEqual([]);
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('ohne Kenntnisnahme, gedrosselt oder ohne Steuernummer: kein Aufruf an fibu', async () => {
    m.privacy.mockRejectedValueOnce(new ActionError('Bitte zuerst den Datenschutzhinweis lesen.'));
    expect(
      await elsterUebermittelnAction(MANDANT, { abgabeId: ABGABE, mode: 'VALIDATE' }),
    ).toMatchObject({ ok: false, error: 'Bitte zuerst den Datenschutzhinweis lesen.' });

    m.rateLimit.mockResolvedValueOnce({ ok: false });
    expect(
      await elsterUebermittelnAction(MANDANT, { abgabeId: ABGABE, mode: 'VALIDATE' }),
    ).toMatchObject({ ok: false, error: ELSTER_TEXTE.gedrosselt, errorCode: 'RATE_LIMITED' });

    (
      m.tx.clientTaxRegistration as { findFirst: ReturnType<typeof vi.fn> }
    ).findFirst.mockResolvedValueOnce({ id: REGISTRIERUNG, numberElster: null });
    expect(
      await elsterUebermittelnAction(MANDANT, { abgabeId: ABGABE, mode: 'VALIDATE' }),
    ).toMatchObject({ ok: false, error: ELSTER_TEXTE.keineSteuernummer });

    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.ustva).not.toHaveBeenCalled();
  });

  it('fehlende Bestätigung: STEP_UP_REQUIRED, nichts weiter', async () => {
    m.erneuteAnmeldungTx.mockRejectedValueOnce(new StepUpRequiredError('FIBU_ELSTER_SUBMIT'));
    const ergebnis = await elsterUebermittelnAction(MANDANT, {
      abgabeId: ABGABE,
      mode: 'VALIDATE',
    });
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'STEP_UP_REQUIRED' });
    expect(m.reihenfolge).not.toContain('datenschutzhinweis');
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('weist Eingaben ohne passenden Testmerker und Echtübermittlung ab', async () => {
    for (const eingabe of [
      { abgabeId: ABGABE, mode: 'TEST' },
      { abgabeId: ABGABE, mode: 'PRODUCTION' },
      { abgabeId: ABGABE, mode: 'VALIDATE', steuernummer: STEUERNUMMER },
    ]) {
      expect(await elsterUebermittelnAction(MANDANT, eingabe)).toMatchObject({
        ok: false,
        errorCode: 'VALIDATION_ERROR',
      });
    }
    expect(m.reihenfolge).toEqual([]);
  });
});

describe('Prüfvermerk und Nachholen', () => {
  it('Prüfvermerk: Pfad mit Abgabe, ohne Body und ohne erneute Anmeldung', async () => {
    expect(await pruefvermerkSetzenAction(MANDANT, { abgabeId: ABGABE })).toEqual({
      ok: true,
      status: 'REVIEWED',
      reviewedAt: '2026-12-17T10:00:00.000Z',
    });
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(aufrufe()).toEqual([
      {
        name: ENDPUNKTE.abgabePruefvermerkSetzen.name,
        params: { abgabeId: ABGABE, mandantId: MANDANT },
        akteur: AKTEUR,
      },
    ]);
    expect(await pruefvermerkSetzenAction(MANDANT, { abgabeId: 'x' })).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
    });
  });

  it('Nachholen: ohne stp, protokolliertes Ergebnis an fibu, Rückmeldung ins Protokoll', async () => {
    (
      m.tx.elsterUebermittlung as { findFirst: ReturnType<typeof vi.fn> }
    ).findFirst.mockResolvedValue({
      id: UEBERMITTLUNG,
      fibuAbgabeId: ABGABE,
      fibuVorgangId: VORGANG,
      taxNumberSnapshot: STEUERNUMMER,
      ereignisse: [
        {
          art: 'ERGEBNIS',
          status: 'VALIDATED',
          returnCode: 0,
          meldung: null,
          transferKennung: null,
        },
      ],
    });
    expect(
      await elsterRueckmeldungNachholenAction(MANDANT, { uebermittlungId: UEBERMITTLUNG }),
    ).toEqual({ ok: true, rueckmeldung: 'ANGENOMMEN' });
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(aufrufe().map((a) => [a.name, a.akteur.stp])).toEqual([
      ['abgabeLesen', undefined],
      ['elsterErgebnisMelden', undefined],
    ]);
    expect(m.rueckmeldung).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.rufe.mock.calls)).not.toContain(STEUERNUMMER);
  });

  it('Nachholen bei weiter gestörtem Dienst: Fehlerergebnis, nichts protokolliert', async () => {
    const { FibuNichtVerfuegbar } = await import('@taxtronik/fibu-client');
    (
      m.tx.elsterUebermittlung as { findFirst: ReturnType<typeof vi.fn> }
    ).findFirst.mockResolvedValue({
      id: UEBERMITTLUNG,
      fibuAbgabeId: ABGABE,
      fibuVorgangId: VORGANG,
      taxNumberSnapshot: STEUERNUMMER,
      ereignisse: [
        {
          art: 'ERGEBNIS',
          status: 'VALIDATED',
          returnCode: 0,
          meldung: null,
          transferKennung: null,
        },
      ],
    });
    m.rufe.mockImplementation(async (endpunkt: { name: string }) => {
      if (endpunkt.name === 'elsterErgebnisMelden') throw new FibuNichtVerfuegbar('TRANSPORT');
      return { daten: ANTWORTEN[endpunkt.name], requestId: 'r', status: 200 };
    });
    expect(
      await elsterRueckmeldungNachholenAction(MANDANT, { uebermittlungId: UEBERMITTLUNG }),
    ).toEqual({ ok: false, error: ELSTER_TEXTE.nachholenOffen, errorCode: 'INTERNAL_ERROR' });
    expect(m.rueckmeldung).not.toHaveBeenCalled();
  });
});
