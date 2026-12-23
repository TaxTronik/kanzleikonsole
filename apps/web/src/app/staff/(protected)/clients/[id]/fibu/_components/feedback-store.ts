// =============================================================================
// Rückmeldungen der fibu-Aktionen über das Neuladen hinweg (ADR 0015, M4)
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
//
// Ursache des Befunds vom 16.12.2026: Die Rückmeldung lag im Zustand der
// aufrufenden Komponente. Nach einem Erfolg lädt `router.refresh()` die
// Serverdaten neu; wird die Komponente dabei ersetzt (Einrichtung → Übersicht,
// gesperrtes Wirtschaftsjahr) oder neu verschlüsselt (Buchungseditor) oder
// schließt sie sich vorher (Dialoge), ging die Meldung verloren.
//
// Der Speicher lebt eine Seite lang (im Rahmen `FibuFrame`) und hält die
// Rückmeldung je Platz (`slot`). Eine Erfolgsmeldung mit Neuladen ist bis zum
// Ende dieses Neuladens „getragen“. Danach gilt:
//   - Ist ein Platz mit derselben Kennung eingehängt (auch neu eingehängt),
//     zeigt er die Meldung weiter.
//   - Sonst wandert sie in den Seitenbereich oberhalb der Inhalte und bleibt
//     dort, bis die nächste Aktion beginnt oder die Seite wechselt.
// Ein Platz, der ohne getragene Meldung verschwindet (anderer Eintrag
// gewählt), nimmt seine Meldung mit; sie taucht später nicht wieder auf.
// =============================================================================

export interface FibuFeedback {
  readonly tone: 'success' | 'warning' | 'error' | 'info';
  readonly text: string;
  /** Wege zum nächsten Schritt, unter dem Text. */
  readonly links?: readonly FibuFeedbackLink[];
}

export interface FibuFeedbackLink {
  readonly label: string;
  readonly href: string;
}

type Listener = () => void;

const NO_ORPHANS: readonly FibuFeedback[] = [];

export class FibuFeedbackStore {
  private readonly entries = new Map<string, FibuFeedback>();
  private readonly mounted = new Map<string, number>();
  private readonly carried = new Set<string>();
  private orphans: readonly FibuFeedback[] = NO_ORPHANS;
  private readonly listeners = new Set<Listener>();

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  feedback(slot: string): FibuFeedback | null {
    return this.entries.get(slot) ?? null;
  }

  orphanList(): readonly FibuFeedback[] {
    return this.orphans;
  }

  isCarried(slot: string): boolean {
    return this.carried.has(slot);
  }

  /** Eine Aktion beginnt: eigene Meldung und Meldungen im Seitenbereich weg. */
  begin(slot: string): void {
    this.entries.delete(slot);
    this.orphans = NO_ORPHANS;
    this.emit();
  }

  show(slot: string, feedback: FibuFeedback): void {
    this.entries.set(slot, feedback);
    this.emit();
  }

  /** Erfolgsmeldung bis zum Ende des folgenden Neuladens tragen. */
  carry(slot: string): void {
    this.carried.add(slot);
    this.emit();
  }

  /**
   * Platz eingehängt. Das Aushängen räumt erst nach der laufenden Übergabe auf
   * (Microtask): ein im selben Commit neu eingehängter Platz derselben
   * Kennung (neuer `key`, StrictMode) behält so die Meldung.
   */
  mount(slot: string): () => void {
    this.mounted.set(slot, (this.mounted.get(slot) ?? 0) + 1);
    return () => {
      const count = (this.mounted.get(slot) ?? 1) - 1;
      if (count > 0) {
        this.mounted.set(slot, count);
        return;
      }
      this.mounted.delete(slot);
      queueMicrotask(() => this.dropIfGone(slot));
    };
  }

  /** Neuladen beendet: getragene Meldungen ohne Platz in den Seitenbereich. */
  settle(): void {
    if (this.carried.size === 0) return;
    const moved: FibuFeedback[] = [];
    for (const slot of this.carried) {
      const feedback = this.entries.get(slot);
      if (feedback && !this.mounted.has(slot)) {
        moved.push(feedback);
        this.entries.delete(slot);
      }
    }
    this.carried.clear();
    if (moved.length > 0) this.orphans = [...this.orphans, ...moved];
    this.emit();
  }

  private dropIfGone(slot: string): void {
    if (this.mounted.has(slot) || this.carried.has(slot) || !this.entries.has(slot)) return;
    this.entries.delete(slot);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
