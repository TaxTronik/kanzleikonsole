// =============================================================================
// Umgebung der Zugriffsfälle: ersetzt nur, was außerhalb der Anwendung liegt.
//
// Echt sind PostgreSQL mit App-Rolle und RLS, Zugriffsprüfung, Transaktionen,
// Audit-Kette und alle Services. Ersetzt werden Sitzung, Next-Cache und -Header,
// Redis, Warteschlangen, Object Store, Virenscan, E-Mail und HTTP. Jede Wirkung
// nach außen landet in `wirkungen`; eine abgewiesene Anfrage darf keine haben.
//
// Vor allen anderen Modulen importieren (macht pruefe.ts): Die Dienste lesen ihre
// Konfiguration beim Laden.
// =============================================================================

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { vi } from 'vitest';
import { welt } from './welt';

const schluessel = () =>
  generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64');

for (const dienst of ['FIBU', 'TCMS']) {
  process.env[`${dienst}_DEPLOYMENT`] = 'managed';
  process.env[`${dienst}_URL`] = `http://${dienst.toLowerCase()}-api:3300`;
  process.env[`${dienst}_SERVICE_TOKEN`] = randomBytes(32).toString('base64url');
  process.env[`${dienst}_ACTOR_PRIVATE_KEY`] = schluessel();
  process.env[`${dienst}_ACTOR_KEY_ID`] = 'kk-test';
}

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => welt.sitzung,
  fibuAuditorAuth: async () => welt.pruefersitzung,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => welt.portalsitzung }));
vi.mock('@/server/logger', () => {
  const merke = (...angaben: unknown[]) => {
    welt.fehler.push(inspect(angaben, { depth: 4 }));
  };
  return { log: { error: merke, warn: merke, info: vi.fn(), debug: vi.fn() } };
});
vi.mock('next/cache', async (original) => ({
  ...(await original<object>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  unstable_noStore: vi.fn(),
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': '192.0.2.10', host: 'localhost' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: vi.fn(), delete: vi.fn() }),
}));
vi.mock('@/server/redis', () => ({ getRedis: () => null, REDIS_OPTIONS: {} }));
vi.mock('@/server/auth/revocation', async (original) => ({
  ...(await original<object>()),
  revokeAllSessions: async (person: string) => {
    welt.wirkungen.push({ art: 'sitzungswiderruf', ziel: person });
  },
}));
vi.mock('@/server/rate-limit', async (original) => {
  const echt = await original<Record<string, unknown>>();
  const frei = async () => ({ allowed: true, ok: true, remaining: 1, retryAfter: 0 });
  return Object.fromEntries(
    Object.entries(echt).map(([name, wert]) => [name, /^check/.test(name) ? frei : wert]),
  );
});
vi.mock('@/server/jobs/bullmq', () => {
  const merke = (ziel: string) => welt.wirkungen.push({ art: 'warteschlange', ziel });
  return {
    WEB_QUEUE_TIMEOUT_MS: 2_000,
    WEB_BULLMQ_CONNECTION_OPTIONS: {},
    getWebQueue: (name: string) => ({
      add: async (job: string) => (merke(`${name}:${job}`), { id: job }),
      addBulk: async (jobs: unknown[]) => (merke(`${name}:${jobs.length}`), []),
      getJob: async () => undefined,
      getJobs: async () => [],
      getJobCounts: async () => ({}),
      getWorkers: async () => [],
      remove: async () => (merke(`${name}:remove`), 1),
    }),
  };
});
// Ablage und Scan liegen im selben Modul; ein Ersatz des Paketeingangs erreichte die Ablage nicht.
vi.mock('@taxtronik/storage/service', async (original) => {
  const echt = await original<typeof import('@taxtronik/storage/service')>();
  const ohneScan: typeof echt.prepareBytesCommitWithTier = (eingabe) =>
    echt.prepareBytesCommitWithTier({ ...eingabe, skipScan: true });
  return {
    ...echt,
    scanBytes: async () => ({ status: 'CLEAN' as const }),
    prepareBytesCommitWithTier: ohneScan,
  };
});
vi.mock('@aws-sdk/client-s3', async (original) => {
  const echt = await original<typeof import('@aws-sdk/client-s3')>();
  type Eingabe = { Bucket?: string; Key?: string; Body?: unknown };
  class S3Client {
    config = {};
    destroy(): void {}
    async send(befehl: { constructor: { name: string }; input: Eingabe }): Promise<unknown> {
      const { Bucket, Key, Body } = befehl.input;
      const ort = `${Bucket}/${Key}`;
      const name = befehl.constructor.name;
      // Auch Lesen zählt: Vor der Abweisung soll niemand das Objekt öffnen.
      welt.wirkungen.push({ art: 'object-store', ziel: `${name} ${Bucket}` });
      if (name === 'PutObjectCommand') {
        welt.objekte.set(ort, Body instanceof Uint8Array ? Body : Buffer.from(String(Body)));
        return { VersionId: 'v1', ETag: '"test"' };
      }
      if (name === 'GetObjectCommand' || name === 'HeadObjectCommand') {
        const inhalt = welt.objekte.get(ort);
        if (!inhalt) throw new echt.NoSuchKey({ message: ort, $metadata: {} });
        const { Readable } = await import('node:stream');
        return {
          Body: Object.assign(Readable.from([Buffer.from(inhalt)]), {
            transformToByteArray: async () => inhalt,
          }),
          ContentLength: inhalt.byteLength,
          VersionId: 'v1',
        };
      }
      return {};
    }
  }
  return { ...echt, S3Client };
});
vi.mock('nodemailer', () => {
  const createTransport = () => ({
    sendMail: async () => (welt.wirkungen.push({ art: 'mail', ziel: 'smtp' }), { messageId: 'x' }),
    verify: async () => true,
    close: () => undefined,
  });
  return { createTransport, default: { createTransport } };
});
vi.stubGlobal('fetch', async (ziel: string | URL | Request, init?: RequestInit) => {
  const url = ziel instanceof Request ? ziel.url : String(ziel);
  welt.wirkungen.push({ art: 'http', ziel: `${init?.method ?? 'GET'} ${new URL(url).pathname}` });
  return welt.http ? welt.http(url, init) : Response.json({}, { status: 404 });
});
