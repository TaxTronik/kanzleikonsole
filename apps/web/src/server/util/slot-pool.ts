const SLOT_WAIT_MS = 10_000;
const SLOT_POLL_MS = 250;

/**
 * Prozessweite Obergrenze für gleichzeitige Arbeiten, die viel Speicher oder
 * Rechenzeit belegen. Wer keinen freien Platz findet, wartet kurz und bekommt
 * dann `busy`. Die zurückgegebene Freigabe gehört beim Aufrufer in ein `finally`.
 */
export function createSlotPool(maxParallel: number, busy: () => Error): () => Promise<() => void> {
  let active = 0;
  return async () => {
    const deadline = Date.now() + SLOT_WAIT_MS;
    while (active >= maxParallel) {
      if (Date.now() >= deadline) throw busy();
      await new Promise((resolve) => setTimeout(resolve, SLOT_POLL_MS));
    }
    active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active -= 1;
    };
  };
}
