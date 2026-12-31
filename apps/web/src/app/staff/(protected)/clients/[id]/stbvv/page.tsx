import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import type { FeeCalculation, FeeCalculationInput } from '@taxtronik/tax';
import { INVOICE_STATUS_LABELS } from '@/lib/domain-labels';
import { fmtDateTimeMedium, fmtEUR } from '@/lib/fmt';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { assertClientAccessTx, hasStaffPermission } from '@/server/auth/rbac';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { staffNamesTx } from '@/server/staff/names';
import { ListPageNav } from '@/components/offset-pagination';
import { firstListParam, loadListPage, type ListParam } from '@/lib/list-page';
import { isUuid } from '@/lib/uuid';
import { FeeCalculatorForm, FeeDraftForm } from '../../../stbvv/calculator-form';

const PAGE_SIZE = 25;

export default async function ClientStbvvPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kopie?: ListParam; page?: ListParam }>;
}) {
  const { id } = await params,
    session = await requireClientPageAccess(id);
  const query = await searchParams;
  const copyId = firstListParam(query.kopie);
  const ctx: TenantContext = {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF',
  };
  const modules = await requireStaffModulePage('feeCalculator');
  const data = await withTenantContext(
    ctx,
    async (tx) => {
      await assertClientAccessTx(tx, session, id);
      const own = { tenantId: ctx.tenantId, clientId: id };
      const quotes = await loadListPage(query.page, PAGE_SIZE, {
        count: () => tx.stbvvQuote.count({ where: own }),
        load: (range) =>
          tx.stbvvQuote.findMany({
            ...range,
            where: own,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            include: {
              invoiceExport: { include: { invoice: { select: { number: true, status: true } } } },
            },
          }),
      });
      return {
        client: await tx.client.findUnique({ where: { id }, select: { id: true, name: true } }),
        quotes,
        // Gesondert geladen: Die Vorlage kann auf einer anderen Seite stehen.
        copied:
          copyId && isUuid(copyId)
            ? await tx.stbvvQuote.findFirst({
                where: { ...own, id: copyId },
                select: { id: true, title: true, inputs: true },
              })
            : null,
        staffNames: await staffNamesTx(
          tx,
          quotes.rows.map((q) => q.createdBy),
        ),
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  if (!data.client) notFound();
  const canSave = hasStaffPermission(session, 'INVOICE_MANAGE');
  // STBVV-CALCULATION-001: Eine Kalkulation wird einmal übernommen. Nach einem Storno
  // führt der Weg zur Neuausstellung über eine Kopie ihrer Eingaben.
  const template = canSave ? data.copied : null;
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
            template
              ? {
                  title: template.title,
                  input: template.inputs as unknown as FeeCalculationInput,
                }
              : undefined
          }
        />
      </details>
      {data.quotes.rows.map((q) => {
        const r = q.result as unknown as FeeCalculation;
        return (
          <article key={q.id} className="card p-5 space-y-3">
            <h2 className="font-semibold">
              {q.title} · {fmtEUR(r.grossCents / 100)}
            </h2>
            <p className="text-sm">
              {fmtDateTimeMedium(q.createdAt)} · {q.lawVersion} · Bearbeitung:{' '}
              {data.staffNames.get(q.createdBy) ?? 'unbekannte Person'}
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
                Die Übernahme in eine Rechnung erfordert den Rechnungsmodus „In-App“ und das
                Einzelrecht „Re. anlegen“.
              </p>
            )}
          </article>
        );
      })}
      <ListPageNav card list={data.quotes} basePath={`/staff/clients/${id}/stbvv`} />
    </div>
  );
}
