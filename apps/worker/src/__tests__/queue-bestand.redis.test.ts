// Aufträge und Zeitpläne, die BullMQ 5.81.6 in Redis hinterlassen hat, unter der
// installierten Version: Ein Update darf keine n8n-Zustellung verlieren oder
// verdoppeln, und jeder Zeitplan läuft genau einmal weiter.
//
// Der Worker meldet sich dabei mit seinem eigenen Zugang an (infra/scripts/
// redis-users.template.acl): Was BullMQ braucht, muss er dürfen, mehr nicht.
//
// Läuft nur mit QUEUE_TEST_REDIS_URL, in der CI im Job e2e-paranoid. Der Test
// leert die Datenbank dieser Adresse; er nimmt deshalb nur eine leere an.
import { readFileSync } from 'node:fs';
import IORedis from 'ioredis';
import type { Job } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JOB_QUEUES,
  JOB_QUEUE_KEYS,
  type N8nDeliverJob,
  type QueueScheduleDefinition,
} from '@taxtronik/config/job-queues';
import { OPEN_JOB_STATES } from '../job-states';

vi.mock('../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

type Wert =
  | { hash: Record<string, string> }
  | { list: string[] }
  | { zset: Record<string, string> }
  | { string: string };

const bestand = JSON.parse(
  readFileSync(new URL('./fixtures/queue-bestand-bullmq5.json', import.meta.url), 'utf8'),
) as { schluessel: Record<string, Wert> };

const redisUrl = process.env['QUEUE_TEST_REDIS_URL'];
const id = (nummer: number) => `00000000-0000-4000-8000-${String(nummer).padStart(12, '0')}`;
// Stand in der Vorlage: 1 zugestellt, 2 wartet nach HTTP 503 auf den zweiten
// Versuch, 3 endgültig gescheitert, 4 beim Abbruch in Arbeit, 5 bis 7 wartend
// (7 als Altjob mit outboxId).
const zustellung = (nummer: number) => `delivery-${id(nummer)}`;
const ALTJOB = `outbox-${id(7)}`;
const OFFEN = [zustellung(2), zustellung(4), zustellung(5), zustellung(6), ALTJOB];

/** Kennungen der Aufträge, die in der Vorlage in `wait` liegen. */
function wartend(queue: string): string[] {
  const wert = bestand.schluessel[`bull:${queue}:wait`];
  return wert && 'list' in wert ? wert.list : [];
}

async function einspielen(redis: IORedis): Promise<void> {
  const befehle = redis.multi();
  for (const [schluessel, wert] of Object.entries(bestand.schluessel)) {
    if ('hash' in wert) befehle.hset(schluessel, wert.hash);
    else if ('list' in wert) befehle.rpush(schluessel, ...wert.list);
    else if ('string' in wert) befehle.set(schluessel, wert.string);
    else {
      for (const [eintrag, rang] of Object.entries(wert.zset))
        befehle.zadd(schluessel, rang, eintrag);
    }
  }
  for (const [fehler] of (await befehle.exec()) ?? []) if (fehler) throw fehler;
}

describe.skipIf(!redisUrl)('Queue-Bestand aus BullMQ 5', () => {
  let redis: IORedis;
  let worker: IORedis;
  let leerUebernommen = false;
  let queues: typeof import('../queues').queues;
  let connection: typeof import('../queues').connection;
  let setupSchedules: typeof import('../scheduler').setupSchedules;
  let createWorker: typeof import('../worker-factory').createWorker;

  beforeAll(async () => {
    const url = new URL(redisUrl!);
    const eigeneDatenbank = /^\/[1-9]\d*$/.test(url.pathname);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !eigeneDatenbank) {
      throw new Error('QUEUE_TEST_REDIS_URL: lokales Redis mit eigener Datenbanknummer ab 1 nötig');
    }
    redis = new IORedis(redisUrl!, { maxRetriesPerRequest: 0, retryStrategy: () => null });
    // Kennt der Server die Nummer nicht, bliebe ioredis sonst auf Datenbank 0.
    await redis.select(Number(url.pathname.slice(1)));
    if ((await redis.dbsize()) > 0) {
      throw new Error('QUEUE_TEST_REDIS_URL: Die Datenbank ist nicht leer');
    }
    leerUebernommen = true;
    const { redisZugaengeEinrichten } = await import(
      new URL('../../../../scripts/ci/redis-zugaenge.mjs', import.meta.url).href
    );
    await redisZugaengeEinrichten(redisUrl!, {
      REDIS_PASSWORD: 'probe-betrieb',
      REDIS_PASSWORD_WEB: 'probe-web',
      REDIS_PASSWORD_WORKER: 'probe-worker',
    });
    await redis.call('ACL', 'LOG', 'RESET');
    url.username = 'worker';
    url.password = 'probe-worker';
    worker = new IORedis(url.href, { maxRetriesPerRequest: 0 });
    vi.stubEnv('REDIS_URL', url.href);
    ({ queues, connection } = await import('../queues'));
    ({ setupSchedules } = await import('../scheduler'));
    ({ createWorker } = await import('../worker-factory'));
    await Promise.all(JOB_QUEUE_KEYS.map((key) => queues[key].waitUntilReady()));
  });

  beforeEach(() => einspielen(redis));
  afterEach(async () => {
    if (leerUebernommen) await redis.flushdb();
  });

  afterAll(async () => {
    if (queues) await Promise.all(JOB_QUEUE_KEYS.map((key) => queues[key].close()));
    connection?.disconnect();
    worker?.disconnect();
    redis?.disconnect();
  });

  // Fehlende Rechte meldet BullMQ nur als Verbindungsfehler im Protokoll.
  afterEach(async () => {
    const abgelehnt = (await redis.call('ACL', 'LOG')) as string[][];
    expect(abgelehnt.filter((eintrag) => eintrag.includes('worker'))).toEqual([]);
  });

  /** Lässt die n8n-Queue leerlaufen; jeder offene Auftrag muss genau einmal laufen. */
  async function verarbeiten() {
    const queue = queues.n8nDeliver;
    // Fällig ist der zweite Versuch eine Minute nach dem Erzeugen der Vorlage.
    await (await queue.getJob(zustellung(2)))!.changeDelay(0);
    const laeufe: Array<{ id: string; versuche: number; data: N8nDeliverJob }> = [];
    const worker = createWorker<N8nDeliverJob>(
      JOB_QUEUES.n8nDeliver.name,
      async (job: Job<N8nDeliverJob>) => {
        laeufe.push({ id: job.id!, versuche: job.attemptsMade, data: job.data });
      },
      { connection, concurrency: 4, stalledInterval: 200 },
    );
    try {
      await vi.waitFor(() => expect(laeufe.length).toBeGreaterThanOrEqual(OFFEN.length), 10_000);
      // Zwei weitere Prüfrunden auf hängende Aufträge: kein zweiter Lauf.
      await new Promise((weiter) => setTimeout(weiter, 500));
    } finally {
      await worker.close();
    }
    expect(laeufe.map((lauf) => lauf.id).sort()).toEqual([...OFFEN].sort());
    // Auch später ist nichts mehr vorgemerkt.
    expect(await queue.getJobs(OPEN_JOB_STATES)).toEqual([]);
    return laeufe;
  }

  it('führt jeden Zeitplan genau einmal weiter', async () => {
    const begonnen = Date.now();
    await setupSchedules();

    for (const key of JOB_QUEUE_KEYS) {
      const schedule: QueueScheduleDefinition | null = JOB_QUEUES[key].schedule;
      const queue = queues[key];
      const plaene = await queue.getJobSchedulers();
      const vorgemerkt = await queue.getJobs(['waiting', 'delayed']);
      const laeufe = vorgemerkt.filter((job) => job.repeatJobKey != null);
      if (schedule == null) {
        expect({ key, plaene, laeufe: laeufe.length }).toEqual({ key, plaene: [], laeufe: 0 });
        continue;
      }
      expect({ key, plaene: plaene.map((plan) => plan.key) }).toEqual({
        key,
        plaene: [schedule.schedulerId],
      });
      expect(plaene[0]).toMatchObject(
        'every' in schedule.repeat ? { every: schedule.repeat.every } : schedule.repeat,
      );
      const { next } = plaene[0]!;
      // Der Lauf, den Version 5 vorgemerkt hatte, ist ersetzt, nicht ergänzt. Nur wenn der
      // Plan neu angelegt wird (Versatz, siehe unten), bleibt ein schon wartender Lauf liegen.
      const lauf = `repeat:${schedule.schedulerId}:${next}`;
      const versetzt = 'every' in schedule.repeat && schedule.repeat.offset != null;
      expect({ key, laeufe: laeufe.map((job) => job.id).sort() }).toEqual({
        key,
        laeufe: [...(versetzt ? wartend(queue.name) : []), lauf].sort(),
      });
      const vorgemerkter = laeufe.find((job) => job.id === lauf)!;
      expect(vorgemerkter.timestamp).toBeGreaterThanOrEqual(begonnen);
      expect(vorgemerkter.opts.attempts || 1).toBe(schedule.jobOptions?.attempts ?? 1);
      // Ein Takt (`every`) behält seinen Zeitpunkt und läuft sofort, wenn der vorbei
      // ist; ein Neustart verschiebt ihn nicht. Ein Uhrzeitplan läuft zur nächsten Uhrzeit.
      if ('every' in schedule.repeat && schedule.repeat.offset != null) {
        // Fester Versatz (FP-G2-N01): Der Plan aus der Vorlage trägt noch den Versatz
        // seiner ersten Registrierung und wird mit fester Phase neu angelegt. Pläne, die es
        // in der Vorlage nicht gibt, beginnen ebenso.
        const { every, offset } = schedule.repeat;
        expect({ key, offset: plaene[0]!.offset, phase: next! % every }).toEqual({
          key,
          offset,
          phase: offset,
        });
        expect(next).toBeGreaterThan(begonnen);
        expect(next).toBeLessThanOrEqual(Date.now() + every);
      } else if ('every' in schedule.repeat) {
        const vorlage = bestand.schluessel[`bull:${queue.name}:repeat`] as
          { zset: Record<string, string> } | undefined;
        if (vorlage) {
          expect({ key, next }).toEqual({ key, next: Number(vorlage.zset[schedule.schedulerId]) });
        } else {
          // Erst nach der Vorlage hinzugekommen: beginnt innerhalb eines Takts.
          expect(next).toBeGreaterThan(begonnen - schedule.repeat.every);
          expect(next).toBeLessThanOrEqual(Date.now() + schedule.repeat.every);
        }
      } else {
        expect(next).toBeGreaterThanOrEqual(begonnen);
      }
    }
  });

  it('behält beim nächsten Start jeden Zeitplan mit seinem vorgemerkten Lauf', async () => {
    const stand = () =>
      Promise.all(
        JOB_QUEUE_KEYS.map(async (key) => ({
          key,
          plaene: (await queues[key].getJobSchedulers()).map((plan) => [plan.key, plan.next]),
          laeufe: (await queues[key].getJobs(['waiting', 'delayed']))
            .filter((job) => job.repeatJobKey != null)
            .map((job) => job.id)
            .sort(),
        })),
      );
    // Wird zwischen den beiden Starts ein Termin fällig, rückt sein Plan zu Recht weiter.
    // Der Vergleich beginnt deshalb erst, wenn der nächste mindestens fünf Sekunden entfernt ist.
    const bisZumNaechsten = (plaene: Awaited<ReturnType<typeof stand>>) => {
      const jetzt = Date.now();
      const kuenftig = plaene.flatMap(({ plaene: p }) => p.map(([, next]) => Number(next) - jetzt));
      return Math.min(...kuenftig.filter((rest) => rest > 0));
    };
    await setupSchedules();
    let vorher = await stand();
    for (let rest = bisZumNaechsten(vorher); rest < 5000; rest = bisZumNaechsten(vorher)) {
      await new Promise((weiter) => setTimeout(weiter, rest + 50));
      await setupSchedules();
      vorher = await stand();
    }
    await setupSchedules();
    expect(await stand()).toEqual(vorher);
  }, 30_000);

  // DOC-OBJECT-LOCK-001: Nach einer eingespielten Sicherung wartet der Umzug nicht auf den Takt.
  it('lässt den Umzug interner Dateien nach jedem Start laufen, ohne Aufträge anzusammeln', async () => {
    const queue = queues.interneAblageUmzug;
    const wartend = async () =>
      (await queue.getJobs(['waiting', 'delayed'])).filter((job) => job.repeatJobKey == null);
    await setupSchedules();
    await setupSchedules();
    const [erster, ...weitere] = await wartend();
    expect(weitere).toEqual([]);
    const worker = createWorker(JOB_QUEUES.interneAblageUmzug.name, async () => undefined, {
      connection,
    });
    try {
      await vi.waitFor(async () => expect(await wartend()).toEqual([]), 10_000);
      await vi.waitFor(async () => expect(await erster!.isCompleted()).toBe(true), 10_000);
    } finally {
      await worker.close();
    }
    await setupSchedules();
    const nachNeustart = await wartend();
    expect(nachNeustart).toHaveLength(1);
    expect(nachNeustart[0]!.id).not.toBe(erster!.id);
  }, 30_000);

  it('lässt aus dem alten Lauf eines versetzten Zeitplans keinen zweiten Takt entstehen', async () => {
    const queue = queues.fibuAbholung;
    const { schedulerId, repeat } = JOB_QUEUES.fibuAbholung.schedule;
    // Der nächste Lauf im Raster darf nicht von selbst fällig werden, während der Test läuft.
    const rest = repeat.every - ((Date.now() - repeat.offset) % repeat.every);
    if (rest < 5000) await new Promise((weiter) => setTimeout(weiter, rest + 50));
    await setupSchedules();
    const { next } = (await queue.getJobScheduler(schedulerId))!;
    const [alt] = wartend(queue.name);
    const laeufe: string[] = [];
    const worker = createWorker(
      queue.name,
      async (job) => {
        laeufe.push(job.id!);
      },
      { connection },
    );
    const vorgemerkt = async () => (await queue.getJobs(OPEN_JOB_STATES)).map((job) => job.id);
    try {
      await vi.waitFor(() => expect(laeufe).toEqual([alt]), 10_000);
      expect(await vorgemerkt()).toEqual([`repeat:${schedulerId}:${next}`]);
      // Der erste Lauf im Raster merkt genau einen weiteren vor.
      await (await queue.getJob(`repeat:${schedulerId}:${next}`))!.changeDelay(0);
      await vi.waitFor(() => expect(laeufe).toHaveLength(2), 10_000);
      await vi.waitFor(async () => {
        expect(await vorgemerkt()).toEqual([`repeat:${schedulerId}:${next! + repeat.every}`]);
      }, 10_000);
    } finally {
      await worker.close();
    }
  }, 30_000);

  it('holt nach einem Stillstand keine versäumten Takte nach', async () => {
    await setupSchedules();
    const begonnen = Date.now();
    const takte: number[] = [];
    const worker = createWorker(
      JOB_QUEUES.auditAnchor.name,
      async (job) => {
        takte.push(Number(job.id!.split(':').at(-1)));
      },
      { connection },
    );
    try {
      await vi.waitFor(() => expect(takte.length).toBeGreaterThanOrEqual(5), 18_000);
    } finally {
      await worker.close();
    }
    const { every } = JOB_QUEUES.auditAnchor.schedule.repeat;
    // Nur der erste Lauf darf der überfällige aus der Vorlage sein.
    expect(takte[1]).toBeGreaterThan(begonnen - every);
    // Danach im Raster. Stockt der Testrechner, darf BullMQ einzelne Takte auslassen.
    const abstaende = takte.slice(2).map((takt, i) => takt - takte[i + 1]!);
    expect(abstaende.map((abstand) => abstand % every)).toEqual(abstaende.map(() => 0));
    expect(Math.min(...abstaende)).toBe(every);
  }, 30_000);

  it('stellt jeden offenen n8n-Auftrag genau einmal zu', async () => {
    const queue = queues.n8nDeliver;
    const zustand = async (kennung: string) => (await queue.getJob(kennung))!.getState();
    expect(await Promise.all([1, 2, 3, 4, 5].map((n) => zustand(zustellung(n))))).toEqual([
      'completed',
      'delayed',
      'failed',
      'active',
      'waiting',
    ]);
    // Dieselbe Abfrage wie im Nachlauf (waitingJobTargets in jobs/n8n-deliver.ts).
    const offen = await queue.getJobs(OPEN_JOB_STATES);
    expect(offen.map((job) => job.id).sort()).toEqual([...OFFEN].sort());
    for (const { opts } of offen) {
      expect(opts).toMatchObject({ attempts: 6, backoff: { type: 'exponential', delay: 60_000 } });
    }
    // Unter der Kennung eines beendeten Auftrags nimmt BullMQ weiterhin nichts an.
    await queue.add('deliver', { deliveryId: id(3) }, { jobId: zustellung(3) });
    expect(await zustand(zustellung(3))).toBe('failed');

    const laeufe = await verarbeiten();
    const lauf = (kennung: string) => laeufe.find((eintrag) => eintrag.id === kennung);
    expect(lauf(zustellung(2))).toMatchObject({ versuche: 1, data: { deliveryId: id(2) } });
    expect(lauf(ALTJOB)?.data).toEqual({ outboxId: id(7) });
  });

  it('zeigt dem Nachlauf auch die Aufträge einer pausierten Queue', async () => {
    const queue = queues.n8nDeliver;
    await queue.pause();
    await queue.add('deliver', { deliveryId: id(8) }, { jobId: zustellung(8) });
    const sichtbar = await queue.getJobs(OPEN_JOB_STATES);
    expect(sichtbar.map((job) => job.id).sort()).toEqual([...OFFEN, zustellung(8)].sort());
    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 4 });
  });

  it('übernimmt eine Queue, die noch Version 5 pausiert hat', async () => {
    const queue = queues.n8nDeliver;
    // Ablage von BullMQ 5: Die wartenden Aufträge liegen in `paused` statt in `wait`.
    const umlegen = redis
      .multi()
      .rename(queue.toKey('wait'), queue.toKey('paused'))
      .hset(queue.toKey('meta'), 'paused', 1)
      .del(queue.toKey('marker'));
    for (const [fehler] of (await umlegen.exec()) ?? []) if (fehler) throw fehler;
    expect(await queue.isPaused()).toBe(true);
    const sichtbar = await queue.getJobs(OPEN_JOB_STATES);
    expect(sichtbar.map((job) => job.id).sort()).toEqual([...OFFEN].sort());

    await queue.resume();
    await verarbeiten();
  });

  it('Zustand des Workers und Bereinigung alter Aufträge laufen mit seinem Zugang', async () => {
    const { schreibeLebenszeichen } = await import('../lebenszeichen');
    await schreibeLebenszeichen(connection, { workerId: 'probe:1', gestartetAm: new Date() });
    const { trimReminderDoneJobHistory } = await import('../job-retention');
    await trimReminderDoneJobHistory();
    expect(await connection.set('taxtronik:probe', '1', 'EX', 60, 'NX')).toBe('OK');
    expect(await connection.del('taxtronik:probe')).toBe(1);
    expect(await connection.ping()).toBe('PONG');
  });

  it('der Zugang des Workers reicht nicht weiter', async () => {
    for (const [befehl, ...argumente] of [
      ['KEYS', '*'],
      ['CONFIG', 'GET', '*'],
      ['ACL', 'LIST'],
      ['FLUSHALL'],
      ['GET', 'staff-login-ticket:probe'],
      ['DEL', 'revoke:all'],
      ['DEL', 'revoke:staff:probe'],
      ['SET', 'rl:probe', '0'],
    ] as const) {
      await expect(worker.call(befehl, ...argumente), befehl).rejects.toThrow(/NOPERM/);
    }
    await redis.call('ACL', 'LOG', 'RESET');
  });
});
