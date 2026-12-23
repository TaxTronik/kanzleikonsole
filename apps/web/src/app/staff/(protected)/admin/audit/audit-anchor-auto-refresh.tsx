'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createReachableRefresh } from '@/lib/reachable-refresh';
import { isUserTyping } from '@/lib/user-typing';

const REFRESH_WINDOW_MS = 60_000;

/** Refreshes only while a newly committed local tail is waiting for its TSA anchor. */
export function AuditAnchorAutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const startedAt = Date.now();
    const reachable = createReachableRefresh(() => router.refresh());
    const timer = setInterval(() => {
      // Wer tippt oder den Tab verborgen hat, sieht den neuen Stand danach.
      if (document.visibilityState !== 'visible' || isUserTyping()) return;
      reachable.tick();
      if (Date.now() - startedAt >= REFRESH_WINDOW_MS) clearInterval(timer);
    }, 2_000);
    return () => {
      clearInterval(timer);
      reachable.stop();
    };
  }, [active, router]);
  return null;
}
