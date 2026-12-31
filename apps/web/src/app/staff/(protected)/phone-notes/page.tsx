import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Phone } from 'lucide-react';
import { ListPageNav } from '@/components/offset-pagination';
import { loadListPage, type ListParam } from '@/lib/list-page';
import { NewPhoneNoteForm } from './new-form';
import { PhoneNotesList } from '@/app/staff/(protected)/clients/[id]/phone-notes-list';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { optionalClientAccessFilter } from '@/server/auth/client-access-filter';
import { loadFormerStaffTx } from '@/server/util/former-staff';
import { berlinYmd } from '@/lib/fmt';
import { isUuid } from '@/lib/uuid';

const PAGE_SIZE = 50;

export default async function PhoneNotesPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; page?: ListParam }>;
}) {
  const session = await requireStaffPage();
  await requireStaffModulePage('phoneNotes');

  const { clientId, page } = await searchParams;
  if (clientId && !isUuid(clientId)) notFound();
  const { tenantId, staffId } = session.user;

  const result = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Telefonnotizen gesperrter/vertraulicher Mandanten in dieser globalen
      // Liste ausblenden. clientId ist NULLABLE (mandantenlose Notizen) — die
      // OR-Form behält NULL-Zeilen, die ein reiner Relationsfilter sonst
      // verschluckte.
      const clientAccess = await accessibleClientsWhereFor(tx, session);
      const clientScope = optionalClientAccessFilter(clientAccess);
      // Auf Wunsch nur ein Mandat; ein gesperrtes verhält sich wie ein fehlendes.
      const filteredClient = clientId
        ? await tx.client.findFirst({
            where: { AND: [{ id: clientId, tenantId }, clientAccess] },
            select: { id: true, name: true },
          })
        : null;
      if (clientId && !filteredClient) return null;
      const where = clientId ? { clientId } : clientScope;
      const open = { ...where, doneAt: null };
      const [notes, openCount, unreadCount, staff, callerHistory] = await Promise.all([
        loadListPage(page, PAGE_SIZE, {
          count: () => tx.phoneNote.count({ where }),
          load: (range) =>
            tx.phoneNote.findMany({
              ...range,
              where,
              orderBy: [
                // Offene (NULL) zuerst, danach die zuletzt erledigten.
                { doneAt: { sort: 'desc', nulls: 'first' } },
                // Ungelesene (NULL) nach vorn: PostgreSQL stellt sie sonst ans Ende,
                // und neue Zettel fielen hinter gelesene auf eine spätere Seite.
                { readAt: { sort: 'asc', nulls: 'first' } },
                { createdAt: 'desc' },
                { id: 'asc' },
              ],
              include: {
                client: { select: { id: true, name: true } },
                reminders: {
                  orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueDate: 'asc' }],
                  select: { id: true, subject: true, dueDate: true, doneAt: true },
                },
              },
            }),
        }),
        tx.phoneNote.count({ where: open }),
        tx.phoneNote.count({ where: { ...open, readAt: null } }),
        // Weiterleiten an: nie Prüferkonten (NUR_PERSONAL, F6).
        tx.staffUser.findMany({
          where: { active: true, ...NUR_PERSONAL },
          orderBy: { fullName: 'asc' },
          select: { id: true, fullName: true },
        }),
        tx.phoneNote.findMany({
          where: clientScope,
          orderBy: { createdAt: 'desc' },
          // Der Mandantenname kommt aus derselben zugriffsgefilterten Zeile —
          // die Auswahl lädt den Bestand nicht mehr vollständig vor.
          select: {
            callerName: true,
            callerPhone: true,
            clientId: true,
            client: { select: { name: true } },
          },
          take: 500,
        }),
      ]);
      const recipients = notes.rows.map((note) => note.forwardToStaff);
      const formerStaff = await loadFormerStaffTx(tx, recipients, staff);
      return {
        notes,
        filteredClient,
        openCount,
        unreadCount,
        staff,
        callerHistory,
        formerStaff,
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  if (!result) notFound();
  const { notes, filteredClient, openCount, unreadCount, staff, callerHistory, formerStaff } =
    result;

  const callerMap = new Map<
    string,
    {
      name: string;
      phone: string | null;
      client: { id: string; name: string } | null;
    }
  >();
  for (const c of callerHistory) {
    const key = c.callerName.trim().toLowerCase();
    if (!key) continue;
    if (callerMap.has(key)) continue;
    callerMap.set(key, {
      name: c.callerName.trim(),
      phone: c.callerPhone,
      client: c.clientId && c.client ? { id: c.clientId, name: c.client.name } : null,
    });
  }
  const callers = Array.from(callerMap.values()).slice(0, 100);

  const staffNames = new Map([...staff, ...formerStaff].map((s) => [s.id, s.fullName]));

  return (
    <div className="p-8">
      <div className="mb-6 flex items-start gap-4">
        {filteredClient && (
          <Link
            href={`/staff/clients/${filteredClient.id}`}
            className="text-disabled hover:text-secondary mt-1"
            aria-label={`Zurück zu ${filteredClient.name}`}
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
        )}
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">Telefonzettel</h1>
          {filteredClient ? (
            <p className="text-muted text-sm">
              Telefonzettel zu {filteredClient.name}.{' '}
              <Link href="/staff/phone-notes" className="text-brand-700 hover:underline">
                Alle anzeigen
              </Link>
            </p>
          ) : (
            <p className="text-muted text-sm">
              Anrufe protokollieren, übertragen oder daraus Wiedervorlagen anlegen.
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <div className="mb-3 flex items-center gap-3 text-sm text-secondary dark:text-disabled">
            <span className="font-medium text-primary">{openCount} offen</span>
            {unreadCount > 0 && (
              <span className="text-yellow-700 dark:text-yellow-400">
                · {unreadCount} ungelesen
              </span>
            )}
          </div>

          {notes.totalCount === 0 ? (
            <div className="card px-6 py-16 text-center">
              <Phone className="h-12 w-12 text-disabled dark:text-secondary mx-auto mb-3" />
              <p className="text-sm text-disabled">Noch keine Telefonnotizen.</p>
            </div>
          ) : (
            <div className="card overflow-hidden">
              <PhoneNotesList
                currentStaffId={staffId}
                staffOptions={staff}
                todayYmd={berlinYmd(new Date())}
                notes={notes.rows.map((n) => ({
                  id: n.id,
                  subject: n.subject,
                  callerName: n.callerName,
                  callerPhone: n.callerPhone,
                  body: n.body,
                  forwardToStaff: n.forwardToStaff,
                  forwardToStaffName: n.forwardToStaff
                    ? (staffNames.get(n.forwardToStaff) ?? null)
                    : null,
                  doneAt: n.doneAt ? n.doneAt.toISOString() : null,
                  readAt: n.readAt ? n.readAt.toISOString() : null,
                  createdAt: n.createdAt.toISOString(),
                  takenByStaff: n.takenByStaff,
                  clientId: n.clientId,
                  client: n.client,
                  reminders: n.reminders.map((reminder) => ({
                    id: reminder.id,
                    subject: reminder.subject,
                    dueDate: reminder.dueDate.toISOString(),
                    doneAt: reminder.doneAt?.toISOString() ?? null,
                  })),
                }))}
              />
              <ListPageNav list={notes} basePath="/staff/phone-notes" query={{ clientId }} />
            </div>
          )}
        </div>

        <div className="card p-6 h-fit lg:sticky lg:top-6">
          <h2 className="text-sm font-medium text-primary mb-4">Neue Notiz</h2>
          <NewPhoneNoteForm
            key={filteredClient?.id ?? 'alle'}
            staff={staff}
            currentStaffId={staffId}
            callers={callers}
            defaultClient={filteredClient}
          />
        </div>
      </div>
    </div>
  );
}
