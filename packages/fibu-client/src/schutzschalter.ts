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
//   gemeinsam    Alle pausieren erst, wenn so viele verschiedene Mandanten gar
//                keine Antwort bekamen (`ohneAntwort`) und fibu dazwischen
//                niemandem antwortete. Ein Mandant zählt dabei einmal, so oft er
//                auch scheitert. Ein 500 oder 503 zählt nicht: fibu läuft, und
//                beides kann an den Daten oder den Grenzen weniger Mandanten
//                liegen.
//
// Fällt fibu wirklich aus, trifft es jeden Mandanten: Wer schon wartet, pausiert
// nach der ersten Stufe, alle übrigen nach der zweiten.
// =============================================================================

import { CircuitBreaker, CircuitOpenError } from '@taxtronik/http-utils/resilience';
import { FibuNichtVerfuegbar } from './fehler';

export interface SchutzschalterOptionen {
  /** Fehler eines Mandanten in Folge bzw. Zahl betroffener Mandanten bis zur Pause. */
  schwelle?: number;
  pauseMs?: number;
  /** Zeitquelle (Tests). */
  jetzt?: () => number;
}

const STANDARD_SCHWELLE = 5;
const STANDARD_PAUSE_MS = 30_000;

/** Keine Antwort des Dienstes oder seine Absage nach dem Warten (502, 503, 504). */
function haeltAuf(fehler: unknown): boolean {
  return fehler instanceof FibuNichtVerfuegbar && fehler.grund !== 'INTERN';
}

/** Transport, Zeitlimit oder ein Proxy, der fibu nicht erreicht (502, 504); 503 sagt fibu selbst. */
function ohneAntwort(fehler: unknown): boolean {
  return haeltAuf(fehler) && (fehler as FibuNichtVerfuegbar).status !== 503;
}

export class Schutzschalter {
  readonly #schwelle: number;
  readonly #pauseMs: number;
  readonly #jetzt: () => number;
  /** Nur Mandanten, die zuletzt vergeblich warteten. */
  readonly #jeMandant = new Map<string, CircuitBreaker>();
  /** Mandanten ohne Antwort, seit fibu zuletzt geantwortet hat. */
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
      this.#jeMandant.delete(mandant);
      this.#ausgefallen.clear();
      return ergebnis;
    } catch (fehler) {
      const wartete = haeltAuf(fehler);
      melden(wartete ? 'failure' : 'success');
      if (!wartete) this.#jeMandant.delete(mandant);
      if (ohneAntwort(fehler)) this.#ausfall(mandant);
      else this.#ausgefallen.clear();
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

  #ausfall(mandant: string): void {
    this.#ausgefallen.add(mandant);
    if (this.#ausgefallen.size < this.#schwelle) return;
    this.#ausgefallen.clear();
    this.#pauseBis = this.#jetzt() + this.#pauseMs;
  }
}
