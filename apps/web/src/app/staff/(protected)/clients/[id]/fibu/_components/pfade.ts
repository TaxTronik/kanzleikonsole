// =============================================================================
// Bereiche, Links und Rechte des fibu-Mandantenbereichs (F6), ohne
// Server-Abhängigkeit: auch in Client-Komponenten nutzbar. Der Rahmen
// (./fibu-frame.tsx) reicht sie für Server-Seiten weiter.
// Fachkatalog: FIBU-AKTEUR-001
// =============================================================================

import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';

export const FIBU_SECTIONS = [
  { slug: '', label: 'Übersicht' },
  { slug: 'buchungen', label: 'Buchungen' },
  { slug: 'konten', label: 'Konten' },
  { slug: 'belege', label: 'Belege' },
  { slug: 'anlagen', label: 'Anlagen' },
  { slug: 'gesellschafter', label: 'Gesellschafter/Inhaber' },
  { slug: 'steuern', label: 'Steuern' },
  { slug: 'jahresabschluss', label: 'Jahresabschluss' },
  { slug: 'pruefung', label: 'Prüfung' },
  { slug: 'einstellungen', label: 'Einstellungen' },
] as const;

export type FibuSection = (typeof FIBU_SECTIONS)[number]['slug'];

export function fibuHref(clientId: string, section: FibuSection | string = ''): string {
  const base = `/staff/clients/${encodeURIComponent(clientId)}/fibu`;
  return section ? `${base}/${section}` : base;
}

/**
 * Rechte der handelnden Person in fibu, wie sie in der Akteursbestätigung
 * stehen (`rechte`, `ltg`). Nur für Bedienelemente; maßgeblich bleibt fibu.
 */
export interface FibuRechte {
  /** Buchen (FIBU_BOOK). */
  readonly book: boolean;
  /** Festschreiben (FIBU_POST). */
  readonly post: boolean;
  /** Verwalten (FIBU_ADMIN). */
  readonly admin: boolean;
  /** Leitung (ADMIN/PARTNER): Ausnahme im Vier-Augen-Prinzip. */
  readonly lead: boolean;
  /** Irgendein fibu-Recht. */
  readonly any: boolean;
}

export function fibuRechte(akteur: Pick<FibuAkteurAngaben, 'rechte' | 'ltg'>): FibuRechte {
  const rechte = new Set(akteur.rechte ?? []);
  const book = rechte.has('buchen');
  const post = rechte.has('festschreiben');
  const admin = rechte.has('verwalten');
  return { book, post, admin, lead: akteur.ltg === true, any: book || post || admin };
}
