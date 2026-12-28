// Startet Worker-Threads in Tests aus der TypeScript-Quelle. Im Build bündelt
// Turbopack den Einstieg; Node allein löst weder `@/` noch Importe ohne Endung auf.
//
//   vi.mock('node:worker_threads', async (original) =>
//     (await import('@/__tests__/worker-aus-quelle')).mitTsx(await original()),
//   );
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as WorkerThreads from 'node:worker_threads';

const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const tsconfig = fileURLToPath(new URL('../../tsconfig.json', import.meta.url));

export function mitTsx(echt: typeof WorkerThreads): typeof WorkerThreads {
  class Worker extends echt.Worker {
    constructor(einstieg: string | URL, optionen: WorkerThreads.WorkerOptions = {}) {
      super(einstieg, {
        ...optionen,
        execArgv: ['--import', tsx],
        env: { ...(optionen.env as NodeJS.ProcessEnv), TSX_TSCONFIG_PATH: tsconfig },
      });
    }
  }
  return { ...echt, Worker };
}
