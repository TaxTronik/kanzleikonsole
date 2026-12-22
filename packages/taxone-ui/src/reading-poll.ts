'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

/** So lange wartet eine Nachfrage auf die nächste. */
const POLL_MS = 2500;
/** Nach so vielen Nachfragen wartet die Ansicht nicht länger. */
const MAX_POLLS = 14;

/**
 * Ob taxone den Beleg noch liest, ohne die Seite neu zu laden. `null`, wenn die
 * Host-Anwendung es nicht sagen kann (keine solche Adresse, abgemeldet, kein Netz).
 */
async function stillReading(url: string): Promise<boolean | null> {
  try {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
    const body = (await response.json()) as { reading?: unknown };
    return typeof body.reading === 'boolean' ? body.reading : null;
  } catch {
    return null;
  }
}

/**
 * Solange taxone einen Beleg liest: alle paar Sekunden kurz nachfragen
 * (`paths.inboundStatus`) und die Seite erst neu laden, wenn es fertig ist.
 * Nachgefragt wird erst wieder, wenn die Seite da ist, und nicht, solange das
 * Fenster im Hintergrund liegt. `url: null`: nichts zu tun. `onTooLong`: Es
 * dauert zu lange; die Ansicht soll nicht weiter warten lassen.
 */
export function useReadingPoll(url: string | null, onTooLong?: () => void): void {
  const router = useRouter();
  // Neu laden, während taxone liest: Erst wenn die Seite da ist, wird wieder gefragt.
  const [refreshing, startRefresh] = useTransition();
  const [tick, setTick] = useState(0);
  const polls = useRef({ url: '', count: 0 });
  const tooLong = useRef(onTooLong);
  useEffect(() => {
    tooLong.current = onTooLong;
  });
  useEffect(() => {
    if (!url || refreshing) return;
    if (polls.current.url !== url) polls.current = { url, count: 0 };
    let stopped = false;
    const timer = setTimeout(() => {
      if (document.hidden) return setTick((count) => count + 1);
      polls.current.count += 1;
      if (polls.current.count > MAX_POLLS) return tooLong.current?.();
      void stillReading(url).then((reading) => {
        if (stopped) return;
        if (reading) setTick((count) => count + 1);
        // Fertig, oder die Host-Anwendung kann es nicht sagen: Dann bringt die Seite den Stand.
        else startRefresh(() => router.refresh());
      });
    }, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url, refreshing, tick, router]);
}
