// Fachkatalog: ACCESS-CLIENT-MODE-001
// Aktionen auf einem Datensatz: Reihenfolge (Gate → Eingabe → laden → Mandant →
// Änderung → Seiten → Nacharbeit) und die beiden Angaben, die der Typ verlangt.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import type { RecordedEvent } from '@taxtronik/evidence';

const h = vi.hoisted(() => {
  const schritte: string[] = [];
  const merke = (name: string) => (wert?: unknown) => {
    schritte.push(wert === undefined ? name : `${name} ${String(wert)}`);
  };
  return {
    schritte,
    merke,
    guard: vi.fn(),
    zugriff: vi.fn(),
    withTenantContext: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: h.merke('neu') }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/auth/rbac', () => ({ assertClientAccessTx: h.zugriff }));
vi.mock('@/server/actions/staff-action', async () => ({
  staffAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(h.guard),
}));

import { ActionError, ForbiddenError } from '../action-error';
import {
  datensatzAktion,
  neuanlageAktion,
  OHNE_MANDANT,
  type Aenderung,
  type Datensatzart,
} from '../datensatz-aktion';

type Satz = { clientId: string | null };

const beleg = {} as RecordedEvent;
const laden = vi.fn<Datensatzart<Satz>['laden']>();
const ART: Datensatzart<Satz> = {
  modul: 'reminders',
  unbekannt: 'Probe nicht gefunden.',
  laden,
  mandant: ({ clientId }) => clientId ?? OHNE_MANDANT,
  seiten: ['/staff/probe'],
};
const parse = () => ({ ok: true as const, data: { id: 'p1', titel: 'Muster' } });
const danach = async () => h.merke('danach')();
const aendern = vi.fn(async (): Promise<Aenderung> => {
  h.merke('aendern')();
  return { protokoll: beleg, danach };
});

beforeEach(() => {
  vi.clearAllMocks();
  h.schritte.length = 0;
  h.guard.mockImplementation(async (optionen: unknown) => {
    h.merke('gate')(JSON.stringify(optionen));
    return { ok: true, ctx: {}, session: 'sitzung' };
  });
  h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    h.merke('tx')();
    const wert = await fn('tx');
    h.merke('commit')();
    return wert;
  });
  h.zugriff.mockImplementation(async (_tx: unknown, _session: unknown, id: string) =>
    h.merke('zugriff')(id),
  );
  laden.mockImplementation(async () => {
    h.merke('laden')();
    return { clientId: 'm1' };
  });
});

describe('datensatzAktion', () => {
  it('prüft den Mandanten vor der Änderung und lädt die Seiten nach dem Commit neu', async () => {
    const guard = { requirePermission: 'ABSENCE_DECIDE' } as const;
    await expect(datensatzAktion(ART, { guard, parse, aendern })).resolves.toEqual({ ok: true });
    expect(h.schritte).toEqual([
      'gate {"requirePermission":"ABSENCE_DECIDE","module":"reminders"}',
      'tx',
      'laden',
      'zugriff m1',
      'aendern',
      'commit',
      'neu /staff/probe',
      'neu /staff/clients/m1',
      'danach',
    ]);
    expect(aendern).toHaveBeenCalledWith(
      'tx',
      { g: expect.objectContaining({ session: 'sitzung' }), id: 'p1', satz: { clientId: 'm1' } },
      { id: 'p1', titel: 'Muster' },
    );
  });

  it('ändert nichts ohne Datensatz oder Zugriff und lädt keine Seite neu', async () => {
    laden.mockResolvedValueOnce(null);
    await expect(datensatzAktion(ART, { parse, aendern })).resolves.toEqual({
      ok: false,
      error: 'Probe nicht gefunden.',
    });
    expect(h.zugriff).not.toHaveBeenCalled();
    h.zugriff.mockRejectedValueOnce(new ForbiddenError('Kein Zugriff auf diesen Mandanten.'));
    await expect(datensatzAktion(ART, { parse, aendern })).resolves.toEqual({
      ok: false,
      error: 'Kein Zugriff auf diesen Mandanten.',
    });
    expect(aendern).not.toHaveBeenCalled();
    expect(h.schritte.filter((s) => /^(?:neu|commit|danach)/.test(s))).toEqual([]);
  });

  it('prüft ohne Mandant keinen Zugriff und lädt keine Mandantenakte neu', async () => {
    laden.mockResolvedValueOnce({ clientId: null });
    await expect(datensatzAktion(ART, { parse, aendern })).resolves.toEqual({ ok: true });
    expect(h.zugriff).not.toHaveBeenCalled();
    expect(h.schritte.filter((s) => s.startsWith('neu'))).toEqual(['neu /staff/probe']);
  });

  it('öffnet bei ungültiger Eingabe keine Transaktion', async () => {
    const fehler = { ok: false, error: 'Ungültig.', errorCode: 'VALIDATION_ERROR' } as const;
    const abgelehnt = await datensatzAktion(ART, { parse: () => fehler, aendern });
    expect(abgelehnt).toEqual(fehler);
    expect(h.withTenantContext).not.toHaveBeenCalled();
  });

  it('gibt die Nutzlast zurück und ordnet Fehler über onError ein', async () => {
    await expect(
      datensatzAktion(ART, {
        parse,
        aendern: async () => ({ protokoll: beleg, ergebnis: { nummer: 7 } }),
      }),
    ).resolves.toEqual({ ok: true, nummer: 7 });
    await expect(
      datensatzAktion(ART, {
        parse,
        aendern: async () => {
          throw new ActionError('intern');
        },
        onError: () => ({ ok: false, error: 'außen' }),
      }),
    ).resolves.toEqual({ ok: false, error: 'außen' });
  });
});

describe('neuanlageAktion', () => {
  const anlegen = vi.fn(async (): Promise<Aenderung> => ({ protokoll: beleg }));

  it('prüft den Mandanten der Eingabe vor dem Anlegen', async () => {
    h.zugriff.mockRejectedValueOnce(new ForbiddenError('Kein Zugriff auf diesen Mandanten.'));
    const abgelehnt = await neuanlageAktion(ART, { parse, mandant: () => 'm2', anlegen });
    expect(abgelehnt).toMatchObject({ ok: false });
    expect(anlegen).not.toHaveBeenCalled();

    await neuanlageAktion(ART, { parse, mandant: () => 'm2', anlegen });
    expect(anlegen).toHaveBeenCalledOnce();
    expect(h.schritte.slice(-3)).toEqual(['commit', 'neu /staff/probe', 'neu /staff/clients/m2']);
  });
});

// Geprüft von tsc: Fällt eine Pflicht weg, meldet es die Direktive als unbenutzt.
describe('Typen', () => {
  it('Mandantenbezug und Protokoll fehlen nicht unbemerkt', () => {
    const { mandant: _mandant, ...ohneMandant } = ART;
    // @ts-expect-error Eine Datensatzart nennt ihren Mandantenbezug.
    const artOhne: Datensatzart<Satz> = ohneMandant;
    // @ts-expect-error Eine nullbare Spalte allein entscheidet nichts.
    const artNull: Datensatzart<Satz> = { ...ART, mandant: ({ clientId }) => clientId };
    const anlage = { parse, anlegen: async () => ({ protokoll: beleg }) };
    // @ts-expect-error Eine Neuanlage nennt den Mandanten ihrer Eingabe.
    const neuOhne = () => neuanlageAktion(ART, anlage);

    const pruefe = (_aendern: (tx: TxClient) => Promise<Aenderung>) => undefined;
    // @ts-expect-error Eine Änderung nennt ihren Audit-Eintrag oder den Grund, warum er fehlt.
    pruefe(async () => ({}));
    // @ts-expect-error Ein leerer Audit-Aufruf ist kein Beleg.
    pruefe(async () => ({ protokoll: undefined }));
    // @ts-expect-error Dasselbe direkt an der Aktion.
    const aktionOhne = () => datensatzAktion(ART, { parse, aendern: async () => ({}) });

    expect([artOhne, artNull, neuOhne, aktionOhne]).toHaveLength(4);
  });
});
