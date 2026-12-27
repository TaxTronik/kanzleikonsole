// Hochladen von Rechnungen und Fotos in den Eingang. Läuft als normales
// Formular an die Host-Anwendung (`paths.inboundUpload`), nicht als Server
// Action: Dateien sind größer, als Actions annehmen.

import { inboundSkippedText } from '@taxone/core/client';

export interface UploadResult {
  /** `reading`: taxone liest den Beleg gerade. */
  created: { id: string; reading?: boolean }[];
  /** Dateinamen, die schon im Eingang liegen. */
  duplicates: string[];
  /** Doppelte, deren Beleg aussortiert ist: wohl versehentlich. */
  setAside?: { fileName: string; id: string }[];
  /** Was nicht angekommen ist; zu viele Dateien auf einmal stehen mit `count` vorn. */
  skipped: { fileName: string; reason: string; count?: number }[];
  /** War ein Kontoauszug dabei: was taxone daraus gemacht hat. */
  bank?: BankUpload;
}

export interface BankUpload {
  /** `fetch`: direkt bei der Bank abgerufen, nicht als Datei hochgeladen. */
  format?: 'csv' | 'camt' | 'fetch';
  lines: number;
  /** Buchungen, die taxone noch nicht kannte. */
  added: number;
  known: number;
  /** Ausgelassene Zeilen: vorgemerkt, fremde Währung oder nicht lesbar. */
  skipped: number;
  /** Von den neuen vielleicht doppelt; zu jeder steht eine Frage. Fehlt, wenn es keine gibt. */
  suspected?: number;
  /** Von selbst zugeordnet. */
  matched: number;
  /** Buchungen, zu denen taxone eine Frage hat. */
  questions: number;
}

/**
 * `status` im Fehlerfall, wenn der Grund sicher ist: 401 heißt neu anmelden
 * (auch nach einer Weiterleitung, etwa zur Anmeldeseite), 413 zu groß. Sonst der
 * Status der Antwort, soweit es einer für einen Fehler ist.
 * `lost`: Es kam keine Antwort, oder bei mehreren Vorgängen endete der letzte so,
 * dass die Seite stehen bleiben soll (`keepsPage`); dann nicht neu laden
 * (`refreshAfterAnswer`). Setzt nur die Oberfläche selbst.
 */
export type UploadOutcome =
  | { ok: true; data: UploadResult; lost?: true }
  | { ok: false; error: string; status?: number; lost?: true };

const FAILED = 'Das Hochladen hat nicht geklappt. Bitte versuchen Sie es noch einmal.';
const SIGN_IN = 'Bitte melden Sie sich neu an und versuchen Sie es noch einmal.';
/** Derselbe Satz wie in der eigenen Antwort der Host-Anwendung auf zu viel auf einmal. */
const TOO_BIG = 'Das ist zu viel auf einmal. Bitte in kleineren Teilen hochladen.';

export async function uploadInbound(url: string, files: Iterable<File>): Promise<UploadOutcome> {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    return {
      ok: false,
      error: 'Keine Verbindung. Bitte später noch einmal versuchen.',
      lost: true,
    };
  }
  const type = response.headers.get('content-type') ?? '';
  const status = response.status >= 400 ? { status: response.status } : {};
  // Zuerst die eigene Antwort: Die Host-Anwendung sagt selbst, was los ist (auch bei 401 und 413).
  if (type.includes('json')) {
    try {
      const body = (await response.json()) as UploadOutcome;
      return body.ok ? body : { ok: false, error: body.error || FAILED, ...status };
    } catch (error) {
      // Kein JSON ist eine Antwort; alles andere heißt, dass die Verbindung mittendrin abriss.
      const lost = error instanceof SyntaxError ? {} : { lost: true as const };
      return { ok: false, error: FAILED, ...status, ...lost };
    }
  }
  // Ohne JSON heißt nur eine Weiterleitung (zur Anmeldeseite) oder 401 „neu anmelden“.
  // Jede andere Antwort (Fehler 500, eine fremde Seite, 413 von einem vorgeschalteten
  // Server) rät nicht zur Anmeldung: Die führte nur ins Leere.
  if (response.redirected || response.status === 401)
    return { ok: false, error: SIGN_IN, status: 401 };
  if (response.status === 413) return { ok: false, error: TOO_BIG, status: 413 };
  return { ok: false, error: FAILED, ...status };
}

/**
 * Was aus einem Kontoauszug geworden ist, über zwei Hochlade-Vorgänge zusammengezählt.
 * `questions` ist kein Zähler je Auszug, sondern der Stand danach im ganzen Bestand:
 * Es gilt der spätere Wert, wie in der Host-Anwendung innerhalb einer Anfrage.
 */
function mergeBank(first: BankUpload, second: BankUpload): BankUpload {
  const suspected = (first.suspected ?? 0) + (second.suspected ?? 0);
  return {
    ...(first.format && first.format === second.format ? { format: first.format } : {}),
    lines: first.lines + second.lines,
    added: first.added + second.added,
    known: first.known + second.known,
    ...(suspected > 0 ? { suspected } : {}),
    skipped: first.skipped + second.skipped,
    matched: first.matched + second.matched,
    questions: second.questions,
  };
}

/** Zwei Ergebnisse zu einem, in der Reihenfolge des Hochladens: Der erste neue Beleg bleibt vorn. */
export function mergeUploadResults(first: UploadResult, second: UploadResult): UploadResult {
  const setAside = [...(first.setAside ?? []), ...(second.setAside ?? [])];
  const bank =
    first.bank && second.bank ? mergeBank(first.bank, second.bank) : (first.bank ?? second.bank);
  return {
    created: [...first.created, ...second.created],
    duplicates: [...first.duplicates, ...second.duplicates],
    ...(setAside.length > 0 ? { setAside } : {}),
    skipped: [...first.skipped, ...second.skipped],
    ...(bank ? { bank } : {}),
  };
}

/** Ein Vorgang ohne Ergebnis und seine Dateien. */
export interface FailedUpload {
  fileNames: readonly string[];
  error: string;
  status?: number;
  lost?: true;
}

const skippedIn = ({ fileNames, error }: FailedUpload) =>
  fileNames.map((fileName) => ({ fileName, reason: error }));

/**
 * Was zu mehreren Vorgängen ohne Ergebnis zu sagen ist, in ihrer Reihenfolge. Derselbe Fehler
 * steht einmal da. Eine Meldung ohne Fehlerstatus gilt nur für ihren Vorgang: Eine
 * Host-Anwendung, die Belege erst später auswertet, meldet so auch Angekommenes
 * („2 Dateien sind angekommen"). „Keine Verbindung" und „Bitte neu anmelden" sagen nicht,
 * worum es geht; neben anderen Meldungen stehen deshalb die Dateien dabei.
 */
function failedText(failures: readonly FailedUpload[]): string {
  const told: FailedUpload[] = [];
  for (const failure of failures) {
    const certain = failure.lost || failure.status !== undefined;
    const at = certain ? told.findIndex((entry) => entry.error === failure.error) : -1;
    const same = told[at];
    if (same) told[at] = { ...same, fileNames: [...same.fileNames, ...failure.fileNames] };
    else told.push(failure);
  }
  if (told.length === 1) return told[0]!.error;
  return told
    .map((entry, at) => {
      const text = keepsPage({ ok: false, ...entry })
        ? inboundSkippedText(skippedIn(entry))
        : entry.error;
      return at === 0 ? text : `Zu den nächsten Dateien: ${text}`;
    })
    .join(' ');
}

/**
 * Mehrere Hochlade-Vorgänge als ein Ergebnis, etwa wenn während des Hochladens
 * weitere Dateien dazukamen. Kam kein Ergebnis, stehen alle Meldungen da. Sonst
 * stehen die Dateien eines gescheiterten Vorgangs mit dem Grund bei dem, was
 * nicht angekommen ist. `stay`: Nach dem letzten Vorgang die Seite nicht neu laden (`keepsPage`).
 */
export function combineUploads(
  results: readonly UploadResult[],
  failures: readonly FailedUpload[],
  stay = false,
): UploadOutcome {
  const lost = stay ? { lost: true as const } : {};
  if (results.length === 0) return { ok: false, error: failedText(failures) || FAILED, ...lost };
  const failed = failures.map(
    (failure): UploadResult => ({
      created: [],
      duplicates: [],
      skipped: skippedIn(failure),
    }),
  );
  return { ok: true, data: [...results, ...failed].reduce(mergeUploadResults), ...lost };
}

/**
 * Nach diesem Vorgang die Seite nicht neu laden: Es kam keine Antwort, oder die
 * Anmeldung ist abgelaufen. Die Meldung dazu ginge sonst verloren.
 */
export const keepsPage = (outcome: UploadOutcome): boolean =>
  outcome.lost === true || (!outcome.ok && outcome.status === 401);

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Was aus einem Kontoauszug geworden ist, in ein paar kurzen Sätzen. */
export function bankSummary(bank: BankUpload, product: string): string {
  const fetched = bank.format === 'fetch';
  if (bank.added === 0) {
    if (fetched) return 'Keine neuen Umsätze seit dem letzten Abruf.';
    return bank.known > 0
      ? `Diesen Kontoauszug kennt ${product} schon.`
      : `Im Kontoauszug steht keine Buchung, die ${product} übernehmen kann.`;
  }
  const added = count(bank.added, 'neue Buchung', 'neue Buchungen');
  const parts = [fetched ? `Vom Konto geholt: ${added}.` : `Kontoauszug gelesen: ${added}.`];
  const suspected = bank.suspected ?? 0;
  if (suspected > 0) {
    parts.push(
      suspected === 1
        ? `1 davon kennt ${product} vielleicht schon.`
        : `${suspected} davon kennt ${product} vielleicht schon.`,
    );
  }
  if (bank.matched > 0) parts.push(`${bank.matched} hat ${product} selbst zugeordnet.`);
  parts.push(
    bank.questions > 0
      ? `Zu ${bank.questions === 1 ? '1 Buchung hat es eine Frage' : `${bank.questions} Buchungen hat es Fragen`}.`
      : 'Es ist keine Frage offen.',
  );
  if (bank.skipped > 0) {
    parts.push(
      `${count(bank.skipped, 'Zeile', 'Zeilen')} ausgelassen (vorgemerkt, fremde Währung oder nicht lesbar).`,
    );
  }
  return parts.join(' ');
}

/**
 * Doppelte, deren Beleg aussortiert ist: wo sie liegen und dass sie sich
 * zurückholen lassen. Von selbst holt taxone nichts zurück. Leer, wenn es keine gibt.
 */
export function setAsideText(result: UploadResult): string {
  const setAside = result.setAside ?? [];
  if (setAside.length === 0) return '';
  return setAside.length === 1
    ? `„${setAside[0]!.fileName}" hatten Sie aussortiert. Im Beleg steht „Zurückholen".`
    : `${setAside.length} Dateien hatten Sie aussortiert. Unter „Aussortiertes ansehen" lassen sie sich zurückholen.`;
}

/**
 * Doppelte ohne die aussortierten: wie viele und, wenn es einer ist, sein Name.
 */
export function plainDuplicates(result: UploadResult): { count: number; name: string } {
  const setAside = result.setAside ?? [];
  const plain = Math.max(0, result.duplicates.length - setAside.length);
  const name =
    result.duplicates.find((entry) => !setAside.some((aside) => aside.fileName === entry)) ??
    result.duplicates[0] ??
    '';
  return { count: plain, name };
}

/**
 * Ein Satz dazu, was mit den Dateien geschehen ist: zuerst das Gute, dann die Ausnahmen.
 * `stale`: Die Seite lädt danach nicht neu und zeigt das Neue also noch nicht.
 */
export function uploadSummary(result: UploadResult, product: string, stale = false): string {
  const parts: string[] = [];
  if (result.bank) parts.push(bankSummary(result.bank, product));
  if (result.created.length > 0) {
    parts.push(`${count(result.created.length, 'Beleg ist', 'Belege sind')} angekommen.`);
    const first = result.created.length === 1 ? 'Er' : 'Der erste';
    if (!stale) parts.push(`${first} liegt jetzt oben auf dem Stapel.`);
  }
  if (stale && (result.created.length > 0 || (result.bank?.added ?? 0) > 0))
    parts.push('Das Neue sehen Sie, sobald Sie die Seite neu laden.');
  const plain = plainDuplicates(result);
  if (plain.count > 0) {
    parts.push(
      plain.count === 1
        ? `„${plain.name}" liegt schon bei den Belegen.`
        : `${plain.count} Dateien liegen schon bei den Belegen.`,
    );
  }
  const setAside = setAsideText(result);
  if (setAside) parts.push(setAside);
  const missed = inboundSkippedText(result.skipped, 3);
  if (missed) parts.push(missed);
  return parts.join(' ') || 'Es wurde nichts abgelegt.';
}
