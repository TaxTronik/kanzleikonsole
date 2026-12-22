'use client';

import { useState, useTransition } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useInstanzName } from '@/components/instanz-name';
import { requestSigningOtpAction, signPoaAction } from '@/app/staff/(protected)/poa/sign-actions';
import { callAction } from '@/lib/call-action';

type Stage = 'consent' | 'otp-sent' | 'signed' | 'error';

interface Props {
  token: string;
  signerEmail: string;
}

export function SignFlow({ token, signerEmail }: Props) {
  // E21: Name der Instanz von der Seite (InstanzNameProvider in poa/sign/page.tsx).
  const instanzName = useInstanzName();
  const [agreed, setAgreed] = useState(false);
  const [otp, setOtp] = useState('');
  const [stage, setStage] = useState<Stage>('consent');
  const [error, setError] = useState<string | null>(null);
  // Der Versand ließ sich nicht bestätigen: Code-Eingabe anbieten, ohne ihn zu behaupten.
  const [versandUngewiss, setVersandUngewiss] = useState(false);
  const [isPending, startTransition] = useTransition();

  function requestOtp() {
    setError(null);
    startTransition(async () => {
      const r = await callAction(() =>
        requestSigningOtpAction({
          rawToken: token,
          consentAccepted: agreed,
        }),
      );
      if (r.error) setError(r.error);
      if (!r.error || r.versandUngewiss) {
        setVersandUngewiss(r.versandUngewiss === true);
        setStage('otp-sent');
      }
    });
  }

  function sign() {
    setError(null);
    startTransition(async () => {
      // N1: IP + User-Agent werden serverseitig aus headers() gelesen — der
      // Client darf technische Audit-Felder nicht selbst liefern. Action-Input
      // trägt nur Token + OTP.
      const r = await callAction(() =>
        signPoaAction({
          rawToken: token,
          otp,
          consentAccepted: agreed,
        }),
      );
      if (r.error) {
        setError(r.error);
      } else {
        setStage('signed');
      }
    });
  }

  if (stage === 'signed') {
    return (
      <div className="card p-8 text-center">
        <ShieldCheck className="h-12 w-12 text-green-600 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-primary mb-2">Vollmacht unterschrieben</h2>
        <p className="text-sm text-secondary">
          Vielen Dank. {instanzName} wurde benachrichtigt. Sie können dieses Fenster nun schließen.
        </p>
      </div>
    );
  }

  if (stage === 'consent') {
    return (
      <div className="card p-6">
        <h2 className="text-sm font-medium text-primary mb-3">Elektronische Unterschrift</h2>
        <p className="text-sm text-secondary mb-4">
          Mit Klick auf „Bestätigungscode anfordern" senden wir Ihnen einen 6-stelligen Code an{' '}
          <strong>{signerEmail}</strong>. Mit Eingabe des Codes unterzeichnen Sie die angezeigte
          Fassung elektronisch. Inhalt, Zeitpunkt und technische Bestätigungsdaten werden für den
          Nachweis protokolliert.
        </p>

        <label className="flex items-start gap-2 text-sm text-secondary mb-4">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-1"
          />
          <span>
            Ich habe den Vollmachtsinhalt geprüft und stimme der elektronischen Unterschrift zu.
          </span>
        </label>

        {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700 mb-3">{error}</div>}

        <button
          type="button"
          onClick={requestOtp}
          className="btn-primary w-full"
          disabled={!agreed || isPending}
        >
          {isPending ? 'Sendet…' : 'Bestätigungscode per E-Mail anfordern'}
        </button>
      </div>
    );
  }

  // stage === 'otp-sent'
  return (
    <div className="card p-6">
      <h2 className="text-sm font-medium text-primary mb-3">Bestätigungscode eingeben</h2>
      <p className="text-sm text-secondary mb-4">
        {versandUngewiss ? (
          <>
            Der 6-stellige Code geht an <strong>{signerEmail}</strong>. Sobald er vorliegt, geben
            Sie ihn unten ein, um die Vollmacht zu unterzeichnen.
          </>
        ) : (
          <>
            Wir haben einen 6-stelligen Code an <strong>{signerEmail}</strong> gesendet. Geben Sie
            den Code unten ein, um die Vollmacht zu unterzeichnen.
          </>
        )}
      </p>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        className="input text-center text-2xl tracking-widest mb-3"
        placeholder="000000"
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
        autoFocus
      />
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700 mb-3">{error}</div>}
      <button
        type="button"
        onClick={sign}
        className="btn-primary w-full"
        disabled={otp.length !== 6 || isPending}
      >
        {isPending ? 'Unterschreibt…' : 'Vollmacht jetzt unterzeichnen'}
      </button>
      <button
        type="button"
        onClick={() => {
          setStage('consent');
          setOtp('');
          setError(null);
        }}
        className="btn-secondary w-full mt-2"
      >
        Zurück
      </button>
    </div>
  );
}
