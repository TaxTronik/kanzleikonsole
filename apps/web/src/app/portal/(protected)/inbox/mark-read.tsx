'use client';

import { useEffect, useState } from 'react';
import { callAction } from '@/lib/call-action';
import { markInboxThreadReadAction } from './actions';

export function MarkInboxThreadRead({
  threadId,
  lastMessageAt,
}: {
  threadId: string;
  lastMessageAt: string;
}) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const form = new FormData();
    form.set('id', threadId);
    form.set('lastMessageAt', lastMessageAt);
    let active = true;
    void callAction(() => markInboxThreadReadAction(form)).then((result) => {
      if (active) setError(result.ok ? null : (result.error ?? 'Bitte Seite neu laden.'));
    });
    return () => {
      active = false;
    };
  }, [threadId, lastMessageAt]);
  return error ? (
    <p role="status" className="text-xs text-muted">
      Die Unterhaltung gilt weiter als ungelesen: {error}
    </p>
  ) : null;
}
