// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-AKTEUR-001
// F5 (ADR 0016): Client einmal je Prozess, Gate „Modul an UND Deployment
// aktiv“ (istFibuAktiv), nur Personen-Akteure in der Web-App, und Ende zu Ende:
// Die Bestätigung im Header ist mit dem Schlüssel aus getFibuConfig() signiert
// und besteht die Prüfung des Vertrags (`pruefeAkteur`) mit genau den Claims
// der Konsole, auch `stp` (Vertragsregel FIBU-POST-STEPUP-001).
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { FibuUngueltig } from '@taxtronik/fibu-client';
import { AKTEUR_HEADER, ENDPUNKTE, bodySha256, pruefeAkteur } from '@taxtronik/fibu-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const modules = vi.hoisted(() => ({ readModules: vi.fn(), readModulesTx: vi.fn() }));
vi.mock('@/server/settings/modules', () => modules);

import {
  FibuInaktivError,
  assertFibuAktiv,
  assertFibuAktivTx,
  fibuAktivTx,
  fibuClient,
  fibuDienstZuruecksetzen,
  fibuKonfiguriert,
  istFibuAktiv,
} from '../dienst';

const ORIGINAL = process.env;
const tx = {} as never;
const ctx = { tenantId: 't', actorId: 's', actorType: 'STAFF' } as const;
const TENANT = '7a1e0000-0000-4000-8000-00000000d3e0';
const STAFF = 'c1000000-0000-4000-8000-0000000000aa';
const MANDANT = 'c2000000-0000-4000-8000-0000000000bb';

const SCHLUESSEL = generateKeyPairSync('ed25519');

function konfiguriert() {
  process.env = {
    ...ORIGINAL,
    NODE_ENV: 'test',
    FIBU_DEPLOYMENT: 'managed',
    FIBU_URL: 'http://fibu-api:3300',
    FIBU_SERVICE_TOKEN: randomBytes(32).toString('base64url'),
    FIBU_ACTOR_PRIVATE_KEY: SCHLUESSEL.privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .toString('base64'),
    FIBU_ACTOR_KEY_ID: 'kk-1',
  };
}

beforeEach(() => {
  fibuDienstZuruecksetzen();
  process.env = { ...ORIGINAL, FIBU_DEPLOYMENT: '' };
});
afterEach(() => {
  process.env = ORIGINAL;
  fibuDienstZuruecksetzen();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('istFibuAktiv', () => {
  it('ist nur mit Modul an UND Konfiguration aktiv', () => {
    const config = {} as never;
    expect(istFibuAktiv(true, config)).toBe(true);
    expect(istFibuAktiv(true, null)).toBe(false);
    expect(istFibuAktiv(false, config)).toBe(false);
    expect(istFibuAktiv(undefined as never, config)).toBe(false);
  });
});

describe('fibuClient', () => {
  it('liefert null bei FIBU_DEPLOYMENT=disabled', () => {
    expect(fibuClient()).toBeNull();
    expect(fibuKonfiguriert()).toBe(false);
  });

  it('baut den Client einmal je Prozess (Schlüssel einmal geladen), ohne Geheimnisse in JSON', () => {
    konfiguriert();
    const client = fibuClient();
    expect(client).not.toBeNull();
    expect(fibuClient()).toBe(client);
    expect(fibuKonfiguriert()).toBe(true);
    expect(JSON.stringify(client)).toBe('{"origin":"http://fibu-api:3300","kid":"kk-1"}');
  });

  it('signiert keinen Systemakteur: den bildet allein der Worker', async () => {
    konfiguriert();
    const fehler = await fibuClient()!
      .rufe(ENDPUNKTE.abholungLesen, {
        params: {},
        akteur: { tnt: TENANT, sub: STAFF, knd: 'SYSTEM', nam: 'Abholung' },
      } as never)
      .catch((error: unknown) => error);
    expect(fehler).toBeInstanceOf(FibuUngueltig);
    expect((fehler as FibuUngueltig).lokal).toBe(true);
  });

  it('signiert die Bestätigung mit dem konfigurierten Schlüssel; fibu kann sie prüfen', async () => {
    konfiguriert();
    const gesendet: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      gesendet.push({ url, init });
      return new Response(
        JSON.stringify({
          ok: true,
          daten: {
            status: 'POSTED',
            version: 4,
            selfApproved: false,
            taxFactCount: 2,
            journalNumbers: 2,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': 'r-1' } },
      );
    });
    const jetzt = Math.floor(Date.now() / 1000);
    const stapelId = randomUUID();
    const stp = { akt: 'FIBU_BATCH_POST' as const, gid: randomUUID(), zt: jetzt - 10 };
    const ergebnis = await fibuClient()!.rufe(ENDPUNKTE.stapelFestschreiben, {
      params: { mandantId: MANDANT, stapelId },
      body: { expectedVersion: 3 },
      akteur: {
        tnt: TENANT,
        sub: STAFF,
        knd: 'KANZLEI',
        nam: 'Anna Muster',
        rechte: ['buchen', 'festschreiben'],
        ltg: false,
        cli: { id: MANDANT },
        stp,
      },
    });
    expect(ergebnis.requestId).toBe('r-1');
    expect(gesendet).toHaveLength(1);
    const { url, init } = gesendet[0]!;
    const ziel = new URL(url);
    const token = new Headers(init.headers).get(AKTEUR_HEADER)!;
    const pruefung = pruefeAkteur(token, {
      schluessel: new Map([['kk-1', createPublicKey(SCHLUESSEL.privateKey)]]),
      jetzt: new Date(),
      anfrage: {
        methode: 'POST',
        pfad: `${ziel.pathname}${ziel.search}`,
        bodySha256: bodySha256(new Uint8Array(init.body as ArrayBuffer | Uint8Array)),
      },
    });
    expect(pruefung).toMatchObject({
      ok: true,
      claims: {
        iss: 'kanzleikonsole',
        aud: 'fibu',
        tnt: TENANT,
        sub: STAFF,
        knd: 'KANZLEI',
        rechte: ['buchen', 'festschreiben'],
        ltg: false,
        cli: { id: MANDANT },
        stp,
      },
    });
  });
});

describe('Gate: Modul fibu an UND FIBU_DEPLOYMENT aktiv', () => {
  it('ist nur aktiv, wenn beides zutrifft', async () => {
    for (const [modulAn, konfig, erwartet] of [
      [true, true, true],
      [true, false, false],
      [false, true, false],
      [false, false, false],
    ] as const) {
      fibuDienstZuruecksetzen();
      if (konfig) konfiguriert();
      else process.env = { ...ORIGINAL, FIBU_DEPLOYMENT: 'disabled' };
      modules.readModulesTx.mockResolvedValue({ fibu: modulAn });
      modules.readModules.mockResolvedValue({ fibu: modulAn });
      expect(await fibuAktivTx(tx, 't'), `${modulAn}/${konfig}`).toBe(erwartet);
      const tx1 = assertFibuAktivTx(tx, 't');
      const ctx1 = assertFibuAktiv(ctx);
      if (erwartet) {
        await expect(tx1).resolves.toBeUndefined();
        await expect(ctx1).resolves.toBeUndefined();
      } else {
        await expect(tx1).rejects.toBeInstanceOf(FibuInaktivError);
        await expect(ctx1).rejects.toThrow(
          'Die Finanzbuchführung ist für diese Kanzlei nicht aktiv.',
        );
      }
    }
  });
});
