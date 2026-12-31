import type { ReactNode } from 'react';
// =============================================================================
// Einfache Listen-Widgets fürs Dashboard.
//
// Alle bauen auf `ListShell` aus `_shared` auf und unterscheiden sich nur in
// ihrer Datenquelle plus dem Row-Rendering.
// =============================================================================

import Link from 'next/link';
import { Activity, CalendarDays, FileWarning, Phone, Plus, ShieldAlert } from 'lucide-react';
import { SCHEDULE_LABELS } from '@taxtronik/tax';
import { fmtDateShort, fmtDateTimeShort } from '@/lib/fmt';
import { GWG_EXPIRY_WINDOW_MS } from '@/lib/consts';
import { recentVisibleAuditTx } from '@/server/audit/client-scope';
import { actionLabel, resourceLabel } from '@/server/audit/labels';
import { PhoneNoteRow } from '../phone-note-check';
import type { Prisma } from '@prisma/client';
import {
  clientAccessFilter,
  optionalClientAccessFilter,
  withClientAccess,
} from '@/server/auth/client-access-filter';
import {
  ListShell,
  MoreLink,
  NOTICE_KIND_LABELS,
  WIDGET_ROWS,
  widgetRows,
  type RenderCtx,
} from './_shared';

// --- Recent Activity ----------------------------------------------------------

export async function RecentActivity({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  // P-5: kein auditLog.count() mehr — das war ein COUNT(*) über den KOMPLETTEN
  // Log bei jedem Dashboard-Render, nur für eine dekorative Fußzeile.
  // Fachkatalog: ACCESS-CLIENT-MODE-001. Ereignisse gesperrter Mandanten samt
  // Kontaktnamen entfallen; der Bezug wird vor der Namensauflösung geprüft.
  const items = await recentVisibleAuditTx(tx, clientAccess, 25);
  const eingeschraenkt = Object.keys(clientAccess ?? {}).length > 0;

  const actorIds = (actorType: string) => [
    ...new Set(items.flatMap((i) => (i.actorType === actorType && i.actorId ? [i.actorId] : []))),
  ];
  const staffIds = actorIds('STAFF');
  const contactIds = actorIds('CLIENT_CONTACT');
  const [staffRows, contactRows] = await Promise.all([
    staffIds.length
      ? tx.staffUser.findMany({
          where: { id: { in: staffIds } },
          select: { id: true, fullName: true },
        })
      : Promise.resolve([]),
    contactIds.length
      ? tx.clientContact.findMany({
          where: { id: { in: contactIds } },
          select: { id: true, fullName: true },
        })
      : Promise.resolve([]),
  ]);
  const nameById = new Map<string, string>();
  for (const s of staffRows) nameById.set(s.id, s.fullName);
  for (const c of contactRows) nameById.set(c.id, c.fullName);
  const actorLabel = (a: { actorType: string; actorId: string | null }): string => {
    const role =
      a.actorType === 'STAFF'
        ? 'Mitarbeiter'
        : a.actorType === 'CLIENT_CONTACT'
          ? 'Mandant'
          : 'System';
    const name = a.actorId ? nameById.get(a.actorId) : undefined;
    return name ? `${role} · ${name}` : role;
  };

  return (
    <ListShell
      icon={Activity}
      title="Letzte Aktivitäten"
      isEmpty={items.length === 0}
      emptyText={
        eingeschraenkt
          ? 'Keine für Sie sichtbaren Aktivitäten in letzter Zeit.'
          : 'Noch keine Aktivitäten.'
      }
      footer="Audit-Kette: alle Einträge hash-versiegelt"
    >
      {items.map((a) => (
        <li key={String(a.id)} className="px-5 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="item-title">{actionLabel(a.action)}</p>
              <p className="text-xs text-muted truncate">
                {actorLabel(a)}
                {' · '}
                {resourceLabel(a.resourceType)}
              </p>
            </div>
            <span className="text-xs text-disabled whitespace-nowrap shrink-0">
              {fmtDateTimeShort(a.occurredAt)}
            </span>
          </div>
        </li>
      ))}
    </ListShell>
  );
}

// --- Upcoming Requests --------------------------------------------------------

export async function UpcomingRequests({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  const rows = await tx.request.findMany({
    where: withClientAccess<Prisma.RequestWhereInput>(
      { status: { in: ['OPEN', 'IN_PROGRESS'] }, dueAt: { not: null } },
      clientAccess,
    ),
    orderBy: { dueAt: 'asc' },
    take: WIDGET_ROWS + 1,
    include: { client: { select: { id: true, name: true } } },
  });
  const { items, more } = widgetRows(rows);
  return (
    <ListShell
      title="Fällige Anforderungen"
      isEmpty={items.length === 0}
      emptyText="Keine fälligen Anforderungen."
      footer={
        more && (
          <MoreLink href="/staff/requests?status=OUTSTANDING&sort=due&dir=asc">
            Weitere Anforderungen
          </MoreLink>
        )
      }
    >
      {items.map(
        (r: { id: string; title: string; dueAt: Date | null; client: { name: string } }) => (
          <li key={r.id}>
            <Link
              href={`/staff/requests/${r.id}`}
              className="block px-5 py-2.5 hover:bg-gray-50 transition-colors"
            >
              <p className="item-title">{r.title}</p>
              <p className="text-xs text-muted truncate">
                {r.client.name}
                {r.dueAt ? ` · ${fmtDateShort(r.dueAt)}` : ''}
              </p>
            </Link>
          </li>
        ),
      )}
    </ListShell>
  );
}

// --- GwG läuft bald aus -------------------------------------------------------

export async function GwgExpiring({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  const now = new Date();
  const cutoff = new Date(now.getTime() + GWG_EXPIRY_WINDOW_MS);
  const checks = await tx.gwgCheck.findMany({
    where: {
      status: 'VERIFIED',
      destroyedAt: null,
      validUntil: { lte: cutoff },
      // Wie gwg-expiry-check: Beendete und anonymisierte Mandate werden nicht gemahnt.
      ...clientAccessFilter(clientAccess, { mandateEndedAt: null, anonymizedAt: null }),
    },
    // Ohne Grenze: Eine eigene Seite zu ablaufenden Prüfungen gibt es nicht.
    orderBy: { validUntil: 'asc' },
    include: { client: { select: { id: true, name: true } } },
  });
  return (
    <ListShell
      icon={ShieldAlert}
      title="GwG läuft bald aus"
      isEmpty={checks.length === 0}
      emptyText="Alle GwG-Prüfungen aktuell."
    >
      {checks.map(
        (c: { id: string; validUntil: Date | null; client: { id: string; name: string } }) => (
          <li key={c.id}>
            <Link
              href={`/staff/clients/${c.client.id}/gwg`}
              className="block px-5 py-2.5 hover:bg-gray-50 transition-colors"
            >
              <p className="item-title">{c.client.name}</p>
              <p className="text-xs text-muted truncate">
                {c.validUntil
                  ? `Gültig bis ${fmtDateShort(c.validUntil)}`
                  : 'ohne Gültigkeitsdatum'}
              </p>
            </Link>
          </li>
        ),
      )}
    </ListShell>
  );
}

// --- Ungeprüfte Bescheide -----------------------------------------------------

export async function UnreviewedNotices({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  const items = await tx.taxNotice.findMany({
    where: withClientAccess({ status: 'NEU' as const }, clientAccess),
    // Ohne Grenze: Eine mandantenübergreifende Bescheidliste gibt es nicht.
    orderBy: { createdAt: 'desc' },
    include: { client: { select: { id: true, name: true } } },
  });
  return (
    <ListShell
      icon={FileWarning}
      title="Ungeprüfte Bescheide"
      isEmpty={items.length === 0}
      emptyText="Alle Bescheide geprüft."
    >
      {items.map(
        (n: {
          id: string;
          kind: string;
          createdAt: Date;
          client: { id: string; name: string };
        }) => (
          <li key={n.id}>
            <Link
              href={`/staff/clients/${n.client.id}/notices`}
              className="block px-5 py-2.5 hover:bg-gray-50 transition-colors"
            >
              <p className="item-title">{n.client.name}</p>
              <p className="text-xs text-muted truncate">
                {NOTICE_KIND_LABELS[n.kind] ?? n.kind} · eingegangen {fmtDateShort(n.createdAt)}
              </p>
            </Link>
          </li>
        ),
      )}
    </ListShell>
  );
}

// --- Steuertermine ------------------------------------------------------------

export async function TaxDeadlines({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  const rows = await tx.taxDeadline.findMany({
    where: withClientAccess<Prisma.TaxDeadlineWhereInput>(
      { status: { in: ['PLANNED', 'REMINDED', 'IN_PROGRESS', 'OVERDUE'] } },
      clientAccess,
    ),
    orderBy: { dueDate: 'asc' },
    take: WIDGET_ROWS + 1,
    include: { client: { select: { id: true, name: true } } },
  });
  const { items, more } = widgetRows(rows);
  return (
    <ListShell
      icon={CalendarDays}
      title="Nächste Steuertermine"
      isEmpty={items.length === 0}
      emptyText="Keine Termine."
      footer={
        more && <MoreLink href="/staff/tax-deadlines?view=list">Weitere Steuertermine</MoreLink>
      }
    >
      {items.map(
        (d: {
          id: string;
          kind: keyof typeof SCHEDULE_LABELS;
          dueDate: Date;
          status: string;
          client: { id: string; name: string };
        }) => (
          <li key={d.id}>
            <Link
              href={`/staff/tax-deadlines`}
              className="block px-5 py-2.5 hover:bg-gray-50 transition-colors"
            >
              <p className="item-title">{d.client.name}</p>
              <p className="text-xs text-muted truncate">{SCHEDULE_LABELS[d.kind] ?? d.kind}</p>
              <p className={d.status === 'OVERDUE' ? 'text-xs text-red-700' : 'text-xs text-muted'}>
                fällig {fmtDateShort(d.dueDate)}
                {d.status === 'OVERDUE' && ' · überfällig'}
              </p>
            </Link>
          </li>
        ),
      )}
    </ListShell>
  );
}

// --- Telefonzettel ------------------------------------------------------------

export async function PhoneNotesWidget({ tx, clientAccess }: RenderCtx): Promise<ReactNode> {
  const rows = await tx.phoneNote.findMany({
    where: {
      doneAt: null,
      // clientId nullable: Zettel ohne Mandantenbezug bleiben sichtbar.
      ...optionalClientAccessFilter(clientAccess),
    },
    // Ungelesene (NULL) nach vorn, sonst schneidet `take` sie ab.
    orderBy: [{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
    take: WIDGET_ROWS + 1,
    include: { client: { select: { id: true, name: true } } },
  });
  const { items, more } = widgetRows(rows);
  return (
    <ListShell
      icon={Phone}
      title="Telefonzettel"
      isEmpty={items.length === 0}
      emptyText="Keine Telefonzettel."
      footer={
        <span className="flex flex-wrap justify-between gap-2">
          <Link
            href="/staff/phone-notes"
            className="inline-flex items-center gap-1 text-brand-700 hover:underline"
          >
            <Plus className="h-3.5 w-3.5" />
            Neuen Telefonzettel anlegen
          </Link>
          {more && <MoreLink href="/staff/phone-notes">Weitere Telefonzettel</MoreLink>}
        </span>
      }
    >
      {items.map(
        (p: {
          id: string;
          subject: string;
          body: string;
          callerName: string;
          callerPhone: string | null;
          readAt: Date | null;
          createdAt: Date;
          client: { id: string; name: string } | null;
        }) => (
          <PhoneNoteRow
            key={p.id}
            id={p.id}
            className={'px-5 py-2.5 ' + (p.readAt ? '' : 'bg-yellow-50/30 dark:bg-yellow-900/10')}
          >
            <Link
              href="/staff/phone-notes"
              className="block hover:bg-gray-50 -my-1 py-1 -mr-2 pr-2 rounded"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="item-title">{p.subject}</p>
                {!p.readAt && <span className="badge-yellow text-[10px]">neu</span>}
              </div>
              <p className="text-xs text-muted truncate">
                {p.callerName}
                {p.callerPhone ? ` · ${p.callerPhone}` : ''}
                {p.client ? ` · ${p.client.name}` : ''}
              </p>
              <p className="text-[10px] text-disabled">{fmtDateTimeShort(p.createdAt)}</p>
            </Link>
          </PhoneNoteRow>
        ),
      )}
    </ListShell>
  );
}
