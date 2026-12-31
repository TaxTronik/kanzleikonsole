// Fehler des Lesediensts, ohne weitere Abhängigkeiten.

export type LesedienstGrund = 'unlesbar' | 'zu-umfangreich' | 'ausgelastet' | 'gestoert';

const MELDUNGEN: Record<LesedienstGrund, string> = {
  unlesbar: 'Die Datei ist nicht lesbar (beschädigt, verschlüsselt oder in einem anderen Format).',
  'zu-umfangreich': 'Die Datei ist zu umfangreich und wurde nicht gelesen.',
  ausgelastet:
    'Der Lesedienst ist ausgelastet. Die Datei wurde nicht gelesen. Bitte gleich erneut versuchen.',
  gestoert:
    'Der Lesedienst ist gestört oder nicht erreichbar. Die Datei wurde nicht gelesen. Bitte später erneut versuchen.',
};

/**
 * Eine Datei wurde nicht gelesen. `message` ist für die Oberfläche bestimmt.
 * `urteil` trennt die Aussage über die Datei (sie wird auch beim nächsten Mal
 * nicht gelesen) von der Störung, nach der ein neuer Versuch gelingen kann.
 */
export class LesedienstFehler extends Error {
  readonly urteil: boolean;

  constructor(
    readonly grund: LesedienstGrund,
    /** Genauere Angabe des Lesers, sonst die Meldung zum Grund. */
    readonly detail?: string,
    options?: ErrorOptions,
  ) {
    super(detail ?? MELDUNGEN[grund], options);
    this.name = 'LesedienstFehler';
    this.urteil = grund === 'unlesbar' || grund === 'zu-umfangreich';
  }
}
