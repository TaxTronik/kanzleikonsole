// =============================================================================
// /staff/clients/onboarding/[id] — Wizard-Schritte 2 bis n
//
// Schritt wird über ?step= gewählt. Bestimmte Schritte verlinken auf
// bestehende Seiten (Vollmacht, Anforderung), weil die dort vollständige
// Editoren haben — der Wizard tracked nur den Fortschritt.
// =============================================================================

import type { Client, GwgCheck } from '@prisma/client';
import { redirect, notFound } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import {
  ArrowLeft,
  Wand2,
  ShieldCheck,
  ScrollText,
  Inbox,
  Check,
  ExternalLink,
} from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { canAccessClient } from '@/server/auth/rbac';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { readModules } from '@/server/settings/modules';
import { contactRevision } from '@/server/clients/contacts';
import { isGwgProfessionallyReviewed } from '@/server/gwg/professional-review';
import {
  gwgInviteBlocker,
  isDestroyedGwgInvite,
  isRunningMandate,
  type GwgInviteBlocker,
} from '@/server/gwg-onboarding/invite-availability';
import type { InviteIdentitySource } from '@/server/gwg-onboarding/invite-identity';
import { loadInviteUploadedDocumentsTx } from '@/server/gwg-onboarding/invite-uploads';
import { Stepper } from '../stepper';
import { stepsForTenant, type StepKey } from '../steps';
import {
  onboardingAddContactAction,
  onboardingSkipAction,
  onboardingCompleteAction,
} from './actions';
import {
  GwgSubmissionSummary,
  type GwgSubmissionSummaryData,
} from '@/components/gwg-submission-summary';
import { QuickRequestDialog } from '@/components/quick-request-dialog';
import { createQuickRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { ActionForm } from '@/components/action-form';
import { LoginLinkNotice } from '@/components/contact-invite-feedback';
import {
  domainLabel,
  effectiveGwgInviteStatus,
  GWG_INVITE_STATUS_LABELS,
} from '@/lib/domain-labels';
import { loginLinkDeliveryOf } from '@/lib/login-link-delivery';
import { OnboardingContactForm } from './contact-form';
import { GwgInviteForm, GwgOfficeCaptureForm } from './gwg-step-forms';
import { GwgConflictNotice } from '../../[id]/gwg/conflict-notice';
import { FormRevision } from '@/components/form-revision';
import { readRequestCreationOptionsTx } from '@/server/request-creation-options';
import { loadMailDeliveryTx } from '@/server/mail/delivery-status';
import { MailDeliveryStatusList } from '@/components/mail-delivery-status';
import type { MailDeliverySummary } from '@/lib/mail-delivery-status';
import type {
  RequestFormTemplateOption,
  RequestTemplateOption,
} from '@/components/requests/new-request-form';

interface Search {
  step?: string;
  /** Ausgang des im Kontaktschritt angeforderten Login-Links. */
  loginLink?: string;
}

const VALID_STEPS: StepKey[] = ['contact', 'gwg', 'poa', 'first_request', 'done'];

// Zod-Feldname → Element-ID für die verlinkte Fehlerzusammenfassung.
const CONTACT_FIELD_IDS: Record<string, string> = {
  fullName: 'fullName',
  email: 'email',
  phone: 'phone',
  role: 'role',
};
/** F-08: Zustellstatus der Einladungsmail statt pauschal „versendet". */
async function loadInviteMailTx(
  tx: TxClient,
  invite: { id: string } | null,
): Promise<MailDeliverySummary[]> {
  if (!invite) return [];
  const mail = await loadMailDeliveryTx(tx, {
    resourceType: 'gwg_onboarding_invite',
    resourceIds: [invite.id],
  });
  return mail.get(invite.id) ?? [];
}

function parseStep(s: string | undefined): StepKey {
  if (s && (VALID_STEPS as string[]).includes(s)) return s as StepKey;
  return 'contact';
}

export default async function OnboardingStepPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const session = await requireStaffPage();
  const { id } = await params;
  // Wizard liegt außerhalb von clients/[id]/ — der Layout-Guard greift hier
  // nicht, daher eigener Vertraulich-/RESTRICTED-Check.
  if (!(await canAccessClient(session, id))) redirect('/staff/clients?denied=1');
  const sp = await searchParams;
  const step = parseStep(sp.step);
  const loginLink = loginLinkDeliveryOf(sp.loginLink);
  const { tenantId, staffId } = session.user;

  const [modules, data] = await Promise.all([
    readModules({ tenantId, actorId: staffId, actorType: 'STAFF' }),
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
      const client = await tx.client.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          kind: true,
          street: true,
          postalCode: true,
          city: true,
          countryIso: true,
          allowActive: true,
          onboardingCompletedAt: true,
          mandateEndedAt: true,
          anonymizedAt: true,
        },
      });
      if (!client) return null;
      const [contactCount, latestInvite, gwgCheck, poaCount, requestCount, requestCreationOptions] =
        await Promise.all([
          tx.clientContact.count({ where: { clientId: id, active: true } }),
          tx.gwgOnboardingInvite.findFirst({
            where: { clientId: id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              inviteEmail: true,
              inviteName: true,
              cancellationReason: true,
              status: true,
              createdAt: true,
              expiresAt: true,
              submittedAt: true,
              gwgCheck: { select: { destroyedAt: true } },
            },
          }),
          tx.gwgCheck.findFirst({
            where: { clientId: id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            include: {
              beneficialOwners: { orderBy: { createdAt: 'asc' } },
              representatives: { select: { id: true, linkedBeneficialOwnerId: true } },
              idDocuments: {
                where: { supersededAt: null },
                orderBy: { createdAt: 'asc' },
                include: { document: true },
              },
            },
          }),
          tx.powerOfAttorney.count({ where: { clientId: id } }),
          tx.request.count({ where: { clientId: id } }),
          // Bei deaktiviertem Vollmachtsmodul wird `poa` weiter unten direkt
          // auf `first_request` abgebildet. Die Vorlagen müssen deshalb schon
          // für beide möglichen Roh-Schritte bereitstehen.
          step === 'first_request' || step === 'poa'
            ? readRequestCreationOptionsTx(tx)
            : Promise.resolve({
                requestTemplates: [],
                requestFormTemplates: [],
                templatesLimited: false,
                formTemplatesLimited: false,
              }),
        ]);
      const gwgInvite = latestInvite && !isDestroyedGwgInvite(latestInvite) ? latestInvite : null;
      // D-08: Uploads der Einladung über document.gwg_onboarding_invite_id.
      const uploadedDocuments = gwgInvite
        ? await loadInviteUploadedDocumentsTx(tx, { clientId: id, inviteId: gwgInvite.id })
        : [];
      const firstContact = await tx.clientContact.findFirst({
        where: { clientId: id, active: true },
        orderBy: { createdAt: 'asc' },
        select: { id: true, fullName: true, email: true, phone: true, role: true },
      });
      const gwgInviteMail = await loadInviteMailTx(tx, gwgInvite);
      return {
        client,
        contactCount,
        latestInviteId: latestInvite?.id ?? '',
        gwgInvite,
        gwgInviteMail,
        gwgCheck,
        poaCount,
        requestCount,
        requestCreationOptions,
        firstContact,
        uploadedDocuments,
      };
    }),
  ]);

  if (!data) notFound();
  const {
    client,
    contactCount,
    latestInviteId,
    gwgInvite,
    gwgInviteMail,
    poaCount,
    requestCount,
    requestCreationOptions,
    firstContact,
    uploadedDocuments,
  } = data;
  // Eine vernichtete Prüfung ist weder Einreichung noch Freigabe (GWG-RETENTION-DESTRUCTION-001).
  const gwgCheck = data.gwgCheck?.destroyedAt ? null : data.gwgCheck;
  const gwgSummary: GwgSubmissionSummaryData = {
    client: {
      name: client.name,
      kind: client.kind,
      street: client.street,
      postalCode: client.postalCode,
      city: client.city,
      countryIso: client.countryIso,
      allowActive: client.allowActive,
    },
    invite: gwgInvite
      ? {
          inviteName: gwgInvite.inviteName,
          inviteEmail: gwgInvite.inviteEmail,
          status: gwgInvite.status,
          createdAt: gwgInvite.createdAt.toISOString(),
          expiresAt: gwgInvite.expiresAt.toISOString(),
          submittedAt: gwgInvite.submittedAt?.toISOString() ?? null,
          cancellationReason: gwgInvite.cancellationReason,
        }
      : null,
    owners:
      gwgCheck?.beneficialOwners.map((o) => ({
        id: o.id,
        fullName: o.fullName,
        birthDate: o.birthDate?.toISOString() ?? null,
        birthPlace: o.birthPlace,
        nationality: o.nationality,
        residence: o.residence,
        ownershipPct: o.ownershipPct?.toString() ?? null,
        isPep: o.isPep,
        notes: o.notes,
      })) ?? [],
    idDocuments:
      gwgCheck?.idDocuments.map((d) => ({
        id: d.id,
        type: d.type,
        ownerName: d.ownerName,
        number: d.number,
        issuedBy: d.issuedBy,
        issueDate: d.issueDate?.toISOString() ?? null,
        expiryDate: d.expiryDate?.toISOString() ?? null,
        notes: d.notes,
        document: d.document
          ? {
              id: d.document.id,
              title: d.document.title,
              createdAt: d.document.createdAt.toISOString(),
            }
          : null,
      })) ?? [],
    uploadedDocuments: uploadedDocuments.map((d) => ({
      id: d.id,
      title: d.title,
      createdAt: d.createdAt.toISOString(),
    })),
  };

  const steps = stepsForTenant(modules);
  const hasGwgSubmission = Boolean(
    gwgInvite?.submittedAt || gwgCheck || gwgSummary.uploadedDocuments.length > 0,
  );
  const gwgProfessionallyReviewed = isGwgProfessionallyReviewed(gwgCheck);
  const doneKeys = new Set<StepKey>();
  doneKeys.add('master_data'); // sind wir hier, ist der Mandant da
  if (contactCount > 0) doneKeys.add('contact');
  if (gwgProfessionallyReviewed) doneKeys.add('gwg');
  if (poaCount > 0) doneKeys.add('poa');
  if (requestCount > 0) doneKeys.add('first_request');
  if (client.onboardingCompletedAt) doneKeys.add('done');

  // Falls Modul deaktiviert: PoA-Schritt überspringen
  let activeStep: StepKey = client.onboardingCompletedAt && !sp.step ? 'done' : step;
  if (activeStep === 'poa' && modules.poaMode === 'OFF') {
    activeStep = 'first_request';
  }
  const activeStepIndex = steps.findIndex((entry) => entry.key === activeStep);
  const previousStep = activeStepIndex > 0 ? steps[activeStepIndex - 1] : undefined;

  return (
    <div className="p-8 max-w-3xl">
      <Link href={`/staff/clients/${client.id}`} className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zur Mandantenakte
      </Link>

      <div className="mb-6">
        <h1 className="page-title">
          <Wand2 className="h-6 w-6 text-brand-600" />
          Onboarding: {client.name}
        </h1>
        <p className="text-muted text-sm">Restliche Schritte zum vollständigen Erstkontakt.</p>
      </div>

      <Stepper steps={steps} currentKey={activeStep} doneKeys={doneKeys} clientId={client.id} />

      {previousStep && previousStep.key !== 'master_data' && (
        <Link
          href={`/staff/clients/onboarding/${client.id}?step=${previousStep.key}`}
          className="btn-secondary mb-4 inline-flex text-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Zurück: {previousStep.label}
        </Link>
      )}

      {activeStep === 'contact' && (
        <ContactStep clientId={client.id} contact={firstContact} allowActive={client.allowActive} />
      )}

      {activeStep === 'gwg' && (
        <div className="space-y-4">
          {loginLink && <LoginLinkNotice delivery={loginLink} />}
          {/* Ein neues Objekt je Serverantwort kennzeichnet den Seitenstand. */}
          <GwgConflictNotice page={{ latestInviteId }}>
            <GwgStep
              clientId={client.id}
              defaultName={firstContact?.fullName ?? ''}
              defaultEmail={firstContact?.email ?? ''}
              latestInviteId={latestInviteId}
              existingInvite={gwgInvite}
              hasSubmission={hasGwgSubmission}
              professionallyReviewed={gwgProfessionallyReviewed}
              inviteBlocked={
                gwgProfessionallyReviewed ? null : blockedInviteNotice(client, data.gwgCheck)
              }
            />
          </GwgConflictNotice>
          {(gwgInvite || gwgCheck || gwgSummary.uploadedDocuments.length > 0) && (
            <GwgSubmissionSummary data={gwgSummary} title="Aktueller Stand der GwG-Einreichung" />
          )}
        </div>
      )}

      {activeStep === 'poa' && modules.poaMode !== 'OFF' && (
        <PoaStep clientId={client.id} poaCount={poaCount} nextStep="first_request" />
      )}

      {activeStep === 'first_request' && (
        <FirstRequestStep
          client={client}
          requestCount={requestCount}
          templates={requestCreationOptions.requestTemplates}
          formTemplates={requestCreationOptions.requestFormTemplates}
          templatesLimited={requestCreationOptions.templatesLimited}
          formTemplatesLimited={requestCreationOptions.formTemplatesLimited}
        />
      )}

      {activeStep === 'done' && (
        <DoneStep
          clientId={client.id}
          summary={{
            contactCount,
            hasGwgInvite: Boolean(gwgInvite),
            gwgInviteMail,
            poaCount,
            requestCount,
            allowActive: client.allowActive,
            gwgProfessionallyReviewed,
            onboardingCompletedAt: client.onboardingCompletedAt,
          }}
        />
      )}
    </div>
  );
}

// ----- Step Components --------------------------------------------------------

function ContactStep({
  clientId,
  contact,
  allowActive,
}: {
  clientId: string;
  contact: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    role: string | null;
  } | null;
  allowActive: boolean;
}) {
  const contactFormId = `onboarding-contact-${clientId}`;

  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-1">Ansprechpartner + Portal-Zugang</h2>
      <p className="text-xs text-muted mb-4">
        Mindestens ein Ansprechpartner ermöglicht später Portal-Login, Anforderungen und
        Magic-Link-Mails.
      </p>
      <OnboardingContactForm
        id={contactFormId}
        action={onboardingAddContactAction}
        fieldIds={CONTACT_FIELD_IDS}
      >
        <input type="hidden" name="clientId" value={clientId} />
        <input type="hidden" name="prefilledContactId" value={contact?.id ?? ''} />
        <FormRevision
          name="prefilledRevision"
          revision={contact ? contactRevision(contact) : ''}
          result={null}
        />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="fullName">
              Name <span className="text-red-600">*</span>
            </label>
            <input
              id="fullName"
              name="fullName"
              type="text"
              required
              maxLength={200}
              defaultValue={contact?.fullName ?? ''}
              className="input"
            />
          </div>
          <div>
            <label className="label" htmlFor="email">
              E-Mail <span className="text-red-600">*</span>
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              maxLength={255}
              defaultValue={contact?.email ?? ''}
              className="input"
            />
          </div>
          <div>
            <label className="label" htmlFor="phone">
              Telefon
            </label>
            <input
              id="phone"
              name="phone"
              type="tel"
              maxLength={50}
              defaultValue={contact?.phone ?? ''}
              className="input"
            />
          </div>
          <div>
            <label className="label" htmlFor="role">
              Rolle
            </label>
            <input
              id="role"
              name="role"
              type="text"
              maxLength={80}
              defaultValue={contact?.role ?? ''}
              className="input"
              placeholder='z. B. „Geschäftsführer"'
            />
          </div>
        </div>
        <label
          className={
            allowActive
              ? 'flex items-center gap-2 text-sm'
              : 'flex items-start gap-2 text-sm text-muted'
          }
        >
          <input
            type="checkbox"
            name="sendPortalInvite"
            defaultChecked={allowActive}
            disabled={!allowActive}
            className="h-4 w-4 rounded border-strong text-brand-600 disabled:opacity-40 mt-0.5"
          />
          <span>
            Magic-Link für Portal-Zugang jetzt versenden
            {!allowActive && (
              <span className="block text-xs text-muted mt-0.5">
                Erst nach abgeschlossener GwG-Verifikation möglich. Im nächsten Schritt wird der
                GwG-Onboarding-Link versendet.
              </span>
            )}
          </span>
        </label>
      </OnboardingContactForm>
      <div className="flex justify-end gap-2 pt-3 mt-4 border-t border-subtle">
        <SkipButton clientId={clientId} next="gwg" label="Überspringen" />
        <button type="submit" form={contactFormId} className="btn-primary text-sm">
          Anlegen &amp; weiter
        </button>
      </div>
    </div>
  );
}

interface BlockedInviteNotice {
  text: string;
  /** Beschriftung des Wegs zur GwG-Prüfung. */
  link: string;
}

const NEW_CYCLE = 'Neuen Prüfzyklus starten';
const BLOCKED_INVITE: Record<
  Exclude<GwgInviteBlocker, 'CLOSED'> | 'REJECTED' | 'EXPIRED' | 'UNREVIEWED',
  BlockedInviteNotice
> = {
  MANDATE_ENDED: {
    text: 'Das Mandat ist beendet. Einladungen setzen ein laufendes Mandat voraus.',
    link: 'GwG-Prüfung öffnen',
  },
  DESTROYED: {
    text: 'Die letzte GwG-Prüfung wurde vernichtet. Eine Einladung ist erst mit einer neuen Prüfung möglich. Beginnen Sie sie in der GwG-Prüfung oder erfassen Sie die Angaben selbst.',
    link: 'Neue Prüfung beginnen',
  },
  IN_REVIEW: {
    text: 'Die GwG-Prüfung ist zur Freigabe eingereicht. Eine Einladung ist erst wieder möglich, wenn eine Änderung sie in den Entwurf zurücksetzt.',
    link: 'Einreichung prüfen',
  },
  AMBIGUOUS_IDENTITY: {
    text: 'Für mindestens eine Person sind mehrere aktuelle Ausweise hinterlegt. Ordnen Sie in der GwG-Prüfung nicht zugeordnete Ausweise ihrer Person zu und legen Sie je Person einen Ausweis als aktuell fest; danach ist eine Einladung möglich.',
    link: 'GwG-Prüfung öffnen',
  },
  TOO_MANY_IDENTITY_FILES: {
    text: 'Mindestens ein aktueller Ausweis hat mehr als zwei Dateien. Entfernen Sie in der GwG-Prüfung die Zuordnung der überzähligen Datei; danach ist eine Einladung möglich.',
    link: 'GwG-Prüfung öffnen',
  },
  REJECTED: {
    text: 'Die letzte GwG-Prüfung wurde abgelehnt. Eine Einladung ist erst mit einem neuen Prüfzyklus möglich.',
    link: NEW_CYCLE,
  },
  EXPIRED: {
    text: 'Die letzte GwG-Prüfung ist abgelaufen. Eine Einladung ist erst mit einem neuen Prüfzyklus möglich.',
    link: NEW_CYCLE,
  },
  UNREVIEWED: {
    text: 'Der historische VERIFIED-Status enthält keinen vollständigen, dokumentierten Berufsträger-Review. Bitte öffnen Sie das GwG-Modul und starten Sie einen neuen Prüfzyklus; erst dessen Freigabe erfüllt den Pflichtschritt.',
    link: NEW_CYCLE,
  },
};

/** Warum der GwG-Schritt keine Einladung anbietet und wie es stattdessen weitergeht. */
function blockedInviteNotice(
  client: Pick<Client, 'id' | 'kind' | 'name' | 'mandateEndedAt' | 'anonymizedAt'>,
  check: (GwgCheck & InviteIdentitySource) | null,
): BlockedInviteNotice | null {
  const blocker = gwgInviteBlocker(isRunningMandate(client), client, check);
  if (blocker !== 'CLOSED') return blocker && BLOCKED_INVITE[blocker];
  if (check?.status === 'REJECTED') return BLOCKED_INVITE.REJECTED;
  const expired =
    check?.status !== 'VERIFIED' || (check.validUntil && check.validUntil < new Date());
  return expired ? BLOCKED_INVITE.EXPIRED : BLOCKED_INVITE.UNREVIEWED;
}

function GwgStep({
  clientId,
  defaultName,
  defaultEmail,
  latestInviteId,
  existingInvite,
  hasSubmission,
  professionallyReviewed,
  inviteBlocked,
}: {
  clientId: string;
  defaultName: string;
  defaultEmail: string;
  /** Zuletzt ausgestellte Einladung, auch wenn sie mit ihrer Prüfung vernichtet ist. */
  latestInviteId: string;
  existingInvite: {
    inviteEmail: string;
    status: string;
    expiresAt: Date;
  } | null;
  hasSubmission: boolean;
  professionallyReviewed: boolean;
  inviteBlocked: BlockedInviteNotice | null;
}) {
  const sendFormId = `gwg-send-${clientId}`;
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-1 flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-brand-600" />
        GwG-Onboarding starten
      </h2>
      <p className="text-xs text-muted mb-4">
        Der Mandant erhält per Mail einen Link zum Self-Service-GwG-Formular. Erst nach
        verifizierter Identitätsprüfung wird der Mandant intern auf <em>aktiv</em> geschaltet.
      </p>
      {!professionallyReviewed && <GwgOfficeCaptureForm clientId={clientId} />}

      {existingInvite && (
        <div className="mb-4 p-3 rounded-md bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-200">
          GwG-Einladung bereits an {existingInvite.inviteEmail} verschickt (Status:{' '}
          {domainLabel(
            GWG_INVITE_STATUS_LABELS,
            effectiveGwgInviteStatus(existingInvite.status, existingInvite.expiresAt),
          )}
          ).
        </div>
      )}

      {inviteBlocked && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          {inviteBlocked.text}
        </div>
      )}

      {!professionallyReviewed && !inviteBlocked && (
        <GwgInviteForm
          id={sendFormId}
          clientId={clientId}
          latestInviteId={latestInviteId}
          defaultName={defaultName}
          defaultEmail={defaultEmail}
        />
      )}
      <div className="flex justify-end gap-2 pt-3 mt-4 border-t border-subtle">
        {professionallyReviewed ? (
          <SkipButton clientId={clientId} next="poa" label="Weiter" />
        ) : inviteBlocked || hasSubmission ? (
          <>
            <SkipButton clientId={clientId} next="poa" label="Später weiter" />
            <Link
              href={`/staff/clients/${clientId}/gwg?from=onboarding`}
              className="btn-primary text-sm"
            >
              {inviteBlocked?.link ?? 'Einreichung prüfen'}
            </Link>
          </>
        ) : existingInvite ? (
          <SkipButton clientId={clientId} next="poa" label="Weiter" />
        ) : null}
        {!professionallyReviewed && !inviteBlocked && (
          <button
            type="submit"
            form={sendFormId}
            className={existingInvite ? 'btn-secondary text-sm' : 'btn-primary text-sm'}
          >
            {existingInvite ? 'Erneut senden' : 'Einladung senden'}
          </button>
        )}
      </div>
    </div>
  );
}

function PoaStep({
  clientId,
  poaCount,
  nextStep,
}: {
  clientId: string;
  poaCount: number;
  nextStep: string;
}) {
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-1 flex items-center gap-2">
        <ScrollText className="h-4 w-4 text-brand-600" />
        Vollmacht erstellen
      </h2>
      <p className="text-xs text-muted mb-4">
        Optional. Die Vollmacht wird im Vollmachten-Modul angelegt und signiert — der Wizard wartet
        hier nicht auf eine Unterschrift.
      </p>
      {poaCount > 0 ? (
        <div className="mb-4 p-3 rounded-md bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-200 inline-flex items-center gap-1">
          <Check className="h-3 w-3" /> {poaCount} Vollmacht{poaCount === 1 ? '' : 'en'} angelegt.
        </div>
      ) : null}
      <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
        <SkipButton
          clientId={clientId}
          next={nextStep}
          label={poaCount > 0 ? 'Weiter' : 'Überspringen'}
        />
        <Link
          href={`/staff/poa/new?clientId=${clientId}&from=onboarding`}
          className="btn-primary text-sm inline-flex items-center gap-1"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Vollmacht anlegen
        </Link>
      </div>
    </div>
  );
}

function FirstRequestStep({
  client,
  requestCount,
  templates,
  formTemplates,
  templatesLimited,
  formTemplatesLimited,
}: {
  client: {
    id: string;
    name: string;
    allowActive: boolean;
  };
  requestCount: number;
  templates: RequestTemplateOption[];
  formTemplates: RequestFormTemplateOption[];
  templatesLimited: boolean;
  formTemplatesLimited: boolean;
}) {
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-1 flex items-center gap-2">
        <Inbox className="h-4 w-4 text-brand-600" />
        Erste Anforderung
      </h2>
      <p className="text-xs text-muted mb-4">
        Z. B. Eröffnungsbilanz-Belege, Verträge oder Zugangsdaten. Anforderung erscheint im Portal
        des Mandanten.
      </p>
      {requestCount > 0 ? (
        <div className="mb-4 p-3 rounded-md bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-200 inline-flex items-center gap-1">
          <Check className="h-3 w-3" /> {requestCount} Anforderung{requestCount === 1 ? '' : 'en'}{' '}
          angelegt.
        </div>
      ) : null}
      {client.allowActive ? (
        <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
          <SkipButton
            clientId={client.id}
            next="done"
            label={requestCount > 0 ? 'Weiter' : 'Überspringen'}
          />
          <QuickRequestDialog
            createAction={createQuickRequestAction}
            requestId={randomUUID()}
            client={{
              id: client.id,
              name: client.name,
              datevNo: null,
              addisonNo: null,
              allowActive: client.allowActive,
            }}
            templates={templates}
            formTemplates={formTemplates}
            templatesLimited={templatesLimited}
            formTemplatesLimited={formTemplatesLimited}
            buttonLabel="Anforderung anlegen"
            buttonClassName="btn-primary text-sm"
          />
        </div>
      ) : (
        // Kein toter, ausgegrauter Knopf: der Schritt kennt den Grund und
        // führt direkt zur fehlenden GwG-Prüfung.
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-subtle">
          <p className="text-xs text-amber-700">
            Eine Portal-Anforderung ist erst nach abgeschlossener GwG-Prüfung möglich.
          </p>
          <div className="flex shrink-0 gap-2">
            <SkipButton clientId={client.id} next="done" label="Überspringen" />
            <Link
              href={`/staff/clients/${client.id}/gwg?from=onboarding`}
              className="btn-primary text-sm"
            >
              GwG-Prüfung öffnen
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function DoneStep({
  clientId,
  summary,
}: {
  clientId: string;
  summary: {
    contactCount: number;
    hasGwgInvite: boolean;
    gwgInviteMail: MailDeliverySummary[];
    poaCount: number;
    requestCount: number;
    allowActive: boolean;
    gwgProfessionallyReviewed: boolean;
    onboardingCompletedAt: Date | null;
  };
}) {
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-1 flex items-center gap-2">
        <Check className="h-4 w-4 text-emerald-600" />
        Onboarding abschließen
      </h2>
      <p className="text-xs text-muted mb-4">
        Übersicht der angelegten Daten. Du kannst jederzeit zurück zu einem Schritt navigieren.
      </p>

      <ul className="text-sm space-y-2 mb-6">
        <li className="flex items-center justify-between">
          <span>Ansprechpartner</span>
          <span className="text-secondary">{summary.contactCount}</span>
        </li>
        <li className="flex items-center justify-between">
          <span>Onboarding-Abschluss</span>
          <span className="text-secondary">
            {summary.onboardingCompletedAt ? 'Bereits abgeschlossen' : 'Noch zu bestätigen'}
          </span>
        </li>
        <li className="flex items-center justify-between">
          <span>GwG-Einladung versendet</span>
          <div className="text-secondary text-right">
            {summary.hasGwgInvite ? 'Ja' : 'Nein'}
            <MailDeliveryStatusList summaries={summary.gwgInviteMail} />
          </div>
        </li>
        <li className="flex items-center justify-between">
          <span>Vollmachten angelegt</span>
          <span className="text-secondary">{summary.poaCount}</span>
        </li>
        <li className="flex items-center justify-between">
          <span>Anforderungen angelegt</span>
          <span className="text-secondary">{summary.requestCount}</span>
        </li>
        <li className="flex items-center justify-between">
          <span>Mandant intern aktiv</span>
          <span className="text-secondary">
            {summary.allowActive ? 'Ja' : 'Nein (wartet auf GwG-Verifikation)'}
          </span>
        </li>
        <li className="flex items-center justify-between">
          <span>GwG-Snapshot durch Berufsträger freigegeben</span>
          <span className="text-secondary">
            {summary.gwgProfessionallyReviewed ? 'Ja' : 'Nein'}
          </span>
        </li>
      </ul>

      {!summary.onboardingCompletedAt && !summary.allowActive && (
        <p className="text-xs text-amber-700 mb-4">
          Die GwG-Prüfung ist noch nicht durch den verantwortlichen Berufsträger freigegeben. Eine
          Einladung allein schließt diesen Pflichtschritt nicht ab.
        </p>
      )}

      {summary.onboardingCompletedAt ? (
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-subtle">
          <p className="text-xs text-emerald-700">
            Das Erst-Onboarding ist historisch und auditierbar abgeschlossen.
          </p>
          <Link href={`/staff/clients/${clientId}`} className="btn-primary text-sm">
            Zur Mandantenakte
          </Link>
        </div>
      ) : summary.contactCount === 0 ? (
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-subtle">
          <p className="text-xs text-amber-700">
            Zum Abschluss wird mindestens ein aktiver Ansprechpartner benötigt.
          </p>
          <Link
            href={`/staff/clients/onboarding/${clientId}?step=contact`}
            className="btn-primary text-sm"
          >
            Ansprechpartner erfassen
          </Link>
        </div>
      ) : summary.allowActive && summary.gwgProfessionallyReviewed ? (
        <ActionForm action={onboardingCompleteAction}>
          <input type="hidden" name="clientId" value={clientId} />
          <div className="flex justify-end pt-3 border-t border-subtle">
            <button type="submit" className="btn-primary text-sm">
              Onboarding abschließen &amp; zur Mandantenakte
            </button>
          </div>
        </ActionForm>
      ) : (
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-subtle">
          <p className="text-xs text-amber-700">
            Erst nach ausdrücklicher Prüfung und Freigabe des vollständigen GwG-Snapshots durch den
            verantwortlichen Berufsträger kann das Onboarding abgeschlossen werden.
          </p>
          <Link
            href={`/staff/clients/${clientId}/gwg?from=onboarding`}
            className="btn-primary text-sm"
          >
            GwG-Prüfung öffnen
          </Link>
        </div>
      )}
    </div>
  );
}

function SkipButton({ clientId, next, label }: { clientId: string; next: string; label: string }) {
  return (
    <ActionForm action={onboardingSkipAction} errorDisplay="inline" className="inline">
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="next" value={next} />
      <button type="submit" className="btn-secondary text-sm">
        {label}
      </button>
    </ActionForm>
  );
}
