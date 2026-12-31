// =============================================================================
// Tenant-Context-Helper.
//
// Setzt Session-Variablen (`app.current_tenant_id`, `app.current_actor_id`,
// `app.current_actor_type`) innerhalb einer Transaktion, damit die
// Postgres-RLS-Policies greifen.
//
// **Jeder DB-Zugriff der App MUSS durch withTenantContext gehen.**
// Direkter `prisma.xy.findMany()`-Aufruf ohne Context wird durch RLS blockiert
// (App-Role sieht NICHTS). Das ist Absicht — Defense in Depth gegen vergessene
// Tenant-Filter.
//
// TX-Serializer: Der tx-Client wird per Proxy serialisiert. Hintergrund:
// `prisma.$transaction()` hält genau eine pg-Connection. Mit dem
// driver-adapter `@prisma/adapter-pg` (Prisma 7) gehen Queries direkt an den
// pg.Client — und pg.Client erlaubt nur eine Query in-flight pro Connection
// (Deprecation-Warning ab pg@8, Error ab pg@9). Code wie
// `Promise.all([tx.a.findMany(), tx.b.findMany()])` würde sonst spammen.
// Der Proxy reiht alle Calls in eine Promise-Chain ein, läuft also sequenziell
// — was sie unter dem alten Query-Engine ohnehin taten, nur stillschweigend.
//
// Hinweis: Eine ZWEITE, tiefere Serialisierungs-Schicht sitzt im Driver-Adapter
// (prisma-adapter.ts). Sie ist nötig, weil Prisma 7s JS-Interpreter die
// Relations-Subqueries EINES `findUnique`/`findMany` mit `include` intern
// parallel feuert — unterhalb dieses Proxys. Beide Schichten zusammen halten
// die eine Tx-Connection garantiert single-flight (pg@9-fest).
// =============================================================================

import type { Prisma } from '@prisma/client';
import { prisma } from './client';
import { isSnapshotConflict } from './database-error';
import { portalSessionSource } from './portal-session-source';
import { TRANSACTION_ACTOR, type ActorType } from './transaction-actor';

export type { ActorType } from './transaction-actor';

export interface TenantContext {
  tenantId: string;
  actorId: string | null;
  /** Ohne PORTAL_GAST: Ein Gast hat keine Person, für die jemand handeln könnte. */
  actorType: Exclude<ActorType, 'PORTAL_GAST'>;
}

export type TxClient = Prisma.TransactionClient;

export interface PortalSessionContact {
  tenantId: string;
  contactId: string;
  clientId: string;
  email: string;
  fullName: string;
}

/** Wem eine Portalsitzung gehört; null ohne gültige Sitzung oder ohne offenen Zugang. */
export async function readPortalSession(secret: string): Promise<PortalSessionContact | null> {
  const [contact] = await prisma.$queryRaw<PortalSessionContact[]>`
    SELECT tenant_id::text AS "tenantId", contact_id::text AS "contactId",
           client_id::text AS "clientId", email, full_name AS "fullName"
      FROM app.portal_session_open(${secret})
     WHERE client_id IS NOT NULL`;
  return contact ?? null;
}

/** Ob dieser Prozess das Portal bedient (TAXTRONIK_PROZESS, apps/web/src/lib/prozess.ts). */
export function istPortalprozess(): boolean {
  return process.env['TAXTRONIK_PROZESS'] === 'portal';
}

/**
 * Der Portalprozess handelt nie für Personal oder System. Die Datenbank gibt ihm mit
 * taxtronik_portal ohnehin keines von beiden (app.current_actor_type); hier bricht ein
 * solcher Weg sofort ab, statt still keine Zeilen zu finden.
 */
function pruefeAkteur(actorType: ActorType): void {
  if (istPortalprozess() && actorType !== 'CLIENT_CONTACT' && actorType !== 'PORTAL_GAST') {
    throw new Error(`Der Portalprozess darf nicht als ${actorType} auf die Datenbank zugreifen.`);
  }
}

export interface TenantTransactionOptions {
  /**
   * Für beweisorientierte Mehrfach-Reads kann ein stabiler Transaktions-
   * snapshot verlangt werden. Der Standard bleibt aus Performancegründen die
   * Prisma/Postgres-Voreinstellung READ COMMITTED.
   */
  isolationLevel?: Prisma.TransactionIsolationLevel;
  // Mit RepeatableRead oder Serializable wird die Transaktion bei einem
  // Snapshot-Konflikt (isSnapshotConflict) bis zu dreimal neu ausgeführt.
  timeout?: number;
  maxWait?: number;
}

/**
 * Führt einen Callback mit gesetztem Tenant-Kontext aus.
 *
 * - Öffnet eine Transaktion (RLS-Variablen leben pro-Transaktion).
 * - Setzt `app.current_tenant_id`, `app.current_actor_id`, `app.current_actor_type`. Für einen
 *   Kontakt im Portalprozess nennt sie stattdessen das Geheimnis seiner Sitzung; Kanzlei und
 *   Kontakt bestimmt daraus die Datenbank (ACCESS-TENANT-RLS-001).
 * - Führt den Callback mit dem Transaktions-Client aus.
 *
 * Beispiel:
 * ```ts
 * await withTenantContext(ctx, async (tx) => {
 *   return tx.client.findMany();
 * });
 * ```
 */
function serializeTx<T extends object>(tx: T, actorType: ActorType): T {
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = <R>(work: () => R | Promise<R>): Promise<R> => {
    const next = chain.then(work, work);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next as Promise<R>;
  };
  const modelCache = new WeakMap<object, unknown>();
  const wrapModel = (model: object) => {
    const cached = modelCache.get(model);
    if (cached) return cached;
    const proxy = new Proxy(model, {
      get(target, prop, recv) {
        const val = Reflect.get(target, prop, recv);
        if (typeof val !== 'function') return val;
        return (...args: unknown[]) =>
          enqueue(() => (val as (...a: unknown[]) => unknown).apply(target, args));
      },
    });
    modelCache.set(model, proxy);
    return proxy;
  };
  return new Proxy(tx, {
    get(target, prop, recv) {
      if (prop === TRANSACTION_ACTOR) return actorType;
      const val = Reflect.get(target, prop, recv);
      if (typeof val === 'function') {
        return (...args: unknown[]) =>
          enqueue(() => (val as (...a: unknown[]) => unknown).apply(target, args));
      }
      if (typeof val === 'object' && val !== null) return wrapModel(val);
      return val;
    },
  }) as T;
}

// Der serializeTx-Proxy reiht alle Queries einer Transaktion strikt
// sequenziell (siehe Kopfkommentar). Vormals parallele Promise.all-Aufrufe
// laufen damit nacheinander — die Summe kann den Prisma-Default von 5 s für
// interaktive Transaktionen reißen (P2028), z. B. auf Dashboards mit vielen
// Aggregationen unter Last. Daher großzügigeres Limit; maxWait bleibt knapp,
// damit ein erschöpfter Pool schnell sichtbar wird statt lange zu blockieren.
// RF-12: exportiert, damit der Worker (withWorkerTenantContext) dieselben
// Timeouts nutzt statt beim Prisma-Default von 5 s zu bleiben.
export const TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 } as const;

/** Versuche je Transaktion mit festem Snapshot, bevor der Konflikt hochgereicht wird. */
export const SNAPSHOT_CONFLICT_ATTEMPTS = 3;

function hasFixedSnapshot(level: Prisma.TransactionIsolationLevel | undefined): boolean {
  return level === 'RepeatableRead' || level === 'Serializable';
}

export async function withTenantContext<T>(
  ctx: TenantContext,
  fn: (tx: TxClient) => Promise<T>,
  transactionOptions: TenantTransactionOptions = {},
): Promise<T> {
  return mitAkteur(ctx, fn, transactionOptions);
}

type Akteurkontext = Omit<TenantContext, 'actorType'> & { actorType: ActorType };

/** Setzt den Kontext der Transaktion; `sitzung` nur für einen Kontakt im Portalprozess. */
async function setzeKontext(
  tx: TxClient,
  ctx: Akteurkontext,
  sitzung: string | null | undefined,
): Promise<void> {
  if (sitzung === undefined) {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_tenant_id', ${ctx.tenantId}, true),
        set_config('app.current_actor_id', ${ctx.actorId ?? ''}, true),
        set_config('app.current_actor_type', ${ctx.actorType}, true)
    `;
    return;
  }
  const [contact] = await tx.$queryRaw<{ tenantId: string; contactId: string }[]>`
    SELECT tenant_id::text AS "tenantId", contact_id::text AS "contactId"
      FROM app.portal_session_open(${sitzung})`;
  if (contact?.tenantId !== ctx.tenantId || contact.contactId !== ctx.actorId) {
    // Beendet oder inzwischen auf ein anderes Profil gewechselt.
    throw new Error('Die Sitzung im Portal gilt nicht mehr.');
  }
}

/** Geheimnis der Sitzung, in der gehandelt wird; `undefined`, wo der Kontext genannt wird. */
async function sitzungFuer(ctx: Akteurkontext): Promise<string | null | undefined> {
  if (!istPortalprozess() || ctx.actorType !== 'CLIENT_CONTACT') return undefined;
  if (ctx.actorId === null) return null;
  const quelle = portalSessionSource();
  return quelle ? quelle({ tenantId: ctx.tenantId, contactId: ctx.actorId }) : null;
}

async function mitAkteur<T>(
  ctx: Akteurkontext,
  fn: (tx: TxClient) => Promise<T>,
  transactionOptions: TenantTransactionOptions = {},
): Promise<T> {
  pruefeAkteur(ctx.actorType);
  const sitzung = await sitzungFuer(ctx);
  const run = () =>
    prisma.$transaction(
      async (rawTx) => {
        const tx = serializeTx(rawTx, ctx.actorType);
        await setzeKontext(tx, ctx, sitzung);
        return fn(tx);
      },
      { ...TX_OPTIONS, ...transactionOptions },
    );
  // READ COMMITTED braucht keine Wiederholung: record() liest dort nach dem
  // Advisory-Lock die aktuelle Spitze. Mit festem Snapshot wird die zurück-
  // gerollte Transaktion neu gestartet; `fn` darf deshalb in diesen Stufen
  // nur Datenbankarbeit enthalten.
  if (!hasFixedSnapshot(transactionOptions.isolationLevel)) return run();
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= SNAPSHOT_CONFLICT_ATTEMPTS || !isSnapshotConflict(error)) throw error;
    }
  }
}

/**
 * Führt einen Callback im SYSTEM-Kontext (z. B. Worker-Jobs ohne User).
 * Tenant-ID muss trotzdem gesetzt sein — keine Cross-Tenant-Operationen.
 */
export async function withSystemContext<T>(
  tenantId: string,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, fn);
}

/** Kanzlei des leeren Kontexts; mit ihr zeigt keine Policy eine Zeile. */
export const EMPTY_CONTEXT_TENANT_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Kontext ohne Kanzlei und Person für die Funktionen, die der Webprozess braucht, bevor er
 * die Kanzlei kennt: Anmeldung, Anmeldeseite, Rückrufe (app.assert_empty_context).
 */
export async function withEmptyContext<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
  return mitAkteur(
    {
      tenantId: EMPTY_CONTEXT_TENANT_ID,
      actorId: null,
      actorType: istPortalprozess() ? 'PORTAL_GAST' : 'STAFF',
    },
    fn,
  );
}

/**
 * Leerer Kontext mit dem Hash eines Einladungstokens (GWG-SELF-ONBOARDING-001). Welche
 * Einladung, Kanzlei und welcher Mandant dazu gehören, bestimmen die Funktionen
 * `app.gwg_guest_*`; mehr öffnet der Hash nicht.
 */
export async function withGwgInviteContext<T>(
  tokenHash: string,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return withEmptyContext(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_gwg_token_hash', ${tokenHash}, true)`;
    return fn(tx);
  });
}
