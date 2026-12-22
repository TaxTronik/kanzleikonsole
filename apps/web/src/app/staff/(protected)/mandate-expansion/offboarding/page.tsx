import { requireStaffPage } from '@/server/auth/staff-page';
import { withTenantContext } from '@taxtronik/db';
import { isUuid } from '@/lib/uuid';
import { berlinYmd } from '@/lib/fmt';
import { clampListPage, listPageCount, parseListPage } from '@/lib/list-page';
import { visibleMandateTx } from '@/server/mandate-expansion/service';
import {
  offboardingSourceTx,
  sensitiveHandoverDocument,
} from '@/server/mandate-expansion/offboarding';
import { handoverPreparationHash } from '@/server/mandate-expansion/artifacts';
import {
  HANDOVER_MAX_DOCUMENTS,
  HANDOVER_MAX_TOTAL_MIB,
  handoverNoticeText,
} from '@/server/mandate-expansion/handover-scope';
import { expansionPage, ExpansionNavigation, ClientSelect } from '../common';
import { ActionForm } from '@/components/action-form';
import {
  prepareOffboardingAction,
  finishOffboardingAction,
  archiveOffboardingAction,
} from '../actions';
import { DocumentSelection } from './document-selection';

/** Dokumentfassungen je Seite. */
const SEITE = 50;

/** Angefragte Seite des Bestands und die gespeicherte Auswahl aus dem ganzen Bestand. */
function dokumentseite(
  bestand: Awaited<ReturnType<typeof offboardingSourceTx>>['snapshot']['documents'],
  gespeichert: ReadonlyArray<{ documentVersionId: string | null; sensitiveApproved: boolean }>,
  angefragt: string | undefined,
) {
  const seiten = listPageCount(bestand.length, SEITE);
  const seite = clampListPage(parseListPage(angefragt), bestand.length, SEITE);
  const freigabe = new Map(gespeichert.map((d) => [d.documentVersionId, d.sensitiveApproved]));
  return {
    seite,
    seiten,
    dokumente: bestand
      .slice((seite - 1) * SEITE, seite * SEITE)
      .map(({ id: _id, sha256: _sha256, ...d }) => ({
        ...d,
        sensibel: sensitiveHandoverDocument(d),
      })),
    freigegeben: bestand.flatMap(({ versionId, title, sizeBytes }) => {
      const sensibelFreigegeben = freigabe.get(versionId);
      return sensibelFreigegeben === undefined
        ? []
        : [{ versionId, title, sizeBytes, sensibelFreigegeben }];
    }),
  };
}

export default async function OffboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; seite?: string }>;
}) {
  await requireStaffPage({ admin: true });
  const { session, ctx } = await expansionPage('mandateOffboarding', true);
  const sp = await searchParams;
  const clientId = isUuid(sp.clientId ?? '') ? sp.clientId! : '';
  const client = clientId
    ? await withTenantContext(ctx, (tx) => visibleMandateTx(tx, session, clientId))
    : null;
  const data = client
    ? await withTenantContext(ctx, async (tx) => ({
        source: await offboardingSourceTx(tx, session, clientId),
        runs: await tx.mandateOffboarding.findMany({
          where: { tenantId: session.user.tenantId, clientId },
          // Enthält den ganzen Bestand und wird hier nicht gebraucht.
          omit: { sourceSnapshot: true },
          include: { documents: true, artifacts: { orderBy: { createdAt: 'desc' } } },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
      }))
    : null;
  const draft = data?.runs.find((r) => !r.completedAt);
  const today = berlinYmd(new Date());
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl space-y-6">
      <ExpansionNavigation />
      <h1 className="text-2xl font-semibold">Mandatsübergabe und Beendigung</h1>
      <p>
        Vorbereiten, abgelegte Ausgaben prüfen, dann gesondert beenden. Der Abschluss sperrt den
        Portalzugriff; offene Fristen bleiben bestehen. Kein automatischer Versand, keine Löschung
        und keine allgemeine Löschfreigabe.
      </p>
      <ClientSelect selected={client} />
      {data && (
        <>
          <section className="card p-5 space-y-3">
            <h2 className="font-semibold">Offene Vorgänge</h2>
            <ul className="list-disc pl-5 max-h-96 overflow-y-auto">
              {data.source.snapshot.deadlines.map((d) => (
                <li key={d.id}>
                  Steuertermin {d.kind} {d.period}: {d.dueDate.slice(0, 10)} ({d.status})
                </li>
              ))}
              {data.source.snapshot.notices.map((n) => (
                <li key={n.id}>Bescheid {handoverNoticeText(n)}</li>
              ))}
              {data.source.snapshot.requests.map((r) => (
                <li key={r.id}>
                  Anforderung: {r.title} ({r.status})
                </li>
              ))}
            </ul>
            <p>
              {data.source.snapshot.gwgChecks.length} nicht vernichtete GwG-Prüfungen;{' '}
              {data.source.snapshot.contactIds.length} aktive Portal-Kontakte.
            </p>
            <p className="text-sm">
              Vorhandene Dokumentfristen bleiben erhalten. GwG-/DSGVO-Prüfungen verwenden das
              bestätigte Mandatsende. Individuelle Aufbewahrungsgründe bleiben zur fachlichen
              Prüfung offen.
            </p>
          </section>
          {!data.source.client.mandateEndedAt ? (
            <ActionForm
              // Bleibt beim Blättern gleich: Angaben und Auswahl stehen im Browser.
              key={draft?.sourceHash ?? clientId}
              action={prepareOffboardingAction}
              successMessage="Gespeichert."
              refreshOnSuccess
              className="card p-5 space-y-4"
            >
              <input type="hidden" name="clientId" value={clientId} />
              <h2 className="font-semibold">
                1. Empfänger und einzelne Dokumentfassungen freigeben
              </h2>
              <label className="label">
                Bestätigter Empfänger: Name und eindeutige Zustell-/Kontaktangabe
                <input
                  className="input"
                  name="recipient"
                  minLength={10}
                  maxLength={800}
                  defaultValue={draft?.recipient}
                  required
                />
              </label>
              <label className="label">
                Tatsächliches Mandatsende
                <input
                  className="input max-w-xs"
                  type="date"
                  name="endDate"
                  max={today}
                  defaultValue={draft?.endDate.toISOString().slice(0, 10) ?? today}
                  required
                />
              </label>
              <p className="text-sm">
                Die Auswahl ist eine eigene Herausgabefreigabe für den benannten Empfänger. Eine
                Portalfreigabe ersetzt diese Entscheidung nicht. Interne und geschützte Unterlagen
                erfordern je Fassung eine zusätzliche Bestätigung; Personalunterlagen außerdem
                PAYROLL_MANAGE. Nur saubere, verfügbare Fassungen sind auswählbar. Je Paket
                höchstens {HANDOVER_MAX_DOCUMENTS} Dokumente, zusammen {HANDOVER_MAX_TOTAL_MIB} MiB
                und je Fassung 24 MiB. Die Auswahl bleibt beim Blättern erhalten und wird erst mit
                dem Speichern übernommen.
              </p>
              <DocumentSelection
                clientId={clientId}
                quellstand={data.source.hash}
                {...dokumentseite(data.source.snapshot.documents, draft?.documents ?? [], sp.seite)}
              />
              <label className="label">
                Übergabe offener Fristen / Nachfolgeberater / Verantwortlichkeit
                <textarea
                  className="input"
                  name="handoverNote"
                  minLength={10}
                  maxLength={6000}
                  required
                  defaultValue={draft?.handoverNote}
                />
              </label>
              <label className="label">
                Aufbewahrungsprüfung und offene individuelle Ausnahmen
                <textarea
                  className="input"
                  name="retentionNote"
                  minLength={10}
                  maxLength={6000}
                  required
                  defaultValue={draft?.retentionNote}
                />
              </label>
              <label className="flex gap-2">
                <input type="checkbox" name="confirmed" required />
                Empfänger, jede ausgewählte Fassung, offene Fristen und Aufbewahrungsgründe wurden
                geprüft; ungeklärte Ausnahmen sind im Vermerk festgehalten.
              </label>
              <button className="btn-primary">Freigaben und Prüfstand speichern</button>
            </ActionForm>
          ) : (
            <p className="card p-4">
              Mandat beendet seit {berlinYmd(data.source.client.mandateEndedAt)}. Eine
              Wiederaufnahme ist eine separate administrative Entscheidung.
            </p>
          )}
          <section className="space-y-4">
            <h2 className="font-semibold">2. Versionsgebundene Ausgaben archivieren und prüfen</h2>
            <p className="text-sm">
              Ein getrenntes PDF-Prüfprotokoll und ZIP-Teile je Schutzklasse werden über das
              Upload-Journal mit Generatorversion, Quellenhash und Ausgabefassung abgelegt.
              Personalteile bleiben zusätzlich geschützt; GwG-Kopien unterliegen dem bestehenden
              GwG-Vernichtungspfad. Downloads verändern keine Originale und beweisen keinen Versand.
            </p>
            {data.runs.length === 0 && <p>Noch kein freigegebener Prüfstand.</p>}
            {data.runs.map((run) => {
              const hash = handoverPreparationHash(run);
              const currentArtifacts = run.artifacts.filter((a) => a.sourceHash === hash);
              return (
                <article className="card p-5 space-y-3" key={run.id}>
                  <h3 className="font-semibold">
                    {berlinYmd(run.createdAt)} · {run.completedAt ? 'Abgeschlossen' : 'Vorbereitet'}{' '}
                    · {run.documents.length} freigegebene Fassungen
                  </h3>
                  <p>
                    Empfänger:{' '}
                    {run.recipient || 'Noch keine eigene Empfängerfreigabe – erneut vorbereiten.'}
                  </p>
                  <p className="text-xs break-all">Vorbereitungshash: {hash}</p>
                  <ActionForm
                    action={archiveOffboardingAction}
                    errorDisplay="inline"
                    successMessage="Gespeichert."
                    refreshOnSuccess
                    className="space-y-4"
                  >
                    <input type="hidden" name="id" value={run.id} />
                    <input type="hidden" name="expectedHash" value={hash} />
                    <button className="btn-secondary">
                      {currentArtifacts.length
                        ? 'Archivierung prüfen / unvollständige Ablage fortsetzen'
                        : 'PDF-Protokoll und ZIP-Teile archivieren'}
                    </button>
                  </ActionForm>
                  <ul className="space-y-2">
                    {run.artifacts.map((artifact) => (
                      <li key={artifact.id} className="text-sm">
                        {artifact.groupKey} · {artifact.generatorVersion} ·{' '}
                        {artifact.sourceHash === hash
                          ? 'aktueller Freigabestand'
                          : 'früherer Freigabestand'}{' '}
                        ·{' '}
                        {artifact.status === 'READY' && artifact.documentVersionId ? (
                          <a
                            className="underline"
                            href={`/api/staff/mandate-expansion/export?artifactId=${artifact.id}`}
                          >
                            Abgelegte {artifact.groupKey === 'PROTOCOL' ? 'PDF' : 'ZIP'}-Fassung
                            herunterladen
                          </a>
                        ) : artifact.status === 'READY' ? (
                          'Frühere Datei nicht mehr verfügbar; keine Neuerzeugung'
                        ) : (
                          `${artifact.status} – Ablage noch unvollständig`
                        )}
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </section>
          {draft && !data.source.client.mandateEndedAt && (
            <section className="card p-5 space-y-4">
              <h2 className="font-semibold">3. Gesondert abschließen</h2>
              {/* key: Die Bestätigung gilt nur für den gespeicherten Prüfstand. */}
              <ActionForm
                key={handoverPreparationHash(draft)}
                action={finishOffboardingAction}
                successMessage="Gespeichert."
                refreshOnSuccess
                className="space-y-4"
              >
                <input type="hidden" name="id" value={draft.id} />
                <input type="hidden" name="expectedHash" value={handoverPreparationHash(draft)} />
                <label className="flex gap-2">
                  <input type="checkbox" name="confirmed" required />
                  Ich habe den gespeicherten Prüfstand und die abgelegten Übergabefassungen
                  abschließend geprüft und bestätige das Mandatsende sowie die sofortige Sperrung
                  aller Portalzugänge.
                </label>
                <button className="btn-primary">Mandat jetzt beenden und Portal sperren</button>
              </ActionForm>
            </section>
          )}
        </>
      )}
    </div>
  );
}
