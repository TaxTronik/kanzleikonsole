// =============================================================================
// /staff/clients/:id/tax-schedule — Mandanten-Steuertermin-Konfig
//
// Ein Toggle pro Schedule-Art: aktiv ja/nein, Dauerfrist, Reminder-Tage.
// Beim Speichern wird per Server-Action die Materialisierung neu angestoßen.
// =============================================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { taxScheduleState } from '@/server/actions/record-states';
import { TaxScheduleForm, type ScheduleConfigDto } from './tax-schedule-form';

export default async function ClientTaxSchedulePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: clientId } = await params;
  const session = await requireClientPageAccess(clientId);
  await requireStaffModulePage('taxNotices');
  const { tenantId, staffId } = session.user;

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const [client, configs] = await Promise.all([
        tx.client.findUnique({
          where: { id: clientId },
          select: { id: true, name: true, allowActive: true, mandateEndedAt: true },
        }),
        tx.taxScheduleConfig.findMany({ where: { clientId } }),
      ]);
      return { client, configs };
    },
  );

  if (!data.client) notFound();
  const { client, configs } = data;
  const configDtos: ScheduleConfigDto[] = configs.map((c) => ({
    kind: c.kind,
    active: c.active,
    hasDauerfrist: c.hasDauerfrist,
    advised: c.advised,
    autoRequest: c.autoRequest,
    reminderDaysBefore: c.reminderDaysBefore,
    staffLeadDays: c.staffLeadDays,
  }));

  return (
    <div className="p-8 max-w-6xl">
      <Link href={`/staff/clients/${clientId}`} className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück
      </Link>

      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary mb-1">Steuertermin-Konfiguration</h1>
        <p className="text-muted text-sm">{client.name}</p>
        <p className="text-xs text-muted mt-2">
          Beim Deaktivieren einer Termin-Art werden ihre offenen Termine aus dem Kalender entfernt.
          Erledigte und überfällige Termine sowie solche mit gestoppter Auto-Anforderung bleiben
          stehen.
        </p>
      </div>

      {(client.mandateEndedAt !== null || !client.allowActive) && (
        <div className="card p-4 mb-6 border-yellow-200 bg-yellow-50 dark:border-yellow-900/60 dark:bg-yellow-950/30">
          <p className="text-xs text-yellow-800 dark:text-yellow-200">
            {client.mandateEndedAt !== null
              ? 'Das Mandat ist beendet. Es entstehen keine neuen Termine.'
              : 'Mandant ist nicht GwG-freigeschaltet — Termine werden nicht materialisiert.'}
          </p>
        </div>
      )}

      <TaxScheduleForm
        clientId={clientId}
        configs={configDtos}
        revision={formRevision(taxScheduleState(configs))}
      />
    </div>
  );
}
