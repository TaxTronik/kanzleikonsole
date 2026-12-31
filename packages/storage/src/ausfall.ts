/** So lange fragt niemand einen Dienst, der eben nicht geantwortet hat. */
const PAUSE_MS = 5_000;

/**
 * Merkt sich im Prozess, dass Virenscanner oder Object Store stehen. Sonst wartete jeder weitere
 * Aufruf die volle Frist ab, und wiederholte Uploads belegten durchgehend Plätze im Webprozess und
 * am Reverse Proxy, die auch Anfragen brauchen, die mit dem Dienst nichts zu tun haben.
 */
export class Ausfall {
  private pauseBis: number | undefined;

  /** Nach jeder Pause fragt ein einziger Aufruf nach; bis zur Antwort scheitern die übrigen. */
  darfFragen(): boolean {
    if (this.pauseBis === undefined) return true;
    if (Date.now() < this.pauseBis) return false;
    this.steht();
    return true;
  }

  steht(): void {
    this.pauseBis = Date.now() + PAUSE_MS;
  }

  antwortet(): void {
    this.pauseBis = undefined;
  }
}
