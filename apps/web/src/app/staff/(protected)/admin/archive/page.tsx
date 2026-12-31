// =============================================================================
// /staff/admin/archive — Audit-Archiv-Übersicht
// =============================================================================

import Link from 'next/link';
import { ArrowLeft, Archive, ShieldCheck } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { env } from '@taxtronik/config';
import { withTenantContext } from '@taxtronik/db';
import { fmtBytes, fmtDateTimeShort } from '@/lib/fmt';

/** Zeilen der Tabelle; die Kennzahlen gelten unabhängig davon für alle Segmente. */
const TABLE_LIMIT = 50;

export default async function AuditArchivePage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const [archives, totals] = await Promise.all([
        tx.auditArchive.findMany({
          orderBy: { fromAuditId: 'desc' },
          take: TABLE_LIMIT,
        }),
        tx.auditArchive.aggregate({
          _count: true,
          _sum: { entryCount: true, fileSizeBytes: true },
          _max: { toAuditId: true },
        }),
      ]);
      // Gezählt statt aus der ID-Differenz: Alle Kanzleien teilen sich die Sequenz.
      const pendingCount = await tx.auditLog.count({
        where: { id: { gt: totals._max.toAuditId ?? BigInt(0) } },
      });
      return {
        archives,
        segmentCount: totals._count,
        totalArchived: totals._sum.entryCount ?? 0,
        totalBytes: Number(totals._sum.fileSizeBytes ?? 0),
        pendingCount,
      };
    },
  );

  // Dieselbe Einstellung wie im Worker-Job audit-rotate.
  const days = env.AUDIT_ARCHIVE_MIN_AGE_DAYS;
  const minAge = days === 1 ? '1 Tag' : `${days} Tage`;

  return (
    <div className="p-8 max-w-5xl">
      <div className="flex items-start gap-4 mb-6">
        <Link
          href="/staff/admin"
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <h1 className="page-title">
            <Archive className="h-6 w-6 text-brand-600" />
            Audit-Archiv
          </h1>
          <p className="text-muted text-sm">
            Segmentweise ausgelagerte Audit-Log-Einträge — hash-versiegelt und mit Object-Lock
            COMPLIANCE für 10 Jahre in SeaweedFS gespeichert. Die Rotation läuft vom Worker
            automatisch (wöchentlich, sobald Einträge älter als {minAge} sind).
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="card p-4">
          <p className="text-xs text-muted uppercase">Archiv-Segmente</p>
          <p className="text-3xl font-bold text-primary mt-1">
            {data.segmentCount.toLocaleString('de-DE')}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-muted uppercase">Archivierte Einträge</p>
          <p className="text-3xl font-bold text-primary mt-1">
            {data.totalArchived.toLocaleString('de-DE')}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-muted uppercase">Im DB-Log offen</p>
          <p className="text-3xl font-bold text-primary mt-1">
            {data.pendingCount.toLocaleString('de-DE')}
          </p>
          <p className="text-xs text-disabled mt-1">noch nicht archiviert</p>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="px-6 py-3 border-b border-default text-xs text-muted flex items-center justify-between">
          <span>
            {data.segmentCount.toLocaleString('de-DE')} Segmente · {fmtBytes(data.totalBytes)}{' '}
            gesamt
            {data.segmentCount > data.archives.length &&
              ` · Tabelle: die letzten ${data.archives.length}`}
          </span>
          <span>
            Prüfen auf dem Server: <code>./taxtronik werkzeug verify-chain</code>
          </span>
        </div>
        {data.archives.length === 0 ? (
          <p className="px-6 py-16 text-sm text-disabled text-center">
            Noch keine Archive — Rotation läuft erst, wenn Einträge älter als {minAge} existieren.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-default">
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Segment
                </th>
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Einträge
                </th>
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Zeitraum
                </th>
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Größe
                </th>
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Modus
                </th>
                <th className="text-left px-6 py-3 text-xs font-medium text-muted uppercase">
                  Datei-SHA-256
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {data.archives.map((a) => (
                <tr key={String(a.id)} className="hover:bg-gray-50">
                  <td className="px-6 py-3 font-mono text-xs text-secondary">
                    #{String(a.fromAuditId)}–{String(a.toAuditId)}
                  </td>
                  <td className="px-6 py-3 text-secondary">
                    {a.entryCount.toLocaleString('de-DE')}
                  </td>
                  <td className="px-6 py-3 text-xs text-secondary">
                    {fmtDateTimeShort(a.fromOccurredAt)}
                    <br />
                    <span className="text-disabled">bis</span> {fmtDateTimeShort(a.toOccurredAt)}
                  </td>
                  <td className="px-6 py-3 text-secondary text-xs">
                    {fmtBytes(Number(a.fileSizeBytes))}
                  </td>
                  <td className="px-6 py-3">
                    {a.mode === 'SOFT' ? (
                      <span className="badge-gray">SOFT (DB-Backup)</span>
                    ) : (
                      <span className="badge-yellow">HARD (DB bereinigt)</span>
                    )}
                  </td>
                  <td className="px-6 py-3 font-mono text-[10px] text-disabled">
                    {Buffer.from(a.fileSha256).toString('hex').slice(0, 16)}…
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="text-xs text-disabled mt-4 flex items-center gap-2">
        <ShieldCheck className="h-3 w-3" />
        Jedes Segment ist als NDJSON-Datei in SeaweedFS archiviert (Object-Lock COMPLIANCE 10
        Jahre); bei konfigurierter TSA zusätzlich mit RFC-3161-Zeitstempel versehen.{' '}
        <code>./taxtronik werkzeug verify-chain</code> prüft bei jedem Lauf die Datei-Integrität
        gegen die Hash-Anker.
      </p>
    </div>
  );
}
