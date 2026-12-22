'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { MarkdownContent } from './markdown-content';
import { callAction } from '@/lib/call-action';

interface KnowledgeContextArticle {
  id: string;
  title: string;
  /** Markdown-Quelltext; gerendert und escapet wird erst in MarkdownContent. */
  body: string;
  updatedAt: string;
}

/** Server-Action der Route (`loadKnowledgeContextAction`), als Prop übergeben. */
export type LoadKnowledgeContext = (input: {
  type: 'ITEM' | 'REQUEST';
  id: string;
}) => Promise<{ ok: boolean; error?: string; articles?: KnowledgeContextArticle[] }>;

export function KnowledgeContext({
  type,
  id,
  load,
}: {
  type: 'ITEM' | 'REQUEST';
  id: string;
  load: LoadKnowledgeContext;
}) {
  const [articles, setArticles] = useState<KnowledgeContextArticle[] | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <div className="my-2 text-sm">
      <button
        type="button"
        className="btn-secondary text-xs"
        disabled={pending}
        onClick={() => {
          if (articles) {
            setArticles(null);
            return;
          }
          start(async () => {
            const r = await callAction(() => load({ type, id }));
            if (!r.ok) setError(r.error ?? 'Aktion fehlgeschlagen.');
            else {
              setError('');
              setArticles(r.articles ?? []);
            }
          });
        }}
      >
        Kanzleileitfaden {articles ? 'schließen' : 'öffnen'}
      </button>
      {error && <p role="alert">{error}</p>}
      {articles && (
        <aside className="card p-4 mt-2 space-y-4" aria-label="Kanzleileitfaden">
          <p className="text-muted">
            Aktuelle Kanzleiartikel; kein historischer Lesebestätigungsnachweis.
          </p>
          {articles.length === 0 && <p>Keine veröffentlichten Artikel verknüpft.</p>}
          {articles.map((a) => (
            <section key={a.id}>
              <Link className="font-semibold underline" href={`/staff/knowledge/${a.id}`}>
                {a.title}
              </Link>
              <MarkdownContent className="prose prose-sm" source={a.body} />
            </section>
          ))}
        </aside>
      )}
    </div>
  );
}
