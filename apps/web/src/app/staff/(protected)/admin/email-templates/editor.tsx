'use client';

import { useState, useTransition } from 'react';
import { Plus, Trash2, Save, X, Mail, Pencil, Lock } from 'lucide-react';
import { RECHNUNG_VORLAGEN_KATEGORIE } from '@taxtronik/mail/rechnung-vorlagen';
import type { VorlagenPlatzhalter } from '@taxtronik/mail/tcms-vorlagen';
import { saveEmailTemplateAction, deleteEmailTemplateAction } from './actions';
import { platzhalterFuer, type SystemStandard } from './system-vorlagen';
import { confirmDialog, noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

interface Template {
  id: string;
  slug: string | null;
  name: string;
  category: string | null;
  subject: string;
  bodyMd: string;
  active: boolean;
  /** Stand der geladenen Angaben; fehlt bei einer neuen Vorlage. */
  revision?: string;
}

function PlatzhalterListe({
  slug,
  liste,
  id,
}: {
  slug: string | null;
  liste: readonly VorlagenPlatzhalter[];
  id: string;
}) {
  return (
    <div id={id} className="mt-2 text-xs text-muted">
      <p className="font-medium text-secondary">
        {slug ? 'Platzhalter dieser System-Vorlage' : 'Platzhalter für Rechnungen'}
      </p>
      <ul className="mt-1 space-y-0.5">
        {liste.map((p) => (
          <li key={p.name} className="[overflow-wrap:anywhere]">
            <code>{`{{${p.name}}}`}</code> – {p.beschreibung}
          </li>
        ))}
      </ul>
    </div>
  );
}

function emptyDraft(): Template {
  return { id: '', slug: null, name: '', category: '', subject: '', bodyMd: '', active: true };
}

export function EmailTemplateEditor({
  initial,
  systemStandard = [],
  instanzName,
}: {
  initial: Template[];
  systemStandard?: readonly SystemStandard[];
  /** Angezeigter Name der Instanz (E21, server/settings/instanz-name.ts). */
  instanzName: string;
}) {
  const [editing, setEditing] = useState<Template | null>(null);
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  /** Formular öffnen oder schließen; eine frühere Meldung gilt dann nicht mehr. */
  function openForm(template: Template | null) {
    setError(null);
    setEditing(template);
  }

  async function remove(id: string, slug: string | null) {
    if (slug) {
      await noticeDialog(
        'System-Vorlagen können nicht gelöscht werden. Texte sind aber editierbar.',
        {
          title: 'System-Vorlage',
        },
      );
      return;
    }
    if (
      !(await confirmDialog('Vorlage wirklich löschen?', {
        title: 'E-Mail-Vorlage löschen',
        confirmLabel: 'Löschen',
        danger: true,
      }))
    )
      return;
    setError(null);
    start(async () => {
      const r = await callAction(() => deleteEmailTemplateAction({ id }));
      if (!r.ok) setError(r.error ?? 'Fehler.');
    });
  }

  function save() {
    if (!editing) return;
    setError(null);
    start(async () => {
      const r = await callAction(() =>
        saveEmailTemplateAction({
          id: editing.id || null,
          expectedRevision: editing.revision,
          slug: editing.id ? undefined : editing.slug,
          name: editing.name.trim(),
          category: editing.category?.trim() || null,
          subject: editing.subject.trim(),
          bodyMd: editing.bodyMd.trim(),
          active: editing.active,
        }),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler.');
        return;
      }
      setEditing(null);
    });
  }

  const eigenePlatzhalter = editing && platzhalterFuer(editing.slug, editing.category);

  return (
    <div className="min-w-0 space-y-4">
      {initial.length === 0 ? (
        <div className="card p-6 text-center text-sm text-muted">
          Noch keine E-Mail-Vorlagen definiert.
        </div>
      ) : (
        <ul className="space-y-2">
          {initial.map((t) => (
            <li key={t.id} className="card p-4">
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
                <div className="min-w-0 w-full flex-1 [overflow-wrap:anywhere]">
                  <div className="flex min-w-0 items-center gap-2 flex-wrap [&>*]:max-w-full">
                    <span className="inline-flex min-w-0 items-start gap-2 font-medium text-primary">
                      {t.slug ? (
                        <Lock className="mt-1 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      ) : (
                        <Mail className="mt-1 h-3.5 w-3.5 shrink-0 text-disabled" />
                      )}
                      <span className="min-w-0">{t.name}</span>
                    </span>
                    {t.slug && (
                      <span
                        className="badge-yellow text-[10px]"
                        title="System-Vorlage — nicht löschbar, Texte editierbar"
                      >
                        System · {t.slug}
                      </span>
                    )}
                    {t.category && <span className="badge-gray text-xs">{t.category}</span>}
                    {!t.active && <span className="badge-yellow">deaktiviert</span>}
                  </div>
                  <p className="text-xs text-secondary dark:text-disabled mt-1 truncate">
                    <strong>Betreff:</strong> {t.subject}
                  </p>
                  <p className="text-[11px] text-muted mt-1 line-clamp-2 whitespace-pre-wrap">
                    {t.bodyMd}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openForm(t)}
                    className="icon-action"
                    title="Bearbeiten"
                    aria-label={`E-Mail-Vorlage „${t.name}“ bearbeiten`}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  {!t.slug && (
                    <button
                      type="button"
                      onClick={() => remove(t.id, t.slug)}
                      disabled={isPending}
                      className="icon-action hover:!text-red-700"
                      title="Löschen"
                      aria-label={`E-Mail-Vorlage „${t.name}“ löschen`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {systemStandard.length > 0 && (
        <section className="card min-w-0 p-4" aria-labelledby="email-template-standard">
          <h2 id="email-template-standard" className="text-sm font-semibold text-primary">
            System-Vorlagen mit Standardtext
          </h2>
          <p className="text-xs text-muted mt-1">
            Für diese Anlässe hat {instanzName} keine eigene Vorlage; TaxTronik versendet den
            Standardtext.
          </p>
          <ul className="mt-3 space-y-3">
            {systemStandard.map((t) => (
              <li key={t.slug} className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-medium text-primary">{t.name}</span>{' '}
                <span className="badge-gray text-[10px]">System · {t.slug}</span>
                <p className="text-xs text-secondary dark:text-disabled mt-1">
                  <strong>Betreff:</strong> {t.subject}
                </p>
                <PlatzhalterListe
                  slug={t.slug}
                  liste={platzhalterFuer(t.slug, t.category) ?? []}
                  id={`email-template-standard-${t.slug}`}
                />
                <button
                  type="button"
                  onClick={() => openForm({ ...t, id: '', active: true })}
                  className="btn-secondary mt-2 text-xs py-1.5"
                  aria-label={`Text von „${t.name}“ anpassen`}
                >
                  Text anpassen
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Abgelehntes Löschen; beim Bearbeiten steht die Meldung im Formular. */}
      {error && !editing && (
        <div className="alert-error-sm" role="alert">
          {error}
        </div>
      )}

      {!editing && (
        <button
          type="button"
          onClick={() => openForm(emptyDraft())}
          className="btn-primary inline-flex items-center gap-1.5"
        >
          <Plus className="h-4 w-4" />
          Neue Vorlage
        </button>
      )}

      {editing && (
        <div className="card min-w-0 space-y-4 p-4 sm:p-6">
          <h2 className="text-base font-semibold text-primary">
            {editing.id ? 'Vorlage bearbeiten' : 'Neue Vorlage'}
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 [&>*]:min-w-0">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="email-template-name">
                Name (intern)
              </label>
              <input
                id="email-template-name"
                type="text"
                className="input min-w-0"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                maxLength={120}
                placeholder='z. B. „Erinnerung Belege Q1"'
              />
            </div>
            <div>
              <label className="label" htmlFor="email-template-category">
                Kategorie
              </label>
              <input
                id="email-template-category"
                type="text"
                className="input min-w-0"
                value={editing.category ?? ''}
                onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                maxLength={60}
                placeholder="z. B. FiBu"
                aria-describedby="email-template-category-hint"
              />
              <p id="email-template-category-hint" className="text-xs text-muted mt-1">
                Vorlagen der Kategorie „{RECHNUNG_VORLAGEN_KATEGORIE}“ sind bei den Rechnungstypen
                wählbar.
              </p>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="email-template-subject">
              Betreff
            </label>
            <input
              id="email-template-subject"
              type="text"
              className="input min-w-0"
              value={editing.subject}
              onChange={(e) => setEditing({ ...editing, subject: e.target.value })}
              maxLength={200}
              placeholder="Wird im Mail-Betreff angezeigt"
            />
          </div>

          <div>
            <label className="label" htmlFor="email-template-body">
              Mail-Text (Markdown)
            </label>
            <textarea
              id="email-template-body"
              className="input min-w-0 font-mono text-sm"
              rows={10}
              value={editing.bodyMd}
              onChange={(e) => setEditing({ ...editing, bodyMd: e.target.value })}
              maxLength={10_000}
              placeholder={
                'Sehr geehrte Damen und Herren,\n\nbitte reichen Sie uns die Belege für …\n\nMit freundlichen Grüßen\n{{tenant.name}}'
              }
              aria-describedby={
                eigenePlatzhalter ? 'email-template-placeholders' : 'email-template-body-hint'
              }
            />
            {eigenePlatzhalter ? (
              <PlatzhalterListe
                slug={editing.slug}
                liste={eigenePlatzhalter}
                id="email-template-placeholders"
              />
            ) : (
              <p id="email-template-body-hint" className="text-xs text-muted mt-1">
                Platzhalter: <code>{'{{client.name}}'}</code> wird zur Laufzeit durch den
                Mandantennamen ersetzt, <code>{'{{tenant.name}}'}</code> durch den Namen dieser
                Instanz.
              </p>
            )}
          </div>

          <label className="inline-flex items-start gap-2 text-sm [&>input]:mt-1 [&>input]:shrink-0">
            <input
              type="checkbox"
              checked={editing.active}
              onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
            />
            <span>Aktiv (in Vorlagen-Auswahl sichtbar)</span>
          </label>

          {error && (
            <div className="alert-error-sm" role="alert">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={save}
              disabled={isPending}
              className="btn-primary inline-flex items-center gap-1.5"
            >
              <Save className="h-4 w-4" />
              {isPending ? 'Speichere…' : 'Speichern'}
            </button>
            <button
              type="button"
              onClick={() => openForm(null)}
              className="btn-secondary inline-flex items-center gap-1.5"
            >
              <X className="h-4 w-4" />
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
