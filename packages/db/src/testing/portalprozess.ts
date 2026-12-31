// =============================================================================
// „Diese Suite läuft als Portalprozess“: Anmeldung als taxtronik_portal.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Erster Import der Suite, vor @taxtronik/db und der Anwendung:
//   import '@taxtronik/db/testing/portalprozess';
// Danach gilt für die Datei: TAXTRONIK_PROZESS=portal, und `prisma` samt withTenantContext
// verbinden sich als taxtronik_portal, genau wie der Portal-Container. `prismaOwner` bleibt
// für Testdaten und Prüfungen.
//
// Handelt ein Kontakt, legt die Suite ihm eine Sitzung an, als hätte er sich eben angemeldet.
// Suiten zur Anmeldung selbst nehmen mit `sitzungAusDemCookie` die Quelle der Anwendung.
//
// Was die Kanzlei im selben Ablauf tut, läuft in `imKanzleiprozess`: derselbe Code mit der
// Rolle taxtronik_app. Der Wechsel gilt nur für `work` und alles, was es aufruft; ein
// Portalaufruf darin steht in `imPortalprozess`. Handelt überwiegend die Kanzlei, ist
// `testing/zwei-prozesse` der erste Import.
// =============================================================================

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, vi } from 'vitest';
import { buildAppClient } from '../app-client';
import type { PrismaClient } from '../client';
import type { PortalSessionSource } from '../portal-session-source';
import type { TxClient } from '../tenant-context';
import { portalClient, probesitzung, probesitzungenAnlegen } from './portalanmeldung';

type Seite = 'portal' | 'kanzlei';

// Suiten ersetzen owner-client; Sitzungen legt der Harness trotzdem an.
const { prismaOwner } = await vi.importActual<typeof import('../owner-client')>('../owner-client');

if (globalThis.__taxtronikPrisma) {
  throw new Error('testing/portalprozess muss der erste Import der Suite sein.');
}

const clients: Record<Seite, PrismaClient> = {
  kanzlei: buildAppClient(),
  portal: portalClient(),
};
const seite = new AsyncLocalStorage<Seite>();
let vorgabe: Seite = 'portal';
const aktuell = (): Seite => seite.getStore() ?? vorgabe;

// Prozessrolle und Client folgen dem Aufruf, nicht der Datei: So kann ein Test eine
// Kanzleiaktion offen halten, während das Portal darauf wartet.
process.env['TAXTRONIK_PROZESS'] = 'portal';
process.env = new Proxy(process.env, {
  get: (ziel, name, empfaenger) =>
    name === 'TAXTRONIK_PROZESS' ? aktuell() : Reflect.get(ziel, name, empfaenger),
});
globalThis.__taxtronikPrisma = new Proxy({} as PrismaClient, {
  get(_ziel, name) {
    const client = clients[aktuell()];
    const wert: unknown = Reflect.get(client, name, client);
    return typeof wert === 'function' ? wert.bind(client) : wert;
  },
});

let ausDemCookie = false;
let quelleDerAnwendung: PortalSessionSource | undefined;

/** Ab hier nennt die Anwendung das Geheimnis der Sitzung selbst (server/auth/portal-session). */
export function sitzungAusDemCookie(): void {
  ausDemCookie = true;
}

const probequelle: PortalSessionSource = async ({ contactId }) => {
  const geheimnis = probesitzung(contactId);
  const [offen] = await prismaOwner.$queryRaw<unknown[]>`
    SELECT FROM public.portal_session
     WHERE secret_hash = sha256(convert_to(${geheimnis}, 'UTF8'))`;
  if (!offen) await prismaOwner.$executeRawUnsafe(probesitzungenAnlegen('$1::uuid'), contactId);
  return geheimnis;
};
Object.defineProperty(globalThis, '__taxtronikPortalSessionSource', {
  configurable: true,
  get: () => (ausDemCookie ? quelleDerAnwendung : probequelle),
  set: (quelle: PortalSessionSource | undefined) => {
    quelleDerAnwendung = quelle;
  },
});

/** Nur für `testing/zwei-prozesse`. */
export function kanzleiAlsVorgabe(): void {
  vorgabe = 'kanzlei';
}

/** Führt `work` wie im Kanzleiprozess aus: Rolle taxtronik_app, TAXTRONIK_PROZESS=kanzlei. */
export const imKanzleiprozess = <T>(work: () => Promise<T>): Promise<T> =>
  seite.run('kanzlei', work);

/** Führt `work` innerhalb von `imKanzleiprozess` wieder als Portal aus. */
export const imPortalprozess = <T>(work: () => Promise<T>): Promise<T> => seite.run('portal', work);

/**
 * Nennt der Datenbank Kanzlei, Person und Art selbst und ohne Sitzung, wie es fremder Code mit
 * dieser Anmeldung könnte. Für Proben, dass sie dem Prozess nichts davon glaubt.
 */
export function mitGesetztemAkteur<T>(
  kontext: { tenantId: string | null; actorId: string | null; actorType: string },
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return clients.portal.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT set_config('app.current_tenant_id', ${kontext.tenantId ?? ''}, true),
             set_config('app.current_actor_id', ${kontext.actorId ?? ''}, true),
             set_config('app.current_actor_type', ${kontext.actorType}, true)`;
    return work(tx);
  });
}

afterAll(async () => {
  await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
});
