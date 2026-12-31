// =============================================================================
// Prozess für genau eine Datei, gestartet von prozess.ts
//
// Liest den Rahmen von stdin, schreibt die Antwort auf Deskriptor 3 und endet.
// stdout und stderr sind verworfen: Parser schreiben dorthin Warnungen, die
// Inhalte der Datei enthalten können. Lässt sich ein Parser nicht laden, endet
// der Prozess mit einem Fehlercode statt mit einer scheinbar unlesbaren Datei.
// =============================================================================

import { Socket } from 'node:net';
import { buffer } from 'node:stream/consumers';
import type { Ablehnung } from '../antworten';
import { entpacke, packe, type Auftrag, type Belegangaben } from '../protokoll';
import { NichtLesbar, type Gelesen } from './auftraege/ergebnis';

type Lesen = (teile: Buffer[], kopf: unknown) => Promise<Gelesen<object>> | Gelesen<object>;

const LADEN: Record<Auftrag, () => Promise<Lesen>> = {
  tabelle: async () => {
    const { liesTabelle } = await import('./auftraege/tabelle');
    return ([datei]) => liesTabelle(datei!);
  },
  'pdf-text': async () => {
    const { liesPdfText } = await import('./auftraege/text');
    return ([datei]) => liesPdfText(datei!);
  },
  'docx-html': async () => {
    const { liesDocxHtml } = await import('./auftraege/docx');
    return ([datei]) => liesDocxHtml(datei!);
  },
  'pdf-seiten': async () => {
    const { zaehleSeiten } = await import('./auftraege/pdf');
    return ([datei]) => zaehleSeiten(datei!);
  },
  'pdf-pruefung': async () => {
    const { pruefePdf } = await import('./auftraege/pdf');
    return ([datei]) => pruefePdf(datei!);
  },
  beleg: async () => {
    const { fuegeBelegZusammen } = await import('./auftraege/pdf');
    return ([original, ergaenzung], kopf) =>
      fuegeBelegZusammen(original!, ergaenzung!, kopf as Belegangaben);
  },
  nachricht: async () => {
    const { liesNachricht } = await import('./auftraege/nachricht');
    return ([datei]) => liesNachricht(datei!);
  },
};

function ablehnung(e: unknown): Ablehnung {
  if (e instanceof NichtLesbar) return { grund: e.grund, detail: e.message.slice(0, 300) };
  return { grund: 'unlesbar' };
}

async function antworte(lesen: Lesen, rahmen: Buffer): Promise<Buffer[]> {
  try {
    const { kopf, teile } = entpacke(rahmen);
    const gelesen = await lesen(teile, kopf);
    return packe({ ergebnis: gelesen.kopf }, gelesen.teile);
  } catch (e) {
    return packe({ ablehnung: ablehnung(e) });
  }
}

let endet = false;
/** Die erste Antwort gilt; ein später Fehler neben ihr ändert nichts mehr. */
async function beende(antwort: Buffer[]): Promise<void> {
  if (endet) return;
  endet = true;
  await new Promise<void>((fertig) => {
    new Socket({ fd: 3, readable: false }).end(Buffer.concat(antwort), () => fertig());
  });
  process.exit(0);
}

const auftrag = process.argv[2];
if (auftrag === 'selbstprobe') {
  await Promise.all(Object.values(LADEN).map((laden) => laden()));
  process.exit(0);
} else {
  const lesen = await LADEN[auftrag as Auftrag]();
  // Ein Parser kann auch außerhalb seines Aufrufs werfen, etwa in einem Stream. Auch das
  // liegt an der Datei; als Störung gälte sie, wenn der Prozess daran endete.
  process.on('uncaughtException', (e) => void beende(packe({ ablehnung: ablehnung(e) })));
  await beende(await antworte(lesen, await buffer(process.stdin)));
}
