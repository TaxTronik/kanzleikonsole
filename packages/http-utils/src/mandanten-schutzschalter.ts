// =============================================================================
// Schutzschalter für einen Dienst, den alle Kanzleien des Prozesses gemeinsam
// nutzen.
//
// Antwortet der Dienst nicht, soll nicht jeder Aufruf bis zu seinem Zeitlimit
// warten. Ein einzelner Mandant kann mit seinen Daten aber Fehler und lange
// Antworten auslösen; ein gemeinsamer Zähler sperrte dann alle. Deshalb zwei
// Stufen:
//
//   je Mandant   Bleiben seine Aufrufe mehrmals nacheinander ohne Ergebnis
//                (`haeltAuf`), pausiert nur er.
//   gemeinsam    Alle pausieren erst, wenn so viele verschiedene Mandanten
//                nacheinander gar keine Antwort bekamen (`ohneAntwort`). Ein
//                Mandant zählt einmal, so oft er auch scheitert, und jede
//                Antwort an irgendwen beginnt die Zählung neu.
// =============================================================================

import { CircuitBreaker, CircuitOpenError } from './resilience';

export interface MandantenSchutzschalterOptionen {
  /** Der Aufruf endete ohne Ergebnis des Dienstes oder mit dessen Absage nach dem Warten. */
  haeltAuf(fehler: unknown): boolean;
  /** Davon die Fälle, in denen der Dienst selbst nicht geantwortet hat. */
  ohneAntwort(fehler: unknown): boolean;
  /** Fehler eines Mandanten in Folge und Zahl betroffener Mandanten bis zur Pause. */
  schwelle?: number;
  pauseMs?: number;
  meldung?: string;
  /** Zeitquelle (Tests). */
  jetzt?: () => number;
}

export class MandantenSchutzschalter {
  readonly #opts: Required<MandantenSchutzschalterOptionen>;
  /** Nur Mandanten, deren letzter Aufruf ohne Ergebnis blieb. */
  readonly #jeMandant = new Map<string, CircuitBreaker>();
  /** Mandanten ohne Antwort, seit der Dienst zuletzt geantwortet hat. */
  readonly #ausgefallen = new Set<string>();
  #pauseBis = 0;

  constructor(opts: MandantenSchutzschalterOptionen) {
    this.#opts = {
      schwelle: 5,
      pauseMs: 30_000,
      meldung: 'Circuit ist offen — Dienst gilt als nicht erreichbar.',
      jetzt: Date.now,
      ...opts,
    };
  }

  /**
   * Führt `aufruf` für den Mandanten aus oder lehnt ihn in einer Pause sofort mit
   * `CircuitOpenError` ab. Aufrufe ohne Mandant nennen statt seiner ihre Kanzlei.
   */
  async ausfuehren<T>(mandant: string, aufruf: () => Promise<T>): Promise<T> {
    const melden = this.#beginne(mandant);
    try {
      const ergebnis = await aufruf();
      melden('success');
      this.#beantwortet(mandant);
      return ergebnis;
    } catch (fehler) {
      if (this.#opts.haeltAuf(fehler)) melden('failure');
      else {
        melden('success');
        this.#jeMandant.delete(mandant);
      }
      if (this.#opts.ohneAntwort(fehler)) this.#ausfall(mandant);
      else this.#ausgefallen.clear();
      throw fehler;
    }
  }

  #beginne(mandant: string): ReturnType<CircuitBreaker['beginRequest']> {
    const { jetzt, meldung, pauseMs, schwelle } = this.#opts;
    if (jetzt() < this.#pauseBis) throw new CircuitOpenError(meldung);
    let schalter = this.#jeMandant.get(mandant);
    if (!schalter) {
      schalter = new CircuitBreaker({
        failureThreshold: schwelle,
        resetTimeoutMs: pauseMs,
        openMessage: meldung,
        now: jetzt,
      });
      this.#jeMandant.set(mandant, schalter);
    }
    return schalter.beginRequest();
  }

  #beantwortet(mandant: string): void {
    this.#jeMandant.delete(mandant);
    this.#ausgefallen.clear();
  }

  #ausfall(mandant: string): void {
    this.#ausgefallen.add(mandant);
    if (this.#ausgefallen.size < this.#opts.schwelle) return;
    this.#ausgefallen.clear();
    this.#pauseBis = this.#opts.jetzt() + this.#opts.pauseMs;
  }
}
