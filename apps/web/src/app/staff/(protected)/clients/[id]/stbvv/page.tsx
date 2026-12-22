import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import type { FeeCalculation, FeeCalculationInput } from '@taxtronik/tax';
import { INVOICE_STATUS_LABELS } from '@/lib/domain-labels';
import { fmtDateTimeMedium, fmtEUR } from '@/lib/fmt';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { assertClientAccessTx, hasStaffPermission } from '@/server/auth/rbac';
import { requireModulePage } from '@/server/settings/module-page';
import { FeeCalculatorForm, FeeDraftForm } from '../../../stbvv/calculator-form';
export default async function ClientStbvvPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kopie?: string | string[] }>;
}) {
  const { id } = await params,
    session = await requireClientPageAccess(id);
  const { kopie } = await searchParams;
  const ctx: TenantContext = {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF',
  };
  const modules = await requireModulePage('staff', 'feeCalculator');
  const data = await withTenantContext(ctx, async (tx) => {
    await assertClientAccessTx(tx, session, id);
    return {
      client: await tx.client.findUnique({ where: { id }, select: { id: true, name: true } }),
      quotes: await tx.stbvvQuote.findMany({
        where: { tenantId: ctx.tenantId, clientId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          invoiceExport: { include: { invoice: { select: { number: true, status: true } } } },
        },
      }),
    };
  });
  if (!data.client) notFound();
  const canSave = hasStaffPermission(session, 'INVOICE_MANAGE');
  // STBVV-CALCULATION-001: Eine Kalkulation wird einmal übernommen. Nach einem Storno
  // führt der Weg zur Neuausstellung über eine Kopie ihrer Eingaben.
  const template = canSave ? data.quotes.find((q) => q.id === kopie) : undefined;
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <Link className="back-link" href={`/staff/clients/${id}`}>
        ← {data.client.name}
      </Link>
      <h1 className="text-2xl font-bold">Gebührenkalkulationen</h1>
      <p>
        Gespeicherte Nachweise bleiben unverändert. Neue Berechnungen ersetzen keinen früheren
        Nachweis. Die Übernahme legt ausschließlich einen neuen Rechnungsentwurf an.
      </p>
      <details
        key={template?.id ?? 'neu'}
        id="neue-kalkulation"
        open={Boolean(template)}
        className="card p-5 space-y-4"
      >
        <summary className="cursor-pointer font-semibold">
          {template
            ? `Neue Kalkulation aus „${template.title}“ erstellen`
            : 'Neue Kalkulation erstellen'}
        </summary>
        <FeeCalculatorForm
          fixedClient={data.client}
          canSave={canSave}
          template={
            template && {
              title: template.title,
              input: template.inputs as unknown as FeeCalculationInput,
            }
          }
        />
      </details>
      {data.quotes.map((q) => {
        const r = q.result as unknown as FeeCalculation;
        return (
          <article key={q.id} className="card p-5 space-y-3">
            <h2 className="font-semibold">
              {q.title} · {fmtEUR(r.grossCents / 100)}
            </h2>
            <p className="text-sm">
              {fmtDateTimeMedium(q.createdAt)} · {q.lawVersion} · Bearbeiter {q.createdBy}
            </p>
            <details>
              <summary>Vollständiger Berechnungsnachweis</summary>
              <pre className="mt-3 rounded-lg bg-surface-raised p-4 whitespace-pre-wrap overflow-auto text-xs">
                {JSON.stringify({ inputs: q.inputs, result: q.result }, null, 2)}
              </pre>
            </details>
            {canSave && (
              <p className="text-sm">
                <Link
                  className="underline"
                  href={`/staff/clients/${id}/stbvv?kopie=${q.id}#neue-kalkulation`}
                >
                  Als neue Kalkulation kopieren
                </Link>
              </p>
            )}
            {q.invoiceExport ? (
              <p>
                <Link className="underline" href={`/staff/invoices/${q.invoiceExport.invoiceId}`}>
                  Übernommene Rechnung {q.invoiceExport.invoice.number}
                </Link>{' '}
                <span className="badge-gray">
                  {INVOICE_STATUS_LABELS[q.invoiceExport.invoice.status]}
                </span>
              </p>
            ) : canSave && modules.invoiceMode === 'IN_APP' ? (
              <FeeDraftForm clientId={id} quoteId={q.id} />
            ) : (
              <p className="text-sm">
                Rechnungsübernahme benötigt IN_APP und das Einzelrecht INVOICE_MANAGE.
              </p>
            )}
          </article>
        );
      })}
    </div>
  );
}
