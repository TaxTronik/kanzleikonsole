// =============================================================================
// Nachrichten-Cache der RSS-Feeds (tax_news_item) füllen.
//
// Gemeinsamer Weg des Worker-Laufs (tax-news-fetch, Owner-Client) und des
// manuellen Abrufs im Dashboard (App-Rolle im Kontext der Person). Bekannte
// Einträge verwirft PostgreSQL per ON CONFLICT DO NOTHING; ein zweiter Abruf
// erzeugt damit keine fehlschlagenden INSERTs.
//
// Je Stapel eine Transaktion (`runInDb`). Lehnt PostgreSQL einen Stapel wegen
// seines Inhalts ab, werden die Einträge einzeln geschrieben: Ein nicht
// speicherbarer Eintrag aus einem fremden Feed kostet nicht die übrigen. Jeder
// andere Fehler (Verbindung, Rechte) geht an den Aufrufer.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { databaseErrorInfo } from './database-error';

export interface TaxNewsEntry {
  source: string;
  guid: string;
  title: string;
  summary: string | null;
  link: string;
  publishedAt: Date | null;
}

const CREATED_SELECT = {
  id: true,
  source: true,
  title: true,
  link: true,
  publishedAt: true,
} as const satisfies Prisma.TaxNewsItemSelect;

export type CreatedTaxNewsItem = Prisma.TaxNewsItemGetPayload<{ select: typeof CREATED_SELECT }>;

export type TaxNewsDb = Pick<Prisma.TransactionClient, 'taxNewsItem'>;

/** Führt einen Schreibvorgang aus; im Web je Aufruf eine eigene Transaktion. */
export type RunTaxNewsDb = <T>(work: (db: TaxNewsDb) => Promise<T>) => Promise<T>;

export interface StoreTaxNewsResult<T extends TaxNewsEntry> {
  /** Eindeutige Einträge des Abrufs (Quelle und guid), neue wie bekannte. */
  unique: T[];
  /** In diesem Aufruf neu angelegte Einträge. */
  created: CreatedTaxNewsItem[];
  /** Einträge, deren Inhalt PostgreSQL auch einzeln nicht annimmt. */
  rejected: Array<{ source: string; error: unknown }>;
}

const BATCH_SIZE = 250;

/** SQLSTATE-Klassen 22 (Datenfehler) und 54 (Größengrenze, z. B. Indexeintrag). */
function isContentRejection(error: unknown): boolean {
  return /^(?:22|54)/.test(databaseErrorInfo(error)?.sqlState ?? '');
}

function insert(runInDb: RunTaxNewsDb, entries: readonly TaxNewsEntry[]) {
  return runInDb((db) =>
    db.taxNewsItem.createManyAndReturn({
      data: entries.map(({ source, guid, title, summary, link, publishedAt }) => ({
        source,
        guid,
        title,
        summary,
        link,
        publishedAt,
      })),
      skipDuplicates: true,
      select: CREATED_SELECT,
    }),
  );
}

export async function storeTaxNewsItems<T extends TaxNewsEntry>(
  runInDb: RunTaxNewsDb,
  entries: readonly T[],
): Promise<StoreTaxNewsResult<T>> {
  const unique = [
    ...new Map(entries.map((entry) => [`${entry.source}\0${entry.guid}`, entry])).values(),
  ];
  const created: CreatedTaxNewsItem[] = [];
  const rejected: StoreTaxNewsResult<T>['rejected'] = [];

  for (let start = 0; start < unique.length; start += BATCH_SIZE) {
    const batch = unique.slice(start, start + BATCH_SIZE);
    try {
      created.push(...(await insert(runInDb, batch)));
    } catch (batchError) {
      if (!isContentRejection(batchError)) throw batchError;
      for (const entry of batch) {
        try {
          created.push(...(await insert(runInDb, [entry])));
        } catch (error) {
          if (!isContentRejection(error)) throw error;
          rejected.push({ source: entry.source, error });
        }
      }
    }
  }
  return { unique, created, rejected };
}
