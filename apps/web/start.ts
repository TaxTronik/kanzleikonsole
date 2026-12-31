// Einstieg des Web-Images; scripts/prozesse-trennen.mjs bündelt ihn als start.mjs. Er prüft,
// was der Prozess ist, und lädt erst danach den Standalone-Server im Ordner seines Prozesses:
//
//   1. TAXTRONIK_PROZESS und das ENV-Profil (packages/config/src/env-schema.ts). Der Server
//      selbst liest die Umgebung erst mit der ersten Seite, die sie braucht.
//   2. Die Datenbankrolle. Ist die Datenbank nicht erreichbar, wartet der Start.
//
// Passt etwas nicht, endet der Prozess mit Code 1. Vor dem Server steht die Anfrageprüfung
// (src/server/http/anfragepruefung.ts).
//
// Fachkatalog: ACCESS-TENANT-RLS-001
import http from 'node:http';
import { URL } from 'node:url';
import { parseEnvProfileFrom } from '@taxtronik/config/env-schema';
import { verlangeDatenbankrolle } from '@taxtronik/db/datenbankrolle';
import { mitAnfragepruefung } from './src/server/http/anfragepruefung';

async function starte(): Promise<void> {
  const prozess = process.env['TAXTRONIK_PROZESS'];
  if (prozess !== 'kanzlei' && prozess !== 'portal') {
    throw new Error(
      'TAXTRONIK_PROZESS muss kanzlei oder portal sein; der Webserver startet nicht.',
    );
  }
  // Der Standalone-Server setzt NODE_ENV auf denselben Wert. NEXT_PHASE nimmt `next build` von
  // Prüfungen aus und hat in einem laufenden Prozess nichts verloren.
  Object.assign(process.env, { NODE_ENV: 'production' });
  delete process.env['NEXT_PHASE'];

  const profil = prozess === 'portal' ? 'portal' : 'web';
  const { DATABASE_APP_URL } = parseEnvProfileFrom(profil, process.env);
  const rolle = prozess === 'portal' ? 'taxtronik_portal' : 'taxtronik_app';
  await verlangeDatenbankrolle(DATABASE_APP_URL, rolle, (text) => console.warn(text));

  // Next erzeugt seinen Server selbst und reicht nur den Empfänger herein. WebSockets gibt es
  // nicht; ohne die Angabe ginge eine Anfrage mit `Upgrade` an der Prüfung vorbei an Next.
  const createServer = http.createServer;
  http.createServer = ((empfaenger: http.RequestListener) =>
    createServer(
      { shouldUpgradeCallback: () => false },
      mitAnfragepruefung(empfaenger),
    )) as typeof http.createServer;
  await import(new URL(`./prozesse/${prozess}/server.js`, import.meta.url).href);
}

try {
  await starte();
} catch (fehler) {
  console.error(fehler instanceof Error ? fehler.message : fehler);
  process.exit(1);
}
