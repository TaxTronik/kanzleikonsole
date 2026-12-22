'use client';

// =============================================================================
// Download für Rechnungs-Exportformate (ZUGFeRD-PDF / XRechnung-XML) — bewusst
// KEIN plain `<a href>`: bei Fehler liefert die API sonst JSON zurück und der
// Browser ersetzt das komplette Fenster durch die JSON-Anzeige ("Fenster
// verschwindet"). Diese Komponente fetcht client-seitig, zeigt einen Lade-
// Zustand, löst bei Erfolg den Download über einen Blob aus und gibt Fehler
// INLINE aus — die Seite bleibt sichtbar.
// =============================================================================

import { useState, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FileCode, Loader2 } from 'lucide-react';
import { downloadFromRoute } from '@/lib/route-download';

export function InvoiceFormatDownload({
  href,
  label,
  title,
}: {
  href: string;
  label: string;
  title?: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onDownload(e: MouseEvent) {
    e.preventDefault();
    if (status === 'loading') return;
    setStatus('loading');
    setError(null);
    const message = await downloadFromRoute(href, 'download');
    setStatus('idle');
    setError(message);
    if (message === null) router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={onDownload}
        disabled={status === 'loading'}
        className="btn-secondary disabled:opacity-60"
        title={title}
      >
        {status === 'loading' ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <FileCode className="h-4 w-4" />
        )}
        {status === 'loading' ? 'bereitet vor …' : label}
      </button>
      {error && <p className="text-xs text-red-700 dark:text-red-400 max-w-xs">{error}</p>}
    </div>
  );
}
