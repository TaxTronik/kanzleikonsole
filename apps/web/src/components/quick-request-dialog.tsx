'use client';

import { useCallback, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import type {
  RequestClientOption,
  RequestCreationAction,
  RequestFormTemplateOption,
  RequestTemplateOption,
} from '@/components/requests/new-request-form';

// Das Formular zieht react-datepicker, date-fns-Locale und das Picker-CSS nach.
// Der Dialog ist standardmäßig geschlossen: erst beim Öffnen laden (P-25),
// vorgeladen bei Hover/Fokus des Auslösers.
const NewRequestForm = dynamic(
  () => import('@/components/requests/new-request-form').then((m) => m.NewRequestForm),
  { ssr: false, loading: () => <FormLoading /> },
);

function FormLoading() {
  return (
    <p className="text-sm text-muted" role="status">
      Formular wird geladen …
    </p>
  );
}

interface CreationOptions {
  requestTemplates: RequestTemplateOption[];
  requestFormTemplates: RequestFormTemplateOption[];
  templatesLimited: boolean;
  formTemplatesLimited: boolean;
}

/**
 * Vorlagen zur Auswahl. Wie das Formular erst bei Hover, Fokus oder Öffnen geladen,
 * je Öffnung neu; ohne Verbindung bietet der Dialog einen zweiten Versuch an.
 */
function useCreationOptions() {
  const [options, setOptions] = useState<CreationOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setFailed(false);
    try {
      const response = await fetch('/api/staff/requests/creation-options');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setOptions((await response.json()) as CreationOptions);
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }, []);
  const discard = useCallback(() => setOptions(null), []);
  return { options, failed, load, discard };
}

interface Props {
  /** createQuickRequestAction der Anforderungsroute, von der Seite übergeben. */
  createAction: RequestCreationAction;
  requestId: string;
  client?: RequestClientOption;
  buttonLabel?: string;
  buttonClassName?: string;
}

/**
 * Öffnet die sichere Anforderungsanlage ohne Navigation. Die eigentliche
 * Erstellung bleibt eine explizite zweite Bestätigung im vollständig
 * ausgefüllten Formular — der Öffnen-Klick versendet niemals etwas.
 */
export function QuickRequestDialog({
  createAction,
  requestId,
  client,
  buttonLabel = 'Anforderung erstellen',
  buttonClassName = 'btn-primary',
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState(false);
  const { options, failed, load, discard } = useCreationOptions();
  const [requestIdState, setRequestIdState] = useState({ source: requestId, current: requestId });
  const currentRequestId = requestIdState.source === requestId ? requestIdState.current : requestId;

  // Mandant bekannt, aber noch nicht aktiv (GwG offen): der Dialog würde nur
  // ein gesperrtes Formular zeigen — Button stattdessen deaktivieren und den
  // Grund direkt am Auslöser erklären, statt ein totes Overlay zu öffnen.
  const creationBlocked = Boolean(client && !client.allowActive);

  const preload = () => {
    void import('@/components/requests/new-request-form');
    if (!options) void load();
  };
  const close = useCallback(() => {
    if (pending) return;
    setOpen(false);
    discard();
  }, [pending, discard]);
  const handleCreated = useCallback(
    (result: { nextRequestId: string }) => {
      setRequestIdState({ source: requestId, current: result.nextRequestId });
      setCreated(true);
      setPending(false);
      setOpen(false);
      discard();
      router.refresh();
    },
    [requestId, router, discard],
  );

  return (
    <>
      {/* relative + absolute Statuszeile: die Erfolgsmeldung darf die Höhe
          der Button-Zeile nicht verändern (verschob sonst den Button
          gegenüber Nachbar-Buttons wie dem CSV-Export). */}
      <div className="relative inline-flex flex-col items-end">
        <button
          type="button"
          className={buttonClassName}
          onClick={() => {
            setCreated(false);
            setOpen(true);
            if (!options) void load();
          }}
          onPointerEnter={creationBlocked ? undefined : preload}
          onFocus={creationBlocked ? undefined : preload}
          aria-haspopup="dialog"
          disabled={creationBlocked}
          title={
            creationBlocked
              ? 'Eine Portal-Anforderung ist erst nach abgeschlossener GwG-Prüfung möglich.'
              : undefined
          }
        >
          <Plus className="h-4 w-4" />
          {buttonLabel}
        </button>
        {creationBlocked && (
          <span className="absolute right-0 top-full mt-1 w-56 text-right text-xs text-muted">
            Erst nach abgeschlossener GwG-Prüfung möglich.
          </span>
        )}
        {created && !creationBlocked && (
          <span
            role="status"
            className="absolute right-0 top-full mt-1 whitespace-nowrap text-xs text-emerald-700"
          >
            Anforderung erstellt.
          </span>
        )}
      </div>

      {open && (
        <Modal title="Anforderung erstellen" onClose={close} maxWidth="max-w-2xl">
          <div className="max-h-[calc(100vh-5rem)] overflow-y-auto pr-1">
            <h2 className="text-lg font-semibold text-primary mb-1">Anforderung erstellen</h2>
            <p className="text-sm text-muted mb-4">
              {client?.allowActive
                ? `An ${client.name}. Prüfen Sie die Angaben vor dem Erstellen.`
                : client
                  ? `${client.name} ist noch nicht aktiv. Eine Portal-Anforderung ist erst nach abgeschlossener GwG-Prüfung möglich.`
                  : 'Suchen und wählen Sie den Mandanten direkt aus. Mandanten mit offener GwG-Prüfung werden mit ihrem Status angezeigt.'}
            </p>
            {options ? (
              <NewRequestForm
                action={createAction}
                requestId={currentRequestId}
                clientId={client?.id}
                disabled={client ? !client.allowActive : false}
                templates={options.requestTemplates}
                formTemplates={options.requestFormTemplates}
                templatesLimited={options.templatesLimited}
                formTemplatesLimited={options.formTemplatesLimited}
                mode="quick"
                autoFocus
                onPendingChange={setPending}
                onCreated={handleCreated}
              />
            ) : failed ? (
              <p role="alert" className="text-sm">
                Die Vorlagen konnten nicht geladen werden.{' '}
                <button type="button" className="underline" onClick={() => void load()}>
                  Erneut laden
                </button>
              </p>
            ) : (
              <FormLoading />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
