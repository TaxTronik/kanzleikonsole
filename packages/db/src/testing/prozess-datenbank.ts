// Namen und Verbindungen der Datenbank je Vitest-Prozess (./prozess-datenbanken.ts).

/** Verbindungen der DB-Suiten; alle zeigen auf dieselbe Datenbank. */
export const DATENBANK_VARIABLEN = [
  'DATABASE_URL',
  'DATABASE_APP_URL',
  'EVIDENCE_DB_ADMIN_URL',
] as const;

/** Kennung des Laufs; setzt der globale Aufbau, erben die Testprozesse. */
export const LAUF_VARIABLE = 'DB_TEST_LAUF';

export const PROZESS_PRAEFIX = '_vitest_';

export function ausgangsUrls(env: NodeJS.ProcessEnv): Array<[string, string]> {
  return DATENBANK_VARIABLEN.flatMap((name) => {
    const wert = env[name];
    return wert ? [[name, wert] as [string, string]] : [];
  });
}

export function mitDatenbank(url: string, datenbank: string): string {
  const ziel = new URL(url);
  ziel.pathname = `/${encodeURIComponent(datenbank)}`;
  return ziel.href;
}

export function prozessDatenbank(quelle: string, lauf: string, prozess: number | string): string {
  const name = `${quelle}${PROZESS_PRAEFIX}${lauf}_${prozess}`;
  // PostgreSQL kürzt längere Namen still; zwei Prozesse träfen dann dieselbe Datenbank.
  if (Buffer.byteLength(name) > 63) throw new Error(`Datenbankname zu lang: ${name}`);
  return name;
}

/** Ist es die Kopie eines Testprozesses? Sie gehört nur diesem Lauf und wird danach gelöscht. */
export function istProzessDatenbank(url: string): boolean {
  return /_vitest_[0-9a-f]{8}_[0-9]+$/.test(new URL(url).pathname);
}

/** Stellt die Verbindungen des laufenden Prozesses auf seine Kopie um. */
export function verbindungenUmstellen(env: NodeJS.ProcessEnv): void {
  const lauf = env[LAUF_VARIABLE];
  if (!lauf) return;
  const prozess = env['VITEST_POOL_ID'];
  if (!prozess) throw new Error('VITEST_POOL_ID fehlt: keine Datenbank für diesen Prozess.');
  for (const [name, url] of ausgangsUrls(env)) {
    const quelle = decodeURIComponent(new URL(url).pathname.slice(1));
    if (quelle.includes(`${PROZESS_PRAEFIX}${lauf}_`)) continue;
    env[name] = mitDatenbank(url, prozessDatenbank(quelle, lauf, prozess));
  }
}

/** Adressen, an denen die DB-Suiten schreiben dürfen. */
export const LOKAL = ['localhost', '127.0.0.1', '[::1]'];

/** Ob die DB-Suiten laufen; wirft in CI ohne Schalter und bei nicht lokalen Adressen. */
export function eingeschaltet(env: NodeJS.ProcessEnv): boolean {
  if (env['DB_TESTS'] !== '1') {
    if (env['CI'] === 'true') {
      throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
    }
    return false;
  }
  for (const name of DATENBANK_VARIABLEN) {
    const wert = env[name];
    if (!wert && name !== 'DATABASE_URL') continue;
    const url = wert && URL.canParse(wert) ? new URL(wert) : null;
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error(`Die DB-Suiten brauchen eine PostgreSQL-Adresse in ${name}.`);
    }
    if (!LOKAL.includes(url.hostname)) {
      throw new Error(`Die DB-Suiten laufen nur gegen einen lokalen Server (${name}).`);
    }
  }
  return true;
}
