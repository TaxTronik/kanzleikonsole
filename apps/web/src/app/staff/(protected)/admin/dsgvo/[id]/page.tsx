import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Download, UserX } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { ActionForm } from '@/components/action-form';
import { updateStatusAction } from '../actions';
import { ExportContactButton, type ExportJobView } from './export-button';
import { isDsgvoExportStale } from '@/server/dsgvo/export-status';
import { AnonymizeContactButton } from './anonymize-contact-button';
import { FormVersion } from './form-version';
import { DSGVO_REQUEST_STATUS_LABELS, DSGVO_REQUEST_TYPE_LABELS } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';
import { notFoundUnlessUuid } from '@/lib/page-uuid';

// Zod-Feldname → Element-ID für die verlinkte Fehlerzusammenfassung.
const STATUS_FIELD_IDS: Record<string, string> = Object.fromEntries(
  [
    'status',
    'notes',
    'resultDocumentId',
    'responseSentAt',
    'responseMethod',
    'rejectionReason',
  ].map((name) => [name, name]),
);

const subjectLabels: Record<string, string> = {
  CLIENT_CONTACT: 'Mandanten-Ansprechpartner',
  STAFF_USER: 'Mitarbeiter',
  CLIENT: 'Mandant',
  EXTERNAL: 'Extern',
};

export default async function DsgvoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffPage({ admin: true });

  const { id } = await params;
  notFoundUnlessUuid(id);
  const { tenantId, staffId } = session.user;

  const { req, reviewedBy, latestExport, storedExport } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) => loadRequestWithExports(tx, id),
  );

  if (!req) notFound();

  const latestExportView = toExportJobView(latestExport, storedExport, req.resultSha256);

  const isContactAction =
    req.subjectType === 'CLIENT_CONTACT' &&
    req.subjectRefId !== null &&
    req.status !== 'COMPLETED' &&
    req.status !== 'REJECTED';

  return (
    <div className="p-8 max-w-3xl">
      <div className="flex items-start gap-4 mb-6">
        <Link
          href="/staff/admin/dsgvo"
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-primary">
              {DSGVO_REQUEST_TYPE_LABELS[req.type]}
            </h1>
            {req.status === 'RECEIVED' && (
              <span className="badge-yellow">{DSGVO_REQUEST_STATUS_LABELS[req.status]}</span>
            )}
            {req.status === 'IN_PROGRESS' && (
              <span className="badge-yellow">{DSGVO_REQUEST_STATUS_LABELS[req.status]}</span>
            )}
            {req.status === 'COMPLETED' && (
              <span className="badge-green">{DSGVO_REQUEST_STATUS_LABELS[req.status]}</span>
            )}
            {req.status === 'REJECTED' && (
              <span className="badge-gray">{DSGVO_REQUEST_STATUS_LABELS[req.status]}</span>
            )}
          </div>
          <p className="text-muted text-sm">
            {subjectLabels[req.subjectType]} · {req.subjectName} ({req.subjectEmail})
          </p>
        </div>
      </div>

      <div className="card p-6 mb-6">
        <h2 className="text-xs font-medium text-muted uppercase tracking-wide mb-2">
          Beschreibung
        </h2>
        <p className="text-sm text-primary whitespace-pre-wrap">{req.description}</p>

        <div className="grid grid-cols-3 gap-4 mt-4 pt-4 border-t border-default text-sm">
          <div>
            <p className="eyebrow">Frist</p>
            <p className="text-primary">{req.dueDate ? fmtDateShort(req.dueDate) : '—'}</p>
          </div>
          <div>
            <p className="eyebrow">Eingegangen</p>
            <p className="text-primary">{fmtDateShort(req.receivedAt)}</p>
          </div>
          <div>
            <p className="eyebrow">Im System erfasst</p>
            <p className="text-primary">{fmtDateShort(req.createdAt)}</p>
          </div>
        </div>
      </div>

      {/* Quick-Actions je nach Typ */}
      {(req.type === 'ACCESS' || req.type === 'PORTABILITY') &&
        req.subjectType === 'CLIENT_CONTACT' &&
        req.subjectRefId && (
          <div className="card p-6 mb-6 border-blue-200 bg-blue-50">
            <h2 className="text-sm font-medium text-blue-900 mb-2 flex items-center gap-2">
              <Download className="h-4 w-4" />
              Datenpaket generieren
            </h2>
            <p className="text-xs text-blue-800 mb-3">
              Sammelt sicher bzw. heuristisch zugeordnete Daten, Art.-15-Verarbeitungsinformationen
              und den personenbezogenen Audit-Ausschnitt als gehashtes JSON-Paket. Vor Herausgabe
              ist eine personelle Vollständigkeits- und Drittdatenprüfung zwingend. Die Erzeugung
              läuft im Hintergrund; der Status aktualisiert sich selbst.
            </p>
            <ExportContactButton
              requestId={req.id}
              contactId={req.subjectRefId}
              latest={latestExportView}
            />
            {req.resultPreparedAt && (
              <div className="text-xs text-blue-900 mt-3">
                <p>
                  Letztes Paket erzeugt am {fmtDateShort(req.resultPreparedAt)} ·{' '}
                  {req.resultReviewedAt ? 'personell geprüft' : 'Prüfung noch offen'}
                </p>
                {req.resultSha256 && (
                  <p className="font-mono mt-1">
                    SHA-256: {Buffer.from(req.resultSha256).toString('hex')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

      {req.type === 'ERASURE' && isContactAction && req.subjectRefId && (
        <div className="card p-6 mb-6 border-red-200 bg-red-50">
          <h2 className="text-sm font-medium text-red-900 mb-2 flex items-center gap-2">
            <UserX className="h-4 w-4" />
            Portal-Kontakt anonymisieren (Teilschritt)
          </h2>
          <p className="text-xs text-red-800 mb-3">
            Kontaktstammdaten werden anonymisiert, der Zugang und offene Links gesperrt. Das ersetzt
            nicht die Datenklassenprüfung: Vollmachten, Einwilligungsnachweise, Freitexte, Dokumente
            und gesetzlich aufbewahrungspflichtige Daten sind separat zu löschen, einzuschränken
            oder mit der einschlägigen Ausnahme zu dokumentieren.
          </p>
          <AnonymizeContactButton contactId={req.subjectRefId} subjectName={req.subjectName} />
        </div>
      )}

      {req.status !== 'COMPLETED' && req.status !== 'REJECTED' && (
        <StatusForm req={req} reviewedBy={reviewedBy} />
      )}

      {(req.status === 'COMPLETED' || req.status === 'REJECTED') && (
        <div className="card p-6">
          <h2 className="text-xs font-medium text-muted uppercase tracking-wide mb-2">
            Abschlussnachweis
          </h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="eyebrow">Antwort versandt</dt>
              <dd>{req.responseSentAt ? fmtDateShort(req.responseSentAt) : '—'}</dd>
            </div>
            <div>
              <dt className="eyebrow">Antwortweg</dt>
              <dd>{req.responseMethod ?? '—'}</dd>
            </div>
          </dl>
          {req.rejectionReason && (
            <div className="mt-4">
              <p className="eyebrow">Ablehnungsbegründung</p>
              <p className="text-sm text-secondary whitespace-pre-wrap">{req.rejectionReason}</p>
            </div>
          )}
          {req.notes && (
            <div className="mt-4">
              <p className="eyebrow">Notizen / Maßnahmen</p>
              <p className="text-sm text-secondary whitespace-pre-wrap">{req.notes}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type DetailTx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Welle 15: Antrag, letzter Auftrag an den Worker dsgvo-export (Status) und das
 * fertige, noch abgelegte Paket (Download, wie server/dsgvo/export-download).
 */
async function loadRequestWithExports(tx: DetailTx, id: string) {
  const req = await tx.dsgvoRequest.findUnique({ where: { id } });
  if (!req) return { req, reviewedBy: null, latestExport: null, storedExport: null };
  const [reviewer, latestExport, storedExport] = await Promise.all([
    req.resultReviewedBy
      ? tx.staffUser.findUnique({
          where: { id: req.resultReviewedBy },
          select: { fullName: true },
        })
      : null,
    tx.dsgvoExport.findFirst({
      where: { requestId: req.id },
      orderBy: { requestedAt: 'desc' },
      select: { status: true, requestedAt: true, startedAt: true, finishedAt: true, error: true },
    }),
    tx.dsgvoExport.findFirst({
      where: { requestId: req.id, status: 'DONE', objectDeletedAt: null },
      orderBy: { finishedAt: 'desc' },
      select: { sha256: true },
    }),
  ]);
  return { req, reviewedBy: reviewer?.fullName ?? null, latestExport, storedExport };
}

type LoadedExports = Awaited<ReturnType<typeof loadRequestWithExports>>;

type LoadedRequest = NonNullable<LoadedExports['req']>;

/** Bearbeitung eines offenen Antrags; der gelesene Stand geht als Vergleichswert mit. */
function StatusForm({ req, reviewedBy }: { req: LoadedRequest; reviewedBy: string | null }) {
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-3">Bearbeitung</h2>
      <ActionForm action={updateStatusAction} fieldIds={STATUS_FIELD_IDS} className="space-y-3">
        <input type="hidden" name="requestId" value={req.id} />
        <FormVersion
          updatedAt={req.updatedAt.toISOString()}
          savedInput={JSON.stringify([
            req.notes,
            req.resultDocumentId,
            req.responseSentAt,
            req.responseMethod,
            req.rejectionReason,
          ])}
        />
        <div>
          <label className="label" htmlFor="status">
            Neuer Status
          </label>
          <select
            key={req.status}
            id="status"
            name="status"
            className="input"
            defaultValue={req.status}
          >
            <option value="RECEIVED">Eingegangen</option>
            <option value="IN_PROGRESS">In Bearbeitung</option>
            <option value="COMPLETED">Erledigt</option>
            <option value="REJECTED">Abgelehnt</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="notes">
            Notizen / Maßnahmen
          </label>
          <textarea
            id="notes"
            name="notes"
            rows={3}
            className="input"
            defaultValue={req.notes ?? ''}
            maxLength={5000}
          />
          <p className="text-xs text-muted mt-1">
            Für „Erledigt“ müssen die konkret durchgeführten Maßnahmen dokumentiert sein.
          </p>
        </div>
        {(req.type === 'ACCESS' || req.type === 'PORTABILITY') && (
          <ResultFields req={req} reviewedBy={reviewedBy} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="responseSentAt">
              Antwort versandt am
            </label>
            <input
              id="responseSentAt"
              name="responseSentAt"
              type="date"
              className="input"
              defaultValue={req.responseSentAt?.toISOString().slice(0, 10) ?? ''}
            />
          </div>
          <div>
            <label className="label" htmlFor="responseMethod">
              Antwortweg
            </label>
            <input
              id="responseMethod"
              name="responseMethod"
              className="input"
              defaultValue={req.responseMethod ?? ''}
              maxLength={200}
              placeholder="z. B. Mandantenportal / Einschreiben"
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="rejectionReason">
            Ablehnungsbegründung
          </label>
          <textarea
            id="rejectionReason"
            name="rejectionReason"
            rows={3}
            className="input"
            defaultValue={req.rejectionReason ?? ''}
            maxLength={5000}
            placeholder="Zwingend bei Status „Abgelehnt“"
          />
        </div>
        <label className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <input type="checkbox" name="rejectionNoticeComplete" className="switch mt-0.5" />
          <span>
            Bei Ablehnung enthält die versandte Mitteilung die Gründe sowie Hinweise auf das
            Beschwerderecht bei einer Aufsichtsbehörde und auf einen gerichtlichen Rechtsbehelf
            (Art. 12 Abs. 4 DSGVO).
          </span>
        </label>
        <p className="text-xs text-muted">
          „Erledigt“ und „Abgelehnt“ verlangen Versandtag und Antwortweg; Auskunft/Portabilität
          zusätzlich ein Ergebnis und eine zuvor gespeicherte personelle Prüfung. Bei Ablehnung sind
          Begründung und Rechtsbehelfshinweise Pflicht.
        </p>
        <button type="submit" className="btn-primary">
          Speichern
        </button>
      </ActionForm>
    </div>
  );
}

/** Ergebnisdokument und Prüfvermerk bei Auskunft und Datenübertragbarkeit. */
function ResultFields({ req, reviewedBy }: { req: LoadedRequest; reviewedBy: string | null }) {
  // Der Haken gilt nur für das angezeigte Ergebnis. Kommt beim Neuladen während eines
  // laufenden Auftrags ein anderes, beginnt die Bestätigung von vorn.
  const resultKey = [
    req.resultDocumentId,
    req.resultSha256 && Buffer.from(req.resultSha256).toString('hex'),
    req.resultPreparedAt?.toISOString(),
  ].join('|');
  return (
    <>
      <div>
        <label className="label" htmlFor="resultDocumentId">
          Ergebnisdokument-ID{' '}
          <span className="text-muted font-normal">(alternativ zum generierten JSON)</span>
        </label>
        <input
          id="resultDocumentId"
          name="resultDocumentId"
          className="input"
          defaultValue={req.resultDocumentId ?? ''}
          placeholder="UUID eines im System hinterlegten Ergebnisdokuments"
        />
      </div>
      {req.resultReviewedAt && (
        <p className="text-xs text-secondary">
          Personell geprüft am {fmtDateShort(req.resultReviewedAt)} von {reviewedBy ?? 'unbekannt'}.
          Ein anderes Ergebnis braucht eine neue Prüfung.
        </p>
      )}
      <label className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <input
          key={resultKey}
          type="checkbox"
          name="resultReviewConfirmed"
          className="switch mt-0.5"
        />
        <span>
          {req.resultReviewedAt ? 'Nur bei erneuter Prüfung ankreuzen: ' : null}Ich habe
          Datenklassen, Freitexte, Dokumentinhalte, mögliche Drittdaten, Empfänger und fallbezogene
          Aufbewahrungsfristen personell auf Vollständigkeit geprüft. Die Prüfung zunächst im Status
          „In Bearbeitung“ speichern; erst danach versenden und abschließen.
        </span>
      </label>
    </>
  );
}

/** Statuszeile der Auskunft; herunterladbar nur das am Antrag gebundene Paket. */
function toExportJobView(
  latest: LoadedExports['latestExport'],
  stored: LoadedExports['storedExport'],
  resultSha256: Uint8Array | null,
): ExportJobView | null {
  if (!latest) return null;
  return {
    status: latest.status,
    requestedAt: latest.requestedAt.toISOString(),
    finishedAt: latest.finishedAt?.toISOString() ?? null,
    error: latest.error,
    stale: isDsgvoExportStale(latest, new Date()),
    downloadable:
      stored?.sha256 != null &&
      resultSha256 !== null &&
      Buffer.from(stored.sha256).equals(Buffer.from(resultSha256)),
  };
}
