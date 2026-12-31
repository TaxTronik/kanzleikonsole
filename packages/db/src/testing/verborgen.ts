// =============================================================================
// Verborgene Zeilen: Wirkt ein Trigger auch dann, wenn der Aufrufer die Zeilen, die er
// liest, sperrt oder ändert, wegen einer Policy nicht sieht?
//
// Jeder Vorgang läuft als App-Rolle zweimal: einmal wie heute, einmal mit einer
// RESTRICTIVE-Policy, die die genannten Zeilen verbirgt. Grundlage ist die Probewelt;
// nur die genannten Trigger wirken, alles rollt zurück.
// =============================================================================

import { dbFehler } from './db-fehler';
import { inProbewelt, text, zeile, type Person, type Probewelt } from './probewelt';

export interface Verborgenfall {
  /** Trigger, die wirken: Tabelle und Name. */
  trigger: ReadonlyArray<readonly [tabelle: string, name: string]>;
  /** Aufbau als Eigentümer, ohne Trigger. */
  vorher?: readonly string[];
  /** Je Tabelle die Bedingung der verborgenen Zeilen. */
  verborgen: Record<string, string>;
  /**
   * Tabellen, deren Zeilen sichtbar bleiben. Ihre Policy liest eine verborgene Tabelle mit;
   * sonst träfe der Vorgang keine Zeile und der Trigger liefe nicht.
   */
  offen?: readonly string[];
  person?: Person;
  vorgang: string | readonly string[];
  /** Nach dem Vorgang als Eigentümer gelesen, als SQL-Bedingung. */
  danach?: string;
  /** Tabelle, deren Zeile der Vorgang bis zum Ende der Transaktion sperren muss. */
  sperrt?: string;
}

export interface Ausgang {
  /** Meldung der Datenbank, `null` bei Erfolg. */
  ablehnung: string | null;
  /** Wert von `danach`; `null` ohne Angabe oder nach einer Ablehnung. */
  danach: unknown;
  /** Hält der Vorgang die Zeile aus `sperrt`? */
  gesperrt: boolean;
}

/** Verbirgt Zeilen vor der App-Rolle bis zum Ende der Transaktion. */
export async function verbergen(
  sql: Probewelt['sql'],
  { verborgen, offen = [] }: Pick<Verborgenfall, 'verborgen' | 'offen'>,
): Promise<void> {
  for (const [tabelle, bedingung] of Object.entries(verborgen)) {
    await sql(`CREATE POLICY probe_verborgen ON public."${tabelle}" AS RESTRICTIVE
      TO taxtronik_app USING ((${bedingung}) IS NOT TRUE)`);
  }
  for (const tabelle of offen) {
    await sql(
      `CREATE POLICY probe_offen ON public."${tabelle}" TO taxtronik_app USING (true) WITH CHECK (true)`,
    );
  }
}

export async function verborgenprobe(
  faelle: Record<string, Verborgenfall>,
): Promise<Record<string, { sichtbar: Ausgang; verborgen: Ausgang }>> {
  return inProbewelt(async ({ tx, sql, als, mitTriggern, tabellen }) => {
    const lies = async (ausdruck: string | undefined): Promise<unknown> => {
      if (!ausdruck) return null;
      const [zeile] = await tx.$queryRawUnsafe<[{ wert: unknown }]>(`SELECT (${ausdruck}) AS wert`);
      return zeile.wert;
    };

    const lauf = async (fall: Verborgenfall, mitPolicy: boolean): Promise<Ausgang> => {
      // Eine Sperre schreibt die Kennung ihrer Teiltransaktion in die Zeile. Auch die einer
      // zurückgerollten bleibt dort stehen, deshalb zählt nur der Unterschied.
      const sperre =
        fall.sperrt &&
        `SELECT xmax::text FROM public."${fall.sperrt}" WHERE ${zeile(tabellen.get(fall.sperrt)!)}`;
      const vorgang = typeof fall.vorgang === 'string' ? [fall.vorgang] : fall.vorgang;
      await sql('SAVEPOINT lauf');
      for (const befehl of fall.vorher ?? []) await sql(befehl);
      for (const [tabelle, name] of fall.trigger) await mitTriggern(tabelle, name);
      if (mitPolicy) await verbergen(sql, fall);
      if ((await lies(fall.danach)) === true) throw new Error('Der Stand gilt schon vorher.');
      const vorherGesperrt = await lies(sperre);
      await sql('SAVEPOINT vorgang');

      const ausgang: Ausgang = { ablehnung: null, danach: null, gesperrt: false };
      try {
        await als(fall.person ?? 'leitung', async () => {
          for (const befehl of vorgang) await sql(befehl);
        });
        ausgang.danach = await lies(fall.danach);
        ausgang.gesperrt = (await lies(sperre)) !== vorherGesperrt;
      } catch (fehler) {
        const meldung = dbFehler(fehler)?.meldung;
        if (!meldung) throw fehler;
        ausgang.ablehnung = meldung;
      }
      await sql('ROLLBACK TO SAVEPOINT lauf');
      return ausgang;
    };

    const ergebnis: Record<string, { sichtbar: Ausgang; verborgen: Ausgang }> = {};
    for (const [name, fall] of Object.entries(faelle)) {
      for (const [tabelle, trigger] of fall.trigger) {
        const da = await lies(`SELECT count(*)::int FROM pg_trigger
          WHERE tgrelid = ${text(`public.${tabelle}`)}::regclass AND tgname = ${text(trigger)}`);
        if (da !== 1) throw new Error(`Verborgenprobe ${name}: Trigger ${trigger} fehlt.`);
      }
      try {
        ergebnis[name] = {
          sichtbar: await lauf(fall, false),
          verborgen: await lauf(fall, true),
        };
      } catch (fehler) {
        throw new Error(`Verborgenprobe ${name}`, { cause: fehler });
      }
    }
    return ergebnis;
  });
}
