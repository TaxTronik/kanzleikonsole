'use client';

import { useSearchParams } from 'next/navigation';
import { requestMagicLinkAction, type RequestLinkResult } from './actions';
import { useActionForm } from '@/components/action-form';

export default function PortalLoginPage() {
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm<RequestLinkResult>(requestMagicLinkAction);
  // Vom Proxy gesetztes Rücksprungziel (unauthentifizierter Klick auf einen
  // Portal-Deeplink, z. B. Anforderungs-Mail) — wird durch den Magic-Link-Flow
  // bis zur Verify-Seite durchgereicht. Serverseitig via safeReturnTo
  // validiert.
  const returnTo = useSearchParams().get('returnTo') ?? '';

  return (
    <>
      <div className="card p-8">
        <div className="text-center mb-8">
          <div className="text-3xl font-bold text-brand-700 mb-1">TaxTronik</div>
          <p className="text-sm text-muted">Mandantenportal</p>
        </div>

        {state?.ok ? (
          <div className="text-center space-y-3">
            {state.delayed ? (
              <div className="alert-warning">
                Der Versand von Login-Links ist gerade verzögert. Wenn ein Konto mit dieser
                E-Mail-Adresse existiert, wird der Login-Link verschickt, sobald der Versand wieder
                läuft. Ist nach 15 Minuten nichts angekommen, fordern Sie ihn bitte erneut an.
              </div>
            ) : (
              <div className="rounded-md bg-green-50 p-4 text-sm text-green-800">
                Wenn ein Konto mit dieser E-Mail-Adresse existiert, wird in wenigen Sekunden ein
                Login-Link verschickt. Bitte prüfen Sie Ihren Posteingang.
              </div>
            )}
            <p className="text-xs text-muted">
              Der Link ist 30 Minuten gültig und kann nur einmal verwendet werden.
            </p>
          </div>
        ) : (
          <form {...formProps} className="space-y-4">
            <input type="hidden" name="returnTo" value={returnTo} />
            <p className="text-sm text-secondary text-center mb-2">
              Wir senden Ihnen einen Login-Link per E-Mail.
            </p>
            <p className="text-xs text-muted text-center">
              Ist Ihre Adresse mehreren Mandaten zugeordnet, wählen Sie das gewünschte Profil nach
              dem Klick auf den Link aus.
            </p>

            <div>
              <label className="label" htmlFor="email">
                E-Mail-Adresse
              </label>
              <input
                id="email"
                name="email"
                type="email"
                className="input"
                required
                autoFocus
                autoComplete="email"
                placeholder="ihre@firma.de"
              />
            </div>

            {state?.error && <div className="alert-error-sm">{state.error}</div>}

            <button type="submit" className="btn-primary w-full" disabled={isPending}>
              {isPending ? 'Wird gesendet…' : 'Login-Link anfordern'}
            </button>
          </form>
        )}
      </div>
    </>
  );
}
