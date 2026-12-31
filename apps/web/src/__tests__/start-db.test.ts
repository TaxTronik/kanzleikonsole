// Fachkatalog: ACCESS-TENANT-RLS-001
// Der Einstieg des Web-Images (start.ts) als eigener Prozess: Kanzlei und Portal laden ihren
// Server erst, wenn Umgebung und Datenbankrolle zu ihnen passen. Sonst enden sie mit Code 1.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { rollenUrl } from '@taxtronik/db/testing/portalanmeldung';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { MAX_SUCHPARAMETER } from '@/lib/anfragegrenzen';
import { loesche, startordner } from './startordner';

/** Wie Next: `http.createServer` mit einem Empfänger. Meldet Ordner, Phase und Port. */
const SERVER = `
import http from 'node:http';
const server = http.createServer((anfrage, antwort) => antwort.end('angekommen'));
server.listen(0, '127.0.0.1', () => {
  const ordner = new URL('.', import.meta.url).pathname;
  console.log(JSON.stringify({ ordner, phase: process.env.NEXT_PHASE, port: server.address().port }));
});
`;

const STARK = 'nur-fuer-tests-erzeugt-0123456789abcdef';
const GEMEINSAM = {
  REDIS_URL: 'redis://localhost:6379',
  NEXTAUTH_TRUST_HOST: 'true',
  TRUST_PROXY_REQUIRED: 'true',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'storage-access-key',
  S3_SECRET_KEY: `storage-${STARK}`,
};
type Umgebung = Record<string, string>;
const umgebungen = (): Record<'kanzlei' | 'portal', Umgebung> => ({
  kanzlei: {
    ...GEMEINSAM,
    TAXTRONIK_PROZESS: 'kanzlei',
    DATABASE_APP_URL: rollenUrl('taxtronik_app'),
    AUTH_SECRET: `kanzlei-${STARK}`,
    SECRET_BOX_KEY: `box-${STARK}`,
    NEXTAUTH_URL: 'https://staff.example.de',
    STAFF_COOKIE_DOMAIN: 'staff.example.de',
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    SMTP_FROM: 'noreply@example.de',
  },
  portal: {
    ...GEMEINSAM,
    TAXTRONIK_PROZESS: 'portal',
    DATABASE_APP_URL: rollenUrl('taxtronik_portal'),
    AUTH_SECRET: `portal-${STARK}`,
    NEXTAUTH_URL: 'https://portal.example.de',
  },
});

dbSuite('Start von Kanzlei und Portal', { timeout: 60_000 }, () => {
  let app: string;
  let prozess: ChildProcess | undefined;
  beforeAll(async () => {
    app = await startordner(SERVER);
  });
  afterEach(() => prozess?.kill('SIGKILL'));
  afterAll(() => loesche(app));

  function starte(umgebung: Umgebung) {
    const kind = spawn(process.execPath, [join(app, 'start.mjs')], {
      env: { PATH: process.env['PATH']!, ...umgebung } as unknown as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    prozess = kind;
    const lauf = { ausgabe: '', meldung: '', ende: once(kind, 'exit') };
    kind.stdout.setEncoding('utf8').on('data', (teil: string) => (lauf.ausgabe += teil));
    kind.stderr.setEncoding('utf8').on('data', (teil: string) => (lauf.meldung += teil));
    return lauf;
  }
  type Lauf = ReturnType<typeof starte>;

  async function gestartet(lauf: Lauf) {
    await vi.waitFor(() => expect(lauf.ausgabe, lauf.meldung).toContain('\n'), 20_000);
    return JSON.parse(lauf.ausgabe) as { ordner: string; phase?: string; port: number };
  }

  async function abgelehnt(umgebung: Umgebung, grund: string) {
    const lauf = starte(umgebung);
    expect(await lauf.ende, grund).toEqual([1, null]);
    expect(lauf.ausgabe).toBe('');
    expect(lauf.meldung).toContain(grund);
  }

  it.each(['kanzlei', 'portal'] as const)(
    '%s startet mit der eigenen Rolle, ohne NEXT_PHASE und hinter der Anfrageprüfung',
    async (rolle) => {
      const { ordner, phase, port } = await gestartet(
        starte({ ...umgebungen()[rolle], NEXT_PHASE: 'phase-production-build' }),
      );
      expect(ordner).toBe(`${app}/prozesse/${rolle}/`);
      expect(phase).toBeUndefined();
      const status = async (pfad: string, init?: RequestInit) =>
        (await fetch(`http://127.0.0.1:${port}${pfad}`, init)).status;
      expect(await status('/')).toBe(200);
      expect(await status(`/?${'a&'.repeat(MAX_SUCHPARAMETER + 1)}`)).toBe(414);
    },
  );

  it('lehnt fremde Zugänge ab, auch mit NEXT_PHASE', async () => {
    const { kanzlei, portal } = umgebungen();
    for (const phase of [{}, { NEXT_PHASE: 'phase-production-build' }] as Umgebung[]) {
      await abgelehnt({ ...portal, ...phase, SECRET_BOX_KEY: `box-${STARK}` }, 'SECRET_BOX_KEY');
      await abgelehnt(
        { ...kanzlei, ...phase, DATABASE_URL: rollenUrl('taxtronik_owner') },
        'DATABASE_URL',
      );
      await abgelehnt(
        { ...kanzlei, ...phase, DATABASE_APP_URL: portal['DATABASE_APP_URL']! },
        'taxtronik_portal',
      );
    }
  });

  it('endet, wenn die Datenbank die Anmeldung ablehnt', async () => {
    const { portal } = umgebungen();
    const url = new URL(portal['DATABASE_APP_URL']!);
    url.username = 'taxtronik_unbekannt';
    await abgelehnt({ ...portal, DATABASE_APP_URL: url.href }, 'taxtronik_unbekannt');
  });

  it('wartet auf eine Datenbank, die noch nicht antwortet', async () => {
    const { portal } = umgebungen();
    const ziel = new URL(portal['DATABASE_APP_URL']!);
    const vermittler = createServer((von) => {
      const nach = connect(Number(ziel.port || 5432), ziel.hostname);
      von.pipe(nach).pipe(von);
      for (const [seite, andere] of [
        [von, nach],
        [nach, von],
      ] as const) {
        seite.on('error', () => andere.destroy());
      }
    });
    const lauscht = async (port: number) => {
      await once(vermittler.listen(port, '127.0.0.1'), 'listening');
      return (vermittler.address() as AddressInfo).port;
    };
    const port = await lauscht(0);
    await new Promise((fertig) => vermittler.close(fertig));

    const url = new URL(ziel);
    url.hostname = '127.0.0.1';
    url.port = String(port);
    const lauf = starte({ ...portal, DATABASE_APP_URL: url.href });
    await vi.waitFor(() => expect(lauf.meldung).toContain('der Start wartet'), 20_000);
    expect(lauf.ausgabe).toBe('');
    try {
      await lauscht(port);
      expect((await gestartet(lauf)).ordner).toContain('/portal/');
    } finally {
      vermittler.close();
    }
  });
});
