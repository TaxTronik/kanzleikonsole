// =============================================================================
// /portal/appointments — Mandanten-Terminanfragen
//
// Mandant sieht NUR seine eigenen Mandantentermine und Anfragen — keine Einsicht
// in den Kanzleikalender (DSGVO-Vorgabe), keine internen oder privaten Termine zu
// seinem Mandat und keine Notizen (APPT-CLIENT-VISIBILITY-001). Formular: 1–3 Wunschtermine + Anliegen.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { redirect } from 'next/navigation';
import { CalendarDays, Check, Clock } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { loadOpenFirstPage, type ListParam } from '@/lib/list-page';
import { wunschtermine } from '@/lib/wunschtermine';
import { PORTAL_LIST_PAGE_SIZE } from '@/server/portal/list-query';
import { portalStaffNamesTx, portalStaffOptionsTx } from '@/server/portal/staff';
import { ListPageNav } from '@/components/offset-pagination';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { portalBaseUrl } from '@taxtronik/config';
import { AppointmentRequestForm } from './request-form';
import { CancelRequestButton } from './cancel-request-button';
import { IcalSubscribe } from './ical-subscribe';
import { signIcalToken } from '@/server/ical/feed';
import { portalPage } from '@/components/portal-page';
import { fmtAppointmentSlot, fmtDateMedium, fmtDateTimeMedium } from '@/lib/fmt';
import { portalRequestView, type PortalRequestBadge } from './request-view';
import { CLIENT_VISIBLE_APPOINTMENT_KIND } from '@/lib/appointment-visibility';

const STATUS_LABELS: Record<PortalRequestBadge, string> = {
  PENDING: 'Wird geprüft',
  ACCEPTED: 'Bestätigt',
  // C1: Die Kanzlei hat den bestätigten Termin abgesagt.
  APPOINTMENT_CANCELLED: 'Termin abgesagt',
  APPOINTMENT_HIDDEN: 'Termin nicht mehr aktuell',
  REJECTED: 'Abgelehnt',
  CANCELLED: 'Abgesagt',
};

async function PortalAppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const now = new Date();
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('appointments');

  const { tenantId, contactId, clientId } = session.user;
  const features = await readPortalFeatures({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });

  const { page } = await searchParams;
  const data = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      const [appointments, requests, staffList, contact] = await Promise.all([
        tx.appointment.findMany({
          where: {
            clientId,
            kind: CLIENT_VISIBLE_APPOINTMENT_KIND,
            status: { not: 'CANCELLED' },
            endsAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
          },
          orderBy: { startsAt: 'asc' },
          // Nur Angezeigtes: Die Notizen sind kanzleiintern.
          select: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
            location: true,
            ownerStaffId: true,
          },
        }),
        loadOpenFirstPage(
          page,
          PORTAL_LIST_PAGE_SIZE,
          {
            open: { clientId, status: 'PENDING' },
            rest: { clientId, status: { not: 'PENDING' } },
          } satisfies Record<string, Prisma.AppointmentRequestWhereInput>,
          {
            count: (where) => tx.appointmentRequest.count({ where }),
            load: (where, range) =>
              tx.appointmentRequest.findMany({
                ...range,
                where,
                orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
                select: {
                  id: true,
                  subject: true,
                  preferredStaffId: true,
                  proposedSlots: true,
                  status: true,
                  acceptedSlot: true,
                  acceptedAppointmentId: true,
                  rejectionReason: true,
                  createdAt: true,
                  // C1: Stand des daraus entstandenen Termins (verschoben/abgesagt).
                  acceptedAppointment: { select: { status: true, startsAt: true } },
                },
              }),
          },
        ),
        portalStaffOptionsTx(tx),
        // Eigener Kontakt: icalTokenVersion geht in den Feed-Token-HMAC ein.
        tx.clientContact.findUnique({
          where: { id: contactId },
          select: { icalTokenVersion: true },
        }),
      ]);
      const staffNames = await portalStaffNamesTx(tx, [
        ...appointments.map((appointment) => appointment.ownerStaffId),
        ...requests.rows.map((request) => request.preferredStaffId),
      ]);
      // Erst mit der Anzeige gilt die Adresse des Abos (ACCESS-TENANT-RLS-001).
      const icalToken = signIcalToken(contactId, contact?.icalTokenVersion ?? 1);
      await tx.$executeRaw`SELECT app.portal_calendar_register(${icalToken})`;
      return { appointments, requests, staffList, icalToken, staffNames };
    },
    { isolationLevel: 'RepeatableRead' },
  );

  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-6">
        <h1 className="page-title">
          <CalendarDays className="h-6 w-6 text-brand-600" />
          Termine
        </h1>
        <p className="text-muted text-sm">
          Hier sehen Sie Ihre vereinbarten Termine und können neue anfragen.
        </p>
      </div>

      <IcalSubscribe url={`${portalBaseUrl}/api/portal/ical/${data.icalToken}`} />

      {features.appointmentRequests && (
        <div className="mb-6">
          <AppointmentRequestForm staffOptions={data.staffList} />
        </div>
      )}

      <div className="card overflow-hidden mb-6">
        <div className="px-6 py-4 border-b border-default">
          <h2 className="text-sm font-medium text-primary">Bestätigte Termine</h2>
        </div>
        {data.appointments.length === 0 ? (
          <p className="px-6 py-8 text-sm text-disabled text-center">Aktuell keine Termine.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {data.appointments.map((a) => {
              const past = a.endsAt.getTime() < now.getTime();
              return (
                <li key={a.id} className={'px-6 py-3 ' + (past ? 'opacity-60' : '')}>
                  <p className="text-sm font-medium text-primary">{a.title}</p>
                  <p className="text-xs text-muted mt-0.5">
                    {fmtDateTimeMedium(a.startsAt)} – {fmtDateTimeMedium(a.endsAt)}
                  </p>
                  <p className="text-xs text-muted">
                    Bearbeiter: {data.staffNames.get(a.ownerStaffId)}
                    {a.location && <span className="ml-2">· {a.location}</span>}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="px-6 py-4 border-b border-default">
          <h2 className="text-sm font-medium text-primary">Meine Anfragen</h2>
        </div>
        {data.requests.rows.length === 0 ? (
          <p className="px-6 py-8 text-sm text-disabled text-center">Noch keine Anfragen.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {data.requests.rows.map((r) => {
              const slots = wunschtermine(r.proposedSlots);
              const view = portalRequestView(r);
              return (
                <li key={r.id} className="px-6 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-primary flex items-center gap-2 flex-wrap">
                        {r.subject}
                        {view.badge === 'PENDING' && (
                          <span className="badge-yellow text-[10px] inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {STATUS_LABELS[view.badge]}
                          </span>
                        )}
                        {view.badge === 'ACCEPTED' && (
                          <span className="badge-green text-[10px] inline-flex items-center gap-1">
                            <Check className="h-3 w-3" />
                            {STATUS_LABELS[view.badge]}
                          </span>
                        )}
                        {view.badge === 'REJECTED' && (
                          <span className="badge-red text-[10px]">{STATUS_LABELS[view.badge]}</span>
                        )}
                        {(view.badge === 'CANCELLED' ||
                          view.badge === 'APPOINTMENT_CANCELLED' ||
                          view.badge === 'APPOINTMENT_HIDDEN') && (
                          <span className="badge-gray text-[10px]">
                            {STATUS_LABELS[view.badge]}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-disabled mt-0.5">
                        {fmtDateMedium(r.createdAt)}
                        {r.preferredStaffId &&
                          ` · Wunsch: ${data.staffNames.get(r.preferredStaffId)}`}
                      </p>
                      <ul className="mt-1 text-xs text-secondary dark:text-disabled space-y-0.5">
                        {slots.map((s, i) => (
                          <li key={i}>
                            {fmtAppointmentSlot(s.startsAt, fmtDateTimeMedium)} –{' '}
                            {fmtAppointmentSlot(s.endsAt, fmtDateTimeMedium)}
                          </li>
                        ))}
                      </ul>
                      {view.confirmedFor && (
                        <p className="text-xs text-emerald-700 mt-1">
                          Bestätigt für: {fmtDateTimeMedium(view.confirmedFor)}
                        </p>
                      )}
                      {r.status === 'REJECTED' && r.rejectionReason && (
                        <p className="text-xs text-red-700 mt-1">Grund: {r.rejectionReason}</p>
                      )}
                    </div>
                    {r.status === 'PENDING' && <CancelRequestButton id={r.id} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <ListPageNav list={data.requests} basePath="/portal/appointments" />
      </div>
    </div>
  );
}

export default portalPage(PortalAppointmentsPage);
