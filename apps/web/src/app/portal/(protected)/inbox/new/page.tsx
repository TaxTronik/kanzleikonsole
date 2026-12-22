import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { portalPage } from '@/components/portal-page';
import { InboxComposer } from '../composer';

async function NewPortalInboxThreadPage() {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  const { tenantId, contactId } = session.user;
  const ctx = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  const [features, instanzName] = await Promise.all([
    readPortalFeatures(ctx),
    readInstanzName(ctx),
  ]);
  if (!features.clientInbox) notFound();

  return (
    <div className="p-4 sm:p-8">
      <Link
        href="/portal/inbox"
        className="mb-5 inline-flex items-center gap-2 text-sm text-brand-700 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Zurück zu Nachrichten
      </Link>
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-bold text-primary [overflow-wrap:anywhere]">
          Nachricht an {instanzName}
        </h1>
        <p className="mb-6 mt-1 text-sm text-muted">
          Für ein weiteres Anliegen beginnen Sie später einfach einen neuen Verlauf.
        </p>
        <section className="card p-5 sm:p-6">
          <InboxComposer mode={{ kind: 'new' }} allowAttachments={features.documentUpload} />
        </section>
      </div>
    </div>
  );
}

export default portalPage(NewPortalInboxThreadPage);
