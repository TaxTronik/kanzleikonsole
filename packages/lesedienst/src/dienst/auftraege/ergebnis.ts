/** Ergebnis eines Auftrags: Kopf laut `ERGEBNISSE` und die Bytes dazu. */
export interface Gelesen<K> {
  kopf: K;
  teile?: readonly Uint8Array[];
}

/** Ablehnung mit einer Meldung für die Oberfläche; jeder andere Fehler gilt als „unlesbar“. */
export class NichtLesbar extends Error {
  constructor(
    message: string,
    readonly grund: 'unlesbar' | 'zu-umfangreich' = 'unlesbar',
  ) {
    super(message);
  }
}
