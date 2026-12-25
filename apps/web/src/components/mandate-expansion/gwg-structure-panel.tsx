import Link from 'next/link';
import { withTenantContext } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { readModules } from '@/server/settings/modules';
import { loadStructureTx, STRUKTUR_ANONYMISIERT } from '@/server/mandate-expansion/service';
import { ActionError, ForbiddenError } from '@/server/actions/action-error';
import {
  loadGwgStructureHistoryTx,
  loadGwgStructureRevisionTx,
} from '@/server/mandate-expansion/gwg-structure';
import type { FormAction } from '@/components/action-form';
import { GwgStructureForm } from '@/components/mandate-expansion/gwg-structure-form';
import {
  domainLabel,
  GWG_CHECK_STATUS_LABELS,
  STRUCTURE_EDGE_LABELS,
  STRUCTURE_NODE_LABELS,
} from '@/lib/domain-labels';
import { fmtDateShort, fmtDecimal, fmtRecordStamp } from '@/lib/fmt';

export async function GwgStructurePanel({
  session,
  clientId,
  bindAction,
}: {
  session: StaffSession;
  clientId: string;
  /** Server-Action `bindGwgStructureAction` der Mandatserweiterungsroute. */
  bindAction: FormAction;
}) {
  const ctx = {
    tenantId: session.user.tenantId,
    actorType: 'STAFF' as const,
    actorId: session.user.staffId,
  };
  if (!(await readModules(ctx)).mandateStructure) return null;
  const data = await withTenantContext(ctx, async (tx) => {
    const history = await loadGwgStructureHistoryTx(tx, session, clientId);
    const check = await tx.gwgCheck.findFirst({
      where: { tenantId: ctx.tenantId, clientId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { client: { select: { kind: true } } },
    });
    let current: Awaited<ReturnType<typeof loadStructureTx>> = null;
    let gesperrt = false;
    try {
      current = await loadStructureTx(tx, session, clientId);
    } catch (error) {
      if (!(error instanceof ActionError || error instanceof ForbiddenError)) throw error;
      // No partial structure data; the reason is shown below.
      gesperrt = true;
    }
    const bindingRevision = check ? await loadGwgStructureRevisionTx(tx, check.id) : 0;
    return { history, check, current, gesperrt, bindingRevision };
  });
  const open =
    data.check && !data.check.destroyedAt && ['DRAFT', 'IN_REVIEW'].includes(data.check.status);
  const latest = data.history.find((row) => row.binding.gwgCheckId === data.check?.id);
  // Ihre Struktur verknüpft einen Mandanten, auf den kein Zugriff besteht.
  const hiddenLatest =
    data.check && !data.check.destroyedAt && data.bindingRevision > (latest?.binding.revision ?? 0);
  const hinweis = data.gesperrt
    ? 'Die gespeicherte Struktur ist mit Ihren aktuellen Zugriffsrechten nicht verfügbar.'
    : !data.current
      ? 'Zuerst eine zugängliche Strukturversion speichern.'
      : !open
        ? 'Die neueste GwG-Prüfung ist nicht offen. Für neue Angaben einen neuen Prüfzyklus beginnen; frühere Prüfungen bleiben unverändert.'
        : data.current.anonymisiert
          ? STRUKTUR_ANONYMISIERT
          : null;
  return (
    <section className="card p-5 mb-6 space-y-4">
      <h2 className="font-semibold text-lg">Gebundene Beteiligungsstruktur in der GwG-Prüfung</h2>
      <p className="text-sm">
        Eine ausdrücklich gewählte unveränderliche Strukturversion dient als zusätzliche
        Arbeitsgrundlage. Sie ersetzt keine Ermittlung wirtschaftlich Berechtigter, Registerbelege
        oder fachliche Freigabe. Personen werden nicht automatisch in den GwG-Snapshot übernommen
        und mittelbare Quoten nicht berechnet.
      </p>
      <Link className="underline" href={`/staff/mandate-expansion/structure?clientId=${clientId}`}>
        Grafik und Tabellenstruktur bearbeiten
      </Link>
      <GwgStructureForm
        key={clientId}
        action={bindAction}
        clientId={clientId}
        hint={hinweis}
        target={
          data.check && data.current && !hinweis
            ? {
                checkId: data.check.id,
                checkCreatedOn: fmtDateShort(data.check.createdAt),
                shownClientKind: data.check.client.kind,
                versionId: data.current.id,
                versionRevision: data.current.revision,
                contentHash: data.current.contentHash,
                bindingRevision: data.bindingRevision,
              }
            : null
        }
      />
      <h3 className="font-semibold">Zugängliche Übernahmehistorie</h3>
      {hiddenLatest && (
        <p className="text-sm">
          Die letzte Übernahme zu dieser Prüfung ist mit Ihren Zugriffsrechten nicht einsehbar.
          {open && ' Eine neue Übernahme löst sie als aktuelle Arbeitsgrundlage ab.'}
        </p>
      )}
      {data.history.length === 0 && (
        <p className="text-sm">Keine zugängliche gebundene Strukturversion vorhanden.</p>
      )}
      {data.history.map(({ binding, version }, index) => {
        const nodes = new Map(version.input.nodes.map((n) => [n.key, n]));
        return (
          <details key={binding.id} open={index === 0} className="border rounded p-3">
            <summary>
              Prüfung {fmtDateShort(binding.check.createdAt)} (
              {domainLabel(GWG_CHECK_STATUS_LABELS, binding.check.status)}) · Übernahme{' '}
              {binding.revision} · Strukturversion {version.revision}
            </summary>
            <p className="my-2 whitespace-pre-wrap">{binding.note}</p>
            <p className="text-xs break-all">
              Gebunden {fmtRecordStamp(binding.createdAt)} · {binding.creator.fullName} · SHA-256{' '}
              {binding.structureHash}
            </p>
            <div className="overflow-x-auto my-3">
              <table className="w-full text-sm">
                <caption className="text-left font-medium">
                  Vollständige Knoten dieses gebundenen Stands
                </caption>
                <thead>
                  <tr>
                    <th className="text-left">Nr.</th>
                    <th className="text-left">Name</th>
                    <th className="text-left">Art</th>
                  </tr>
                </thead>
                <tbody>
                  {version.input.nodes.map((n, i) => (
                    <tr key={n.key}>
                      <td>#{String(i + 1).padStart(2, '0')}</td>
                      <td>{n.label}</td>
                      <td>{STRUCTURE_NODE_LABELS[n.kind]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="text-left font-medium">Direkte Verbindungen</caption>
                <thead>
                  <tr>
                    <th className="text-left">Von</th>
                    <th className="text-left">Zu</th>
                    <th className="text-left">Art / Quote</th>
                    <th className="text-left">Vermerk</th>
                  </tr>
                </thead>
                <tbody>
                  {version.input.edges.map((e, i) => (
                    <tr key={i}>
                      <td>{nodes.get(e.from)?.label}</td>
                      <td>{nodes.get(e.to)?.label}</td>
                      <td>
                        {STRUCTURE_EDGE_LABELS[e.kind]} ·{' '}
                        {e.percentage === null ? 'keine Quote' : `${fmtDecimal(e.percentage, 6)} %`}
                      </td>
                      <td>{e.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
    </section>
  );
}
