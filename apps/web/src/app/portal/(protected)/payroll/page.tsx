import { Fragment } from 'react';
import { withTenantContext } from '@taxtronik/db';
import { portalAccess } from '@/server/actions/portal-access';
import { payrollGuard, startedEmployeeParts } from '@/server/payroll/service';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { readInstanzName } from '@/server/settings/instanz-name';
import {
  PAYROLL_MAX_ATTACHMENTS,
  PAYROLL_SCHEMA,
  DATEV_GATE_MESSAGE,
  payrollLabel,
  payrollScanState,
} from '@/server/payroll/definition';
import { ListCapNote } from '@/components/list-cap-note';
import { portalPage } from '@/components/portal-page';
import { cappedTotal } from '@/lib/list-cap';
import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';
import { textangaben } from '@/lib/textangaben';
import { OffsetPagination } from '@/components/offset-pagination';
import { PayrollFields } from '@/components/payroll-fields';
import { ScanState } from '@/components/scan-state';
import { PayrollActionForm } from '@/components/payroll-action-form';
import {
  saveEmployerAction,
  issueEmployeeInviteAction,
  uploadEmployerPayrollAction,
} from './actions';

const PAGE_SIZE = 20;

async function EmployerPayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  await requirePortalModulePage('payrollIntake');
  const g = await payrollGuard(portalAccess);
  const instanzName = await readInstanzName(g.ctx);
  const requestedPage = parseListPage((await searchParams).page);
  const data = await withTenantContext(g.ctx, async (tx) => {
    const total = await tx.payrollIntake.count();
    const page = clampListPage(requestedPage, total, PAGE_SIZE);
    const intakes = await tx.payrollIntake.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    const rows = [];
    for (const intake of intakes) {
      const where = { intakeId: intake.id, audience: 'EMPLOYER' };
      const attachments = await tx.payrollAttachment.findMany({
        where,
        select: { id: true, filename: true, status: true },
        orderBy: { createdAt: 'desc' },
        // Die Datenbank begrenzt die Zahl nicht (docs/adr/0027).
        take: PAYROLL_MAX_ATTACHMENTS,
      });
      const attachmentCount = await cappedTotal(attachments, PAYROLL_MAX_ATTACHMENTS, () =>
        tx.payrollAttachment.count({ where }),
      );
      rows.push({ ...intake, attachments: attachments.reverse(), attachmentCount });
    }
    const started = await startedEmployeeParts(
      tx,
      rows.map((r) => r.id),
    );
    return { rows, started, page, total };
  });
  return (
    <div className="p-6 max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">Personalfragebogen für Arbeitgeber</h1>
      <p>
        Hier sehen Sie ausschließlich die ausdrücklich für Sie freigegebenen Vorgänge.
        Arbeitnehmerangaben und persönliche Anlagen gehen direkt an die Lohnbearbeitung von{' '}
        {instanzName}.
      </p>
      <p className="card p-4">{DATEV_GATE_MESSAGE}</p>
      {data.rows.length === 0 && <p>Keine freigegebenen aktiven Personalvorgänge.</p>}
      {data.rows.map((item) => {
        const fields = (item.schemaSnapshot as unknown as typeof PAYROLL_SCHEMA).employer;
        const editable = ['DRAFT', 'RETURNED'].includes(item.status);
        return (
          <section className="card p-5 space-y-5" key={item.id}>
            <h2 className="text-xl font-semibold">{item.employeeLabel}</h2>
            <p>
              Status {payrollLabel('status', item.status)} · Arbeitgeber{' '}
              {item.employerConfirmedAt ? 'bestätigt' : 'offen'} · Arbeitnehmer{' '}
              {item.employeeSubmittedAt ? 'abgegeben' : 'offen'}
            </p>
            {item.reviewNote && <p>{item.reviewNote}</p>}
            {editable ? (
              <>
                {!item.employerConfirmedAt ? (
                  <PayrollActionForm
                    action={saveEmployerAction}
                    label="Auswahl speichern"
                    edits={{ revision: item.revision, saved: item.employerAnswers }}
                    afterSuccess="keep"
                  >
                    <input type="hidden" name="id" value={item.id} />
                    <PayrollFields fields={fields} answers={textangaben(item.employerAnswers)} />
                    {/* Je Stand neu: Die Bestätigung gilt nur für die damit gespeicherten Angaben. */}
                    <Fragment key={item.revision}>
                      <label className="block">
                        Aktion
                        <select className="input" name="submit" defaultValue="0">
                          <option value="0">Zwischenstand speichern</option>
                          <option value="1">Beschäftigung und Vergütung bestätigen</option>
                        </select>
                      </label>
                      <label className="block">
                        <input type="checkbox" name="confirmed" /> Ich bestätige die Beschäftigungs-
                        und Vergütungsangaben als berechtigter Arbeitgeberkontakt.
                      </label>
                    </Fragment>
                  </PayrollActionForm>
                ) : (
                  <>
                    <p>
                      Arbeitgeberteil bestätigt. Für Korrekturen eine Rückgabe durch {instanzName}{' '}
                      anfordern.
                    </p>
                    <PayrollFields
                      fields={fields}
                      answers={textangaben(item.employerAnswers)}
                      disabled
                    />
                  </>
                )}
                {!item.employeeSubmittedAt && !data.started.has(item.id) && (
                  <PayrollActionForm
                    action={issueEmployeeInviteAction}
                    label="Persönlichen Arbeitnehmerlink erstellen"
                  >
                    <input type="hidden" name="id" value={item.id} />
                    <p>
                      Nur an die betroffene Person sicher weitergeben. Neue Ausstellung widerruft
                      frühere Links und ihre Sessions. Es erfolgt kein automatischer Versand. Sobald
                      die Person Angaben gespeichert hat, stellt nur noch die Lohnbearbeitung einen
                      neuen Link aus.
                    </p>
                  </PayrollActionForm>
                )}
                {!item.employeeSubmittedAt && data.started.has(item.id) && (
                  <p>
                    Die arbeitnehmende Person hat bereits Angaben gespeichert. Einen neuen Link
                    stellt die Lohnbearbeitung von {instanzName} aus.
                  </p>
                )}
                {!item.employerConfirmedAt && (
                  <PayrollActionForm
                    action={uploadEmployerPayrollAction}
                    label="Arbeitgebernachweis hochladen"
                  >
                    <input type="hidden" name="id" value={item.id} />
                    <label className="block">
                      Datei auswählen
                      <input
                        className="input block w-full min-w-0"
                        type="file"
                        name="file"
                        accept=".pdf,.png,.jpg,.jpeg"
                      />
                    </label>
                    <p>
                      PDF/PNG/JPEG bis 25 MiB. Persönliche Arbeitnehmernachweise bitte über den
                      getrennten Link einreichen lassen.
                    </p>
                  </PayrollActionForm>
                )}
              </>
            ) : (
              <PayrollFields fields={fields} answers={textangaben(item.employerAnswers)} disabled />
            )}
            <ListCapNote shown={item.attachments.length} total={item.attachmentCount} />
            <ul>
              {item.attachments.map((a) => (
                <li key={a.id}>
                  {a.status === 'COMPLETE' ? (
                    <a
                      className="underline"
                      href={'/api/portal/payroll/' + item.id + '/attachments/' + a.id}
                    >
                      {a.filename}
                    </a>
                  ) : (
                    <>
                      {a.filename} <ScanState state={payrollScanState(a.status)} />
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {data.total > PAGE_SIZE && (
        <OffsetPagination
          basePath="/portal/payroll"
          baseQs={new URLSearchParams()}
          page={data.page}
          pageSize={PAGE_SIZE}
          totalCount={data.total}
        />
      )}
    </div>
  );
}

export default portalPage(EmployerPayrollPage);
