// Leserprozess für grenzen.test.ts: Das Verhalten steht im ersten Teil der Anfrage.
import { Buffer } from 'node:buffer';
import { writeFileSync, writeSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';

if (process.argv[2] === 'selbstprobe') process.exit(0);

const rahmen = await buffer(process.stdin);
const antworte = (text) => writeSync(3, text);
const halte = [];

const VERHALTEN = {
  umgebung: () => antworte(JSON.stringify(process.env)),
  schleife: () => {
    for (;;);
  },
  puffer: () => {
    for (;;) halte.push(Buffer.alloc(8 * 1024 * 1024, 1));
  },
  heap: () => {
    for (;;) halte.push(Array.from({ length: 1000 }, (_, i) => `${i}-${halte.length}`));
  },
  absturz: () => process.kill(process.pid, 'SIGSEGV'),
  abbruch: () => process.exit(1),
  schweigen: () => new Promise(() => undefined),
  schwall: () => writeFileSync(3, Buffer.alloc(3 * 1024 * 1024)),
  unsinn: () => antworte('keine Antwort nach Protokoll'),
};

const [verhalten] = Object.keys(VERHALTEN).filter((name) => rahmen.includes(name));
await VERHALTEN[verhalten]();
