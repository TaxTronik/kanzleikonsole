'use client';

// Hineinwerfen ohne Ziel: Eine Datei, die irgendwo auf die Seite gezogen wird,
// öffnet der Browser sonst im selben Fenster, und das Programm ist weg. Gezählt
// werden nur Dateien; Text, der in ein Eingabefeld gezogen wird, bleibt
// unberührt. Hat schon eine eigene Ablagefläche die Datei angenommen
// (`preventDefault`), bleibt es dabei.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  combineUploads,
  type FailedUpload,
  keepsPage,
  uploadInbound,
  type UploadOutcome,
  type UploadResult,
} from './inbound-upload';

interface Receiver {
  /** Nimmt die Dateien an; fehlt, wo nur das Öffnen verhindert werden soll. */
  take?: (files: File[]) => void;
  show: (on: boolean) => void;
}

/** Alle eingehängten Bausteine; Dateien bekommt der zuletzt eingehängte, der sie annimmt. */
const receivers: Receiver[] = [];
/** Am Wurzelelement, solange eine Datei über der Seite ist: Rahmen (PDF-Ansicht) fangen sie dann nicht ab. */
const DRAG_CLASS = 'tx1-file-drag';
let over = false;
let quiet: ReturnType<typeof setTimeout> | undefined;
/** Was aus der Seite selbst gezogen wird (etwa das Bild eines Belegs), ist kein neuer Beleg. */
let internal = false;

const carriesFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

function taker(): Receiver | undefined {
  for (let index = receivers.length - 1; index >= 0; index -= 1) {
    if (receivers[index]!.take) return receivers[index];
  }
  return undefined;
}

function show(on: boolean) {
  if (quiet) clearTimeout(quiet);
  quiet = undefined;
  if (on === over) return;
  over = on;
  document.documentElement.classList.toggle(DRAG_CLASS, on);
  for (const entry of receivers) entry.show(on);
}

function onDragStart() {
  internal = true;
}

function onDragEnd() {
  internal = false;
  show(false);
}

function onDragOver(event: DragEvent) {
  if (internal || !carriesFiles(event)) return;
  show(true);
  // Solange die Datei über der Seite ist, kommt das Ereignis laufend; bleibt es aus, ist sie hinausgezogen.
  quiet = setTimeout(() => show(false), 1000);
  if (event.defaultPrevented) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = taker() ? 'copy' : 'none';
}

function onDrop(event: DragEvent) {
  if (internal || !carriesFiles(event)) return;
  show(false);
  if (event.defaultPrevented) return;
  event.preventDefault();
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length > 0) taker()?.take?.(files);
}

function attach() {
  window.addEventListener('dragstart', onDragStart);
  window.addEventListener('dragend', onDragEnd);
  window.addEventListener('dragenter', onDragOver);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('drop', onDrop);
}

function detach() {
  window.removeEventListener('dragstart', onDragStart);
  window.removeEventListener('dragend', onDragEnd);
  window.removeEventListener('dragenter', onDragOver);
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('drop', onDrop);
  show(false);
  internal = false;
}

/**
 * Die ganze Seite als Ablage: Dateien, die irgendwo darauf fallen, gehen an
 * `onFiles`. Ohne `onFiles` verhindert der Baustein nur, dass der Browser die
 * Datei öffnet, und lädt nichts hoch. Liefert, ob gerade eine Datei über der
 * Seite ist.
 */
export function useFileDrop(onFiles?: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onFiles);
  useEffect(() => {
    latest.current = onFiles;
  });
  const takes = onFiles !== undefined;
  useEffect(() => {
    const entry: Receiver = takes
      ? { take: (files) => latest.current?.(files), show: setDragging }
      : { show: () => undefined };
    receivers.push(entry);
    if (receivers.length === 1) attach();
    else if (over) entry.show(true);
    return () => {
      const at = receivers.indexOf(entry);
      if (at >= 0) receivers.splice(at, 1);
      if (receivers.length === 0) detach();
    };
  }, [takes]);
  return dragging;
}

/**
 * Für den Rahmen der Host-Anwendung: Auf keiner Seite öffnet der Browser eine
 * hineingezogene Datei. Hochgeladen wird nur, wo eine Ablage ist (Belege, Start).
 */
export function FileDropGuard(): null {
  useFileDrop();
  return null;
}

/**
 * Hochladen in den Eingang, eins nach dem anderen: Was während eines Hochladens
 * dazukommt, wartet und geht danach mit; verworfen wird nichts. `finish` bekommt
 * am Ende alles zusammen, damit eine zweite Ladung die Meldung zur ersten nicht
 * überschreibt.
 */
export function useInboundUploads(
  url: string,
  finish: (outcome: UploadOutcome) => void,
): { upload: (files: File[]) => void; uploading: boolean; waiting: number } {
  const queue = useRef<File[]>([]);
  const busy = useRef(false);
  const [uploading, setUploading] = useState(false);
  // Dateien, die gleich dazukommen.
  const [waiting, setWaiting] = useState(0);
  const done = useRef(finish);
  useEffect(() => {
    done.current = finish;
  });

  const upload = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      queue.current.push(...files);
      if (busy.current) {
        setWaiting(queue.current.length);
        return;
      }
      busy.current = true;
      setUploading(true);
      void (async () => {
        const results: UploadResult[] = [];
        const failures: FailedUpload[] = [];
        // Es zählt der letzte Vorgang: Danach lässt sich die Seite neu laden oder nicht (`keepsPage`).
        let stay = false;
        while (queue.current.length > 0) {
          const batch = queue.current.splice(0);
          setWaiting(0);
          const outcome = await uploadInbound(url, batch);
          stay = keepsPage(outcome);
          if (outcome.ok) results.push(outcome.data);
          else failures.push({ ...outcome, fileNames: batch.map((file) => file.name) });
        }
        busy.current = false;
        setUploading(false);
        done.current(combineUploads(results, failures, stay));
      })();
    },
    [url],
  );

  return { upload, uploading, waiting };
}
