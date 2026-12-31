import { Suspense, type ReactNode } from 'react';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
// =============================================================================
// /audit-verify/[token] — öffentliche, read-only Evidence-Verifikation
//
// Für externe Wirtschaftsprüfer: ein zeitlich begrenzter, signierter Token
// (siehe server/audit-access/token.ts) erlaubt das Nachrechnen der Hash-Chain
// + Rolling-Anker/Tagesversiegelungen EINER Kanzlei. Es werden KEINE
// Mandantendaten gezeigt — nur die Integritäts-Attestierung.
// Kein App-Shell, keine Session.
// =============================================================================

import { ShieldCheck, ShieldAlert, ShieldX } from 'lucide-react';
import { leseInstanzNameTx } from '@taxtronik/db/instanz-name';
import { withSystemContext } from '@taxtronik/db/tenant-context';
import {
  fullVerifyRunFor,
  type FullVerifyOutcome,
  type FullVerifyRun,
} from '@/server/audit-access/full-verify';
import { verifyAuditToken } from '@/server/audit-access/token';
import { checkIpOrGlobalLimit, checkRateLimit, getClientIp } from '@/server/rate-limit';
import { fmtDateTimeMedium, fmtDateMedium } from '@/lib/fmt';
import { publicVerifyVerdict } from './observed-tips';

/** So lange wartet die Seite auf das Ergebnis, bevor sie den Zwischenstand zeigt. */
const FIRST_WAIT_MS = 5_000;
/**
 * Abstand der Zwischenstände. Jeder Zwischenstand geht an den Browser; so bleibt
 * die Verbindung auch hinter einem Reverse-Proxy mit 60 s Leselimit offen.
 */
const PROGRESS_INTERVAL_MS = 10_000;

export default async function AuditVerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = getClientIp(await headers());
  // `getClientIp` liefert null, wenn kein vertrauenswuerdiger Proxy-Header
  // vorliegt. Roh interpoliert ergaebe das den Schluessel "…:null" — alle
  // anonymen Aufrufer teilten sich einen Bucket mit 20 Abrufen, und ein
  // einzelner Spammer sperrte die Verifikation fuer saemtliche externen
  // Pruefer. checkIpOrGlobalLimit faellt stattdessen auf eine grosszuegige
  // Sturm-Obergrenze zurueck (S-03): Sturm-Schutz statt Lockout-Surface.
  const ipLimit = await checkIpOrGlobalLimit('audit-verify-ip', ip, { max: 20, windowSec: 600 });
  if (!ipLimit.ok) return <RateLimitShell />;

  const decoded = verifyAuditToken(token);

  if (!decoded) {
    return (
      <Shell>
        <div className="text-center">
          <ShieldX className="h-10 w-10 text-red-500 mx-auto mb-3" />
          <h1 className="text-lg font-semibold text-primary mb-1">Link ungültig oder abgelaufen</h1>
          <p className="text-sm text-muted">
            Bitte fordern Sie bei der ausstellenden Stelle einen neuen Prüf-Link an.
          </p>
        </div>
      </Shell>
    );
  }

  // Ein gültiger Link würde sonst pro Abruf die komplette Hash-Kette des
  // Tenants nachrechnen. Der tokenweite Bucket stoppt auch verteilte Abrufe
  // über viele IPs; im Browser landet nur ein nicht umkehrbarer Fingerprint.
  const tokenFingerprint = createHash('sha256').update(token).digest('hex').slice(0, 24);
  const tokenLimit = await checkRateLimit(`audit-verify-token:${tokenFingerprint}`, {
    max: 10,
    windowSec: 600,
  });
  if (!tokenLimit.ok) return <RateLimitShell />;

  // E21: angezeigter Name aus der zentralen Quelle; null, wenn es die Kanzlei nicht mehr gibt.
  const { tenantId } = decoded;
  const instanzName = await withSystemContext(tenantId, async (tx) =>
    (await tx.tenant.count({ where: { id: tenantId } })) === 1
      ? leseInstanzNameTx(tx, tenantId)
      : null,
  );
  if (instanzName === null) {
    return (
      <Shell>
        <div className="text-center">
          <ShieldX className="h-10 w-10 text-red-500 mx-auto mb-3" />
          <h1 className="text-lg font-semibold text-primary">Ausstellende Stelle nicht gefunden</h1>
        </div>
      </Shell>
    );
  }

  const run = fullVerifyRunFor(tenantId);
  const props = { run, instanzName, expiresAt: decoded.expiresAt };
  return (
    <Shell>
      <VerifyStatus {...props} outcome={await run.advance(FIRST_WAIT_MS)} />
    </Shell>
  );
}

interface VerifyStatusProps {
  run: FullVerifyRun;
  instanzName: string;
  expiresAt: Date;
}

/** Ergebnis oder Zwischenstand; der Zwischenstand wird durch den nächsten Stand ersetzt. */
function VerifyStatus({
  outcome,
  ...props
}: VerifyStatusProps & { outcome: FullVerifyOutcome | null }) {
  if (outcome) {
    return (
      <Outcome outcome={outcome} instanzName={props.instanzName} expiresAt={props.expiresAt} />
    );
  }
  return (
    <Suspense fallback={<Progress run={props.run} instanzName={props.instanzName} />}>
      <NextVerifyStatus {...props} />
    </Suspense>
  );
}

async function NextVerifyStatus(props: VerifyStatusProps) {
  return <VerifyStatus {...props} outcome={await props.run.advance(PROGRESS_INTERVAL_MS)} />;
}

function Progress({ run, instanzName }: { run: FullVerifyRun; instanzName: string }) {
  return (
    <div className="text-center" role="status">
      <ShieldAlert className="h-10 w-10 text-yellow-500 mx-auto mb-3" />
      <h1 className="text-lg font-semibold text-primary mb-1">Prüfung läuft</h1>
      <p className="text-sm text-muted">{instanzName}</p>
      <p className="text-sm text-muted mt-3">
        Bisher geprüft: {run.progress.checked.toLocaleString('de-DE')} Audit-Einträge,{' '}
        {run.progress.anchorsChecked.toLocaleString('de-DE')} Rolling-Anker. Noch kein Ergebnis.
      </p>
      <p className="text-sm text-muted mt-1">
        Das Ergebnis erscheint auf dieser Seite. Bleibt der Zwischenstand stehen, laden Sie die
        Seite neu.
      </p>
    </div>
  );
}

function Outcome({
  outcome,
  instanzName,
  expiresAt,
}: {
  outcome: FullVerifyOutcome;
  instanzName: string;
  expiresAt: Date;
}) {
  const { result, persisted, checkpoint, verifiedAt } = outcome;
  const verdict = publicVerifyVerdict(result, persisted, checkpoint);
  const intact = verdict.state === 'intact';
  const deviation = verdict.state === 'deviation';

  return (
    <>
      <div className="flex items-center gap-3 mb-4">
        {intact ? (
          <ShieldCheck className="h-10 w-10 text-emerald-500 shrink-0" />
        ) : (
          <ShieldAlert
            className={`h-10 w-10 shrink-0 ${deviation ? 'text-red-500' : 'text-yellow-500'}`}
          />
        )}
        <div>
          <h1 className="text-lg font-semibold text-primary">
            {intact
              ? 'Manipulationsevidenz intakt'
              : deviation
                ? 'Abweichung festgestellt'
                : 'Prüfung nicht bestätigt'}
          </h1>
          <p className="text-sm text-muted">{instanzName}</p>
        </div>
      </div>

      <dl className="text-sm divide-y divide-border-subtle border-t border-b border-default">
        <Row label="Geprüfte Audit-Einträge" value={result.checked.toLocaleString('de-DE')} />
        <Row
          label="Geprüfte Tagesversiegelungen"
          value={result.sealsChecked.toLocaleString('de-DE')}
        />
        <Row label="Geprüfte Rolling-Anker" value={result.anchorsChecked.toLocaleString('de-DE')} />
        <Row
          label="Rolling-Anker mit Problem"
          value={result.anchorBreaks.length.toLocaleString('de-DE')}
          warn={result.anchorBreaks.length > 0}
        />
        <Row
          label="Lokal noch unverankerte Einträge"
          value={result.unanchoredEntries.toLocaleString('de-DE')}
          warn={result.unanchoredEntries > 0}
        />
        <Row
          label="Versiegelungen mit TSA-Problem"
          value={result.sealBreaks.length.toLocaleString('de-DE')}
          warn={result.sealBreaks.length > 0}
        />
        <Row
          label="Zeitstempel-Modus"
          value={
            result.tsaMode === 'rfc3161' ? 'externe TSA (RFC 3161)' : 'lokal — keine externe TSA'
          }
          warn={result.tsaMode !== 'rfc3161'}
        />
        {result.tsaMode === 'rfc3161' && result.sealsChecked > 0 && (
          <Row
            label="Trust-verankerte Siegel"
            value={`${result.sealsTrustAnchored ?? 0} / ${result.sealsChecked}`}
            warn={(result.sealsTrustAnchored ?? 0) < result.sealsChecked}
          />
        )}
        {result.tsaMode === 'rfc3161' && result.anchorsChecked > 0 && (
          <Row
            label="Trust-verankerte Rolling-Anker"
            value={`${result.anchorsTrustAnchored} / ${result.anchorsChecked}`}
            warn={result.anchorsTrustAnchored < result.anchorsChecked}
          />
        )}
        {result.lateTimestamps && (
          <Row
            label="Zeitstempel erst nach über 48 Stunden"
            value={result.lateTimestamps.count.toLocaleString('de-DE')}
            warn
          />
        )}
        <Row
          label="Hash-Chain"
          value={result.ok ? 'lückenlos verkettet' : 'gebrochen'}
          warn={!result.ok}
        />
        <Row
          label="Kettenende gegenüber letztem Prüflauf"
          value={verdict.tail.label}
          warn={verdict.tail.warn}
        />
        <Row
          label={`Letzter Prüflauf von ${instanzName}`}
          value={verdict.workerRun.label}
          warn={verdict.workerRun.warn}
        />
      </dl>

      {result.lateTimestamps && (
        <p className="text-xs text-muted mt-4">
          Größter Abstand: Eintrag vom {fmtDateMedium(result.lateTimestamps.largest.occurredAt)},
          bestätigt am {fmtDateMedium(result.lateTimestamps.largest.genTime)}. Spät ausgestellte
          Zeitstempel belegen für die Zeit dazwischen nicht, dass Einträge unverändert blieben. Eine
          mögliche Ursache ist ein Ausfall der Zeitstempelstelle.
        </p>
      )}

      <p className="text-xs text-disabled mt-4">
        Verifiziert am {fmtDateTimeMedium(verifiedAt)} · Link gültig bis {fmtDateMedium(expiresAt)}.
        Diese Seite rechnet die SHA-256-Hash-Kette des Audit-Logs und der gekoppelten externen
        Anchor-Kette nach, prüft die RFC-3161-Zeitstempel und gleicht das Kettenende mit dem letzten
        Prüflauf von {instanzName} ab. Es werden keine personenbezogenen Mandantendaten angezeigt.
      </p>
    </>
  );
}

function RateLimitShell() {
  return (
    <Shell>
      <div className="text-center">
        <ShieldAlert className="h-10 w-10 text-yellow-500 mx-auto mb-3" />
        <h1 className="text-lg font-semibold text-primary mb-1">Prüfung vorübergehend begrenzt</h1>
        <p className="text-sm text-muted">
          Bitte warten Sie einige Minuten und rufen Sie den Prüf-Link dann erneut auf.
        </p>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-surface-page flex items-center justify-center p-6">
      <div className="card p-8 max-w-lg w-full">{children}</div>
    </div>
  );
}

function Row({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <dt className="text-muted">{label}</dt>
      <dd className={warn ? 'font-semibold text-red-600' : 'font-medium text-primary'}>{value}</dd>
    </div>
  );
}
