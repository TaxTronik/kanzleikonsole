// =============================================================================
// /gwg-onboarding?token=… — Mandant füllt selbst aus, ohne Portal-Account
//
// Public-Pfad, geschützt nur durch den Magic-Link-Token. Wizard-UI in
// `OnboardingWizard` (Client-Component). Submit erfolgt via Server-Action,
// die wieder den Token mitprüft.
// =============================================================================

import { headers } from 'next/headers';
import { withSystemContext } from '@taxtronik/db';
import { checkIpOrGlobalLimit, getClientIp } from '@/server/rate-limit';
import { GENERIC_TOKEN_ERROR, loadInviteByRawToken } from '@/server/gwg-onboarding/service';
import { renderNoticeForTenantTx } from '@/server/privacy/service';
import { readResolvedConsentOptionsTx } from '@/server/privacy/consent-catalog';
import { consentDisplayRevision, visibleConsentOptions } from '@/server/privacy/consent-display';
import { draftDocumentIds, loadOnboardingDraftTx } from '@/server/gwg-onboarding/draft';
import { FINALIZED_INVITE_UPLOAD } from '@/server/gwg-onboarding/invite-uploads';
import { OnboardingWizard } from './wizard';
import { leseInstanzNameTx } from '@taxtronik/db/instanz-name';
import { InstanzNameProvider } from '@/components/instanz-name';

export default async function GwgOnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const sp = await searchParams;
  const token = sp.token ?? '';

  // Rate-Limit für den unauthentifizierten Token-Lookup (DB-Lookup + Status-
  // Write pro Request, Muster wie gwg-upload-ip in actions.ts). Bei
  // Überschreitung DIESELBE generische Fehlansicht wie bei ungültigem Token —
  // eine eigene „zu viele Versuche"-Meldung wäre ein Token-Probing-Orakel.
  // Ohne Client-IP gilt nur die großzügige Sturm-Obergrenze (S-03).
  const ip = getClientIp(await headers());
  const rl = await checkIpOrGlobalLimit('gwg-invite-load', ip, { max: 30, windowSec: 600 });
  const result = rl.ok
    ? await loadInviteByRawToken(token)
    : { ok: false as const, error: GENERIC_TOKEN_ERROR };

  if (!result.ok) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-page p-4">
        <div className="card p-8 max-w-md w-full text-center">
          <div className="text-3xl font-bold text-brand-700 mb-1">TaxTronik</div>
          <p className="text-sm text-muted mb-6">GwG-Identifizierung</p>
          <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">{result.error}</div>
        </div>
      </div>
    );
  }

  const { invite } = result;
  // Datenschutzhinweise (Teil A) tenant-spezifisch rendern (System-Kontext:
  // Public-Pfad, nur durch den Token geschützt).
  const privacy = await withSystemContext(invite.tenant.id, async (tx) => {
    const notice = await renderNoticeForTenantTx(tx, invite.tenant.id);
    const consentOptions = notice.complete
      ? await readResolvedConsentOptionsTx(tx, invite.tenant.id)
      : [];
    // Im öffentlichen RSC-Payload erscheinen ausschließlich aktuell
    // angebotene und vollständig auflösbare Optionen. Eine verwaiste
    // Dienstleister-Verknüpfung muss zuerst im ACP repariert werden und darf
    // den Mandanten nicht erst beim finalen Absenden scheitern lassen.
    const visibleOptions = visibleConsentOptions(consentOptions);
    // Zwischenstand (GWG-SELF-ONBOARDING-001): Verweise nur auf finalisierte
    // Uploads dieser Einladung oder Belege des gebundenen Prüfentwurfs.
    const uploads = await tx.document.findMany({
      where: { gwgOnboardingInviteId: invite.inviteId, ...FINALIZED_INVITE_UPLOAD },
      select: { id: true },
    });
    const savedDraft = await loadOnboardingDraftTx(tx, {
      inviteId: invite.inviteId,
      allowedDocumentIds: new Set([
        ...uploads.map((document) => document.id),
        ...draftDocumentIds(invite.draft),
      ]),
    });
    return {
      // E21: Name der Instanz statt „Kanzlei“ (zentrale Quelle, auch für den Kopf).
      instanzName: await leseInstanzNameTx(tx, invite.tenant.id),
      notice,
      consentOptions: visibleOptions,
      displayRevision: consentDisplayRevision(notice, visibleOptions),
      savedDraft,
    };
  });

  if (!privacy.notice.complete) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-page p-4">
        <div className="card p-8 max-w-lg w-full text-center">
          <div className="text-3xl font-bold text-brand-700 mb-1">TaxTronik</div>
          <p className="text-sm text-muted mb-6">{privacy.instanzName} — GwG-Identifizierung</p>
          <div className="rounded-md border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800">
            <p className="font-medium">Das Onboarding ist noch nicht freigegeben.</p>
            <p className="mt-1">
              Die Datenschutzhinweise von {privacy.instanzName} sind noch unvollständig. Bitte
              wenden Sie sich an {privacy.instanzName}; dort müssen die Pflichtangaben ergänzt
              werden.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface-page py-12 px-4">
      <div className="max-w-3xl mx-auto">
        <div className="text-center mb-8">
          <div className="text-3xl font-bold text-brand-700 mb-1">TaxTronik</div>
          <p className="text-sm text-muted">{privacy.instanzName} — GwG-Identifizierung</p>
        </div>
        <InstanzNameProvider name={privacy.instanzName}>
          <OnboardingWizard
            token={token}
            inviteName={invite.inviteName}
            client={invite.client}
            initialDraft={invite.draft}
            savedDraft={privacy.savedDraft}
            noticeBody={privacy.notice.body}
            noticeVersion={privacy.notice.version}
            consentOptions={privacy.consentOptions}
            consentDisplayRevision={privacy.displayRevision}
          />
        </InstanzNameProvider>
      </div>
    </div>
  );
}
