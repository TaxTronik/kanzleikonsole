import { randomUUID } from 'node:crypto';
import { withTenantContext } from '@taxtronik/db';
import { requireStaffPage } from '@/server/auth/staff-page';
import { isUuid } from '@/lib/uuid';
import {
  loadStructureTx,
  STRUKTUR_ANONYMISIERT,
  visibleMandateTx,
} from '@/server/mandate-expansion/service';
import { expansionPage, ExpansionNavigation, ClientSelect } from '../common';
import { ActionForm } from '@/components/action-form';
import { SavedMessageScope } from '@/components/saved-message';
import { archiveStructureAction } from '../actions';
import StructureEditor from './editor';
import { GwgStructurePanel } from '@/components/mandate-expansion/gwg-structure-panel';
import { bindGwgStructureAction } from './gwg-actions';
import { ActionError, ForbiddenError } from '@/server/actions/action-error';
import { log } from '@/server/logger';

/** Unzugängliche Strukturen sind erwartbar; F-05: alles andere ins Log. */
function logUnexpectedStructureError(error: unknown): void {
  if (error instanceof ActionError || error instanceof ForbiddenError) return;
  log.warn(
    {
      component: 'mandate-structure',
      errName: error instanceof Error ? error.name : typeof error,
      err: error instanceof Error ? error.message : String(error),
    },
    'mandate-structure: Struktur nicht ladbar',
  );
}

export default async function StructurePage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string }>;
}) {
  await requireStaffPage();
  const { session, ctx } = await expansionPage('mandateStructure');
  const sp = await searchParams;
  const clientId = isUuid(sp.clientId ?? '') ? sp.clientId! : '';
  const client = clientId
    ? await withTenantContext(ctx, (tx) => visibleMandateTx(tx, session, clientId))
    : null;
  let saved: Awaited<ReturnType<typeof loadStructureTx>> = null;
  let unavailable = false;
  if (client)
    try {
      saved = await withTenantContext(ctx, (tx) => loadStructureTx(tx, session, clientId));
    } catch (error) {
      unavailable = true;
      logUnexpectedStructureError(error);
    }
  const artifacts = client
    ? await withTenantContext(ctx, (tx) =>
        tx.mandateArtifact.findMany({
          where: { clientId, kind: 'STRUCTURE' },
          include: { structureVersion: { select: { revision: true } } },
          orderBy: { createdAt: 'desc' },
        }),
      )
    : [];
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl space-y-6">
      <ExpansionNavigation />
      <h1 className="text-2xl font-semibold">Mandanten- und Beteiligungsstruktur</h1>
      <ClientSelect selected={client} />
      {unavailable ? (
        <p>
          Die vollständige Struktur ist mit Ihren aktuellen Zugriffsrechten nicht verfügbar.
          Verbindungen werden nicht teilweise offengelegt.
        </p>
      ) : (
        client && (
          <>
            {saved?.anonymisiert && (
              <section className="card p-5">
                <h2 className="font-semibold">Version {saved.revision}</h2>
                <p>
                  {STRUKTUR_ANONYMISIERT} Er steht unten als neutraler Knoten; Vermerke seiner
                  Verbindungen sind ausgeblendet. Freie Texte vor dem Speichern auf frühere Namen
                  prüfen. Bereits abgelegte PDF mit seinem Namen bleiben gesperrt.
                </p>
              </section>
            )}
            {saved && !saved.anonymisiert && (
              <section className="card p-5">
                <h2 className="font-semibold">Version {saved.revision}</h2>
                <p>
                  PDF mit Grafik, vollständiger Tabelle, Generator- und Quellenbindung ausdrücklich
                  ablegen. Derselbe Aufruf setzt eine unvollständige Ablage fort.
                </p>
                {/* „Gespeichert.“ gilt der Fassung, deren PDF abgelegt wurde. */}
                <ActionForm
                  key={saved.id}
                  action={archiveStructureAction}
                  errorDisplay="inline"
                  successMessage="Gespeichert."
                  refreshOnSuccess
                  className="space-y-4"
                >
                  <input type="hidden" name="clientId" value={clientId} />
                  <input type="hidden" name="versionId" value={saved.id} />
                  <button className="btn-secondary">PDF dieser Version ablegen / fortsetzen</button>
                </ActionForm>
              </section>
            )}
            <SavedMessageScope key={clientId}>
              <StructureEditor
                key={saved?.revision ?? 0}
                initial={
                  saved?.input ?? {
                    clientId,
                    expectedRevision: 0,
                    note: '',
                    nodes: [
                      {
                        key: randomUUID(),
                        kind: 'CLIENT',
                        label: client.name,
                        linkedClientId: clientId,
                        x: 400,
                        y: 250,
                      },
                    ],
                    edges: [],
                  }
                }
              />
            </SavedMessageScope>
          </>
        )
      )}
      {artifacts.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Abgelegte Fassungen mit aktuellem Zugriff</h2>
          {artifacts.map((a) => (
            <p key={a.id}>
              Version {a.structureVersion?.revision} · {a.generatorVersion} ·{' '}
              {a.status === 'READY' && a.documentVersionId ? (
                <a
                  className="underline"
                  href={`/api/staff/mandate-expansion/export?artifactId=${a.id}`}
                >
                  Gespeichertes PDF herunterladen
                </a>
              ) : a.status === 'READY' ? (
                'Datei nicht mehr verfügbar'
              ) : (
                'Ablage noch unvollständig'
              )}{' '}
              ·{' '}
              <span className="text-xs break-all">
                SHA-256 {a.outputHash ?? 'noch nicht abgelegt'}
              </span>
            </p>
          ))}
        </section>
      )}
      {client && !unavailable && (
        <GwgStructurePanel
          session={session}
          clientId={clientId}
          bindAction={bindGwgStructureAction}
        />
      )}
    </div>
  );
}
