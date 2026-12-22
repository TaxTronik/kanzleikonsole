'use client';
import { useState, useTransition } from 'react';
import { saveKnowledgeContextAction } from './actions';

interface Article {
  id: string;
  title: string;
}

/**
 * KNOWLEDGE-CONTEXT-001: Zurückgezogene und gelöschte Artikel bleiben sichtbar,
 * bis sie abgewählt und gespeichert sind.
 */
function unavailableArticles(ids: string[], articles: Article[], unpublished: Article[]) {
  return [...new Set(ids)]
    .filter((id) => !articles.some((article) => article.id === id))
    .map((id): Article => {
      const title = unpublished.find((article) => article.id === id)?.title;
      return {
        id,
        title: title ? `${title} (nicht veröffentlicht)` : 'Nicht mehr vorhandener Artikel',
      };
    });
}

export function ContextEditor({
  targets,
  articles,
  unpublished = [],
}: {
  targets: Array<{ id: string; type: 'STEP' | 'TEMPLATE'; label: string; articleIds: string[] }>;
  /** Veröffentlichte Artikel: die Auswahl für neue Verknüpfungen. */
  articles: Article[];
  /** Noch verknüpfte Artikel, die nicht mehr veröffentlicht sind. */
  unpublished?: Article[];
}) {
  const [key, setKey] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [savedSelections, setSavedSelections] = useState<Record<string, string[]>>({});
  // Verknüpfungen, aus denen ein Entwurf stammt; danach geladene Fremdänderungen zählen nicht.
  const [loadedIds, setLoadedIds] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const target = targets.find((entry) => `${entry.type}:${entry.id}` === key);
  const savedIds = savedSelections[key] ?? target?.articleIds ?? [];
  const ids = drafts[key] ?? savedIds;
  const dirty = ids.length !== savedIds.length || ids.some((id) => !savedIds.includes(id));
  const unavailable = unavailableArticles([...savedIds, ...ids], articles, unpublished);
  const choice = (article: Article) => (
    <label key={article.id} className="flex gap-2 py-1">
      <input
        type="checkbox"
        checked={ids.includes(article.id)}
        disabled={!ids.includes(article.id) && ids.length >= 10}
        onChange={(e) => {
          const next = e.target.checked
            ? [...ids, article.id]
            : ids.filter((id) => id !== article.id);
          setDrafts((current) => ({ ...current, [key]: next }));
          setLoadedIds((current) => ({ ...current, [key]: current[key] ?? savedIds }));
          setMessage('');
        }}
      />
      {article.title}
    </label>
  );
  return (
    <form
      className="card p-5 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!target || pending || ids.length > 10) return;
        setMessage('');
        start(async () => {
          try {
            const r = await saveKnowledgeContextAction({
              type: target.type,
              id: target.id,
              articleIds: ids,
              loadedArticleIds: loadedIds[key] ?? savedIds,
            });
            if (r.ok) {
              // Der Server lässt inzwischen gelöschte Artikel aus.
              const saved = r.articleIds ?? ids;
              setSavedSelections((current) => ({ ...current, [key]: saved }));
              setDrafts((current) => ({ ...current, [key]: saved }));
              setLoadedIds((current) => ({ ...current, [key]: saved }));
            }
            setMessage(
              r.ok
                ? 'Verknüpfung gespeichert. Laufende Vorgänge bleiben unverändert.'
                : (r.error ?? 'Aktion fehlgeschlagen.'),
            );
          } catch {
            setMessage('Speichern fehlgeschlagen. Bitte erneut versuchen.');
          }
        });
      }}
    >
      <label className="block">
        Vorlagenschritt / Anforderungsvorlage
        <select
          className="input"
          required
          value={key}
          disabled={pending || targets.length === 0}
          onChange={(e) => {
            setKey(e.target.value);
            setMessage('');
          }}
        >
          <option value="">Bitte wählen</option>
          {targets.map((t) => (
            <option key={`${t.type}:${t.id}`} value={`${t.type}:${t.id}`}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted">
        {targets.length === 0
          ? 'Noch keine Vorlagenschritte oder Anforderungsvorlagen vorhanden.'
          : 'Entwürfe bleiben beim Wechsel der Vorlage in dieser Ansicht erhalten. Gespeichert wird nur die aktuelle Auswahl.'}
      </p>
      <fieldset disabled={pending || !target} aria-describedby="context-selection-limit">
        <legend>Veröffentlichte Artikel (höchstens 10)</legend>
        {articles.length === 0 && (
          <p className="mt-2 text-sm text-muted">
            Noch keine veröffentlichten Kanzleiartikel vorhanden.
          </p>
        )}
        {articles.map(choice)}
        {unavailable.length > 0 && (
          <div className="mt-3 border-t border-default pt-3">
            <p className="text-sm text-muted">
              Verknüpft, aber nicht mehr verfügbar. In Vorgängen erscheinen diese Artikel nicht.
            </p>
            {unavailable.map(choice)}
          </div>
        )}
      </fieldset>
      <div id="context-selection-limit" role="status" className="text-sm text-muted">
        <p>{ids.length} von höchstens 10 Artikeln ausgewählt.</p>
        {ids.length >= 10 && <p>Wählen Sie einen Artikel ab, um einen anderen hinzuzufügen.</p>}
      </div>
      <button disabled={pending || !target || ids.length > 10} className="btn-primary">
        {pending ? 'Speichert…' : 'Speichern'}
      </button>
      <p role="status">{message || (dirty ? 'Nicht gespeicherte Änderungen.' : '')}</p>
    </form>
  );
}
