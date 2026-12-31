// Einstieg des Workers. In Produktion prüft er zuerst, als wer die Verbindungen arbeiten, und
// lädt erst danach die Job-Module: Schon ihr Import nimmt Aufträge an.
//
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// K-09: ENV-Profil „worker“ wählen, bevor ein Modul @taxtronik/config
// auswertet. Muss der erste Import bleiben (Regel in eslint.config.mjs).
import '@taxtronik/config/profiles/worker';
import { verlangeDatenbankrolle } from '@taxtronik/db/datenbankrolle';
import { env } from './env';
import { log } from './logger';

if (env.NODE_ENV === 'production') {
  const melde = (text: string) => log.warn(`worker: ${text}`);
  try {
    await verlangeDatenbankrolle(env.DATABASE_APP_URL, 'taxtronik_app', melde);
    await verlangeDatenbankrolle(env.DATABASE_URL, 'taxtronik_owner', melde);
  } catch (fehler) {
    log.error({ err: (fehler as Error).message }, 'worker: failed to start');
    process.exit(1);
  }
}
await import('./index');
