import Link from 'next/link';
import { withTenantContext } from '@taxtronik/db';
import { staffAccess } from '@/server/actions/staff-access';
import { payrollGuard, payrollTx } from '@/server/payroll/service';
import { PayrollActionForm } from '@/components/payroll-action-form';
import { PayrollFields } from '@/components/payroll-fields';
import { PayrollUploadResume } from '@/components/payroll-upload-resume';
import { ScanState } from '@/components/scan-state';
import { PayrollEmployerFields } from './employer-fields';
import {
  PAYROLL_SCHEMA,
  DATEV_GATE_MESSAGE,
  payrollLabel,
  payrollScanState,
} from '@/server/payroll/definition';
import { ListCapNote } from '@/components/list-cap-note';
import { cappedTotal } from '@/lib/list-cap';
import { OffsetPagination } from '@/components/offset-pagination';
import { ActionError } from '@/server/actions/action-error';
import { fmtDateTimeShort } from '@/lib/fmt';
import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';
import { textangaben } from '@/lib/textangaben';
import { isUuid } from '@/lib/uuid';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import {
  createPayrollAction,
  saveEmployerDraftAction,
  issueEmployeeInviteAction,
  reviewPayrollAction,
  confirmPayrollNumbersAction,
  recordImmediateRegistrationAction,
  checkDatevGateAction,
  createPayrollExportAction,
  uploadPayrollAction,
  discardPayrollUploadAction,
} from './actions';

const PAGE_SIZE = 50;
/** Anlagen und Fassungen eines Vorgangs. */
const DETAIL_CAP = 200;

async function loadPayrollDetail(id: string) {
  return payrollTx(staffAccess, id, async (tx, item) => {
    const where = { intakeId: item.id };
    const employee = await tx.payrollEmployeeData.findUnique({ where });
    const attachments = await tx.payrollAttachment.findMany({
      where,
      include: { exports: { select: { id: true } } },
      orderBy: { createdAt: 'desc' },
      take: DETAIL_CAP,
    });
    const revisions = await tx.payrollRevision.findMany({
      where,
      select: { revision: true, actorType: true, createdAt: true },
      orderBy: { revision: 'desc' },
      take: DETAIL_CAP,
    });
    return {
      item,
      employee,
      attachments,
      attachmentCount: await cappedTotal(attachments, DETAIL_CAP, () =>
        tx.payrollAttachment.count({ where }),
      ),
      exports: await tx.payrollExport.findMany({ where, orderBy: { createdAt: 'desc' } }),
      revisions,
      revisionCount: await cappedTotal(revisions, DETAIL_CAP, () =>
        tx.payrollRevision.count({ where }),
      ),
      task: await tx.payrollExternalTask.findUnique({
        where: { intakeId_kind: { intakeId: item.id, kind: 'SOFORTMELDUNG' } },
      }),
    };
  });
}

type PayrollDetail = Awaited<ReturnType<typeof loadPayrollDetail>>;

/** Fachliche Ablehnungen (z. B. beendetes Mandat) stehen neben der nutzbaren Liste. */
async function openPayrollDetail(id: string): Promise<{ detail: PayrollDetail } | string> {
  try {
    return { detail: await loadPayrollDetail(id) };
  } catch (error) {
    if (error instanceof ActionError) return error.message;
    throw error;
  }
}

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; page?: ListParam }>;
}) {
  await requireStaffPage();
  await requireStaffModulePage('payrollIntake');
  const g = await payrollGuard(staffAccess);
  const { id, page: requestedPage } = await searchParams;
  const data = await withTenantContext(g.ctx, async (tx) => {
    const total = await tx.payrollIntake.count();
    const page = clampListPage(parseListPage(requestedPage), total, PAGE_SIZE);
    const rows = await tx.payrollIntake.findMany({
      select: { id: true, employeeLabel: true, status: true, revision: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    return { rows, page, total };
  });
  const selected = id && isUuid(id) ? id : data.rows[0]?.id;
  const opened = selected ? await openPayrollDetail(selected) : 'Noch kein Personalvorgang.';
  const pageQs = data.page > 1 ? '&page=' + data.page : '';
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl space-y-6">
      <h1 className="text-2xl font-bold">Personalfragebogen</h1>
      <p className="text-sm text-muted">
        Neuanlage vorbereiten, getrennte Angaben einholen und prüfen. Zugriff nur mit der
        Berechtigung „Geschützte Personalfragebögen bearbeiten“ und aktuellem Mandatszugriff.
        Lohnanlagen erscheinen nicht in der allgemeinen Dokumentensuche.
      </p>
      <div className="card border-amber-300 p-4">{DATEV_GATE_MESSAGE}</div>
      <details className="card p-5 space-y-4">
        <summary className="cursor-pointer font-semibold">
          Neuen Personalvorgang vorbereiten
        </summary>
        <PayrollActionForm action={createPayrollAction} label="Einzelvorgang anlegen">
          <PayrollEmployerFields />
          <label className="block">
            Bezeichnung der Person
            <input className="input" name="label" maxLength={150} required />
          </label>
          <label className="block">
            Abgabe-/Zugriffsende
            <input className="input" name="due" type="date" required />
          </label>
        </PayrollActionForm>
      </details>
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="space-y-2">
          {data.rows.map((row) => (
            <Link
              className="card block p-3 hover:bg-surface-raised"
              key={row.id}
              href={'/staff/payroll?id=' + row.id + pageQs}
            >
              {row.employeeLabel}
              <br />
              <small>
                {payrollLabel('status', row.status)} · Revision {row.revision}
              </small>
            </Link>
          ))}
          {data.total > PAGE_SIZE && (
            <OffsetPagination
              basePath="/staff/payroll"
              baseQs={new URLSearchParams(id && isUuid(id) ? { id } : {})}
              page={data.page}
              pageSize={PAGE_SIZE}
              totalCount={data.total}
            />
          )}
        </aside>
        {typeof opened === 'string' ? (
          <p role="status">{opened}</p>
        ) : (
          // Je Vorgang neue Formulare: Entwürfe, Bestätigungen und der Arbeitnehmerlink
          // gehören zur Person und dürfen den Wechsel nicht überstehen.
          <PayrollDetailView key={opened.detail.item.id} detail={opened.detail} />
        )}
      </div>
    </div>
  );
}

/**
 * Begonnener Upload der Kanzlei. Er hält ihre Prüfung auf; sie schließt ihn auch im
 * eingereichten Vorgang noch ab oder verwirft ihn.
 */
function OpenUpload({
  item,
  attachment,
}: {
  item: PayrollDetail['item'];
  attachment: PayrollDetail['attachments'][number];
}) {
  return (
    <>
      {item.status !== 'REVIEWED' && !item.revokedAt && (
        <PayrollUploadResume action={uploadPayrollAction} id={attachment.id} intakeId={item.id} />
      )}
      <PayrollActionForm action={discardPayrollUploadAction} label="Upload verwerfen">
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="attachmentId" value={attachment.id} />
      </PayrollActionForm>
    </>
  );
}

function PayrollDetailView({ detail }: { detail: PayrollDetail }) {
  const item = detail.item;
  const schema = item.schemaSnapshot as unknown as typeof PAYROLL_SCHEMA;
  return (
    <div className="min-w-0 space-y-5">
      <h2 className="text-xl font-semibold">{item.employeeLabel}</h2>
      <p>
        Revision {item.revision} · {payrollLabel('status', item.status)} · Arbeitgeber{' '}
        {item.employerConfirmedAt ? 'bestätigt' : 'offen'} · Arbeitnehmer{' '}
        {item.employeeSubmittedAt ? 'abgegeben' : 'offen'}
        {item.revokedAt ? ' · ZUGRIFF WIDERRUFEN' : ''}
      </p>
      {['DRAFT', 'RETURNED'].includes(item.status) && !item.revokedAt && (
        <PayrollActionForm
          action={issueEmployeeInviteAction}
          label="Neuen persönlichen Arbeitnehmerlink erstellen"
        >
          <input type="hidden" name="id" value={item.id} />
          <p>
            Einmallink vertraulich an die Person übermitteln. Neue Ausstellung widerruft frühere
            Links und ihre Sessions. Es wird keine E-Mail versandt.
          </p>
        </PayrollActionForm>
      )}
      <section className="card p-5">
        <h3 className="text-lg font-semibold mb-3">Beschäftigung und Vergütung</h3>
        {['DRAFT', 'RETURNED'].includes(item.status) && !item.employerConfirmedAt ? (
          <PayrollActionForm
            action={saveEmployerDraftAction}
            label="Kanzleientwurf speichern"
            edits={{ revision: item.revision, saved: item.employerAnswers }}
            afterSuccess="keep"
          >
            <input type="hidden" name="id" value={item.id} />
            <input type="hidden" name="submit" value="0" />
            <PayrollFields fields={schema.employer} answers={textangaben(item.employerAnswers)} />
            <p>
              Die verbindliche Bestätigung erfolgt durch den ausgewählten Arbeitgeberkontakt im
              Portal.
            </p>
          </PayrollActionForm>
        ) : (
          <PayrollFields
            fields={schema.employer}
            answers={textangaben(item.employerAnswers)}
            disabled
          />
        )}
      </section>
      <section className="card p-5">
        <h3 className="text-lg font-semibold mb-3">Arbeitnehmerangaben – nur Lohnbearbeitung</h3>
        <PayrollFields
          fields={schema.employee}
          answers={textangaben(detail.employee?.answers)}
          disabled
        />
      </section>
      <section className="card p-5 space-y-3">
        <h3 className="text-lg font-semibold">DATEV-Zuordnung bestätigen</h3>
        <PayrollActionForm
          action={confirmPayrollNumbersAction}
          label="Geprüfte Nummern speichern"
          edits={{
            revision: item.revision,
            saved: [item.advisorNumber, item.clientNumber, item.personnelNumber],
          }}
          afterSuccess="keep"
        >
          <input type="hidden" name="id" value={item.id} />
          {(
            [
              ['advisorNumber', 'Beraternummer', item.advisorNumber],
              ['clientNumber', 'Mandantennummer', item.clientNumber],
              ['personnelNumber', 'Personalnummer', item.personnelNumber],
            ] as const
          ).map(([key, label, value]) => (
            <label className="block" key={key}>
              {label}
              <input
                className="input"
                name={key}
                defaultValue={value ?? ''}
                inputMode="numeric"
                required
              />
            </label>
          ))}
          {/* Je Stand neu: Die Bestätigung gilt nur für die damit gespeicherten Nummern. */}
          <label key={item.revision}>
            <input type="checkbox" name="confirmed" required /> Mit dem Zielbestand abgeglichen;
            keine automatische Nummernvergabe.
          </label>
        </PayrollActionForm>
      </section>
      <section className="card p-5 space-y-3">
        <h3 className="text-lg font-semibold">Sofortmeldung – gesonderte externe Aufgabe</h3>
        <p>
          Status: {payrollLabel('taskStatus', detail.task?.status ?? 'OPEN')}. Die Anwendung prüft
          keine Branchenpflicht und versendet keine Meldung.
        </p>
        {detail.task?.evidence && <p>{detail.task.evidence}</p>}
        <PayrollActionForm
          action={recordImmediateRegistrationAction}
          label="Externe Prüfung dokumentieren"
          edits={{ revision: item.revision, saved: [detail.task?.status, detail.task?.evidence] }}
        >
          <input type="hidden" name="id" value={item.id} />
          <label className="block">
            Ergebnis der externen Prüfung
            <select className="input" name="status" defaultValue="NOT_REQUIRED">
              <option value="NOT_REQUIRED">Nach Einzelfallprüfung nicht erforderlich</option>
              <option value="EVIDENCE_RECORDED">Externe Meldung durch Nachweis dokumentiert</option>
            </select>
          </label>
          <label className="block">
            Prüfgrund oder externer Nachweis
            <textarea
              className="input block w-full"
              name="evidence"
              minLength={10}
              maxLength={2000}
              placeholder="Prüfgrund oder externes Protokoll/Referenz und Ereignisdatum"
              required
            />
          </label>
        </PayrollActionForm>
      </section>
      <section className="card p-5 space-y-3">
        <h3 className="text-lg font-semibold">Anlagen und Upload-Wiederaufnahme</h3>
        {['DRAFT', 'RETURNED'].includes(item.status) && (
          <PayrollActionForm action={uploadPayrollAction} label="Interne Lohnanlage hochladen">
            <input type="hidden" name="id" value={item.id} />
            <label className="block">
              Lohnanlage auswählen
              <input
                className="input block w-full min-w-0"
                type="file"
                name="file"
                accept=".pdf,.png,.jpg,.jpeg"
              />
            </label>
            <p>
              PDF/PNG/JPEG bis 25 MiB. Bei unterbrochenem Commit dieselbe Datei erneut wählen; die
              angezeigte Upload-ID wird weiterverwendet.
            </p>
          </PayrollActionForm>
        )}
        <ul>
          {detail.attachments.map((a) => (
            <li key={a.id} className="py-1">
              {a.status === 'COMPLETE' ? (
                <a
                  className="underline"
                  href={'/api/staff/payroll/' + item.id + '/attachments/' + a.id}
                >
                  {a.filename}
                </a>
              ) : a.audience === 'STAFF' ? (
                a.filename + ' – Upload offen'
              ) : (
                <>
                  {a.filename} <ScanState state={payrollScanState(a.status)} />
                </>
              )}{' '}
              · {payrollLabel('party', a.audience)} · r{a.revision}
              {a.status === 'PENDING' && a.audience === 'STAFF' && a.exports.length === 0 && (
                <OpenUpload item={item} attachment={a} />
              )}
            </li>
          ))}
        </ul>
        <ListCapNote shown={detail.attachments.length} total={detail.attachmentCount} />
      </section>
      <section className="card p-5 space-y-3">
        <h3 className="text-lg font-semibold">Kanzleiprüfung und Rückgabe</h3>
        <PayrollActionForm action={reviewPayrollAction} label="Prüfentscheidung speichern">
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="revision" value={item.revision} />
          <label className="block">
            Prüfentscheidung
            <select className="input" name="decision">
              <option value="REVIEWED">Eingereichten Stand geprüft</option>
              <option value="RETURNED">Beide Teile zur Korrektur zurückgeben</option>
              <option value="REVOKED">Vorgangszugänge widerrufen</option>
            </select>
          </label>
          <label className="block">
            Vermerk für Arbeitgeber UND Arbeitnehmer (keine vertraulichen Arbeitnehmerdetails)
            <textarea
              className="input block w-full"
              name="note"
              required
              minLength={10}
              maxLength={1500}
            />
          </label>
        </PayrollActionForm>
      </section>
      <section className="card p-5 space-y-3">
        <h3 className="text-lg font-semibold">Prüfexporte</h3>
        <PayrollActionForm action={createPayrollExportAction} label="Geprüften Stand erzeugen">
          <input type="hidden" name="id" value={item.id} />
          <label className="block">
            Exportformat
            <select className="input" name="kind">
              <option value="PDF">PDF-Personalfragebogen</option>
              <option value="ZIP">PDF und gebundene Anlagen als ZIP (max. 20 MiB Quellen)</option>
            </select>
          </label>
        </PayrollActionForm>
        <PayrollActionForm
          action={checkDatevGateAction}
          label="DATEV-Importgate prüfen und protokollieren"
        >
          <input type="hidden" name="id" value={item.id} />
        </PayrollActionForm>
        <ul>
          {detail.exports.map((e) => (
            <li key={e.id} className="border-t py-2">
              r{e.revision} · {payrollLabel('exportKind', e.kind)} ·{' '}
              {payrollLabel('exportStatus', e.status)}
              <p>{e.explanation}</p>
              {e.status === 'COMPLETE' && e.attachmentId && (
                <a
                  className="underline"
                  href={'/api/staff/payroll/' + item.id + '/attachments/' + e.attachmentId}
                >
                  Export herunterladen
                </a>
              )}
              {e.status === 'PENDING' &&
                e.attachmentId &&
                e.revision === item.revision &&
                item.status === 'REVIEWED' &&
                !item.revokedAt && (
                  <PayrollActionForm
                    action={createPayrollExportAction}
                    label="Prüfexport wiederaufnehmen"
                    resumeId={e.attachmentId}
                  >
                    <input type="hidden" name="id" value={item.id} />
                    <input type="hidden" name="kind" value={e.kind} />
                  </PayrollActionForm>
                )}
            </li>
          ))}
        </ul>
      </section>
      <details>
        <summary>Revisionsprotokoll</summary>
        <ListCapNote shown={detail.revisions.length} total={detail.revisionCount} />
        <ul>
          {detail.revisions.map((r) => (
            <li key={r.revision}>
              Revision {r.revision}: {payrollLabel('party', r.actorType)} ·{' '}
              {fmtDateTimeShort(r.createdAt)}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
