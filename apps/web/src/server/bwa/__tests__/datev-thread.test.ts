// Fachkatalog: BWA-IMPORT-MAPPING-001
//
// Grenzen und Fehler des Worker-Threads für DATEV-BWA. Dass er dieselbe BWA
// liefert wie der Parser selbst, prüft datev-parser.test.ts.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as BoundedWorker from '@taxtronik/mail/bounded-worker';

const m = vi.hoisted(() => ({ runBoundedWorker: vi.fn(), logError: vi.fn() }));
vi.mock('node:worker_threads', async (original) =>
  (await import('@/__tests__/worker-aus-quelle')).mitTsx(await original()),
);
vi.mock('@taxtronik/mail/bounded-worker', async (original) => {
  const echt = await original<typeof BoundedWorker>();
  m.runBoundedWorker.mockImplementation(echt.runBoundedWorker);
  return { ...echt, runBoundedWorker: m.runBoundedWorker };
});
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));

import { walkProductSources } from '@/__tests__/use-server-sources';
import { XlsxReadError } from '@/lib/xlsx/read-xlsx';
import { ActionError } from '@/server/actions/action-error';
import { toActionError } from '@/server/actions/to-action-error';
import { DATEV_THREAD_LIMITS, parseDatevBwaImThread } from '../datev-thread';

const KEIN_ZIP = new TextEncoder().encode('kein zip');
const LEER = { periods: [], warnings: [] };

afterEach(() => {
  vi.useRealTimers();
});

describe('parseDatevBwaImThread', () => {
  it('meldet einen Lesefehler mit derselben Klasse und Meldung wie der Leser', async () => {
    const fehler = await parseDatevBwaImThread(KEIN_ZIP).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(XlsxReadError);
    expect((fehler as Error).message).toBe('XLSX-Container nicht lesbar: invalid zip data');
  });

  it.each([
    ['Frist', { timeoutMs: 1 }, 'Die Datei ist zu umfangreich. Das Lesen dauerte zu lange.'],
    [
      'Prozessspeicher',
      { rssBudgetBytes: 1 },
      'Die Datei ist zu umfangreich. Das Lesen braucht zu viel Speicher.',
    ],
    [
      'Heap des Threads',
      { maxOldGenerationSizeMb: 8 },
      'Die Datei ist zu umfangreich. Das Lesen braucht zu viel Speicher.',
    ],
  ])('nennt die überschrittene Grenze: %s', async (_grenze, grenze, meldung) => {
    const fehler = await parseDatevBwaImThread(KEIN_ZIP, {
      ...DATEV_THREAD_LIMITS,
      ...grenze,
    }).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(ActionError);
    expect(toActionError(fehler)).toEqual({ ok: false, error: meldung });
  });

  it.each(['spawn', 'error', 'exit'])('behandelt %s als unerwarteten Fehler', async (reason) => {
    m.runBoundedWorker.mockResolvedValueOnce({ ok: false, reason });
    const fehler = await parseDatevBwaImThread(KEIN_ZIP).catch((e: unknown) => e);
    expect(toActionError(fehler).error).toMatch(/^Unerwarteter Fehler/);
    expect(m.logError).toHaveBeenLastCalledWith(
      expect.objectContaining({ err: `DATEV-BWA: Worker-Thread ohne Ergebnis (${reason})` }),
      expect.any(String),
    );
  });

  it('liest eine Mappe nach der anderen und lässt niemanden endlos warten', async () => {
    vi.useFakeTimers();
    m.runBoundedWorker.mockClear();
    const fertig: Array<() => void> = [];
    const offen = () =>
      new Promise((resolve) => fertig.push(() => resolve({ ok: true, value: { bwa: LEER } })));
    m.runBoundedWorker.mockImplementationOnce(offen).mockImplementationOnce(offen);

    const erste = parseDatevBwaImThread(KEIN_ZIP);
    const zweite = parseDatevBwaImThread(KEIN_ZIP);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(m.runBoundedWorker).toHaveBeenCalledTimes(1);
    fertig[0]!();
    await expect(erste).resolves.toEqual(LEER);
    await vi.advanceTimersByTimeAsync(250);
    expect(m.runBoundedWorker).toHaveBeenCalledTimes(2);

    const dritte = expect(parseDatevBwaImThread(KEIN_ZIP)).rejects.toThrow(
      'Gerade wird eine andere BWA gelesen. Bitte gleich erneut versuchen.',
    );
    await vi.advanceTimersByTimeAsync(10_250);
    await dritte;
    expect(m.runBoundedWorker).toHaveBeenCalledTimes(2);
    fertig[1]!();
    await expect(zweite).resolves.toEqual(LEER);
  });
});

it('nur der Thread und die Vorschau im Browser lesen XLSX', () => {
  const src = join(process.cwd(), 'src');
  const aufrufer = walkProductSources(src)
    .filter((file) => /\b(?:readXlsx|parseDatevBwaXlsx)\(/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(src, file).replaceAll('\\', '/'));
  expect(aufrufer.sort()).toEqual([
    'components/office-viewer.tsx',
    'lib/xlsx/read-xlsx.ts',
    'server/bwa/datev-parser.ts',
    'server/bwa/datev-worker.ts',
  ]);
});
