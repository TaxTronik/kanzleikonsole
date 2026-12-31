// =============================================================================
// Protokoll zwischen Web/Worker und dem Lesedienst (docs/adr/0024)
//
// Je Datei eine Anfrage: POST /lesen/<auftrag>. Anfrage und Antwort sind ein
// Rahmen aus Kopf (JSON) und Teilen (Bytes). Der Dienst reicht die Anfrage
// ungelesen an einen eigenen Prozess je Datei weiter. Dessen Antwort gilt als
// fremd: Der Client prüft Länge, Kopf und Teile, bevor er etwas daraus nimmt
// (antworten.ts). Dieses Modul lädt auch der Leserprozess, der je Datei neu
// startet; deshalb bleibt es ohne Abhängigkeiten.
// =============================================================================

const MIB = 1024 * 1024;

export interface Auftragsgrenzen {
  /** Größte Anfrage bzw. Antwort in Bytes, jeweils mit Rahmen. */
  eingabe: number;
  antwort: number;
  fristMs: number;
  /** Heap von V8 und gesamter Arbeitsspeicher des Prozesses. */
  heapMb: number;
  speicherMb: number;
}

/**
 * Die Speichergrenzen gelten je Datei. Zwei Dateien zugleich passen damit in den
 * Container (mem_limit in docker-compose.app.yml). Uploads sind höchstens 25 MiB
 * groß; ein Beleg bringt zusätzlich die eigene Ergänzung mit.
 */
export const AUFTRAEGE = {
  /** Erstes Blatt einer XLSX: nur Zeilen mit Inhalt in der ersten Spalte. */
  tabelle: { eingabe: 26 * MIB, antwort: 4 * MIB, fristMs: 30_000, heapMb: 512, speicherMb: 768 },
  /** Text einer PDF. */
  'pdf-text': {
    eingabe: 26 * MIB,
    antwort: 8 * MIB,
    fristMs: 30_000,
    heapMb: 256,
    speicherMb: 512,
  },
  /** HTML einer DOCX, Bilder ohne Inhalt. */
  'docx-html': {
    eingabe: 26 * MIB,
    antwort: 8 * MIB,
    fristMs: 30_000,
    heapMb: 256,
    speicherMb: 512,
  },
  'pdf-seiten': { eingabe: 26 * MIB, antwort: MIB, fristMs: 30_000, heapMb: 256, speicherMb: 512 },
  /** Wie `pdf-seiten`, lehnt aber verschlüsselte und fehlerhafte PDF ab. */
  'pdf-pruefung': {
    eingabe: 26 * MIB,
    antwort: MIB,
    fristMs: 10_000,
    heapMb: 128,
    speicherMb: 256,
  },
  /** Originalbeleg und Ergänzung in eine PDF. */
  beleg: { eingabe: 52 * MIB, antwort: 60 * MIB, fristMs: 30_000, heapMb: 512, speicherMb: 768 },
  /** Mail in Absender, Empfänger, Text und Anhänge zerlegen. */
  nachricht: {
    eingabe: 26 * MIB,
    antwort: 30 * MIB,
    fristMs: 30_000,
    heapMb: 256,
    speicherMb: 512,
  },
} as const satisfies Record<string, Auftragsgrenzen>;

export type Auftrag = keyof typeof AUFTRAEGE;

export function istAuftrag(name: string): name is Auftrag {
  return Object.hasOwn(AUFTRAEGE, name);
}

export const LESEDIENST_PORT = 3400;
/** So lange wartet eine Datei auf einen freien Platz, bevor der Dienst sie abweist. */
export const WARTEZEIT_MS = 10_000;

export const MAX_ZEILEN = 10_000;
export const MAX_ZELLEN = 100_000;
export const MAX_ANHAENGE = 50;
export const MAX_BELEGSEITEN = 200;
/** Gelesene Länge des Mailtextes; der Eingangskorb zeigt weniger. */
export const MAX_MAILTEXT = 256 * 1024;
export const MAX_ZEILE = 10_000;

// --- Rahmen: 4 Byte Kopflänge, Kopf, Teile -----------------------------------

const MAX_KOPF = 8 * MIB;

function sindTeillaengen(wert: unknown): wert is number[] {
  return (
    Array.isArray(wert) &&
    wert.length <= MAX_ANHAENGE &&
    wert.every((laenge) => Number.isSafeInteger(laenge) && laenge >= 0)
  );
}

export function packe(kopf: object, teile: readonly Uint8Array[] = []): Buffer[] {
  const json = Buffer.from(JSON.stringify({ kopf, teile: teile.map((teil) => teil.byteLength) }));
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(json.length);
  return [
    laenge,
    json,
    ...teile.map((teil) => Buffer.from(teil.buffer, teil.byteOffset, teil.byteLength)),
  ];
}

/** Wirft bei jeder Abweichung; die Teile sind Ausschnitte von `rahmen`. */
export function entpacke(rahmen: Buffer): { kopf: unknown; teile: Buffer[] } {
  const kopflaenge = rahmen.length >= 4 ? rahmen.readUInt32BE(0) : Infinity;
  if (kopflaenge > MAX_KOPF || 4 + kopflaenge > rahmen.length)
    throw new Error('Rahmen unvollständig');
  const { kopf, teile } = JSON.parse(rahmen.toString('utf8', 4, 4 + kopflaenge));
  if (!sindTeillaengen(teile)) throw new Error('Rahmen ohne Teillängen');
  let anfang = 4 + kopflaenge;
  const inhalte = teile.map((laenge) => rahmen.subarray(anfang, (anfang += laenge)));
  if (anfang !== rahmen.length) throw new Error('Teile und Rahmen sind verschieden lang');
  return { kopf, teile: inhalte };
}

// --- Köpfe ---------------------------------------------------------------------

export const BELEGTYPEN = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export interface Belegangaben {
  mime: (typeof BELEGTYPEN)[number];
  /** ISO-Zeitpunkt für die PDF-Angaben. */
  zeitpunkt: string;
}

export const kuerze = (text: string) => text.slice(0, MAX_ZEILE);
