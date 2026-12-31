// Baut den Prisma-Client des Request-Pfads. Getrennt vom Singleton in client.ts, damit
// Werkzeuge und Tests ihn für eine andere Anmeldung bauen können.

import { mitBedingungspruefung } from './bedingungen';
import { PrismaClient, type PrismaClientInstance } from './prisma-client';
import { APP_SESSION_LIMITS, createPostgresAdapter, optionalDatabaseUrl } from './prisma-adapter';

/** Minimaler ENV-Ausschnitt, den die Datasource-Auswahl braucht. */
export interface AppDatasourceEnv {
  NODE_ENV?: string | undefined;
  DATABASE_APP_URL?: string | undefined;
}

/**
 * Wählt die Datasource-URL für den App-Prisma-Client (Request-Pfad).
 *
 * Fail-closed RLS-Backstop: Die Owner-Verbindung (`taxtronik_owner`, in Dev/CI
 * teils der Superuser `taxtronik`) hat BYPASSRLS. Ein Rückfall auf DATABASE_URL
 * würde die komplette Mandantentrennung aushebeln (§ 203 StGB); es gibt ihn in
 * keiner Umgebung. @taxtronik/config prüft die Variable zwar beim Boot, aber
 * dieser Client liest process.env direkt und darf sich nicht auf die
 * Import-Reihenfolge verlassen. Außerhalb der Produktion bleibt der Wert leer,
 * damit Unit-Tests das Paket ohne Datenbank laden können; der Client zeigt dann
 * auf eine Adresse, die nicht antwortet.
 */
export function resolveAppDatasourceUrl(env: AppDatasourceEnv): string | undefined {
  if (env.NODE_ENV === 'production' && !env.DATABASE_APP_URL) {
    throw new Error(
      '[db] DATABASE_APP_URL ist in Produktion Pflicht. Kein Fallback auf die ' +
        'Owner-Verbindung (BYPASSRLS) — das würde die RLS-Mandantentrennung aushebeln.',
    );
  }
  return env.DATABASE_APP_URL;
}

/** Client des Request-Pfads für die Datenbankrolle in `env`. */
export function buildAppClient(env: AppDatasourceEnv = process.env): PrismaClientInstance {
  const datasourceUrl = resolveAppDatasourceUrl(env);

  return mitBedingungspruefung(
    new PrismaClient({
      adapter: createPostgresAdapter(optionalDatabaseUrl(datasourceUrl), APP_SESSION_LIMITS, 'app'),
      log:
        process.env['NODE_ENV'] === 'development'
          ? [{ emit: 'event', level: 'query' }, 'warn', 'error']
          : ['warn', 'error'],
    }),
  );
}
