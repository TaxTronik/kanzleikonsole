// =============================================================================
// Startet je Datei einen Prozess und setzt seine Grenzen durch.
//
// Der Prozess bekommt keine Umgebungsvariablen und sieht nur seine Datei. Frist
// und Speicher erzwingt dieser Elternprozess mit SIGKILL; einen Leser, der nicht
// mehr abgibt, hält nichts anderes an.
// =============================================================================

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { Auftrag, Auftragsgrenzen } from '../protokoll';

export type Prozessergebnis =
  | { ausgang: 'fertig'; rahmen: Buffer }
  /** `gestoert`: Prozess nicht gestartet oder von außen beendet; das sagt nichts über die Datei. */
  | { ausgang: 'zeit' | 'speicher' | 'antwort' | 'absturz' | 'gestoert' | 'verlassen' };

const SPEICHERTAKT_MS = 50;
/** V8 beendet den Prozess bei vollem Heap mit abort(). */
const HEAP_VOLL = 'SIGABRT';
/**
 * So endet Maschinencode, der an der Datei scheitert, und zwar bei jedem Versuch.
 * Als Störung hielte eine solche Mail ihr Postfach für immer an.
 */
const ABSTURZ: ReadonlySet<string | number | null> = new Set([
  'SIGSEGV',
  'SIGBUS',
  'SIGILL',
  'SIGFPE',
  'SIGTRAP',
  // So beendet Node einen Prozess, in dem ein Parser nie antwortet und nichts mehr läuft.
  13,
]);

/** Belegter Arbeitsspeicher in KiB; `null` ohne /proc (Entwicklung unter macOS oder Windows). */
async function belegt(pid: number): Promise<number | null> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
  const treffer = /^VmRSS:\s+(\d+) kB$/m.exec(status);
  return treffer ? Number(treffer[1]) : null;
}

export async function liesImProzess(
  leser: URL,
  auftrag: Auftrag | 'selbstprobe',
  eingabe: Readable,
  grenzen: Omit<Auftragsgrenzen, 'eingabe'>,
  /** Bricht den Leser ab, sobald niemand mehr auf die Antwort wartet. */
  verlassen?: AbortSignal,
): Promise<Prozessergebnis> {
  const kind = spawn(
    process.execPath,
    [
      `--max-old-space-size=${grenzen.heapMb}`,
      // Aus der Quelle (Entwicklung, Tests) übersetzt tsx; das Image enthält fertige Bundles.
      ...(leser.pathname.endsWith('.ts') ? ['--import', 'tsx'] : []),
      fileURLToPath(leser),
      auftrag,
    ],
    // Next.js verlangt NODE_ENV im Typ; der Prozess bekommt bewusst nichts.
    { env: {} as NodeJS.ProcessEnv, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] },
  );
  const antwort = kind.stdio[3] as Readable;
  const stuecke: Buffer[] = [];
  let laenge = 0;
  let abbruch: Exclude<Prozessergebnis['ausgang'], 'fertig'> | undefined;
  const beende = (grund: NonNullable<typeof abbruch>) => {
    abbruch ??= grund;
    kind.kill('SIGKILL');
  };

  antwort.on('data', (stueck: Buffer) => {
    laenge += stueck.length;
    if (laenge > grenzen.antwort) beende('antwort');
    else stuecke.push(stueck);
  });
  // Endet der Prozess vor der letzten Eingabe, entscheidet sein Ausgang, nicht der Schreibfehler.
  kind.stdin!.on('error', () => undefined);
  eingabe.pipe(kind.stdin!);
  const aufgeben = () => beende('verlassen');
  verlassen?.addEventListener('abort', aufgeben);

  const frist = setTimeout(() => beende('zeit'), grenzen.fristMs);
  const waechter = setInterval(() => {
    void belegt(kind.pid!).then((kib) => {
      if (kib !== null && kib > grenzen.speicherMb * 1024) beende('speicher');
    });
  }, SPEICHERTAKT_MS);
  try {
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(
      (fertig, fehler) => {
        kind.once('error', fehler);
        kind.once('close', (...ende) => fertig(ende));
      },
    );
    if (abbruch) return { ausgang: abbruch };
    if (signal === HEAP_VOLL) return { ausgang: 'speicher' };
    if (ABSTURZ.has(signal ?? code)) return { ausgang: 'absturz' };
    if (code !== 0) return { ausgang: 'gestoert' };
    return { ausgang: 'fertig', rahmen: Buffer.concat(stuecke) };
  } catch {
    return { ausgang: 'gestoert' };
  } finally {
    clearTimeout(frist);
    clearInterval(waechter);
    verlassen?.removeEventListener('abort', aufgeben);
    eingabe.unpipe(kind.stdin!);
    eingabe.resume();
  }
}
