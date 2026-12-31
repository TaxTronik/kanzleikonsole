// =============================================================================
// CSV-Export des Fristenkontrollbuchs. Er ist ein auditierter Snapshot der
// Kontrollsicht, aber kein Ersatz für den Nachweis der fristwahrenden Handlung.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { getClientIp, checkStaffExportLimit } from '@/server/rate-limit';
import { staffAuth } from '@/server/auth/staff';
import { withTenantContext } from '@taxtronik/db';
import { isSnapshotConflict } from '@/server/actions/database-error';
import { SNAPSHOT_CONFLICT_MESSAGE } from '@/server/actions/to-action-error';
import { evidenceService } from '@/server/container';
import { toCsv, csvResponse, type CsvColumn } from '@/server/export/csv';
import { loadKontrollbuch } from '@/server/fristen/kontrollbuch';
import { QUELLE_LABELS, type FristEintrag, faelligkeitstag } from '@/server/fristen/eintrag';
import { readModules } from '@/server/settings/modules';
import { berlinYmd } from '@/lib/fmt';

const RANGES = [7, 30, 90];

export async function GET(req: NextRequest) {
  const session = await staffAuth();
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const modules = await readModules(ctx);

  const rl = await checkStaffExportLimit('fristen', staffId);
  if (!rl.ok) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: rl.retryAfter }, { status: 429 });
  }

  const sp = req.nextUrl.searchParams;
  const tage = RANGES.includes(Number(sp.get('tage'))) ? Number(sp.get('tage')) : 30;
  const nurMeine = sp.get('wer') === 'meine';

  const exportieren = () =>
    withTenantContext(
      ctx,
      async (tx) => {
        const eintraege = await loadKontrollbuch(tx, session, {
          tage,
          nurStaffId: nurMeine ? staffId : null,
          sources: { taxNotices: modules.taxNotices, reminders: modules.reminders },
        });
        // Der Export-Snapshot wird in der Chain dokumentiert; die Nachweise der
        // Quellhandlungen bleiben in den jeweiligen Fachvorgängen.
        await evidenceService.record(tx, {
          tenantId,
          actorType: 'STAFF',
          actorId: staffId,
          action: 'fristen.export.csv',
          resourceType: 'tenant',
          resourceId: tenantId,
          after: { tage, nurMeine, eintraege: eintraege.length },
          ip: getClientIp(req.headers),
        });
        return eintraege;
      },
      // Raw-Vorabqueries und Prisma-Hauptqueries bilden genau einen stabilen
      // Kontrollauszug; ein Commit dazwischen wird erst im Folgelauf sichtbar.
      { isolationLevel: 'RepeatableRead' },
    );
  let rows: FristEintrag[];
  try {
    rows = await exportieren();
  } catch (error) {
    if (!isSnapshotConflict(error)) throw error;
    return NextResponse.json({ error: SNAPSHOT_CONFLICT_MESSAGE }, { status: 409 });
  }

  const columns: CsvColumn<FristEintrag>[] = [
    {
      key: 'faelligAm',
      label: 'Faellig am',
      accessor: (e) => faelligkeitstag(e)?.toISOString().slice(0, 10) ?? 'ohne Datum',
    },
    {
      key: 'art',
      label: 'Art',
      accessor: (e) => e.artLabel ?? QUELLE_LABELS[e.quelle],
    },
    { key: 'frist', label: 'Frist', accessor: (e) => e.titel },
    { key: 'mandant', label: 'Mandant', accessor: (e) => e.clientName },
    { key: 'verantwortlich', label: 'Verantwortlich', accessor: (e) => e.verantwortlich ?? '' },
    { key: 'status', label: 'Kontrollzustand', accessor: (e) => e.kontrollzustand },
    { key: 'hinweis', label: 'Kontrollhinweis', accessor: (e) => e.kontrollhinweis ?? '' },
    {
      key: 'erledigtAm',
      label: 'Erledigt am',
      accessor: (e) => (e.erledigtAm ? berlinYmd(e.erledigtAm) : ''),
    },
    { key: 'erledigtVon', label: 'Erledigt von', accessor: (e) => e.erledigtVon ?? '' },
  ];

  return csvResponse(`fristenkontrollbuch-${tage}tage`, toCsv(rows, columns));
}
