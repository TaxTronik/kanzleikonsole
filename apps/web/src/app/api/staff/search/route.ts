// =============================================================================
// GET /api/staff/search?q=...
//
// Globale Suche über Mandanten, Anforderungen, Dokumente, KB-Artikel und
// Rechnungsnummern. Liefert max. 5 Treffer pro Kategorie. Substring-Suche
// (ILIKE) — KB nutzt zusätzlich Postgres-FTS für präzisere Treffer.
// Mandanten, Anforderungen, Dokumente und Rechnungen suchen zweistufig über
// app.staff_search_candidates (Trigram-Indizes) und laden dann unter RLS
// (server/search/staff-candidates.ts).
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { staffAuth } from '@/server/auth/staff';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { optionalClientAccessFilter, withClientAccess } from '@/server/auth/client-access-filter';
import { checkStaffSearchLimit } from '@/server/rate-limit';
import { visibleSearchHitsTx } from '@/server/search/staff-candidates';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import {
  DOCUMENT_CLASSIFICATION_LABELS,
  domainLabel,
  INVOICE_STATUS_LABELS,
  REQUEST_STATUS_LABELS,
} from '@/lib/domain-labels';
import { searchTerm } from '@/lib/list-page';
import { readModules } from '@/server/settings/modules';

const QuerySchema = z.object({
  q: z.string().min(1).max(200),
});

/** Treffer je Kategorie; gesucht wird einer mehr, damit die Antwort weitere nennt. */
const SEARCH_LIMIT = 5;

export interface SearchResult {
  type: 'client' | 'request' | 'document' | 'kb_article' | 'invoice';
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

/** Namen zu den gezeigten Treffern aller Kategorien, einmal unter RLS geladen. */
async function clientNamesTx(
  tx: TxClient,
  hits: ReadonlyArray<{ clientId: string | null }>,
): Promise<(clientId: string | null) => string> {
  const ids = [...new Set(hits.flatMap((hit) => hit.clientId ?? []))];
  const clients =
    ids.length === 0
      ? []
      : await tx.client.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        });
  const names = new Map(clients.map((client) => [client.id, client.name]));
  return (clientId) => (clientId === null ? 'kein Mandant' : (names.get(clientId) ?? 'Mandant'));
}

export async function GET(req: NextRequest) {
  const session = await staffAuth();
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // Per-User-Rate-Limit (Defense in Depth gegen Scraping/DB-Last).
  const rl = await checkStaffSearchLimit(session.user.staffId);
  if (!rl.ok) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: rl.retryAfter }, { status: 429 });
  }

  const parsed = QuerySchema.safeParse({ q: req.nextUrl.searchParams.get('q') });
  if (!parsed.success) {
    return NextResponse.json({ results: [] });
  }
  const q = searchTerm(parsed.data.q);
  if (!q) return NextResponse.json({ results: [] });
  // %/_/\ sind LIKE-Metazeichen → escapen, damit Suchbegriffe wie „50%" oder
  // „kunde_1" WÖRTLICH matchen (Postgres-Default-Escape ist \). Gilt für die rohe
  // KB-ILIKE UND die Prisma-`contains`-Filter — sonst asymmetrisch (rohes „%"
  // würde im contains alles matchen, parametrisiert → kein SQLi, aber falsch).
  const contains = containsIgnoringCase(q);
  const ilike = `%${contains.contains}%`;
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const modules = await readModules(ctx);

  const { results, limited } = await withTenantContext(ctx, async (tx) => {
    // Zugriffsmodell (vertraulich-Flag / RESTRICTED): EINMAL pro Request die
    // Sichtbarkeitsregel lesen und an alle client-
    // gebundenen Treffer-Queries hängen. Admin/Partner: keine Zusatz-Bedingung.
    const clientAccess = await accessibleClientsWhereFor(tx, session);

    // Zweistufig (P-10): Unter RLS darf PostgreSQL ILIKE nicht als
    // Indexbedingung nutzen (nicht LEAKPROOF) und läse jede Tenant-Zeile samt
    // Policy-Funktionen. Kandidaten-IDs kommen über die Trigram-Indizes
    // (app.staff_search_candidates); geladen wird nur unter RLS mit Zugriffs-
    // und demselben Suchfilter (server/search/staff-candidates.ts).
    const [clients, requests, documents, invoices, kbArticles] = await Promise.all([
      visibleSearchHitsTx(tx, 'client', q, SEARCH_LIMIT + 1, (ids, take) =>
        tx.client.findMany({
          where: {
            id: { in: ids },
            // AND statt Spread: die Regel kann selbst ein OR enthalten.
            AND: [
              clientAccess,
              {
                OR: [
                  { name: contains },
                  { datevNo: contains },
                  { addisonNo: contains },
                  { vatId: contains },
                ],
              },
            ],
          },
          select: { id: true, name: true, datevNo: true, addisonNo: true },
          take,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
      ),
      visibleSearchHitsTx(tx, 'request', q, SEARCH_LIMIT + 1, (ids, take) =>
        tx.request.findMany({
          where: withClientAccess(
            { id: { in: ids }, OR: [{ title: contains }, { description: contains }] },
            clientAccess,
          ),
          select: { id: true, title: true, status: true, clientId: true },
          take,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      ),
      visibleSearchHitsTx(tx, 'document', q, SEARCH_LIMIT + 1, (ids, take) =>
        tx.document.findMany({
          where: {
            id: { in: ids },
            title: contains,
            deletedAt: null,
            // clientId = null (Kanzlei-Dokumente) bleibt sichtbar.
            ...optionalClientAccessFilter(clientAccess),
          },
          select: {
            id: true,
            title: true,
            classification: true,
            clientId: true,
          },
          take,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      ),
      // Das API ist selbst eine Datenoberflaeche und darf ein im Layout
      // deaktiviertes Rechnungsmodul nicht durch Nummer/Betreff leaken.
      modules.invoiceMode !== 'OFF'
        ? visibleSearchHitsTx(tx, 'invoice', q, SEARCH_LIMIT + 1, (ids, take) =>
            tx.invoice.findMany({
              where: withClientAccess(
                { id: { in: ids }, OR: [{ number: contains }, { subject: contains }] },
                clientAccess,
              ),
              select: {
                id: true,
                number: true,
                subject: true,
                status: true,
                clientId: true,
              },
              take,
              orderBy: [{ issueDate: 'desc' }, { id: 'desc' }],
            }),
          )
        : Promise.resolve([]),
      // KB via FTS
      modules.knowledge
        ? tx.$queryRaw<
            Array<{ id: string; title: string; published: boolean; category_name: string | null }>
          >`
              SELECT a.id, a.title, a.published, c.name AS category_name
              FROM kb_article a
              LEFT JOIN kb_category c ON c.id = a.category_id
              WHERE a.search_vec @@ plainto_tsquery('german', ${q})
                 OR a.title ILIKE ${ilike}
              ORDER BY ts_rank(a.search_vec, plainto_tsquery('german', ${q})) DESC NULLS LAST,
                       a.updated_at DESC
              LIMIT ${SEARCH_LIMIT + 1}
            `
        : Promise.resolve([]),
    ]);

    const out: SearchResult[] = [];
    const gezeigt = <T>(treffer: readonly T[]) => treffer.slice(0, SEARCH_LIMIT);
    const mandant = await clientNamesTx(tx, [
      ...gezeigt(requests),
      ...gezeigt(documents),
      ...gezeigt(invoices),
    ]);
    for (const c of gezeigt(clients)) {
      const idParts = [
        c.datevNo ? `DATEV ${c.datevNo}` : null,
        c.addisonNo ? `Addison ${c.addisonNo}` : null,
      ].filter(Boolean);
      out.push({
        type: 'client',
        id: c.id,
        title: c.name,
        subtitle: idParts.length > 0 ? idParts.join(' · ') : 'Mandant',
        href: `/staff/clients/${c.id}`,
      });
    }
    for (const r of gezeigt(requests)) {
      out.push({
        type: 'request',
        id: r.id,
        title: r.title,
        subtitle: `Anforderung · ${mandant(r.clientId)} · ${REQUEST_STATUS_LABELS[r.status]}`,
        href: `/staff/requests/${r.id}`,
      });
    }
    for (const i of gezeigt(invoices)) {
      out.push({
        type: 'invoice',
        id: i.id,
        title: `${i.number} — ${i.subject}`,
        subtitle: `Rechnung · ${mandant(i.clientId)} · ${domainLabel(INVOICE_STATUS_LABELS, i.status)}`,
        href: `/staff/invoices/${i.id}`,
      });
    }
    for (const d of gezeigt(documents)) {
      out.push({
        type: 'document',
        id: d.id,
        title: d.title,
        subtitle: `Dokument · ${mandant(d.clientId)} · ${domainLabel(DOCUMENT_CLASSIFICATION_LABELS, d.classification)}`,
        // Deep-Link auf die Dokument-Detailseite statt der generischen Liste
        // (konsistent zu allen anderen Treffertypen).
        href: `/staff/documents/${d.id}`,
      });
    }
    for (const a of gezeigt(kbArticles)) {
      out.push({
        type: 'kb_article',
        id: a.id,
        title: a.title,
        subtitle: ['Wissensartikel', a.published ? null : 'Entwurf', a.category_name]
          .filter(Boolean)
          .join(' · '),
        href: `/staff/knowledge/${a.id}`,
      });
    }
    const limited = [clients, requests, invoices, documents, kbArticles].some(
      (treffer) => treffer.length > SEARCH_LIMIT,
    );
    return { results: out, limited };
  });

  return NextResponse.json({ count: results.length, results, limited });
}
