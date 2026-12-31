import { Stage } from '@/components/stage';
import { fmtDateTimeShort } from '@/lib/fmt';
import { effectiveGwgInviteStatus } from '@/lib/domain-labels';
import {
  gwgInviteBlocker,
  isRunningMandate,
  type GwgInviteBlocker,
} from '@/server/gwg-onboarding/invite-availability';
import { InviteSection } from './invite-section';
import type { GwgPageModel } from './gwg-page-model';
import type { GwgPageData } from './gwg-page-data';

const NEW_CYCLE_FIRST =
  'Starten Sie zuerst unten einen neuen Änderungs- oder Wiederholungszyklus; die Einladung wird anschließend exakt an dessen Entwurf gebunden.';
/** Warum gerade keine Einladung möglich ist. */
const DISABLED_REASONS: Record<GwgInviteBlocker, string> = {
  MANDATE_ENDED: 'Das Mandat ist beendet. Einladungen setzen ein laufendes Mandat voraus.',
  DESTROYED: NEW_CYCLE_FIRST,
  IN_REVIEW:
    'Die Prüfung ist bereits eingereicht. Änderungen müssen sie zuerst wieder in den Entwurf zurücksetzen.',
  CLOSED: NEW_CYCLE_FIRST,
  AMBIGUOUS_IDENTITY:
    'Für mindestens eine Person sind mehrere aktuelle Ausweise hinterlegt. Ordnen Sie unten zuerst nicht zugeordnete Ausweise ihrer Person zu und legen Sie je Person einen Ausweis als aktuell fest.',
  TOO_MANY_IDENTITY_FILES:
    'Mindestens ein aktueller Ausweis hat mehr als zwei Dateien. Wählen Sie unten bei diesem Ausweis zuerst „Bearbeiten“ und entfernen Sie die Zuordnung der überzähligen Datei; sie bleibt in der Mandantenakte.',
  PRIVACY_INCOMPLETE:
    'Die Datenschutzangaben der Kanzlei sind unvollständig; das Formular bliebe für den Mandanten gesperrt. Eine Einladung ist möglich, sobald sie unter Administration → Datenschutz ergänzt sind.',
};

export function GwgInvitation({ model, data }: { model: GwgPageModel; data: GwgPageData }) {
  const { client, check, gwgSteps, eingereicht, openInvites, latestInvite } = model;
  const { contacts, invites, latestInviteId, inviteMail, privacyComplete } = data;
  const blocker = gwgInviteBlocker(isRunningMandate(client), client, check, privacyComplete);
  const now = new Date();
  const latestExpired =
    latestInvite &&
    effectiveGwgInviteStatus(latestInvite.status, latestInvite.expiresAt, now) === 'EXPIRED';
  return (
    <div className="mb-6">
      <Stage
        num={1}
        state={check ? gwgSteps[0]!.state : 'active'}
        title="Einladung an den Mandanten"
        sub="Mandant füllt Stammdaten und Ausweis-Fotos selbst aus — ohne Login."
        badge={
          eingereicht ? (
            <span className="badge badge-green">Eingereicht</span>
          ) : openInvites > 0 ? (
            <span className="badge badge-yellow">
              {openInvites} {openInvites === 1 ? 'Einladung' : 'Einladungen'} offen
            </span>
          ) : (
            <span className="badge badge-gray">Keine Einladung</span>
          )
        }
      >
        {latestInvite && (
          <dl className="mb-4 grid grid-cols-1 gap-3 rounded-md border border-default bg-surface-raised p-3 md:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">Eingeladen</dt>
              <dd className="text-sm font-medium text-primary">
                {latestInvite.inviteName} · {latestInvite.inviteEmail}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Gültig bis</dt>
              <dd className="text-sm font-medium text-primary">
                {latestInvite.expiresAt ? fmtDateTimeShort(new Date(latestInvite.expiresAt)) : '—'}
                {latestExpired && ' · abgelaufen'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Übermittelt</dt>
              <dd className="text-sm font-medium text-primary">
                {latestInvite.submittedAt
                  ? fmtDateTimeShort(new Date(latestInvite.submittedAt))
                  : '—'}
              </dd>
            </div>
          </dl>
        )}
        <InviteSection
          clientId={client.id}
          clientName={client.name}
          gwgCheckId={blocker ? undefined : check?.id}
          disabledReason={blocker ? DISABLED_REASONS[blocker] : undefined}
          contacts={contacts}
          latestInviteId={latestInviteId}
          invites={invites.map((i) => ({
            id: i.id,
            inviteName: i.inviteName,
            inviteEmail: i.inviteEmail,
            status: effectiveGwgInviteStatus(i.status, i.expiresAt, now),
            createdAt: i.createdAt.toISOString(),
            expiresAt: i.expiresAt.toISOString(),
            submittedAt: i.submittedAt?.toISOString() ?? null,
            mailDelivery: inviteMail.get(i.id) ?? [],
          }))}
        />
      </Stage>
    </div>
  );
}
