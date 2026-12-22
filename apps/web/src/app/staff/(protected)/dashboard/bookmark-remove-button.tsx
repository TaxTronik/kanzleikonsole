'use client';

import { useTransition, type MouseEvent } from 'react';
import { X } from 'lucide-react';
import { removeBookmarkAction } from './bookmark-actions';
import { noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

export function BookmarkRemoveButton({ id }: { id: string }) {
  const [isPending, start] = useTransition();
  function remove(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    start(async () => {
      const result = await callAction(() => removeBookmarkAction({ id }));
      if (!result.ok) {
        await noticeDialog(result.error ?? 'Das Lesezeichen wurde nicht entfernt.', {
          title: 'Lesezeichen',
        });
      }
    });
  }
  return (
    <button
      type="button"
      onClick={remove}
      disabled={isPending}
      className="text-disabled hover:text-red-700 dark:hover:text-red-300 p-1"
      title="Lesezeichen entfernen"
    >
      <X className="h-3 w-3" />
    </button>
  );
}
