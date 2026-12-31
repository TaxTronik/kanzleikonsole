// =============================================================================
// Server-Actions auf EINEM Datensatz, aufgesetzt auf staffAction.
//
// Fest vorgegeben ist die Reihenfolge, in einer Tenant-Transaktion:
//   Gate (Sitzung, Modul, Recht) → Eingabe → Datensatz laden und sperren →
//   Mandantenzugriff → Änderung samt Protokoll → Seiten neu laden → Nacharbeit
//
// Zwei Angaben erzwingt der Typ, weil ihr Fehlen im Betrieb nicht auffällt:
//   • `mandant`: die ID, deren Zugriff geprüft wird, oder ausdrücklich
//     OHNE_MANDANT. Eine nullbare Spalte allein reicht nicht.
//   • `protokoll`: der geschriebene Audit-Eintrag (Rückgabe von `audit`) oder der
//     Grund, warum es keinen gibt.
//
// Die Action-Datei enthält nur Schema und Aufruf. Laden, Regeln und Schreiben
// stehen in server/<bereich>/. Passt eine Action nicht (mehrere Transaktionen,
// kein geladener Datensatz), nimmt sie withStaff oder staffAction.
// Wo OHNE_MANDANT stehen darf, sagt __tests__/mandantenzugriff.ausnahmen.ts.
// =============================================================================

import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import type { RecordedEvent } from '@taxtronik/evidence';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { staffAction, type StaffCtx, type StaffGuardOptions } from '@/server/actions/staff-action';
import type { BooleanModuleKey } from '@/server/settings/modules';
import { ActionError } from './action-error';
import type { ActionOutcome, ActionSpec } from './action-runner';

/** Der Datensatz gehört keinem Mandanten; wer ihn ändern darf, regelt sein Bereich. */
export const OHNE_MANDANT = Symbol('ohne Mandant');
export type Mandantenbezug = string | typeof OHNE_MANDANT;

export interface Datensatzart<S> {
  /** Schalter des Bereichs; `null`, wenn es keinen gibt. */
  modul: BooleanModuleKey | null;
  /** Meldung, wenn `laden` nichts findet. */
  unbekannt: string;
  /** Lädt den Datensatz der Kanzlei und sperrt ihn, wenn parallele Änderungen stören. */
  laden: (tx: TxClient, g: StaffCtx, id: string) => Promise<S | null>;
  /** Darf für einen Datensatz ohne Mandanten auch werfen (nicht beteiligt). */
  mandant: (satz: S, g: StaffCtx) => Mandantenbezug;
  /** Seiten, die den Datensatz zeigen; die Mandantenakte kommt von selbst dazu. */
  seiten: readonly string[];
}

/** Geladener Datensatz nach der Zugriffsprüfung. */
export interface Vorgang<S> {
  g: StaffCtx;
  id: string;
  satz: S;
}

export interface Aenderung<N extends object = object> {
  protokoll: RecordedEvent | { ohne: string };
  /** Nutzlast für die Oberfläche. */
  ergebnis?: N;
  /** Nach dem Commit: Warteschlangen, n8n, Benachrichtigungen in eigener Transaktion. */
  danach?: () => Promise<unknown>;
}

type Rahmen<D> = Required<Pick<ActionSpec<StaffCtx, never, D, never>, 'parse'>> &
  Pick<ActionSpec<StaffCtx, never, D, never>, 'onError'> & {
    /** Einzelrecht oder Leitung, wenn die Anmeldung allein nicht genügt. */
    guard?: Omit<StaffGuardOptions, 'module' | 'modeModule'>;
  };

async function pruefeMandant(
  tx: TxClient,
  g: StaffCtx,
  bezug: Mandantenbezug,
): Promise<string | null> {
  if (bezug === OHNE_MANDANT) return null;
  await assertClientAccessTx(tx, g.session, bezug);
  return bezug;
}

/** Erst neu laden, dann Nacharbeit: Scheitert sie, zeigt die Seite trotzdem den neuen Stand. */
async function abschliessen<N extends object>(
  seiten: readonly string[],
  mandantId: string | null,
  { ergebnis, danach }: Aenderung<N>,
): Promise<N> {
  for (const seite of seiten) revalidatePath(seite);
  if (mandantId) revalidatePath(`/staff/clients/${mandantId}`);
  await danach?.();
  return ergebnis ?? ({} as N);
}

/** Ändert den Datensatz mit `data.id`. */
export function datensatzAktion<S, D extends { id: string }, N extends object = object>(
  art: Datensatzart<S>,
  spec: Rahmen<D> & {
    aendern: (tx: TxClient, vorgang: Vorgang<S>, data: D) => Promise<Aenderung<N>>;
  },
): Promise<ActionOutcome<N>> {
  return staffAction<N, D>({
    guard: { ...spec.guard, module: art.modul },
    parse: spec.parse,
    run: async (g, data) => {
      const { mandantId, aenderung } = await withTenantContext(g.ctx, async (tx) => {
        const satz = await art.laden(tx, g, data.id);
        if (satz === null) throw new ActionError(art.unbekannt);
        const mandantId = await pruefeMandant(tx, g, art.mandant(satz, g));
        const aenderung = await spec.aendern(tx, { g, id: data.id, satz }, data);
        return { mandantId, aenderung };
      });
      return abschliessen(art.seiten, mandantId, aenderung);
    },
    ...(spec.onError ? { onError: spec.onError } : {}),
  });
}

/** Legt einen Datensatz an; der Mandant kommt aus der Eingabe. */
export function neuanlageAktion<D, N extends object = object>(
  art: Pick<Datensatzart<never>, 'modul' | 'seiten'>,
  spec: Rahmen<D> & {
    mandant: (data: D) => Mandantenbezug;
    anlegen: (tx: TxClient, g: StaffCtx, data: D) => Promise<Aenderung<N>>;
  },
): Promise<ActionOutcome<N>> {
  return staffAction<N, D>({
    guard: { ...spec.guard, module: art.modul },
    parse: spec.parse,
    run: async (g, data) => {
      const { mandantId, aenderung } = await withTenantContext(g.ctx, async (tx) => {
        const mandantId = await pruefeMandant(tx, g, spec.mandant(data));
        return { mandantId, aenderung: await spec.anlegen(tx, g, data) };
      });
      return abschliessen(art.seiten, mandantId, aenderung);
    },
    ...(spec.onError ? { onError: spec.onError } : {}),
  });
}
