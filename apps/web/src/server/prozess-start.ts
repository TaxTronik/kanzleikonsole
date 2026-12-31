import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prozessrolle, type Prozessrolle } from '@/lib/prozess';

/** Das einzige Manifest, aus dem Next zur Laufzeit Server-Actions auflöst. */
const MANIFEST = join('.next', 'server', 'server-reference-manifest.json');

/**
 * Prüft vor der ersten Anfrage, dass das Actions-Manifest zu diesem Prozess gehört
 * (scripts/prozesse-trennen.mjs trägt die Rolle ein). Wer den Server am Einstieg start.mjs
 * vorbei startet, bekäme sonst die Actions beider Oberflächen.
 */
export async function pruefeProzessmanifest(ordner = process.cwd()): Promise<Prozessrolle> {
  const rolle = prozessrolle();
  const pfad = join(/* turbopackIgnore: true */ ordner, MANIFEST);
  const { prozess } = JSON.parse(await readFile(pfad, 'utf8')) as { prozess?: unknown };
  if (prozess !== rolle) {
    throw new Error(
      `Das Actions-Manifest gehört nicht zum Prozess „${rolle}“. Der Server startet nur über apps/web/start.mjs.`,
    );
  }
  return rolle;
}
