'use client';

// =============================================================================
// Shop-Anbindung: einrichten, entsperren, Abruf anfordern (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-SHOP-FEED-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Der Quellstand (feat/fibu-modul @ 76ca3380) hatte nur die Actions
// (shop-feed-actions.ts), keine Oberfläche. Diese Formulare rufen sie:
// Einrichten und Entsperren mit erneuter Anmeldung (FIBU_SETTINGS), Abruf und
// Tagesabgleich ohne. Übermittelt wird nur öffentliches Material (Basis-URL,
// SHA-256 des Client-Zertifikats, HMAC-Schlüssel-IDs, öffentliche Schlüssel
// des Feeds). Die Schlüssel kommen als JSON (`feedKeys`, `signerKeys`) wie im
// Protokoll hk-fibu-feed/1; Form und Grenzen prüft der Vertrag, die Inhalte
// fibu. Der Tag des Tagesabgleichs hat keine Vorbelegung (fibu wählt ohne
// Angabe selbst).
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import {
  shopAbrufAnfordernAction,
  shopAnbindungSetzenAction,
  shopEntsperrenAction,
} from '../_aktionen/shop';
import { ActionFeedback } from '../_components/feedback';
import { useFibuAction } from '../_components/use-fibu-action';

export interface ShopVorgaben {
  readonly baseUrl: string;
  readonly expectedProducerEnv: 'production' | 'staging' | 'test';
  readonly hmacKeyIds: readonly string[];
  readonly pageLimit: number;
  readonly active: boolean;
}

const SCHLUESSEL_BEISPIEL = '{\n  "feedKeys": [],\n  "signerKeys": []\n}';

/** Schlüssel aus dem JSON-Feld; `null` bei ungültigem JSON. */
function schluesselAus(textwert: string): { feedKeys: unknown; signerKeys: unknown } | null {
  try {
    const wert: unknown = JSON.parse(textwert);
    if (typeof wert !== 'object' || wert === null || Array.isArray(wert)) return null;
    const objekt = wert as Record<string, unknown>;
    return { feedKeys: objekt['feedKeys'], signerKeys: objekt['signerKeys'] ?? [] };
  } catch {
    return null;
  }
}

export function ShopAnbindungForm({
  clientId,
  vorgaben,
}: {
  clientId: string;
  vorgaben: ShopVorgaben | null;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [jsonFehler, setJsonFehler] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const schluessel = schluesselAus(String(form.get('schluessel') ?? ''));
    setJsonFehler(schluessel === null);
    if (schluessel === null) return;
    await run(
      () =>
        shopAnbindungSetzenAction(clientId, {
          baseUrl: String(form.get('baseUrl') ?? '').trim(),
          expectedProducerEnv: String(form.get('expectedProducerEnv') ?? 'production'),
          clientCertSha256: String(form.get('clientCertSha256') ?? '').trim(),
          hmacKeyIds: String(form.get('hmacKeyIds') ?? '')
            .split(',')
            .map((teil) => teil.trim())
            .filter((teil) => teil !== ''),
          feedKeys: schluessel.feedKeys,
          signerKeys: schluessel.signerKeys,
          pageLimit: Number(form.get('pageLimit') ?? 200),
          active: form.get('active') === 'on',
        }),
      {
        stepUp: 'FIBU_SETTINGS',
        success: (result) =>
          'revision' in result
            ? `Shop-Anbindung gespeichert (Revision ${String(result.revision)}).`
            : 'Shop-Anbindung gespeichert.',
      },
    );
  }

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-url`}>
        Basis-URL des Feeds
        <input
          id={`${id}-url`}
          name="baseUrl"
          className="input mt-1"
          required
          maxLength={200}
          defaultValue={vorgaben?.baseUrl ?? ''}
        />
      </label>
      <label className="label" htmlFor={`${id}-env`}>
        Erwartete Umgebung des Shops
        <select
          id={`${id}-env`}
          name="expectedProducerEnv"
          className="input mt-1"
          defaultValue={vorgaben?.expectedProducerEnv ?? 'production'}
        >
          <option value="production">production</option>
          <option value="staging">staging</option>
          <option value="test">test</option>
        </select>
      </label>
      <label className="label" htmlFor={`${id}-cert`}>
        SHA-256 des Client-Zertifikats
        <input
          id={`${id}-cert`}
          name="clientCertSha256"
          className="input mt-1 font-mono"
          required
          pattern="[0-9a-fA-F]{64}"
          maxLength={64}
        />
      </label>
      <label className="label" htmlFor={`${id}-hmac`}>
        HMAC-Schlüssel-IDs (durch Komma getrennt)
        <input
          id={`${id}-hmac`}
          name="hmacKeyIds"
          className="input mt-1 font-mono"
          required
          defaultValue={vorgaben?.hmacKeyIds.join(', ') ?? ''}
        />
      </label>
      <label className="label" htmlFor={`${id}-limit`}>
        Ereignisse je Seite
        <input
          id={`${id}-limit`}
          name="pageLimit"
          type="number"
          min={1}
          max={500}
          className="input mt-1 block w-28"
          defaultValue={vorgaben?.pageLimit ?? 200}
        />
      </label>
      <label className="flex items-center gap-2 self-end text-sm text-secondary">
        <input type="checkbox" name="active" defaultChecked={vorgaben?.active ?? true} />
        Anbindung aktiv
      </label>
      <label className="label sm:col-span-2" htmlFor={`${id}-keys`}>
        Öffentliche Schlüssel des Feeds (JSON mit „feedKeys“ und „signerKeys“)
        <textarea
          id={`${id}-keys`}
          name="schluessel"
          className="input mt-1 w-full font-mono text-xs"
          required
          rows={6}
          defaultValue={SCHLUESSEL_BEISPIEL}
          aria-invalid={jsonFehler || undefined}
        />
      </label>
      <div className="space-y-2 sm:col-span-2">
        {jsonFehler ? (
          <p className="alert-error-sm" role="alert">
            Die Schlüssel sind kein gültiges JSON-Objekt.
          </p>
        ) : null}
        <ActionFeedback feedback={feedback} />
        <button type="submit" className="btn-primary" disabled={busy}>
          Shop-Anbindung speichern
        </button>
      </div>
    </form>
  );
}

export function ShopEntsperrenForm({ clientId }: { clientId: string }) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [reason, setReason] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => shopEntsperrenAction(clientId, { reason: reason.trim() }), {
      stepUp: 'FIBU_SETTINGS',
      success: 'Sperre des Shop-Feeds aufgehoben.',
    });
  }

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-reason`}>
        Begründung der Entsperrung
        <input
          id={`${id}-reason`}
          className="input mt-1"
          required
          minLength={10}
          maxLength={1000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <button
        type="submit"
        className="btn-danger-outline"
        disabled={busy || reason.trim().length < 10}
      >
        Entsperren
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

export function ShopAbrufForm({ clientId }: { clientId: string }) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [mode, setMode] = useState<'PULL' | 'RECONCILE'>('PULL');
  const [day, setDay] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        shopAbrufAnfordernAction(clientId, {
          mode,
          ...(mode === 'RECONCILE' && day !== '' ? { day } : {}),
        }),
      {
        success:
          mode === 'PULL'
            ? 'Abruf beauftragt; neue Ereignisse erscheinen nach dem Lauf.'
            : 'Tagesabgleich beauftragt.',
      },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-mode`}>
        Auftrag
        <select
          id={`${id}-mode`}
          className="input mt-1"
          value={mode}
          onChange={(event) => setMode(event.target.value as 'PULL' | 'RECONCILE')}
        >
          <option value="PULL">Abruf neuer Ereignisse</option>
          <option value="RECONCILE">Tagesabgleich</option>
        </select>
      </label>
      {mode === 'RECONCILE' ? (
        <label className="label" htmlFor={`${id}-day`}>
          Kalendertag (optional)
          <input
            id={`${id}-day`}
            type="date"
            className="input mt-1"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </label>
      ) : null}
      <button type="submit" className="btn-secondary" disabled={busy}>
        Anfordern
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
