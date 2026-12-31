// Für Tests, die fremde Dateien wirklich lesen: startet den Lesedienst aus der
// Quelle und beendet ihn nach der Datei. Tests ohne Dateiinhalt setzen stattdessen
// eine Attrappe für `@taxtronik/lesedienst` ein.
import { afterAll, beforeAll } from 'vitest';
import { starteLesedienst, type Lesedienst } from './dienst/dienst';

const STUMM = { info: () => undefined, warn: () => undefined, error: () => undefined };

export function mitLesedienst(): void {
  let dienst: Lesedienst | undefined;
  beforeAll(async () => {
    dienst = await starteLesedienst({ host: '127.0.0.1', port: 0, log: STUMM });
    process.env.LESEDIENST_URL = dienst.url;
  });
  afterAll(async () => {
    delete process.env.LESEDIENST_URL;
    await dienst?.schliesse();
  });
}
