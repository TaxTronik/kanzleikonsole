import {
  documentVersionReadiness,
  type DocumentVersionReadiness,
} from '@taxtronik/db/document-version-ready';
import { ScanRefresh } from './scan-refresh';

const TEXT: Record<Exclude<DocumentVersionReadiness, 'ready'>, [string, string]> = {
  scan_pending: ['badge-yellow', 'Virenprüfung läuft'],
  scan_rejected: ['badge-red', 'Virenprüfung nicht bestanden'],
};

/** `ScanState` eines Dokuments, gelesen mit `NEUESTE_FASSUNG`. */
export function DocumentScanState({
  versions: [version],
}: {
  versions: ReadonlyArray<Parameters<typeof documentVersionReadiness>[0]>;
}) {
  return version ? <ScanState state={documentVersionReadiness(version)} /> : null;
}

/**
 * Stand der Virenprüfung, solange eine Datei nicht freigegeben ist. Während sie läuft, lädt sich
 * die Seite nach (DOC-UPLOAD-JOURNAL-001).
 */
export function ScanState({ state }: { state: DocumentVersionReadiness }) {
  if (state === 'ready') return null;
  const [className, text] = TEXT[state];
  return (
    <span className={className}>
      {text}
      {state === 'scan_pending' && <ScanRefresh />}
    </span>
  );
}
