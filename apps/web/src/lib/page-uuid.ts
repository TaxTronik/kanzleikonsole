import { notFound } from 'next/navigation';
import { isUuid } from './uuid';

/**
 * Seite „nicht gefunden“, bevor eine ungültige Kennung aus der Adresse eine
 * Abfrage erreicht: PostgreSQL bricht sonst mit einem Fehler ab.
 */
export function notFoundUnlessUuid(value: string): void {
  if (!isUuid(value)) notFound();
}
