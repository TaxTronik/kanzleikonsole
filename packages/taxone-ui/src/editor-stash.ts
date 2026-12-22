// =============================================================================
// Angefangener Stand des Beleg-Editors, im Browser gehalten.
//
// Wer den Editor verlässt (Tipp in der Navigation, Zurückwischen, Neuladen),
// verlöre sonst alle Eingaben. Ein stiller Entwurf auf dem Server wäre keine
// Lösung: Er stünde im Monatslauf und bekäme Einheiten aus der Tagesfrage.
// Deshalb hält der Editor seinen Stand in localStorage, je Gerät, und holt ihn
// beim nächsten Öffnen zurück, aber nur, solange der Entwurf auf dem Server
// derselbe ist (`base`, sein updatedAt). Nach dem Speichern, Ausstellen oder
// Löschen und beim Abmelden fällt der Stand weg.
//
// Jeder Zugriff auf den Speicher steht in try/catch: Im privaten Fenster oder
// bei gesperrtem Speicher arbeitet der Editor einfach ohne.
// =============================================================================

import type { PriceMode } from '@taxone/core/client';

/** Eine Position des Editors, wie sie im Stand liegt. */
export interface StashedLine {
  key: string;
  id?: string;
  catalogItemId: string;
  quantity: number;
  customPriceCents?: number;
  description: string;
  noteOpen: boolean;
  date?: string;
}

/** Was der Editor zurückholt. Freie Positionen nur als Kennung: Sie lassen sich nur herausnehmen. */
export interface EditorStash {
  customerId: string | null;
  projectId: string | null;
  /** In diesem Preismodus stehen die eigenen Preise von `lines`; fehlt in älteren Ständen. */
  priceMode?: PriceMode;
  lines: StashedLine[];
  freeLineIds: string[];
  issueDate: string;
  issueDateTouched: boolean;
  dateMode: 'day' | 'period';
  serviceDate: string;
  periodStart: string;
  periodEnd: string;
  notes: string;
}

/** So lange bleibt ein angefangener Stand liegen; danach gilt er als vergessen. */
export const STASH_MAX_AGE_DAYS = 14;

const PREFIX = 'tx1-editor:';
const VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Schlüssel eines Stands: je Host-Anwendung (`home`, ihr Basis-Pfad), Belegart
 * und Entwurf; ein neuer Beleg hat noch keine Kennung und heißt „neu".
 */
export function stashKey(home: string, kind: string, draftId: string | undefined): string {
  return `${PREFIX}${home}|${kind}|${draftId ?? 'neu'}`;
}

/** Der Stand als Text für den Speicher, mit dem Stand des Entwurfs und der Uhrzeit. */
export function serializeStash(state: EditorStash, base: string, now: number): string {
  return JSON.stringify({ v: VERSION, base, at: now, state });
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isOptional = (value: unknown, check: (entry: unknown) => boolean) =>
  value === undefined || check(value);

function isLine(value: unknown): value is StashedLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as Record<string, unknown>;
  return (
    isString(line.key) &&
    isString(line.catalogItemId) &&
    typeof line.quantity === 'number' &&
    Number.isFinite(line.quantity) &&
    line.quantity > 0 &&
    isString(line.description) &&
    typeof line.noteOpen === 'boolean' &&
    isOptional(line.id, isString) &&
    isOptional(line.date, isString) &&
    isOptional(
      line.customPriceCents,
      (cents) => typeof cents === 'number' && Number.isInteger(cents) && cents >= 0,
    )
  );
}

function isStash(value: unknown): value is EditorStash {
  if (!value || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  return (
    (state.customerId === null || isString(state.customerId)) &&
    (state.projectId === null || isString(state.projectId)) &&
    isOptional(state.priceMode, (mode) => mode === 'net' || mode === 'gross') &&
    Array.isArray(state.lines) &&
    state.lines.every(isLine) &&
    Array.isArray(state.freeLineIds) &&
    state.freeLineIds.every(isString) &&
    isString(state.issueDate) &&
    typeof state.issueDateTouched === 'boolean' &&
    (state.dateMode === 'day' || state.dateMode === 'period') &&
    isString(state.serviceDate) &&
    isString(state.periodStart) &&
    isString(state.periodEnd) &&
    isString(state.notes)
  );
}

/**
 * Liest einen Stand aus dem Speicher. `null`, wenn keiner da ist, er nicht
 * lesbar ist, zu einem anderen Stand des Entwurfs gehört (`base`) oder älter
 * als `STASH_MAX_AGE_DAYS` ist.
 */
export function parseStash(raw: string | null, base: string, now: number): EditorStash | null {
  if (!raw) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!stored || typeof stored !== 'object') return null;
  const entry = stored as Record<string, unknown>;
  if (entry.v !== VERSION || entry.base !== base) return null;
  if (typeof entry.at !== 'number' || now - entry.at > STASH_MAX_AGE_DAYS * DAY_MS) return null;
  return isStash(entry.state) ? entry.state : null;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Holt einen passenden Stand; einen unpassenden oder alten räumt es weg. */
export function readStash(key: string, base: string): EditorStash | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    const stash = parseStash(raw, base, Date.now());
    if (raw && !stash) store.removeItem(key);
    return stash;
  } catch {
    return null;
  }
}

export function writeStash(key: string, base: string, state: EditorStash): void {
  try {
    storage()?.setItem(key, serializeStash(state, base, Date.now()));
  } catch {
    // Voller oder gesperrter Speicher: Der Editor arbeitet ohne.
  }
}

export function dropStash(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Nichts zu tun.
  }
}

/** Ereignis am Fenster, wenn die Host-Anwendung alle Stände wegräumt (Abmelden). */
const CLEARED_EVENT = 'tx1-editor-stash-cleared';

/**
 * Räumt alle angefangenen Stände dieses Browsers weg. Die Host-Anwendung ruft
 * das beim Abmelden auf, damit am selben Gerät niemand die Eingaben sieht. Ein
 * gerade offener Editor erfährt es (`onStashesCleared`) und legt danach nichts
 * mehr ab, auch nicht beim Verlassen der Seite.
 */
export function clearEditorStashes(): void {
  const store = storage();
  if (store) {
    try {
      const keys: string[] = [];
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key?.startsWith(PREFIX)) keys.push(key);
      }
      for (const key of keys) store.removeItem(key);
    } catch {
      // Nichts zu tun.
    }
  }
  try {
    window.dispatchEvent(new Event(CLEARED_EVENT));
  } catch {
    // Ohne Fenster gibt es auch keinen offenen Editor.
  }
}

/** Meldet, wenn `clearEditorStashes` läuft. Gibt eine Funktion zum Abmelden des Zuhörers zurück. */
export function onStashesCleared(listener: () => void): () => void {
  try {
    window.addEventListener(CLEARED_EVENT, listener);
    return () => window.removeEventListener(CLEARED_EVENT, listener);
  } catch {
    return () => undefined;
  }
}
