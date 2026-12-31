// Prüft beim Start, als wer ein Prozess an der Datenbank arbeitet. Kanzlei und Portal trennt
// dort allein die Rolle (docs/adr/0027); mit der falschen liefe der Prozess ohne Meldung und
// ohne die Trennung.
//
// Fachkatalog: ACCESS-TENANT-RLS-001
import { Client } from 'pg';

/** Rollen aus den Migrationen; `bypassrls` haben nur Prozesse, die für alle Mandanten arbeiten. */
const ROLLEN = {
  taxtronik_app: { bypassrls: false },
  taxtronik_portal: { bypassrls: false },
  taxtronik_owner: { bypassrls: true },
} as const;
export type Datenbankrolle = keyof typeof ROLLEN;

interface Rollenzeile {
  name: string;
  superuser: boolean;
  bypassrls: boolean;
}

const ZEITLIMIT_MS = 5_000;

async function leseRolle(url: string): Promise<Rollenzeile> {
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: ZEITLIMIT_MS,
    query_timeout: ZEITLIMIT_MS,
  });
  // Ein Abbruch nach dem Verbindungsaufbau kommt als Ereignis und beendete sonst den Prozess.
  client.on('error', () => undefined);
  try {
    await client.connect();
    const { rows } = await client.query<Rollenzeile>(
      `SELECT rolname AS name, rolsuper AS superuser, rolbypassrls AS bypassrls
         FROM pg_catalog.pg_roles WHERE rolname = current_user`,
    );
    return rows[0]!;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Anmeldung abgewiesen, Datenbank unbekannt, Rechte fehlen: Warten ändert daran nichts. */
const ENDGUELTIG = /^(28|3D|42)/;

const meldung = (fehler: unknown): string => {
  const { code, message } = fehler as { code?: unknown; message?: unknown };
  return [code, message].filter((teil) => typeof teil === 'string' && teil !== '').join(' ');
};

/**
 * Wirft, wenn `url` nicht als `rolle` arbeitet oder die Rolle mehr darf als vorgesehen. Ist die
 * Datenbank nicht erreichbar, wartet die Prüfung und meldet das über `melde`.
 */
export async function verlangeDatenbankrolle(
  url: string,
  rolle: Datenbankrolle,
  melde: (text: string) => void,
  pauseMs = 2_000,
): Promise<void> {
  let ist: Rollenzeile | null = null;
  let gemeldet = '';
  while (ist === null) {
    try {
      ist = await leseRolle(url);
    } catch (fehler) {
      if (ENDGUELTIG.test(String((fehler as { code?: unknown }).code))) throw fehler;
      const grund = meldung(fehler);
      if (grund !== gemeldet) melde(`Datenbank nicht erreichbar, der Start wartet: ${grund}`);
      gemeldet = grund;
      await new Promise((weiter) => setTimeout(weiter, pauseMs));
    }
  }
  if (ist.name !== rolle || ist.superuser || ist.bypassrls !== ROLLEN[rolle].bypassrls) {
    const rechte = `${ist.superuser ? ', Superuser' : ''}${ist.bypassrls ? ', BYPASSRLS' : ''}`;
    throw new Error(
      `Dieser Prozess arbeitet nur als ${rolle}, angemeldet ist er als ${ist.name}${rechte}. Er startet nicht.`,
    );
  }
}
