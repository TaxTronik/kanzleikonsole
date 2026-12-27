'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

/** So lange wartet eine Nachfrage auf die nächste. */
const POLL_MS = 2500;
/** Nach so vielen Nachfragen wartet die Ansicht nicht länger. */
const MAX_POLLS = 14;

/**
 * Ob die Ansicht später noch einmal nachfragt, statt die Seite neu zu laden. Ja,
 * solange taxone den Beleg liest, und ja ohne Netz: `router.refresh()` lüde dann die
 * ganze Seite hart neu und ließe nur die Fehlerseite des Browsers übrig. Ja auch bei
 * abgelaufener Anmeldung (401 oder Weiterleitung): Das Neuladen führte zur Anmeldung und
 * nähme mit, was auf der Seite steht. Hat der Server sonst geantwortet, ist der Beleg
 * fertig, oder die Host-Anwendung kann es nicht sagen (keine solche Adresse, Fehler):
 * Dann bringt die Seite den Stand.
 */
export async function asksAgain(url: string): Promise<boolean> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return true;
  }
  if (response.redirected || response.status === 401) return true;
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return false;
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // Kein JSON ist eine Antwort; alles andere heißt, dass die Verbindung mittendrin abriss.
    return !(error instanceof SyntaxError);
  }
  return (body as { reading?: unknown } | null)?.reading === true;
}

/**
 * Solange taxone einen Beleg liest: alle paar Sekunden kurz nachfragen
 * (`paths.inboundStatus`) und die Seite erst neu laden, wenn es fertig ist.
 * Nachgefragt wird erst wieder, wenn die Seite da ist, und nicht, solange das
 * Fenster im Hintergrund liegt. Eine Nachfrage ohne Netz zählt mit. `url: null`:
 * nichts zu tun. `onTooLong`: Es dauert zu lange; die Ansicht soll nicht weiter
 * warten lassen.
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
      void asksAgain(url).then((again) => {
        if (stopped) return;
        if (again) setTick((count) => count + 1);
        else startRefresh(() => router.refresh());
      });
    }, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url, refreshing, tick, router]);
}
