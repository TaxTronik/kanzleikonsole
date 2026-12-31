// =============================================================================
// Zugriffsfälle: je Server Action und Staff-Route mit Mandantenbezug ein Test, dass
// eine nicht zuständige Person am vertraulichen Mandanten nichts erreicht
// (ACCESS-CLIENT-MODE-001).
//
// Jeder Fall legt seinen Datensatz am vertraulichen Mandanten an und ruft denselben
// Einstieg mit denselben Angaben mehrmals auf:
//   1. als `fremd`: Abweisung, keine festgeschriebene Zeile in irgendeiner Tabelle
//      (auch kein Audit-Eintrag), keine Wirkung nach außen, kein Name des Mandanten
//      in der Antwort.
//   2. mit `fremderMandant`: als `fremd` mit der ID des offenen Mandanten, aber dem
//      Datensatz des vertraulichen. Belegt, dass die Action den Mandanten des
//      Datensatzes prüft und nicht nur den übergebenen.
//   3. als `fremd` ohne Mandanten-ID, wenn sie eine eigene Angabe ist. Die Seite bindet
//      sie zwar an die Action, eine Anfrage kann sie aber weglassen.
//   4. als `zustaendig` (oder `leitung`): Erfolg mit mindestens einer Wirkung.
//      Ohne diese Gegenprobe könnte Schritt 1 an falschen Angaben liegen.
//
// Welche Einstiege einen Fall brauchen, prüft mandantenzugriff-authz.test.ts. Es liest die
// Fälle aus `fall(<aktion>)` in den Dateien *-db.test.ts dieses Ordners.
// =============================================================================

import './umgebung';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { fibuDienstZuruecksetzen } from '@/server/fibu/dienst';
import { tcmsDienstZuruecksetzen } from '@/server/tcms/dienst';
import { GEHEIM, neueKanzlei, type Kanzlei, type Person } from './kanzlei';
import { welt } from './welt';

export interface Zugriffsfall<P extends unknown[] = unknown[], V = unknown> {
  /** Server Action oder Route-Handler, unmittelbar aus ihrer Datei importiert. */
  aktion: (...angaben: P) => unknown;
  /** Unterscheidet mehrere Fälle derselben Action; bei Routen der Pfad. */
  variante?: string;
  /** Legt den Datensatz am vertraulichen Mandanten an (über `k.owner`). */
  vorbereiten?: (k: Kanzlei) => Promise<V>;
  /** Angaben des Aufrufs; `mandantId` ist der vertrauliche, in Schritt 2 der offene Mandant. */
  angaben: (k: Kanzlei, v: V, mandantId: string) => P | Promise<P>;
  /** Schritt 2: Der Einstieg bekommt Mandant und Datensatz getrennt. */
  fremderMandant?: boolean;
  /** Wer darf; `leitung`, wenn der Einstieg ADMIN oder PARTNER verlangt. */
  berechtigt?: Exclude<Person, 'fremd'>;
  /** Kurz vor der Gegenprobe, z. B. `k.erneutAngemeldet('zustaendig', 'FIBU_BATCH_POST')`. */
  vorGegenprobe?: (k: Kanzlei, v: V) => Promise<void>;
  /**
   * Abweichende Abweisung: Wortlaut oder, wenn der Einstieg ohne Fehler antwortet (etwa
   * eine Sammelaktion mit null Treffern), die Prüfung seiner Antwort.
   */
  abweisung?: RegExp | ((antwort: unknown) => void | Promise<void>);
  /**
   * Nur lesender Einstieg: Die Gegenprobe verlangt statt einer Wirkung, dass diese
   * Prüfung die Antwort annimmt.
   */
  liest?: (antwort: unknown) => void | Promise<void>;
  /** Dienst fibu oder tcms: Es genügt, dass die Gegenprobe ihn erreicht. */
  dienst?: boolean;
}

/** Übliche Abweisungen: kein Zugriff oder, ohne Hinweis auf den Datensatz, nicht gefunden. */
export const ABWEISUNG =
  /kein(?:en|e)? (?:Zugriff|Berechtigung|Zugang)|nicht (?:gefunden|verfügbar|vorhanden|berechtigt|zugänglich)|Nur ADMIN|Mandant.* (?:fehlt|ungültig)/i;

interface Ausgang {
  antwort: unknown;
  text: string;
  abgewiesen: string | null;
}

export async function ausgang(ruf: () => Promise<unknown>): Promise<Ausgang> {
  let antwort: unknown;
  try {
    antwort = await ruf();
  } catch (error) {
    const { message, digest } = error as Error & { digest?: string };
    if (digest?.startsWith('NEXT_REDIRECT'))
      return { antwort: error, text: digest, abgewiesen: null };
    const text = digest?.includes('404') ? 'nicht gefunden' : message;
    return { antwort: error, text, abgewiesen: text };
  }
  if (antwort instanceof Response) {
    const text = await antwort.clone().text();
    const verneint = antwort.status >= 400;
    const grund = [403, 404].includes(antwort.status) ? 'nicht gefunden' : text;
    return { antwort, text, abgewiesen: verneint ? grund : null };
  }
  const text = JSON.stringify(antwort, (_, wert) =>
    typeof wert === 'bigint' ? wert.toString() : wert,
  );
  const { ok, error } = (antwort ?? {}) as { ok?: unknown; error?: unknown };
  return { antwort, text: text ?? '', abgewiesen: ok === false ? String(error) : null };
}

/** Dieselben Angaben ohne die Mandanten-ID; `null`, wenn sie dort nicht einzeln steht. */
function ohneMandantenId(angaben: readonly unknown[], mandantId: string): unknown[] | null {
  let gefunden = false;
  const ohne = (wert: unknown): unknown => {
    if (wert !== mandantId) return wert;
    gefunden = true;
    return undefined;
  };
  const uebrig = angaben.map((wert) =>
    wert && Object.getPrototypeOf(wert) === Object.prototype
      ? Object.fromEntries(Object.entries(wert).map(([name, w]) => [name, ohne(w)]))
      : ohne(wert),
  );
  return gefunden ? uebrig : null;
}

/** Angestoßene, nicht abgewartete Arbeit (fireAndForget) zu Ende laufen lassen. */
export const nachlauf = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((weiter) => setTimeout(weiter, 5));
};

/** Eine DB-Suite mit einem Test je Fall. */
export function pruefeZugriff(bereich: string, faelle: readonly Zugriffsfall[]): void {
  dbSuite(`Mandantenzugriff ${bereich} (ACCESS-CLIENT-MODE-001)`, () => {
    let k: Kanzlei;
    let protokoll: Schreibprotokoll;

    beforeAll(async () => {
      k = await neueKanzlei();
      protokoll = await schreibprotokoll(prismaOwner);
    });
    afterAll(async () => {
      try {
        await protokoll?.entfernen();
      } finally {
        await Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]);
      }
    });
    beforeEach(() => {
      welt.http = null;
      fibuDienstZuruecksetzen();
      tcmsDienstZuruecksetzen();
    });

    const als = async (person: Person, ruf: () => Promise<unknown>) => {
      welt.sitzung = k.sitzung(person);
      await nachlauf();
      welt.wirkungen.length = 0;
      welt.fehler.length = 0;
      await protokoll.beginnen();
      const ergebnis = await ausgang(ruf);
      await nachlauf();
      const geschrieben = (await protokoll.seitBeginn()).map((z) => `${z.art} ${z.tabelle}`);
      const nachAussen = welt.wirkungen.map((w) => `${w.art} ${w.ziel}`);
      return { ...ergebnis, geschrieben, nachAussen };
    };

    const titel = ({ aktion, variante }: Zugriffsfall) =>
      variante ? `${aktion.name} (${variante})` : aktion.name;

    it.each(faelle.map((f) => [titel(f), f] as const))('%s', async (_, fall) => {
      const v = await fall.vorbereiten?.(k);
      const { vertraulich, offen } = k;
      const rufe = async (person: Person, mandantId: string) => {
        const angaben = await fall.angaben(k, v, mandantId);
        return als(person, async () => fall.aktion(...angaben));
      };
      const ohneWirkung = (r: Awaited<ReturnType<typeof als>>, wo: string) => {
        expect(r.geschrieben, `Schreibzugriffe ${wo}: ${r.text}`).toEqual([]);
        expect(r.nachAussen, `Wirkungen ${wo}: ${r.text}`).toEqual([]);
        expect(r.text, `Antwort ${wo}`).not.toContain(GEHEIM);
      };

      for (const { id } of fall.fremderMandant ? [vertraulich, offen] : [vertraulich]) {
        const wo = id === offen.id ? 'mit fremder Mandanten-ID' : 'am vertraulichen Mandanten';
        const r = await rufe('fremd', id);
        ohneWirkung(r, wo);
        if (typeof fall.abweisung === 'function') await fall.abweisung(r.antwort);
        else {
          const antwort = r.abgewiesen ?? 'angenommen';
          expect(antwort, `Abweisung ${wo}: ${r.text}`).toMatch(fall.abweisung ?? ABWEISUNG);
        }
      }

      const ohneId = ohneMandantenId(await fall.angaben(k, v, vertraulich.id), vertraulich.id);
      if (ohneId) {
        const r = await als('fremd', async () => fall.aktion(...ohneId));
        ohneWirkung(r, 'ohne Mandanten-ID');
        expect(r.abgewiesen, `Abweisung ohne Mandanten-ID: ${r.text}`).not.toBeNull();
      }

      await fall.vorGegenprobe?.(k, v);
      const wer = fall.berechtigt ?? 'zustaendig';
      const r = await rufe(wer, vertraulich.id);
      if (fall.dienst) {
        expect(r.nachAussen, `Gegenprobe als ${wer}: ${r.text}`).toContainEqual(
          expect.stringMatching(/^http /),
        );
        return;
      }
      expect(r.abgewiesen, `Gegenprobe als ${wer}: ${welt.fehler.join('\n')}`).toBeNull();
      if (fall.liest) await fall.liest(r.antwort);
      else expect([...r.geschrieben, ...r.nachAussen], `ohne Wirkung: ${r.text}`).not.toEqual([]);
    });
  });
}

/**
 * Ein Fall: `fall(aktion)({ … })`. Zwei Aufrufe, damit die Angaben mit den genauen Typen
 * der Action geprüft werden.
 */
export const fall =
  <P extends unknown[]>(aktion: (...angaben: P) => unknown) =>
  <V>(f: Omit<Zugriffsfall<P, V>, 'aktion'>): Zugriffsfall =>
    ({ aktion, ...f }) as unknown as Zugriffsfall;

/** Kanzleiweite Suche, Liste oder Export: Schritt 1 verlangt eine Antwort ohne den Mandanten. */
export const ohneDenMandanten = async (antwort: unknown): Promise<void> => {
  if (antwort instanceof Response) expect(antwort.status).toBe(200);
  else expect(antwort).not.toMatchObject({ ok: false });
};

/** Gegenprobe eines lesenden Einstiegs: Die Antwort nennt den vertraulichen Mandanten. */
export const nenntDenMandanten = async (antwort: unknown): Promise<void> => {
  const text = antwort instanceof Response ? await antwort.clone().text() : JSON.stringify(antwort);
  expect(text).toContain(GEHEIM);
};

/** Gegenprobe einer Datei-Route. */
export const liefertDatei = async (antwort: unknown): Promise<void> => {
  expect(antwort).toBeInstanceOf(Response);
  expect((antwort as Response).status).toBe(200);
  expect((await (antwort as Response).clone().arrayBuffer()).byteLength).toBeGreaterThan(0);
};

/** FormData aus einfachen Werten; Listen werden mehrfach angehängt. */
export function formular(werte: Record<string, string | Blob | readonly string[]>): FormData {
  const daten = new FormData();
  for (const [name, wert] of Object.entries(werte)) {
    if (typeof wert === 'string') daten.set(name, wert);
    else if (wert instanceof Blob) daten.set(name, wert);
    else for (const teil of wert) daten.append(name, teil);
  }
  return daten;
}
