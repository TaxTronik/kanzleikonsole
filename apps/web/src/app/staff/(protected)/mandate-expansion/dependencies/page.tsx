import { requireStaffPage } from '@/server/auth/staff-page';
import { withTenantContext } from '@taxtronik/db';
import { DEPENDENCY_ITEM_LIMIT, loadDependenciesTx } from '@/server/mandate-expansion/service';
import { dependencyReady } from '@/server/mandate-expansion/model';
import { expansionPage, ExpansionNavigation } from '../common';
import { ActionForm } from '@/components/action-form';
import { FilterForm } from '@/components/filter-form';
import { FormRevision } from '@/components/form-revision';
import { searchTerm, type ListParam } from '@/lib/list-page';
import { assignWorkflowYearAction, changeDependencyAction } from '../actions';

export default async function DependenciesPage({
  searchParams,
}: {
  searchParams: Promise<{ vorleistung?: ListParam; nachfolger?: ListParam }>;
}) {
  await requireStaffPage();
  const { session, ctx } = await expansionPage('workflowDependencies');
  const params = await searchParams;
  const search = { from: searchTerm(params.vorleistung), to: searchTerm(params.nachfolger) };
  const data = await withTenantContext(ctx, (tx) => loadDependenciesTx(tx, session, search), {
    isolationLevel: 'RepeatableRead',
  });
  const names = new Map(data.clients.map((c) => [c.id, c.name]));
  const items = new Map(data.items.map((item) => [item.id, item]));
  const label = (id: string) => {
    const item = items.get(id);
    return item
      ? `${names.get(item.instance.clientId)} · ${item.instance.name} · ${item.instance.assessmentYear ?? 'Jahr unbestätigt'} · ${item.title}`
      : 'Nicht verfügbar';
  };
  const workflows = [
    ...new Map(data.items.map((item) => [item.instanceId, item.instance])).entries(),
  ];
  const targets = [
    ...new Set(
      [...data.dependencies, ...data.hiddenDependencies].map(
        (dependency) => dependency.successorItemId,
      ),
    ),
  ];
  return (
    <div className="p-6 space-y-6">
      <ExpansionNavigation />
      <h1 className="text-2xl font-semibold">Mandatsübergreifende Workflow-Abhängigkeiten</h1>
      <p>
        Verbindungen gelten nur zwischen ausdrücklich bestätigten Vorgängen desselben
        Veranlagungsjahres. Alle Vorleistungen müssen erledigt sein. Fristen und fachliche
        Erledigungen werden nicht automatisch verändert.
      </p>
      <details className="card border rounded-lg p-5">
        <summary className="font-semibold cursor-pointer">Veranlagungsjahre bestätigen</summary>
        <p className="my-3">
          Ein Jahr wird niemals aus dem Namen oder Startdatum abgeleitet. Vor einer späteren
          Änderung müssen bestehende Verbindungen bewusst entfernt werden.
          {data.truncated &&
            ' Aufgeführt sind die Vorgänge der neuesten Schritte. Ältere erscheinen nach einer Suche.'}
        </p>
        {workflows.map(([id, workflow]) => (
          <ActionForm
            action={assignWorkflowYearAction}
            afterSuccess="keep"
            errorDisplay="inline"
            successMessage="Gespeichert."
            refreshOnSuccess
            key={id}
            className="flex flex-wrap gap-3 items-end border-t py-3"
          >
            <input type="hidden" name="instanceId" value={id} />
            <FormRevision
              name="expectedYear"
              revision={String(workflow.assessmentYear ?? '')}
              result={null}
            />
            <label className="label grow">
              {names.get(workflow.clientId)} · {workflow.name}
              <input
                className="input"
                name="year"
                type="number"
                min="1900"
                max="2200"
                required
                defaultValue={workflow.assessmentYear ?? ''}
              />
            </label>
            <button className="btn-secondary">Jahr bestätigen</button>
          </ActionForm>
        ))}
      </details>
      <FilterForm werte={search} className="card border rounded-lg p-5 space-y-3">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="label">
            Vorleistung suchen
            <input
              className="input"
              name="vorleistung"
              defaultValue={search.from}
              maxLength={200}
            />
          </label>
          <label className="label">
            Abhängigen Schritt suchen
            <input className="input" name="nachfolger" defaultValue={search.to} maxLength={200} />
          </label>
        </div>
        <p className="text-sm text-muted">
          Gesucht wird nach Mandant, Vorgang, Schritt und Veranlagungsjahr.
          {data.truncated &&
            ` Zur Auswahl stehen die ${DEPENDENCY_ITEM_LIMIT.toLocaleString('de-DE')} neuesten Schritte, ältere über die Suche.`}
        </p>
        <button className="btn-secondary">Suchen</button>
      </FilterForm>
      <ActionForm
        action={changeDependencyAction}
        successMessage="Gespeichert."
        refreshOnSuccess
        className="card border rounded-lg p-5 space-y-4"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <label className="label">
            Vorleistung
            <select className="input" name="from" required>
              <option value="">Schritt wählen</option>
              {data.predecessorOptions.map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
            </select>
          </label>
          <label className="label">
            Abhängiger Schritt
            <select className="input" name="to" required>
              <option value="">Schritt wählen</option>
              {data.successorOptions.map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn-primary">Abhängigkeit hinzufügen</button>
      </ActionForm>
      <h2 className="font-semibold">Bereitschaft – aktueller Stand beim Laden</h2>
      {targets.length === 0 ? (
        <p>Kein Schritt, den Sie öffnen dürfen, hängt von einer Vorleistung ab.</p>
      ) : (
        targets.map((id) => {
          const dependencies = data.dependencies.filter((d) => d.successorItemId === id);
          const hidden = data.hiddenDependencies.filter((d) => d.successorItemId === id);
          const target = items.get(id)!;
          const sameYear =
            target.instance.assessmentYear !== null &&
            dependencies.every(
              (d) => d.predecessor.instance.assessmentYear === target.instance.assessmentYear,
            );
          const ready =
            hidden.length === 0 &&
            sameYear &&
            dependencyReady(
              dependencies.map((d) => ({
                doneAt: d.predecessor.doneAt,
                instanceStatus: d.predecessor.instance.status,
              })),
            );
          return (
            <section className="card border rounded-lg p-5 space-y-3" key={id}>
              <h3 className="font-semibold">{label(id)}</h3>
              <p className={ready ? 'text-green-700' : 'text-amber-800'}>
                {hidden.length > 0
                  ? 'Bereitschaft nicht feststellbar: nicht alle Voraussetzungen sind verfügbar.'
                  : !sameYear
                    ? 'Bereitschaft nicht feststellbar: Veranlagungsjahre prüfen.'
                    : ready
                      ? 'Bereit zur Fertigstellung'
                      : 'Wartet auf Vorleistungen'}
              </p>
              <a
                className="text-blue-700 underline"
                href={`/staff/clients/${target.instance.clientId}/workflows`}
              >
                Workflow öffnen
              </a>
              {hidden.map((d) => (
                <p className="border-t pt-3" key={d.id}>
                  {d.label} · nicht einsehbar
                </p>
              ))}
              {dependencies.map((d) => (
                <div className="border-t pt-3" key={d.id}>
                  <p>
                    {label(d.predecessorItemId)} · {d.predecessor.doneAt ? 'erledigt' : 'offen'}
                  </p>
                  <RemoveDependency from={d.predecessorItemId} to={id} />
                </div>
              ))}
            </section>
          );
        })
      )}
      {data.anonymizedDependencies.length > 0 && (
        <section className="card border rounded-lg p-5 space-y-3">
          <h2 className="font-semibold">Verbindungen zu anonymisierten Mandanten</h2>
          <p>Solange eine besteht, lässt sich das Jahr des genannten Vorgangs nicht ändern.</p>
          {data.anonymizedDependencies.map((d) => (
            <div className="border-t pt-3" key={d.id}>
              <p>
                {d.waits
                  ? `${label(d.successorItemId)} hängt von einem Schritt eines anonymisierten Mandanten ab.`
                  : `Von ${label(d.predecessorItemId)} hängt ein Schritt eines anonymisierten Mandanten ab.`}
              </p>
              <RemoveDependency from={d.predecessorItemId} to={d.successorItemId} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function RemoveDependency({ from, to }: { from: string; to: string }) {
  return (
    <ActionForm
      action={changeDependencyAction}
      errorDisplay="inline"
      successMessage="Gespeichert."
      refreshOnSuccess
      className="space-y-4"
    >
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="to" value={to} />
      <input type="hidden" name="remove" value="true" />
      <button className="text-sm underline">Verbindung entfernen</button>
    </ActionForm>
  );
}
