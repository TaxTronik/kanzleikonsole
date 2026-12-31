import Link from 'next/link';
import { ChevronDown, Download, FileText, Inbox, Mail, Paperclip, Plus } from 'lucide-react';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { staffActionGuard } from '@/server/actions/staff-action';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { accessibleClientsWhereFor, isStaffAdmin } from '@/server/auth/rbac';
import {
  connectMicrosoft,
  importAttachment,
  replaceMailboxSecret,
  saveMailbox,
  setMailboxEnabled,
} from './actions';
import { ActionForm } from '@/components/action-form';
import { OffsetPagination } from '@/components/offset-pagination';
import { clampListPage, parseListPage } from '@/lib/list-page';
import { suggestInboundClientsTx } from '@/server/mailbox/suggestions';
import { loadMailboxDocumentTypesTx } from '@/server/mailbox/document-types';
import { loadClientPickerOptionsTx } from '@/server/clients/picker';
import { ClientCombobox } from '@/components/ui/client-combobox';
import type { ClientPickerFilter } from '@/lib/client-picker';
import {
  domainLabel,
  INBOUND_ATTACHMENT_STATUS_LABELS,
  INBOUND_MESSAGE_STATUS_LABELS,
} from '@/lib/domain-labels';
import { fmtBytes, fmtDateTimeMedium } from '@/lib/fmt';

// Ablage nur in zugängliche, aktive, nicht beendete und nicht anonymisierte
// Mandate — dieselbe Schranke wie importAttachment.
const MAILBOX_CLIENT_FILTERS: ClientPickerFilter[] = ['active', 'notEnded', 'notAnonymized'];

const PAGE_SIZE = 50;

/** Geprüfte Anhänge, die noch einem Mandanten zugeordnet werden müssen. */
const OPEN_ATTACHMENT_STATUS = ['CLEAN', 'IMPORTING'];

// Zod-Feldname → Element-ID für die verlinkte Fehlerzusammenfassung.
const MAILBOX_FIELD_IDS: Record<string, string> = {
  name: 'mailbox-name',
  provider: 'mailbox-provider',
  host: 'mailbox-host',
  port: 'mailbox-port',
  username: 'mailbox-username',
  folder: 'mailbox-folder',
  secret: 'mailbox-secret',
  entraTenantId: 'mailbox-entra-tenant',
  entraClientId: 'mailbox-entra-app',
};

/** MAIL-INBOX-001: Hinweis, wenn der Eingangskorb weniger zeigt als das Postfach. */
function bodyHint(message: {
  status: string;
  bodyText: string;
  bodyTruncated: boolean;
}): string | null {
  if (message.status !== 'COMPLETE') return null;
  const empty = message.bodyText.trim() === '';
  if (message.bodyTruncated)
    return empty
      ? 'Der Inhalt liegt nur als HTML vor und kann hier nicht als Text angezeigt werden. Bitte die Nachricht im Mailprogramm öffnen.'
      : 'Text gekürzt. Den vollständigen Inhalt bitte im Mailprogramm öffnen.';
  return empty
    ? 'Kein Text gespeichert. Enthält die Nachricht nur HTML oder Bilder, bitte im Mailprogramm öffnen.'
    : null;
}

function FilterLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={active ? 'badge-brand' : 'badge-gray'}
    >
      {children}
    </Link>
  );
}

function NoMessages({ onlyOpen }: { onlyOpen: boolean }) {
  return (
    <div className="card px-6 py-12 text-center">
      <Inbox className="mx-auto mb-3 h-10 w-10 text-disabled" aria-hidden="true" />
      <p className="text-sm font-medium text-primary">
        {onlyOpen ? 'Kein Anhang wartet auf eine Zuordnung' : 'Noch keine Nachrichten'}
      </p>
      <p className="mt-1 text-sm text-muted">
        {onlyOpen
          ? 'Alle geprüften Anhänge sind einem Mandanten zugeordnet.'
          : 'Abgerufene Nachrichten erscheinen hier zur Prüfung und Zuordnung.'}
      </p>
    </div>
  );
}

export default async function MailboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireStaffPage();
  await requireStaffModulePage('smartMailbox');
  const g = await staffActionGuard({
    requirePermission: 'INBOUND_MAIL_MANAGE',
    module: 'smartMailbox',
  });
  if (!g.ok)
    return (
      <div className="p-6 sm:p-8">
        <p className="alert-error" role="alert">
          {g.error}
        </p>
      </div>
    );
  const query = await searchParams;
  const onlyOpen = query.anhang === 'offen';
  const loadData = async (tx: TxClient) => {
    const all = { mailbox: { tenantId: g.tenantId } };
    const open = { ...all, attachments: { some: { status: { in: OPEN_ATTACHMENT_STATUS } } } };
    const totalCount = await tx.inboundMessage.count({ where: all });
    const openCount = await tx.inboundMessage.count({ where: open });
    const shownCount = onlyOpen ? openCount : totalCount;
    const page = clampListPage(parseListPage(query.page), shownCount, PAGE_SIZE);
    const messages = await tx.inboundMessage.findMany({
      where: onlyOpen ? open : all,
      include: { attachments: true, mailbox: { select: { name: true } } },
      orderBy: [{ receivedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    const accessWhere = await accessibleClientsWhereFor(tx, g.session);
    return {
      totalCount,
      openCount,
      shownCount,
      page,
      accounts: await tx.inboundMailbox.findMany({
        where: { tenantId: g.tenantId },
        select: {
          id: true,
          name: true,
          provider: true,
          username: true,
          enabled: true,
          lastSuccessAt: true,
          lastError: true,
        },
        orderBy: { name: 'asc' },
      }),
      messages,
      // Vorschläge per SQL gegen Kontaktadressen statt aller Kontakte im Speicher.
      suggestions: await suggestInboundClientsTx(
        tx,
        { tenantId: g.tenantId, accessWhere },
        messages,
      ),
      // Nur die Namen bereits vorgemerkter Zuordnungen (z. B. begonnener Import).
      preselected: await loadClientPickerOptionsTx(
        tx,
        g.session,
        messages.flatMap((m) => m.attachments.map((a) => a.clientId)),
        MAILBOX_CLIENT_FILTERS,
      ),
      types: await loadMailboxDocumentTypesTx(tx, g.tenantId),
    };
  };
  // Zahlen und Seite aus demselben Datenstand, auch während eines Abrufs.
  const data = await withTenantContext(g.ctx, loadData, { isolationLevel: 'RepeatableRead' });
  return (
    <div className="space-y-6 p-6 sm:p-8">
      <header>
        <h1 className="page-title">Interner Posteingang</h1>
        <p className="text-sm text-muted">
          Postfächer verwalten, Nachrichten prüfen und Anhänge zuordnen.
        </p>
      </header>
      <p className="alert-info leading-relaxed">
        Absender und Empfänger sind unbestätigte Nachrichtenangaben. Erst Ihre Zuordnung erzeugt ein
        Archivdokument. Es erfolgt keine automatische Portalfreigabe. Nachrichten bleiben im
        Ursprungs-Postfach unverändert.
      </p>
      {query.connectionError && (
        <p className="alert-error" role="alert">
          Microsoft-Verbindung fehlgeschlagen. Entra-Konfiguration, Einwilligung und IMAP-Freigabe
          prüfen. Sicherheitsrichtlinien nicht abschalten.
        </p>
      )}
      {query.connected && (
        <p className="alert-success" role="status">
          Microsoft verbunden. Sie können den Abruf jetzt aktivieren.
        </p>
      )}
      <section aria-labelledby="mailbox-accounts-heading" className="space-y-3">
        <h2 id="mailbox-accounts-heading" className="text-base font-semibold text-primary">
          Postfächer
        </h2>
        {data.accounts.length === 0 && (
          <div className="card flex items-start gap-3 p-6">
            <Mail className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-primary">Noch kein Postfach eingerichtet</p>
              <p className="mt-1 text-sm text-muted">
                {isStaffAdmin(g.session)
                  ? 'Fügen Sie unten ein Postfach hinzu, um Nachrichten abzurufen.'
                  : 'Ihre Administration kann ein Postfach hinzufügen.'}
              </p>
            </div>
          </div>
        )}
        <div className="grid gap-4 xl:grid-cols-2">
          {data.accounts.map((a) => (
            <section key={a.id} className="card min-w-0 space-y-4 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-semibold text-primary break-words">{a.name}</h3>
                  <p className="mt-1 text-sm text-muted break-words">{a.username}</p>
                </div>
                <span className={a.enabled ? 'badge-green shrink-0' : 'badge-gray shrink-0'}>
                  {a.enabled ? 'Aktiv' : 'Pausiert'}
                </span>
              </div>
              <p className="text-xs text-muted">
                Letzter erfolgreicher Abruf:{' '}
                {a.lastSuccessAt ? fmtDateTimeMedium(a.lastSuccessAt) : 'noch keiner'}
              </p>
              {a.lastError && (
                <p className="alert-error-sm break-words" role="alert">
                  {a.lastError}
                </p>
              )}
              {isStaffAdmin(g.session) && (
                <div className="flex flex-wrap gap-2">
                  <ActionForm action={setMailboxEnabled} errorDisplay="inline">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="enabled" value={String(!a.enabled)} />
                    <button type="submit" className="btn-secondary">
                      {a.enabled ? 'Pausieren' : 'Abruf aktivieren'}
                    </button>
                  </ActionForm>
                  {a.provider === 'MICROSOFT365' && (
                    <ActionForm action={connectMicrosoft} errorDisplay="inline">
                      <input type="hidden" name="id" value={a.id} />
                      <button type="submit" className="btn-secondary">
                        Microsoft neu verbinden
                      </button>
                    </ActionForm>
                  )}
                </div>
              )}
              {isStaffAdmin(g.session) && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-secondary">Zugangsdaten ersetzen</summary>
                  <ActionForm
                    action={replaceMailboxSecret}
                    fieldIds={{ secret: 'mailbox-new-secret-' + a.id }}
                    className="mt-3 space-y-3"
                  >
                    <input type="hidden" name="id" value={a.id} />
                    <div>
                      <label className="label" htmlFor={'mailbox-new-secret-' + a.id}>
                        {a.provider === 'MICROSOFT365'
                          ? 'Neues Entra Client-Secret'
                          : 'Neues Passwort'}
                      </label>
                      <input
                        id={'mailbox-new-secret-' + a.id}
                        className="input"
                        type="password"
                        name="secret"
                        required
                        maxLength={5000}
                        autoComplete="new-password"
                      />
                    </div>
                    <button type="submit" className="btn-secondary">
                      Zugangsdaten speichern
                    </button>
                  </ActionForm>
                </details>
              )}
            </section>
          ))}
        </div>
      </section>
      <section aria-labelledby="mailbox-messages-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mailbox-messages-heading" className="text-base font-semibold text-primary">
            Nachrichten
          </h2>
          <nav className="flex flex-wrap gap-2" aria-label="Nachrichten filtern">
            <FilterLink href="/staff/mailbox" active={!onlyOpen}>
              {`Alle (${data.totalCount})`}
            </FilterLink>
            <FilterLink href="/staff/mailbox?anhang=offen" active={onlyOpen}>
              {`Anhang noch nicht zugeordnet (${data.openCount})`}
            </FilterLink>
          </nav>
        </div>
        {data.messages.length === 0 && <NoMessages onlyOpen={onlyOpen} />}
        {data.messages.map((m) => (
          <details key={m.id} className="card group/message min-w-0 overflow-hidden">
            <summary className="flex cursor-pointer list-none items-start gap-3 p-5 sm:p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus [&::-webkit-details-marker]:hidden">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-primary break-words">
                  {m.subject || '(ohne Betreff)'}
                </span>
                <span className="mt-1 block text-xs text-muted break-words">{m.mailbox.name}</span>
              </span>
              <span className="badge-gray shrink-0">
                {domainLabel(INBOUND_MESSAGE_STATUS_LABELS, m.status)}
              </span>
              <ChevronDown
                className="mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform group-open/message:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="space-y-4 border-t border-default p-5 sm:p-6">
              <p className="text-sm text-secondary break-words">
                Von: {m.sender} · An: {m.recipients}
              </p>
              <p className="alert-info-sm leading-relaxed">
                Unbestätigte Zuordnungsvorschläge aus Kontaktadressen:{' '}
                {(data.suggestions.get(m.id) ?? []).map((c) => c.name).join(', ') ||
                  'keine eindeutigen Adressübereinstimmungen'}
                . Bitte den tatsächlichen Mandanten ausdrücklich auswählen.
              </p>
              {m.bodyText.trim() !== '' && (
                <pre className="whitespace-pre-wrap break-words rounded-lg bg-surface-raised p-4 font-sans text-sm leading-relaxed text-secondary">
                  {m.bodyText}
                </pre>
              )}
              {bodyHint(m) && <p className="alert-info-sm leading-relaxed">{bodyHint(m)}</p>}
              {m.attachments.map((a) => (
                <div key={a.id} className="space-y-4 rounded-lg border border-default p-4">
                  <div className="flex items-start gap-3">
                    <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-primary break-words">{a.filename}</p>
                      <p className="mt-1 text-xs text-muted">
                        {fmtBytes(a.sizeBytes)} ·{' '}
                        {domainLabel(INBOUND_ATTACHMENT_STATUS_LABELS, a.status)}
                      </p>
                    </div>
                  </div>
                  {a.error && (
                    <p className="alert-error-sm break-words" role="alert">
                      {a.error}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {['CLEAN', 'IMPORTING', 'IMPORTED'].includes(a.status) && (
                      <a className="btn-secondary" href={'/api/staff/mailbox/attachments/' + a.id}>
                        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                        Geprüften Anhang herunterladen
                      </a>
                    )}
                    {a.status === 'IMPORTED' && a.documentId && (
                      <Link className="btn-secondary" href={'/staff/documents/' + a.documentId}>
                        <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                        Archivdokument anzeigen
                      </Link>
                    )}
                  </div>
                  {OPEN_ATTACHMENT_STATUS.includes(a.status) && (
                    <ActionForm
                      action={importAttachment}
                      className="space-y-4 border-t border-default pt-4"
                    >
                      <div className="grid items-end gap-4 md:grid-cols-2">
                        <input type="hidden" name="id" value={a.id} />
                        <div>
                          <label className="label" htmlFor={'mailbox-client-' + a.id}>
                            Mandant
                          </label>
                          {/* Serversuche statt eines <select> mit allen Mandanten je Anhang. */}
                          <ClientCombobox
                            id={'mailbox-client-' + a.id}
                            name="clientId"
                            filters={MAILBOX_CLIENT_FILTERS}
                            defaultValue={a.clientId ? data.preselected.get(a.clientId) : null}
                            required
                          />
                        </div>
                        <div>
                          <label className="label" htmlFor={'mailbox-type-' + a.id}>
                            Dokumenttyp
                          </label>
                          <select
                            id={'mailbox-type-' + a.id}
                            className="input"
                            name="documentTypeId"
                            required
                          >
                            <option value="">Auswählen</option>
                            {data.types.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <button type="submit" className="btn-primary">
                            Zuordnung bestätigen und ablegen
                          </button>
                        </div>
                      </div>
                    </ActionForm>
                  )}
                </div>
              ))}
            </div>
          </details>
        ))}
        {data.shownCount > PAGE_SIZE && (
          <div className="card">
            <OffsetPagination
              basePath="/staff/mailbox"
              baseQs={new URLSearchParams(onlyOpen ? { anhang: 'offen' } : {})}
              page={data.page}
              pageSize={PAGE_SIZE}
              totalCount={data.shownCount}
            />
          </div>
        )}
      </section>
      {isStaffAdmin(g.session) && (
        <details className="card group/account overflow-hidden">
          <summary className="flex cursor-pointer list-none items-center gap-3 p-5 sm:p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus [&::-webkit-details-marker]:hidden">
            <Plus className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
            <span className="flex-1 text-base font-semibold text-primary">Postfach hinzufügen</span>
            <ChevronDown
              className="h-4 w-4 shrink-0 text-muted transition-transform group-open/account:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="space-y-6 border-t border-default p-5 sm:p-6">
            <p className="alert-info leading-relaxed">
              Microsoft: eigene Entra-Web-App, delegierter IMAP-Zugriff, Client-Secret und
              Redirect-URI /api/staff/mailbox/oauth. Für freigegebene Postfächer deren Adresse als
              Benutzername eintragen und sich mit einem berechtigten Benutzer anmelden. Startet
              pausiert; maximal 25 MB je Nachricht. Archive und verschlüsselte Dateien bleiben
              gesperrt.
            </p>
            <ActionForm action={saveMailbox} fieldIds={MAILBOX_FIELD_IDS} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="label" htmlFor="mailbox-name">
                    Name
                  </label>
                  <input id="mailbox-name" className="input" name="name" required maxLength={100} />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-provider">
                    Typ
                  </label>
                  <select id="mailbox-provider" className="input" name="provider">
                    <option value="IMAP">IMAP mit TLS</option>
                    <option value="MICROSOFT365">Microsoft 365</option>
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-host">
                    Server
                  </label>
                  <input
                    id="mailbox-host"
                    className="input"
                    name="host"
                    required
                    defaultValue="outlook.office365.com"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-port">
                    Port
                  </label>
                  <input
                    id="mailbox-port"
                    className="input"
                    type="number"
                    name="port"
                    defaultValue={993}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-username">
                    Postfachadresse
                  </label>
                  <input
                    id="mailbox-username"
                    className="input"
                    type="email"
                    name="username"
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-folder">
                    Ordner
                  </label>
                  <input
                    id="mailbox-folder"
                    className="input"
                    name="folder"
                    defaultValue="INBOX"
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="label" htmlFor="mailbox-secret">
                    Passwort / Entra Client-Secret
                  </label>
                  <input
                    id="mailbox-secret"
                    className="input"
                    type="password"
                    name="secret"
                    required
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-entra-tenant">
                    Entra Tenant-ID
                  </label>
                  <input id="mailbox-entra-tenant" className="input" name="entraTenantId" />
                </div>
                <div>
                  <label className="label" htmlFor="mailbox-entra-app">
                    Entra App-ID
                  </label>
                  <input id="mailbox-entra-app" className="input" name="entraClientId" />
                </div>
                <div className="border-t border-default pt-4 md:col-span-2">
                  <button type="submit" className="btn-primary">
                    Pausiert anlegen
                  </button>
                </div>
              </div>
            </ActionForm>
          </div>
        </details>
      )}
    </div>
  );
}
