import 'server-only';

// =============================================================================
// Seiten-Helfer der fibu-Oberflächen der Kanzlei und des Prüfers (F5, ADR 0016); das
// Gegenstück des Portals ist ./portal-seite.ts.
//
// Jede fibu-Seite beginnt mit genau einem dieser Einstiege:
//
//   /staff/clients/[id]/fibu/**  fibuMandantSeite(id)
//     requireClientPageAccess(id) ZUERST, dann requireStaffModulePage('fibu')
//   /staff/fibu/**               fibuKanzleiSeite()  (Arbeitsliste: Akteur +
//     Mandantenliste über kanzleiMandantenListeTx)
//   /staff/pruefer/**            fibuPrueferSeite(freigabeId?)
//     requireFibuAuditorPage → Akteur PRUEFER (Konto, Kontoart, Modul,
//     Dienst), mit Freigabe samt `pfg`. fibu nennt dazu genau diese Freigabe
//     (`prueferFreigabeLesen`) oder lehnt ab; ihr Mandant muss im Tenant und
//     nicht anonymisiert sein, erst dann entsteht die Seite. Die Liste aller
//     Freigaben liest nur die Seite der Freigaben: Der Abruf steht in der
//     Prüfkette jedes Mandanten, für den das Konto eine hat (FP-A9-14). Das
//     Modul prüft prueferAkteurTx selbst: requireStaffModulePage kennt nur
//     Kanzleisitzungen.
//
// Danach liest die Seite über `fibuLesen(seite, ENDPUNKTE.x, …)`. Prüfkette nach
// dem Einstieg, Bindung, Wartezeit und Fehlerfälle: server/dienstanbindung/seite.ts.
// =============================================================================

import { cache } from 'react';
import { notFound } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { ENDPUNKTE, type EigeneFreigabenAntwortSchema } from '@taxtronik/fibu-contract';
import type { z } from 'zod';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireFibuAuditorPage } from '@/server/auth/fibu-auditor-page';
import type { StaffSession } from '@/server/auth/staff';
import { requireStaffPage } from '@/server/auth/staff-page';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import { kennungMoeglich, staffKontext } from '@/server/dienstanbindung/seite';
import { requireStaffModulePage } from '@/server/settings/module-page';
import {
  FibuAkteurVerweigert,
  kanzleiAkteurTx,
  kanzleiMandantenListeTx,
  prueferAkteurTx,
} from './akteur';
import { fibuClient, FibuInaktivError } from './dienst';
import { prueferMandantenTx } from './pruefer-konsole';
import {
  FIBU_SEITENRAHMEN,
  fibuLesen,
  type FibuKanzleiSeite,
  type FibuLeseErgebnis,
  type FibuMandantSeite,
  type FibuPrueferSeite,
  type FibuSeitenErgebnis,
} from './seitenabruf';

export {
  fibuLesen,
  fibuLesenOptional,
  fibuTenantLesen,
  type FibuLeseErgebnis,
  type FibuMandantSeite,
  type FibuPrueferSeite,
} from './seitenabruf';

/**
 * Einstieg für `/staff/clients/[id]/fibu/**`. Muss der erste Aufruf der
 * Seite (bzw. des Layouts) sein, mit der ID aus `params`.
 */
export const fibuMandantSeite = cache(async function fibuMandantSeite(
  clientId: string,
): Promise<FibuSeitenErgebnis<FibuMandantSeite>> {
  const session = await requireClientPageAccess(clientId);
  await requireStaffModulePage('fibu');
  return FIBU_SEITENRAHMEN.mandantSeite(session, clientId, (tx, mandantId) =>
    kanzleiAkteurTx(tx, session, { mandantId }),
  );
});

/** Einstieg für `/staff/fibu/**` (Arbeitsliste über alle zugreifbaren Mandanten). */
export const fibuKanzleiSeite = cache(async function fibuKanzleiSeite(): Promise<
  FibuSeitenErgebnis<FibuKanzleiSeite>
> {
  const session = await requireStaffPage();
  await requireStaffModulePage('fibu');
  return FIBU_SEITENRAHMEN.kanzleiSeite<FibuKanzleiSeite>(session, async (tx) => ({
    art: 'KANZLEI',
    ...(await kanzleiMandantenListeTx(tx, session)),
  }));
});

/** Welche Mandanten ein Prüfer sehen darf: im Tenant vorhanden und nicht anonymisiert. */
async function sichtbareMandanten(
  session: StaffSession,
  mandantIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const namen = await withTenantContext(staffKontext(session), (tx) =>
    prueferMandantenTx(tx, mandantIds),
  );
  return new Set(namen.keys());
}

/**
 * Freigabe der Seite aus fibu, gebunden über `pfg` des Akteurs. Erst die Antwort nennt
 * den Mandanten; ohne sichtbaren Mandanten gibt es die Seite nicht.
 */
async function freigabeDerSeite(
  session: StaffSession,
  akteur: FibuAkteurAngaben,
  freigabeId: string,
): Promise<NonNullable<FibuPrueferSeite['freigabe']>> {
  const params = { freigabeId };
  if (!kennungMoeglich(ENDPUNKTE.prueferFreigabeLesen, params)) notFound();
  const client = fibuClient();
  if (!client) throw new FibuInaktivError();
  const { daten } = await client.rufe(ENDPUNKTE.prueferFreigabeLesen, { params, akteur });
  const mandantId = daten.grant.mandantId.toLowerCase();
  if (daten.grant.id.toLowerCase() !== freigabeId) notFound();
  if (!(await sichtbareMandanten(session, [mandantId])).has(mandantId)) notFound();
  return { id: freigabeId, mandantId };
}

/**
 * Einstieg für `/staff/pruefer/**`. Ohne `freigabeId`: Akteur ohne `pfg`
 * (Liste der eigenen Freigaben, `fibuPrueferFreigaben`). Mit `freigabeId`:
 * nur eine eigene, gültige Freigabe eines sichtbaren Mandanten; sonst 404.
 */
export const fibuPrueferSeite = cache(async function fibuPrueferSeite(
  freigabeId?: string,
): Promise<FibuSeitenErgebnis<FibuPrueferSeite>> {
  const session = await requireFibuAuditorPage();
  if (freigabeId !== undefined) notFoundUnlessUuid(freigabeId);
  return FIBU_SEITENRAHMEN.mitZustand(async () => {
    const id = freigabeId?.toLowerCase();
    const akteur = await withTenantContext(staffKontext(session), (tx) =>
      prueferAkteurTx(tx, session, id === undefined ? {} : { freigabeId: id }),
    ).catch(nichtGefundenOhneModul);
    const freigabe = id === undefined ? null : await freigabeDerSeite(session, akteur, id);
    return { ok: true, art: 'PRUEFER', session, akteur, freigabe } satisfies FibuPrueferSeite;
  });
});

/**
 * Prüferansicht bei ausgeschaltetem Modul `fibu` (E3, Prüfbericht K-R04): 404 statt
 * „Kein Zugriff“, wie jede Seite eines ausgeschalteten Moduls (FIBU-DIENST-001).
 * Ohne bereitgestellten Dienst bleibt der feste Hinweis (`NICHT_KONFIGURIERT`).
 */
function nichtGefundenOhneModul(fehler: unknown): never {
  if (fehler instanceof FibuAkteurVerweigert && fehler.grund === 'NICHT_AKTIV') notFound();
  throw fehler;
}

/**
 * Eigene, für die Konsole nutzbare Freigaben für die Liste der Prüferansicht (ohne
 * Mandantennamen): was fibu als eigene Freigaben liefert, eingeschränkt auf sichtbare
 * Mandanten.
 */
export async function fibuPrueferFreigaben(
  seite: FibuPrueferSeite,
): Promise<FibuLeseErgebnis<z.output<typeof EigeneFreigabenAntwortSchema>['grants']>> {
  if (seite.freigabe !== null) {
    throw new Einbaufehler('fibu', 'seite', 'Freigabeliste nur ohne Freigabe');
  }
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferFreigabenLesen);
  if (!gelesen.ok) return gelesen;
  const { grants } = gelesen.daten;
  if (grants.length === 0) return { ok: true, daten: [], requestId: null };
  const ids = grants.map((g) => g.mandantId.toLowerCase());
  const erlaubt = await sichtbareMandanten(seite.session, ids);
  const daten = grants.filter((g) => erlaubt.has(g.mandantId.toLowerCase()));
  return { ok: true, daten, requestId: null };
}
