'use client';

// =============================================================================
// Abweisungen wegen fremder Änderungen in der GwG-Prüfung.
//
// Hat jemand anderes den Stand inzwischen geändert, weist der Server mit
// `CONFLICT` ab, und das Formular lädt den aktuellen Stand nach. Dieser kann das
// Formular selbst entfernen oder schließen: Die Person, Rolle oder Datei gibt es
// nicht mehr, oder die Prüfung ist abgeschlossen. Die Meldung stünde dann nirgends
// mehr; `GwgConflictNotice` zeigt sie über der Seite, bis sie geschlossen wird.
// Entscheidend ist der nachgeladene Stand: Steht das Formular danach noch sichtbar da,
// hat es die Meldung gezeigt, und sie ist erledigt. Ein späterer Stand holt sie nicht
// wieder hervor.
// Der Hinweis (`warning`) eines nur teilweise gelungenen Speicherns gilt, bis das
// Formular verschwindet.
// =============================================================================

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { useActionForm, type ActionFormOptions, type FormAction } from '@/components/action-form';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';

interface Conflict {
  subject: string | null;
  message: string;
  /** Der Server hat wegen einer fremden Änderung abgewiesen; der Stand wird nachgeladen. */
  reloads: boolean;
}

interface Notice extends Conflict {
  formId: string;
}

type FormElement = RefObject<HTMLElement | null>;

interface ConflictRegistry {
  report: (formId: string, conflict: Conflict | null) => void;
  /** Meldet das Formular an; der Rückgabewert meldet es ab, sobald es verschwindet. */
  attach: (formId: string, element: FormElement | undefined) => () => void;
}

const ConflictContext = createContext<ConflictRegistry | null>(null);
const SubjectContext = createContext<string | null>(null);

/** Nennt die Person, zu der die Formulare darin gehören. */
export function GwgConflictSubject({ name, children }: { name: string; children: ReactNode }) {
  return <SubjectContext.Provider value={name}>{children}</SubjectContext.Provider>;
}

/** In einem zugeklappten Bereich sieht niemand das Formular und seine Meldung. */
function isCollapsed(element: FormElement | undefined): boolean {
  return Boolean(element?.current?.closest('details:not([open])'));
}

export function GwgConflictNotice({ page, children }: { page: object; children: ReactNode }) {
  const router = useRouter();
  const attached = useRef(new Map<string, FormElement | undefined>());
  const open = useRef(new Map<string, Notice & { page: object }>());
  const released = useRef<Notice[]>([]);
  const currentPage = useRef(page);
  const [reloading, startReload] = useTransition();
  const [shown, setShown] = useState<readonly Notice[]>([]);

  const registry = useMemo<ConflictRegistry>(
    () => ({
      report(formId, conflict) {
        const notice = conflict && { ...conflict, formId };
        const visible = attached.current.has(formId);
        if (notice && visible) open.current.set(formId, { ...notice, page: currentPage.current });
        else open.current.delete(formId);
        // Nur die eigene Meldung: Die eines anderen Formulars hat vielleicht noch niemand
        // gelesen. Die Antwort kann nach dem Seitenstand eintreffen, der das Formular
        // entfernt hat.
        setShown((notices) => {
          const others = notices.filter((entry) => entry.formId !== formId);
          if (notice && !visible) return [...others, notice];
          return others.length === notices.length ? notices : others;
        });
        if (conflict?.reloads) startReload(() => router.refresh());
      },
      attach(formId, element) {
        attached.current.set(formId, element);
        return () => {
          attached.current.delete(formId);
          const notice = open.current.get(formId);
          if (!notice) return;
          open.current.delete(formId);
          released.current.push(notice);
          // Wer das Formular selbst schließt, kennt die Meldung: Sie gilt nur für den
          // Seitenstand, der es im selben Commit entfernt.
          queueMicrotask(() => {
            released.current = [];
          });
        };
      },
    }),
    [router],
  );

  // Läuft nach dem Aufräumen der entfernten Formulare desselben Commits.
  useLayoutEffect(() => {
    const unseen = currentPage.current === page ? [] : [...released.current];
    currentPage.current = page;
    // Solange das eigene Nachladen läuft, kann ein Stand von vor der Abweisung eintreffen.
    if (!reloading) {
      for (const [formId, notice] of open.current) {
        if (!notice.reloads || notice.page === page) continue;
        open.current.delete(formId);
        if (isCollapsed(attached.current.get(formId))) unseen.push(notice);
      }
    }
    if (unseen.length > 0) setShown((notices) => [...notices, ...unseen]);
  }, [page, reloading]);

  return (
    <ConflictContext.Provider value={registry}>
      {shown.length > 0 && (
        <div className="sticky top-2 z-20 mb-4 space-y-2">
          {groupedNotices(shown).map(([text, formIds]) => (
            <div key={text} className="rounded-md bg-surface shadow-md">
              <div className="alert-error-sm flex items-start justify-between gap-3" role="alert">
                <span>{text}</span>
                <button
                  type="button"
                  className="shrink-0 rounded p-0.5 text-current opacity-70 transition hover:opacity-100"
                  onClick={() =>
                    setShown((notices) =>
                      notices.filter((entry) => !formIds.includes(entry.formId)),
                    )
                  }
                  aria-label="Meldung schließen"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {children}
    </ConflictContext.Provider>
  );
}

/** Gleichlautende Meldungen erscheinen einmal und schließen sich zusammen. */
function groupedNotices(notices: readonly Notice[]): Array<[string, string[]]> {
  const groups = new Map<string, string[]>();
  for (const { subject, message, formId } of notices) {
    const text = subject ? `${subject}: ${message}` : message;
    groups.set(text, [...(groups.get(text) ?? []), formId]);
  }
  return [...groups];
}

export interface ConflictReportOptions {
  /** `false` (abgeschlossene Prüfung): Das Formular zeigt die Meldung nicht mehr selbst. */
  active?: boolean;
  /**
   * Wo die Meldung steht; zugeklappt gilt sie als nicht gesehen. Ohne Angabe das gesendete
   * Formular. Verschwindet es, während die Meldung stehen bleibt, gehört hierher der Bereich.
   */
  element?: FormElement;
  /** Gemeinsame Kennung mehrerer Formulare, die sich eine Meldung teilen. */
  group?: string;
}

/** Lädt nach einem Konflikt den aktuellen Stand und merkt die Meldung vor. */
export function useConflictReport({ active = true, element, group }: ConflictReportOptions = {}) {
  const registry = useContext(ConflictContext);
  const subject = useContext(SubjectContext);
  const router = useRouter();
  const ownId = useId();
  const formId = group ?? ownId;

  useLayoutEffect(() => {
    if (active) return registry?.attach(formId, element);
  }, [active, element, formId, registry]);

  return useCallback(
    (result: (ActionResult & { warning?: string }) | null) => {
      const reloads = result?.errorCode === 'CONFLICT';
      const message = reloads ? result.error : result?.warning;
      registry?.report(formId, message ? { subject, message, reloads } : null);
      if (reloads && !(registry && message)) router.refresh();
    },
    [formId, registry, router, subject],
  );
}

export interface GwgActionFormOptions<R extends ActionResult>
  extends ActionFormOptions<R>, ConflictReportOptions {
  /** Vor dem Senden mit `null`, danach mit jedem Ergebnis, auch bei Verbindungsabbruch. */
  onResult?: (result: R | null) => void;
}

/** `useActionForm` für die GwG-Prüfung: Fremde Änderungen lädt es nach (`useConflictReport`). */
export function useGwgActionForm<R extends ActionResult = ActionResult>(
  action: FormAction<R>,
  { active, element, group, onResult, onSend, ...options }: GwgActionFormOptions<R> = {},
) {
  const sentForm = useRef<HTMLElement | null>(null);
  const reportConflict = useConflictReport({ active, element: element ?? sentForm, group });
  const reporting: FormAction<R> = async (previous, formData) => {
    const result = (await callAction(() => action(previous, formData))) as R;
    reportConflict(result);
    onResult?.(result);
    return result;
  };
  // Auf dem Server zählt die Action-Referenz selbst (POST ohne JavaScript).
  const form = useActionForm<R>(typeof window === 'undefined' ? action : reporting, {
    ...options,
    // Vor der Action und nicht in ihr: Was sie dort am Seitenzustand ändert, hält React bis
    // zu ihrem Ende offen. Trifft bis dahin ein neuer Stand der Seite ein, gölte er bei jedem
    // Rendern neu und verwürfe Eingaben in den anderen Formularen.
    onSend(form) {
      sentForm.current = form;
      reportConflict(null);
      onResult?.(null);
      onSend?.(form);
    },
  });
  return { ...form, state: currentResult(form.state, form.pending) };
}

/**
 * Eine Abweisung gilt bis zum nächsten Versuch. React behält sie bis zu dessen Ende, und
 * das ist nach einem Erfolg erst der neue Stand der Seite: „Es wurde nichts gespeichert“
 * stünde dort noch, obwohl schon gespeichert ist.
 */
export function currentResult<R extends ActionResult>(state: R | null, pending: boolean) {
  return pending && state?.ok === false ? null : state;
}
