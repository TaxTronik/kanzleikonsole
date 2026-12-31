'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createReachableRefresh } from '@/lib/reachable-refresh';

const TAKT_MS = 3_000;
/** Danach hängt die Prüfung; das Ergebnis zeigt der nächste Aufruf der Seite. */
const FENSTER_MS = 120_000;

function starteTakt(refresh: () => void): () => void {
  const beginn = Date.now();
  const reachable = createReachableRefresh(refresh);
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') reachable.tick();
    if (Date.now() - beginn >= FENSTER_MS) clearInterval(timer);
  }, TAKT_MS);
  return () => {
    clearInterval(timer);
    reachable.stop();
  };
}

/** Ein Takt genügt für alle wartenden Dateien der Seite. */
let wartende = 0;
let halte: () => void = () => {};

/** Lädt die Seite nach, solange sie eine Datei in der Virenprüfung zeigt. */
export function ScanRefresh() {
  const router = useRouter();
  useEffect(() => {
    if (wartende++ === 0) halte = starteTakt(() => router.refresh());
    return () => {
      if (--wartende === 0) halte();
    };
  }, [router]);
  return null;
}
