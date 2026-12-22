// =============================================================================
// Schutzschalter des fibu-Clients (FP-A5-06)
//
// Antwortet fibu nicht, soll nicht jeder Aufruf bis zu seinem Zeitlimit warten.
// Der Client gilt aber für alle Kanzleien des Prozesses, und ein einzelner
// Mandant kann mit seinen Eingaben oder seiner Datenmenge Fehler und lange
// Antworten auslösen. Deshalb zwei Stufen:
//
//   je Mandant   Bleiben seine Aufrufe mehrmals nacheinander hängen oder ohne
//                Ergebnis (`haeltAuf`), pausiert nur er. Ein 500 pausiert auch
//                ihn nicht: Der Dienst hat geantwortet, warten muss niemand.
//   gemeinsam    Alle pausieren erst, wenn so viele verschiedene Mandanten einen
//                Ausfall (`istAusfall`) hatten und dazwischen kein Aufruf gelang.
//                Ein Mandant zählt dabei einmal, so oft er auch scheitert.
//
// Fällt fibu wirklich aus, trifft es jeden Mandanten: Wer schon wartet, pausiert
// nach der ersten Stufe, alle übrigen nach der zweiten.
// =============================================================================

import { CircuitBreaker, CircuitOpenError } from '@taxtronik/http-utils/resilience';
import { FibuNichtVerfuegbar, FibuProtokollFehler } from './fehler';

export interface SchutzschalterOptionen {
  /** Fehler eines Mandanten in Folge bzw. Zahl betroffener Mandanten bis zur Pause. */
  schwelle?: number;
  pauseMs?: number;
  /** Zeitquelle (Tests). */
  jetzt?: () => number;
}

const STANDARD_SCHWELLE = 5;
const STANDARD_PAUSE_MS = 30_000;

/** Als Ausfall zählen Transport, Zeitlimit, 5xx und Vertragsbrüche; fachliche Antworten nicht. */
function istAusfall(fehler: unknown): boolean {
  return fehler instanceof FibuNichtVerfuegbar || fehler instanceof FibuProtokollFehler;
}

/** Keine Antwort des Dienstes oder seine Absage nach dem Warten (502, 503, 504). */
function haeltAuf(fehler: unknown): boolean {
  return fehler instanceof FibuNichtVerfuegbar && fehler.grund !== 'INTERN';
}

export class Schutzschalter {
  readonly #schwelle: number;
  readonly #pauseMs: number;
  readonly #jetzt: () => number;
  /** Nur Mandanten, deren letzter Aufruf nicht gelang. */
  readonly #jeMandant = new Map<string, CircuitBreaker>();
  /** Mandanten mit einem Ausfall seit dem letzten gelungenen Aufruf. */
  readonly #ausgefallen = new Set<string>();
  #pauseBis = 0;

  constructor(opts: SchutzschalterOptionen = {}) {
    this.#schwelle = opts.schwelle ?? STANDARD_SCHWELLE;
    this.#pauseMs = opts.pauseMs ?? STANDARD_PAUSE_MS;
    this.#jetzt = opts.jetzt ?? Date.now;
  }

  /**
   * Führt `aufruf` für den Mandanten aus oder lehnt ihn in einer Pause sofort mit
   * `FibuNichtVerfuegbar('BREAKER')` ab. Aufrufe ohne Mandant nennen statt seiner
   * ihre Freigabe oder Kanzlei.
   */
  async ausfuehren<T>(mandant: string, aufruf: () => Promise<T>): Promise<T> {
    const melden = this.#beginne(mandant);
    try {
      const ergebnis = await aufruf();
      melden('success');
      this.#erreichbar(mandant);
      return ergebnis;
    } catch (fehler) {
      melden(haeltAuf(fehler) ? 'failure' : 'success');
      if (istAusfall(fehler)) this.#ausfall(mandant);
      else this.#erreichbar(mandant);
      throw fehler;
    }
  }

  #beginne(mandant: string): ReturnType<CircuitBreaker['beginRequest']> {
    if (this.#jetzt() < this.#pauseBis) throw new FibuNichtVerfuegbar('BREAKER');
    let schalter = this.#jeMandant.get(mandant);
    if (!schalter) {
      schalter = new CircuitBreaker({
        failureThreshold: this.#schwelle,
        resetTimeoutMs: this.#pauseMs,
        now: this.#jetzt,
      });
      this.#jeMandant.set(mandant, schalter);
    }
    try {
      return schalter.beginRequest();
    } catch (fehler) {
      if (fehler instanceof CircuitOpenError) throw new FibuNichtVerfuegbar('BREAKER');
      throw fehler;
    }
  }

  /** Der Dienst hat dem Mandanten geantwortet: beide Zählungen beginnen neu. */
  #erreichbar(mandant: string): void {
    this.#jeMandant.delete(mandant);
    this.#ausgefallen.clear();
  }

  #ausfall(mandant: string): void {
    this.#ausgefallen.add(mandant);
    if (this.#ausgefallen.size < this.#schwelle) return;
    this.#ausgefallen.clear();
    this.#pauseBis = this.#jetzt() + this.#pauseMs;
  }
}
