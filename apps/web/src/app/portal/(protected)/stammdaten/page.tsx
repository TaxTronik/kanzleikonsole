import { redirect } from 'next/navigation';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { withTenantContext } from '@taxtronik/db';
import { loadListPage, type ListParam } from '@/lib/list-page';
import { PORTAL_LIST_PAGE_SIZE } from '@/server/portal/list-query';
import { ListPageNav } from '@/components/offset-pagination';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { StammdatenForm } from './form';
import { TaxMasterDataForm } from '@/components/tax-master-data-form';
import { loadTaxMasterDataTx } from '@/server/tax-master-data/service';
import { portalPage } from '@/components/portal-page';
import { submitTaxChangeAction } from './tax-actions';
import { fmtDateNumeric, fmtDateTimeShort } from '@/lib/fmt';

async function PortalStammdatenPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  const { tenantId, contactId, clientId } = session.user;
  const ctx = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  const [features, instanzName] = await Promise.all([
    readPortalFeatures(ctx),
    readInstanzName(ctx),
  ]);
  if (!features.stammdatenSelfService) redirect('/portal/dashboard');

  const { page } = await searchParams;
  const [taxData, client, pending, history] = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) =>
      Promise.all([
        loadTaxMasterDataTx(tx, tenantId, clientId),
        tx.client.findUnique({
          where: { id: clientId },
          select: {
            id: true,
            name: true,
            street: true,
            postalCode: true,
            city: true,
            countryIso: true,
            vatId: true,
            invoiceEmail: true,
          },
        }),
        // Gesondert vom Verlauf: Ein laufender Antrag sperrt die Formulare auf jeder Seite.
        tx.clientMasterChangeRequest.findFirst({
          where: { clientId, status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        }),
        loadListPage(page, PORTAL_LIST_PAGE_SIZE, {
          count: () => tx.clientMasterChangeRequest.count({ where: { clientId } }),
          load: (range) =>
            tx.clientMasterChangeRequest.findMany({
              ...range,
              where: { clientId },
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
              select: { id: true, fields: true, status: true, createdAt: true, decisionNote: true },
            }),
        }),
      ]),
    { isolationLevel: 'RepeatableRead' },
  );
  if (!client) redirect('/portal/dashboard');

  return (
    <div className="p-8 max-w-3xl">
      <h1 className="text-2xl font-bold text-primary mb-1">Stammdaten</h1>
      <p className="text-muted text-sm mb-6">
        Hier können Sie Änderungen an Ihren Stammdaten vorschlagen. Jede Änderung wird von{' '}
        {instanzName} geprüft und nach Bestätigung übernommen.
      </p>

      {pending && (
        <div className="card p-4 mb-6 bg-yellow-50/60 border-yellow-200">
          <div className="flex items-start gap-2">
            <Clock className="h-4 w-4 text-yellow-700 mt-0.5" />
            <div className="text-sm">
              <p className="font-medium text-yellow-900">Änderung in Prüfung</p>
              <p className="text-yellow-800 text-xs mt-1">
                Eingereicht am {fmtDateTimeShort(pending.createdAt)}. Weitere Änderungen sind erst
                nach Entscheidung möglich.
              </p>
            </div>
          </div>
        </div>
      )}

      <StammdatenForm
        clientId={client.id}
        current={{
          name: client.name,
          street: client.street ?? '',
          postalCode: client.postalCode ?? '',
          city: client.city ?? '',
          countryIso: client.countryIso ?? '',
          invoiceEmail: client.invoiceEmail ?? '',
        }}
        disabled={Boolean(pending)}
        instanzName={instanzName}
      />

      <TaxMasterDataForm
        key={taxData.revision}
        clientId={client.id}
        initial={taxData.draft}
        revision={taxData.revision}
        action={submitTaxChangeAction}
        portal
        instanzName={instanzName}
        disabled={Boolean(pending)}
      />

      {history.totalCount > 0 && (
        <div className="mt-8">
          <h2 className="text-sm font-medium text-primary mb-3">Verlauf</h2>
          <ul className="space-y-2">
            {history.rows.map((r) => (
              <li key={r.id} className="card p-3 text-sm">
                <div className="flex items-start gap-2">
                  <StatusIcon status={r.status} />
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-primary">{statusLabel(r.status)}</span>
                      <span className="text-xs text-disabled">{fmtDateNumeric(r.createdAt)}</span>
                    </div>
                    <p className="text-xs text-muted mt-0.5">{summarize(r.fields)}</p>
                    {r.decisionNote && (
                      <p className="text-xs text-secondary mt-1 italic">„{r.decisionNote}"</p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <ListPageNav list={history} basePath="/portal/stammdaten" />
        </div>
      )}
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === 'APPROVED') return <CheckCircle2 className="h-4 w-4 text-emerald-700 mt-0.5" />;
  if (status === 'REJECTED') return <XCircle className="h-4 w-4 text-red-700 mt-0.5" />;
  return <Clock className="h-4 w-4 text-disabled mt-0.5" />;
}

function statusLabel(s: string): string {
  switch (s) {
    case 'PENDING':
      return 'In Prüfung';
    case 'APPROVED':
      return 'Genehmigt';
    case 'REJECTED':
      return 'Abgelehnt';
    case 'WITHDRAWN':
      return 'Zurückgezogen';
    default:
      return s;
  }
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  street: 'Straße',
  postalCode: 'PLZ',
  city: 'Ort',
  countryIso: 'Land',
  vatId: 'USt-ID',
  taxData: 'Steuerliche Stammdaten',
  invoiceEmail: 'Rechnungs-Mail',
};

function summarize(fields: unknown): string {
  if (typeof fields !== 'object' || !fields) return '';
  const keys = Object.keys(fields as Record<string, unknown>);
  if (keys.length === 0) return '';
  return keys.map((k) => FIELD_LABELS[k] ?? k).join(', ');
}

export default portalPage(PortalStammdatenPage);
