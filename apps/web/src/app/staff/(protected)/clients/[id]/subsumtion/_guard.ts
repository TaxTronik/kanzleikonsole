// Gemeinsamer Page-Guard für den Subsumtions-Workspace.
// Zugang über die zentrale `canAccessClient`-Policy (OPEN-Default: jeder aktive
// Mitarbeiter; vertrauliche Mandanten nur Admin/Partner + Zugeordnete) via
// `requireClientPageAccess` — derselbe request-gecachte Seiten-Guard wie im
// Layout und allen anderen Mandanten-Seiten; zudem muss das Modul `risk` aktiv
// sein. Lädt nebenbei die Staff-Optionen (für die Panels) und ob die Engine
// konfiguriert ist. Redirect bei fehlender Berechtigung.
//
// EINE Tenant-Transaktion für alle Guard-Reads (Zugriff, Staff-Optionen,
// Rechtestufe) — vorher öffnete jeder Schritt seine eigene. Die Zugriffsprüfung
// darin bleibt als Backstop in derselben Transaktion wie die Folge-Reads. Die
// Listen-Seite braucht keine Zuweisungs-Dropdowns und überspringt die
// Staff-Queries komplett.

import { redirect } from 'next/navigation';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { canAccessClientTx, filterStaffAccessClientTx } from '@/server/auth/rbac';
import { loadSubsumtionRights, type SubsumtionRights } from '@/server/risk/rights';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { isRiskLayerAvailable } from '@/server/risk/availability';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';

export interface SubsumtionPageContext {
  ctx: TenantContext;
  staffId: string;
  fullName: string;
  staffOptions: Array<{ id: string; fullName: string }>;
  engineConfigured: boolean;
  floatingToolbarDefault: boolean;
  /**
   * Volle Bearbeitungsrechte: Admin/Partner oder zugeordnete:r Berufstraeger/
   * Hauptbearbeiter:in. Wer nur eine Markierung zugewiesen bekam, sieht den
   * Space lesend und darf ausschliesslich dort recherchieren. Die Durchsetzung
   * sitzt in den Server Actions — dieses Flag blendet nur aus, was ohnehin
   * abgelehnt wuerde.
   */
  canWrite: boolean;
  /**
   * Dieselbe Rechtelage wie in den Server Actions — inklusive der Markierungen,
   * die dieser Person zugewiesen sind. Wird gebraucht, um bei einer als
   * vertraulich gekennzeichneten Analyse genau diese Stellen freizugeben.
   */
  rights: SubsumtionRights;
}

export async function guardSubsumtionPage(
  clientId: string,
  analysisId?: string,
  options?: {
    /** false: keine Zuweisungs-Dropdowns auf der Seite → Staff-Queries sparen. */
    staffOptions?: boolean;
  },
): Promise<SubsumtionPageContext> {
  const session = await requireClientPageAccess(clientId);
  const { tenantId, staffId, fullName } = session.user;
  const ctx: TenantContext = { tenantId, actorId: staffId, actorType: 'STAFF' };

  // Registry-Bereich `risk` (wie Navigation und Layout-Gate): deaktiviert → 404.
  const modules = await requireStaffModulePage('risk');
  // Vor der Rechteprüfung: Sie fragt die Markierungen der Analyse ab.
  if (analysisId !== undefined) notFoundUnlessUuid(analysisId);
  if (!(await isRiskLayerAvailable())) redirect(`/staff/clients/${clientId}`);

  const wantStaffOptions = options?.staffOptions !== false;

  const geladen = await withTenantContext(ctx, async (tx) => {
    if (!(await canAccessClientTx(tx, session, clientId))) return null;

    // Nur Personen anbieten, die den Mandanten auch sehen dürfen. Vorher standen
    // alle aktiven Mitarbeiter in der Liste — bei einem vertraulichen Mandanten
    // liess sich damit an Unbefugte zuweisen. Die Server-Actions prüfen das
    // ebenfalls; diese Filterung ist der Komfort davor, nicht der Schutz.
    let staffOptions: Array<{ id: string; fullName: string }> = [];
    if (wantStaffOptions) {
      // Nie Prüferkonten (NUR_PERSONAL, F6).
      const staffCandidates = await tx.staffUser.findMany({
        where: { active: true, ...NUR_PERSONAL },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true },
      });
      const zulaessig = await filterStaffAccessClientTx(
        tx,
        tenantId,
        staffCandidates.map((s) => s.id),
        clientId,
      );
      staffOptions = staffCandidates.filter((s) => zulaessig.has(s.id));
    }

    const rights = await loadSubsumtionRights(tx, session, { clientId, analysisId });
    return { staffOptions, rights };
  });

  if (!geladen) redirect(`/staff/clients/${clientId}`);

  return {
    ctx,
    staffId,
    fullName,
    staffOptions: geladen.staffOptions,
    engineConfigured: true,
    floatingToolbarDefault: modules.subsumtionFloatingToolbarDefault,
    canWrite: geladen.rights.canWrite,
    rights: geladen.rights,
  };
}
