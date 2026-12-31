// =============================================================================
// Prisma-Owner-Client (T-1).
//
// Zweiter Prisma-Client, der IMMER `DATABASE_URL` (Owner-Rolle mit BYPASSRLS)
// verwendet. Begründung:
//  - Login-Flow läuft VOR dem Tenant-Context (`current_setting('app.…') = NULL`)
//    → die App-Rolle würde nichts sehen. Auth muss Owner sein.
//  - CLI-Tools (z. B. `pnpm verify:chain`) iterieren über alle Tenants. Mit der
//    App-Rolle würde `tenant.findMany()` ein leeres Array liefern, weil
//    `tenant_self_read` nur `id = current_tenant_id()` zulässt — der CLI
//    schlösse stillschweigend „grün" ab, ohne je einen Audit-Eintrag geprüft
//    zu haben. Compliance-blocker.
//
// Der Client entsteht beim Import und verlangt `DATABASE_URL`. Deshalb steht er
// nur unter `@taxtronik/db/owner-client` und nicht im Barrel. Worker und
// Host-Werkzeuge importieren ihn; welche Laufzeitmodule des Webs ihn noch
// erreichen, hält apps/web/src/app/__tests__/prisma-client-guard.test.ts fest.
//
// S-01 (ADR 0002): In den Containern app und worker ist `DATABASE_URL` die
// Rolle `taxtronik_owner` — BYPASSRLS, aber kein Superuser. Sie darf nur
// Daten lesen und schreiben (Grants aus Migration 20261006160000); DDL,
// TRUNCATE, Rollen, Trigger-Abschaltung und Änderungen an audit_log/
// audit_seal/audit_anchor scheitern. Was ein Owner-Pfad darüber hinaus
// braucht, gehört als gezielter Grant oder SECURITY-DEFINER-Funktion in eine
// Migration (Rechtetest: __tests__/owner-role-privileges.test.ts). Nur
// Werkzeuge der Operator-CLI verbinden über diese Variable als Superuser.
// =============================================================================

import { mitBedingungspruefung } from './bedingungen';
import { PrismaClient as PrismaClientCtor, type PrismaClientInstance } from './prisma-client';
import { createPostgresAdapter, requireDatabaseUrl } from './prisma-adapter';

type PrismaClient = PrismaClientInstance;

declare global {
  // `var` is intentional for ambient globalThis augmentation.
  // noinspection ES6ConvertVarToLetConst
  var __taxtronikPrismaOwner: PrismaClient | undefined;
}

function buildOwnerClient(): PrismaClient {
  return mitBedingungspruefung(
    new PrismaClientCtor({
      adapter: createPostgresAdapter(
        requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL'),
        {},
        'owner',
      ),
      log: ['warn', 'error'],
    }),
  );
}

export const prismaOwner: PrismaClient = globalThis.__taxtronikPrismaOwner ?? buildOwnerClient();

if (process.env['NODE_ENV'] !== 'production') {
  globalThis.__taxtronikPrismaOwner = prismaOwner;
}
