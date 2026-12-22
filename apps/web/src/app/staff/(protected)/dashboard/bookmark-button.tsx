'use client';

import { useOptimistic, useTransition, type MouseEvent } from 'react';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import { toggleBookmarkAction } from './bookmark-actions';
import { noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

export function BookmarkButton({
  resourceType,
  resourceId,
  label,
  href,
  initiallyBookmarked,
  className,
}: {
  resourceType: string;
  resourceId: string;
  label: string;
  href: string | null;
  initiallyBookmarked: boolean;
  /** Optionale Basisklassen (z. B. 'icon-action-sm'); ersetzt das Default-Padding. */
  className?: string;
}) {
  const [bookmarked, setOptimisticBookmarked] = useOptimistic(
    initiallyBookmarked,
    (_current, next: boolean) => next,
  );
  const [isPending, start] = useTransition();

  function toggle(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const next = !bookmarked;
    start(async () => {
      // Bei einem Fehler faellt der optimistische Wert auf den Server-Prop
      // zurueck. Bei Erfolg liefert revalidatePath den aktualisierten Prop.
      setOptimisticBookmarked(next);
      const result = await callAction(() =>
        toggleBookmarkAction({ resourceType, resourceId, label, href }),
      );
      if (!result.ok) {
        await noticeDialog(result.error ?? 'Das Lesezeichen wurde nicht geändert.', {
          title: 'Lesezeichen',
        });
      }
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={isPending}
      className={
        'shrink-0 transition-colors ' +
        (className ?? 'p-1 rounded text-gray-300 hover:text-amber-500') +
        (bookmarked ? ' text-amber-500 hover:text-amber-600' : '')
      }
      title={bookmarked ? 'Lesezeichen entfernen' : 'Merken'}
      aria-label={bookmarked ? 'Lesezeichen entfernen' : 'Merken'}
    >
      {bookmarked ? (
        <BookmarkCheck className="h-3.5 w-3.5" />
      ) : (
        <Bookmark className="h-3.5 w-3.5" />
      )}
    </button>
  );
}
