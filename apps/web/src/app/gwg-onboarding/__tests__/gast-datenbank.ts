/**
 * Ersetzt in den Unit-Tests der Server Actions die Datenbank der Selbstauskunft: je Funktion
 * `app.gwg_guest_*` eine Antwort. Was die Funktionen selbst prüfen, steht in den Suiten
 * `packages/db/src/__tests__/gwg-gast*.test.ts` und in `einladung-db.test.ts`.
 */
type Answer = (...values: unknown[]) => unknown;

interface GuestCall {
  /** Tokenhash, unter dem die Transaktion lief. */
  hash: string;
  /** Laufende Nummer der Transaktion ab 1. */
  transaction: number;
  name: string;
  values: unknown[];
}

const answers = new Map<string, Answer>();
let transactions = 0;
let lostCommit = 0;

export const guestDb = {
  calls: [] as GuestCall[],
  /** Nummern der Transaktionen, die ein Fehler zurückgenommen hat. */
  rolledBack: [] as number[],

  reset() {
    answers.clear();
    guestDb.calls = [];
    guestDb.rolledBack = [];
    transactions = 0;
    lostCommit = 0;
  },

  /** Ein Wert gilt für jeden Aufruf; eine Funktion bekommt die Argumente und darf werfen. */
  answer(name: string, answer: unknown) {
    answers.set(name, typeof answer === 'function' ? (answer as Answer) : () => answer);
  },

  /** Diese Transaktion läuft durch, ihre Bestätigung geht aber verloren. */
  loseCommitOf(transaction: number) {
    lostCommit = transaction;
  },

  names: () => guestDb.calls.map((call) => call.name),
  callsOf: (name: string) => guestDb.calls.filter((call) => call.name === name),
};

const tx = (hash: string, transaction: number) => ({
  $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const text = sql.join('?');
    const name = /app\.(gwg_guest_\w+)\(/.exec(text)?.[1];
    const alias = /AS (\w+)\s*$/.exec(text)?.[1];
    const answer = name && answers.get(name);
    if (!name || !alias || !answer) throw new Error(`Unerwarteter Datenbankzugriff: ${text}`);
    guestDb.calls.push({ hash, transaction, name, values });
    return [{ [alias]: await answer(...values) }];
  },
});

/** Ersatz für `@taxtronik/db/tenant-context`. */
export async function withGwgInviteContext(
  hash: string,
  work: (tx: unknown) => Promise<unknown>,
): Promise<unknown> {
  transactions += 1;
  const transaction = transactions;
  const result = await work(tx(hash, transaction)).catch((error: unknown) => {
    guestDb.rolledBack.push(transaction);
    throw error;
  });
  if (transaction === lostCommit) throw new Error('COMMIT acknowledgement lost');
  return result;
}
