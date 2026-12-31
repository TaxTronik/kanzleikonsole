// =============================================================================
// /staff/admin/quantenlos — Quantenlos: beweisbar blinde Compliance-Stichprobe.
//
// Zieht k Subsumtionen eines Zeitraums als Review-Stichprobe — die Auswahl
// trifft die Risk-Engine aus echter (QPU-)Entropie über ein Commitment auf den
// ID-Rahmen: niemand (auch die Kanzlei nicht) kann die Auswahl vorab steuern.
// Nachweis liegt in der Audit-Hash-Chain; je Treffer entsteht eine Review-
// Wiedervorlage. Admin/Partner-only (Compliance-Hoheit, wie Audit-Log).
// =============================================================================

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';

import { isRiskLayerConfigured } from '@taxtronik/risk-layer';
import { readModules } from '@/server/settings/modules';
import { getIbmTokenStatus } from '@/server/settings/quantenlos';
import { buildLosRahmen, getPendingLos, getLosStart, listLosZiehungen } from '@/server/risk';
import { berlinYmd, berlinYmdAfterDays } from '@/lib/fmt';
import { ListPageNav } from '@/components/offset-pagination';
import type { ListParam } from '@/lib/list-page';
import { QuantenlosPanel } from './quantenlos-panel';

export default async function QuantenlosPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const session = await requireStaffPage({ admin: true });
  await requireStaffModulePage('risk');

  const { page } = await searchParams;
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };

  const modules = await readModules(ctx);
  const engineOk = isRiskLayerConfigured();
  const bereit = modules.risk && engineOk;

  // Default-Zeitraum: die letzten 90 Tage.
  const jetzt = new Date();
  const zeitraum = { von: berlinYmdAfterDays(jetzt, -90), bis: berlinYmd(jetzt) };

  const [rahmen, pending, ziehungen, ibmToken, openStart] = bereit
    ? await Promise.all([
        buildLosRahmen(ctx, zeitraum),
        getPendingLos(ctx),
        listLosZiehungen(ctx, page),
        getIbmTokenStatus(ctx),
        getLosStart(ctx),
      ])
    : [[], null, null, { hinterlegt: false, suffix: null, gesetztAm: null }, null];

  return (
    <div className="p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary mb-1">Quantenlos — blinde Stichprobe</h1>
        <p className="text-muted text-sm">
          Beweisbar blinde Review-Stichprobe — wahlweise über die Subsumtionen eines Zeitraums
          (Risk-Review) oder über die Audit-Ereignisse (Betriebs-Nachschau). Die Engine committet
          auf den ID-Rahmen, BEVOR sie zieht — die Auswahl ist nachweislich nicht steuerbar. Der
          Nachweis wird in der Audit-Hash-Chain verankert.
        </p>
      </div>

      {!bereit ? (
        <div className="alert-warning flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 mt-0.5" />
          <div className="text-sm">
            {!modules.risk ? (
              <p>
                Das Subsumtions-Modul ist deaktiviert — Quantenlos setzt es voraus.{' '}
                <Link href="/staff/admin/settings" className="underline">
                  Zu den Einstellungen
                </Link>
              </p>
            ) : (
              <p>
                Die Risk-Engine ist nicht konfiguriert (RISK_LAYER_URL/RISK_LAYER_TOKEN) —
                Quantenlos ist derzeit nicht verfügbar.
              </p>
            )}
          </div>
        </div>
      ) : (
        <QuantenlosPanel
          // Je Seite neu: Das Panel übernimmt die Ziehungen nur beim ersten Rendern.
          key={`${openStart?.attemptId ?? pending?.jobId ?? 'ready'}:${ziehungen?.page}`}
          initialStart={openStart}
          initialZeitraum={zeitraum}
          initialN={rahmen.length}
          initialPending={pending}
          initialZiehungen={ziehungen?.rows ?? []}
          ziehungenNav={
            ziehungen && <ListPageNav list={ziehungen} basePath="/staff/admin/quantenlos" />
          }
          initialIbmToken={ibmToken}
        />
      )}
    </div>
  );
}
