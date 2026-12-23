'use client';

import type { MouseEvent, ReactNode } from 'react';
import { useRef, useTransition } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { markNotificationReadByIdAction } from '@/server/notifications/actions';
import { emitNotificationsChanged } from '@/lib/live-events';
import { callAction, serverAnswered } from '@/lib/call-action';

export function NotificationOpenLink({
  id,
  href,
  unread,
  className,
  children,
}: {
  id: string;
  href: string;
  unread: boolean;
  className?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const pendingRef = useRef(false);
  const [isPending, startTransition] = useTransition();

  /** Hat der Server geantwortet? Nur dann lässt sich die Seite sicher nachladen. */
  async function markRead(): Promise<boolean> {
    if (!unread || pendingRef.current) return false;
    pendingRef.current = true;
    try {
      const result = await callAction(() => markNotificationReadByIdAction({ id }));
      if (result.ok) emitNotificationsChanged();
      return serverAnswered(result);
    } finally {
      pendingRef.current = false;
    }
  }

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!unread) return;

    // Modifier-Klicks behalten das Browser-Verhalten (neuer Tab), markieren
    // aber dieselbe Notification im Ausgangs-Tab ebenfalls als gelesen.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      void markRead();
      return;
    }

    event.preventDefault();
    startTransition(async () => {
      const answered = await markRead();
      if (href !== pathname) router.push(href);
      else if (answered) router.refresh();
    });
  }

  return (
    <Link
      href={href}
      onClick={handleClick}
      className={className}
      aria-busy={isPending || undefined}
    >
      {children}
    </Link>
  );
}
