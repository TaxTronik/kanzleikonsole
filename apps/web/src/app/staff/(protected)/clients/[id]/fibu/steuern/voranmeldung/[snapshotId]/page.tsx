// =============================================================================
// Entwurf einer Umsatzsteuer-Voranmeldung oder Sondervorauszahlung (F6)
// Fachkatalog: FIBU-ELSTER-USTVA-001, ELSTER-PRIVACY-NOTICE-001 (Konsole); im
// Dienst FIBU-USTVA-001, TAX-DEADLINE-WORKDAY-001 (ungeprüfte Entwürfe)
//
// Einstieg `fibuMandantSeite(id)`, Daten aus `abgabeLesen` (fibu): die
// Kennzahlen, wie fibu sie für ELSTER einfriert, die Herleitung je Kennzahl,
// Abstimmung und Hinweise, alle Revisionen des Zeitraums und die
// ELSTER-Vorgänge mit Meldungen. Dazu aus der Konsole der ELSTER-Stand
// (Bridge, Datenschutzhinweis) und das eigene Übermittlungsprotokoll mit dem
// Weg, eine ausstehende Rückmeldung an fibu nachzuholen. Die
// Kennzahlenzuordnung ist fachlich ungeprüft (`mappingStatus`).
// Quellstand: feat/fibu-modul @ 76ca3380 (`voranmeldung/[snapshotId]/page.tsx`).
// =============================================================================

import Link from 'next/link';
import type { z } from 'zod';
import { isElsterConfigured } from '@taxtronik/elster';
import { ENDPUNKTE, type VoranmeldungDetailAntwortSchema } from '@taxtronik/fibu-contract';
import {
  betrag,
  ELSTER_MODUS,
  ELSTER_STATUS,
  KENNZAHL_ROLLE,
  kalendertag,
  LEER,
  SNAPSHOT_STATUS,
  SUMME,
  text,
  ZUORDNUNG_KENNZAHLEN,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import { TonBadge } from '@/components/fibu/ton';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { elsterPrivacyStatusTx } from '@/server/elster/privacy-notice';
import { elsterProtokollTx, type ElsterProtokollZeile } from '@/server/fibu/elster';
import { fibuLesen, fibuMandantSeite, fibuTenantLesen } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from '../../../_components/fibu-frame';
import { ElsterRueckmeldungNachholen, VatReturnPanel } from '../../_components/vat-advance-forms';
import {
  NichtFestgeschrieben,
  UeberholteFassung,
  VorjahrGeaendert,
} from '../../_components/steuer-hinweise';
import {
  istUeberholt,
  vorjahrGeaendert,
  type ElsterState,
} from '../../_components/vat-return-state';
import { abgabeBezeichnung } from '../../_components/vorgaben';

type Detail = z.output<typeof VoranmeldungDetailAntwortSchema>;

/** Stand der Kennzahlenzuordnung (Bezeichnung aus fibu; ohne Angabe ungeprüft). */
function zuordnungText(mappingStatus: string | null): string {
  return text(ZUORDNUNG_KENNZAHLEN, mappingStatus ?? 'UNREVIEWED');
}

function Fields({ detail }: { detail: Detail }) {
  return (
    <Rollbereich labelledBy="vat-fields-title" className="card p-4">
      <h2 id="vat-fields-title" className="text-base font-semibold text-primary">
        Kennzahlen
      </h2>
      <p className="text-xs text-muted">
        So friert die Finanzbuchführung die Werte für ELSTER ein. Zuordnung der Kennzahlen:{' '}
        {zuordnungText(detail.mappingStatus)}.
      </p>
      {detail.fields.length === 0 ? (
        <p className="py-3 text-sm text-muted">Keine Kennzahlen.</p>
      ) : (
        <table className="mt-2 w-full max-w-xl text-sm" data-testid="vat-fields">
          <thead>
            <tr className="border-b border-default bg-gray-50">
              <th className="th">Kennzahl</th>
              <th className="th text-right">Wert</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {detail.fields.map((field) => (
              <tr key={field.field}>
                <td className="px-3 py-1 font-mono">Kz {field.field}</td>
                <td className="px-3 py-1 text-right tabular-nums">{field.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail.lines.length > 0 ? <Lines detail={detail} /> : null}
    </Rollbereich>
  );
}

function Lines({ detail }: { detail: Detail }) {
  return (
    <>
      <h3 className="mt-4 text-sm font-semibold text-primary">Herleitung je Kennzahl</h3>
      <table className="mt-2 w-full min-w-[44rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Kennzahl</th>
            <th className="th">Art</th>
            <th className="th text-right">Gebucht</th>
            <th className="th text-right">Formularwert</th>
            <th className="th text-right">Steuer (Formular / gebucht)</th>
            <th className="th text-right">Fakten</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {detail.lines.map((line) => (
            <tr key={`${line.field}:${line.role}`}>
              <td className="px-3 py-1 font-mono">Kz {line.field}</td>
              <td className="px-3 py-1">{text(KENNZAHL_ROLLE, line.role)}</td>
              <td className="px-3 py-1 text-right tabular-nums">{betrag(line.bookAmount)}</td>
              <td className="px-3 py-1 text-right tabular-nums">{line.formValue}</td>
              <td className="px-3 py-1 text-right tabular-nums">
                {line.formTax === null ? LEER : `${betrag(line.formTax)} / ${betrag(line.bookTax)}`}
              </td>
              <td className="px-3 py-1 text-right tabular-nums">{line.facts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Correction({ detail }: { detail: Detail }) {
  if (detail.correctionOfRevision === null) return null;
  return (
    <div className="text-sm">
      <p className="font-medium text-primary">
        Berichtigte Anmeldung zu Revision {detail.correctionOfRevision}
      </p>
      {detail.correctionChanges.length === 0 ? (
        <p className="text-muted">Keine geänderten Kennzahlen.</p>
      ) : (
        <ul className="list-disc pl-5 text-secondary">
          {detail.correctionChanges.map((change) => (
            <li key={change.field}>
              Kz {change.field}: {change.previous ?? LEER} → {change.next ?? LEER}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Reconciliation({ detail }: { detail: Detail }) {
  return (
    <section className="card space-y-3 p-4" aria-labelledby="vat-reconciliation-title">
      <h2 id="vat-reconciliation-title" className="text-base font-semibold text-primary">
        Abstimmung und Hinweise
      </h2>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {detail.totals.map((total) => (
          <div key={total.key}>
            <dt className="text-xs text-muted">{text(SUMME, total.key)}</dt>
            <dd className="tabular-nums">{betrag(total.value)}</dd>
          </div>
        ))}
        <div>
          <dt className="text-xs text-muted">Fällig (Kontrollvorschlag)</dt>
          <dd>
            {kalendertag(detail.dueDate)}
            {detail.statutoryDueDate && detail.statutoryDueDate !== detail.dueDate
              ? ` (gesetzlich ${kalendertag(detail.statutoryDueDate)})`
              : ''}
            {detail.holidayNote ? (
              <span className="block text-xs text-muted">{detail.holidayNote}</span>
            ) : null}
          </dd>
        </div>
      </dl>
      {detail.blockingIssues.length > 0 ? (
        <div className="alert-error-sm" role="alert">
          <p className="font-medium">Sperrende Abweichungen – keine Übermittlung möglich:</p>
          <ul className="list-disc pl-5">
            {detail.blockingIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {detail.warnings.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">
          {detail.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Keine Hinweise.</p>
      )}
      {detail.basisNote ? (
        <p className="text-sm text-secondary">Begründung der Vorjahressumme: {detail.basisNote}</p>
      ) : null}
      <Correction detail={detail} />
    </section>
  );
}

function Revisions({ clientId, detail }: { clientId: string; detail: Detail }) {
  return (
    <Rollbereich labelledBy="vat-revisions-title" className="card p-4">
      <h2 id="vat-revisions-title" className="text-base font-semibold text-primary">
        Revisionen des Zeitraums
      </h2>
      <table className="mt-2 w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Revision</th>
            <th className="th">Status</th>
            <th className="th">Berechnet</th>
            <th className="th">Geprüft</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {detail.revisions.map((revision) => (
            <tr key={revision.id}>
              <td className="px-3 py-1 tabular-nums">
                {revision.id === detail.snapshot.id ? (
                  <span className="font-medium">{revision.revision} (angezeigt)</span>
                ) : (
                  <Link
                    className="underline"
                    href={fibuHref(clientId, `steuern/voranmeldung/${revision.id}`)}
                  >
                    {revision.revision}
                  </Link>
                )}
              </td>
              <td className="px-3 py-1">
                <TonBadge zustand={zustand(SNAPSHOT_STATUS, revision.status)} />
              </td>
              <td className="px-3 py-1 text-xs text-muted">
                {zeitpunktBerlin(revision.createdAt)}
                {revision.createdBy ? ` · ${revision.createdBy.name}` : ''}
              </td>
              <td className="px-3 py-1 text-xs text-muted">
                {revision.reviewedAt
                  ? `${zeitpunktBerlin(revision.reviewedAt)}${revision.reviewedBy ? ` · ${revision.reviewedBy.name}` : ''}`
                  : LEER}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}

function ElsterHistory({ detail }: { detail: Detail }) {
  return (
    <section className="card space-y-2 p-4" aria-labelledby="vat-elster-title">
      <h2 id="vat-elster-title" className="text-base font-semibold text-primary">
        ELSTER-Vorgänge zu dieser Revision
      </h2>
      {detail.elster.length === 0 ? (
        <p className="text-sm text-muted">Noch keine.</p>
      ) : (
        <ul className="space-y-3" data-testid="vat-elster-history">
          {detail.elster.map((vorgang) => (
            <li key={vorgang.id} className="text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <TonBadge zustand={zustand(ELSTER_STATUS, vorgang.status)} />
                <span>{text(ELSTER_MODUS, vorgang.mode)}</span>
                {vorgang.returnCode !== null ? (
                  <span className="text-muted">Rückgabecode {vorgang.returnCode}</span>
                ) : null}
                <span className="text-xs text-muted">
                  {zeitpunktBerlin(vorgang.createdAt)}
                  {vorgang.requestedBy ? ` · ${vorgang.requestedBy.name}` : ''}
                </span>
              </div>
              {vorgang.message ? <p className="text-xs text-secondary">{vorgang.message}</p> : null}
              {vorgang.meldungen.length > 0 ? (
                <ul className="mt-1 list-disc pl-5 text-xs text-secondary">
                  {vorgang.meldungen.map((meldung, index) => (
                    <li key={`${vorgang.id}:${index}`}>
                      {meldung.art}
                      {meldung.feld ? ` (${meldung.feld})` : ''}: {meldung.text ?? LEER}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Rückmeldung an fibu im Protokoll der Konsole (feste Texte). */
const RUECKMELDUNG = {
  ANGENOMMEN: { text: 'übernommen', ton: 'ok' },
  ABGELEHNT: { text: 'nicht übernommen', ton: 'fehler' },
} as const;

function Rueckmeldung({
  clientId,
  zeile,
  darfNachholen,
}: {
  clientId: string;
  zeile: ElsterProtokollZeile;
  darfNachholen: boolean;
}) {
  if (zeile.ergebnis === null) return <span className="text-muted">{LEER}</span>;
  if (zeile.rueckmeldung !== null) {
    const stand = RUECKMELDUNG[zeile.rueckmeldung.status as keyof typeof RUECKMELDUNG];
    return <TonBadge zustand={stand ?? { text: zeile.rueckmeldung.status, ton: 'neutral' }} />;
  }
  return (
    <div className="space-y-1">
      <TonBadge zustand={{ text: 'ausstehend', ton: 'hinweis' }} />
      {darfNachholen ? (
        <ElsterRueckmeldungNachholen clientId={clientId} uebermittlungId={zeile.id} />
      ) : null}
    </div>
  );
}

function ElsterProtokoll({
  clientId,
  zeilen,
  darfNachholen,
}: {
  clientId: string;
  zeilen: readonly ElsterProtokollZeile[];
  darfNachholen: boolean;
}) {
  return (
    <Rollbereich labelledBy="vat-protokoll-title" className="card p-4">
      <h2 id="vat-protokoll-title" className="text-base font-semibold text-primary">
        Übermittlungsprotokoll der Konsole
      </h2>
      <p className="text-xs text-muted">
        Momentaufnahme jeder Übermittlung mit Steuerverbindung und Steuernummer; diese Angaben
        erreichen die Finanzbuchführung nicht.
      </p>
      {zeilen.length === 0 ? (
        <p className="py-3 text-sm text-muted">Noch keine Übermittlung.</p>
      ) : (
        <table className="mt-2 w-full min-w-[40rem] text-sm" data-testid="vat-elster-protokoll">
          <thead>
            <tr className="border-b border-default bg-gray-50">
              <th className="th">Angefordert</th>
              <th className="th">Betriebsart</th>
              <th className="th">Ergebnis</th>
              <th className="th">Rückmeldung an die Finanzbuchführung</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {zeilen.map((zeile) => (
              <tr key={zeile.id}>
                <td className="px-3 py-1 text-xs text-muted">
                  {zeitpunktBerlin(zeile.erstelltAm)}
                </td>
                <td className="px-3 py-1">{text(ELSTER_MODUS, zeile.mode)}</td>
                <td className="px-3 py-1">
                  {zeile.ergebnis ? (
                    <>
                      <TonBadge zustand={zustand(ELSTER_STATUS, zeile.ergebnis.status)} />
                      {zeile.ergebnis.returnCode !== null ? (
                        <span className="ml-2 text-xs text-muted">
                          Rückgabecode {zeile.ergebnis.returnCode}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-xs text-muted">kein Ergebnis protokolliert</span>
                  )}
                </td>
                <td className="px-3 py-1">
                  <Rueckmeldung clientId={clientId} zeile={zeile} darfNachholen={darfNachholen} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Rollbereich>
  );
}

function Kopf({ clientId, detail }: { clientId: string; detail: Detail }) {
  return (
    <>
      <p className="text-sm">
        <Link
          className="underline"
          href={`${fibuHref(clientId, 'steuern')}?year=${detail.snapshot.period.slice(0, 4)}`}
        >
          Zurück zur Liste der Voranmeldungen
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <TonBadge zustand={zustand(SNAPSHOT_STATUS, detail.snapshot.status)} />
        <span>Revision {detail.snapshot.revision}</span>
        {detail.snapshot.correction ? <span>berichtigte Anmeldung (Kz 10)</span> : null}
        {!detail.latestRevision ? <span className="text-muted">ältere Revision</span> : null}
        {!detail.periodEnded ? <span className="text-muted">Zeitraum läuft noch</span> : null}
      </div>
    </>
  );
}

export default async function FibuVoranmeldungPage({
  params,
}: {
  params: Promise<{ id: string; snapshotId: string }>;
}) {
  const { id, snapshotId } = await params;
  const seite = await fibuMandantSeite(id);
  notFoundUnlessUuid(snapshotId);
  if (!seite.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        section="steuern"
        title="Voranmeldung"
        zustand={seite.zustand}
      />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="steuern" title="Voranmeldung">
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const gelesen = await fibuLesen(seite, ENDPUNKTE.abgabeLesen, {
    params: { abgabeId: snapshotId.toLowerCase() },
  });
  if (!gelesen.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section="steuern"
        title="Voranmeldung"
        zustand={gelesen.zustand}
      />
    );
  }
  const detail = gelesen.daten;
  const { tenantId, staffId } = seite.session.user;
  const { privacy, protokoll } = await fibuTenantLesen(seite, async (tx) => ({
    privacy: await elsterPrivacyStatusTx(tx, { tenantId, actorId: staffId }),
    protokoll: await elsterProtokollTx(tx, {
      tenantId,
      mandantId: seite.mandantId,
      fibuSnapshotId: detail.snapshot.id,
    }),
  }));
  const elster: ElsterState = { configured: isElsterConfigured(), ...privacy };
  const titel =
    detail.snapshot.returnType === 'VAT_ADVANCE'
      ? `Umsatzsteuer-Voranmeldung ${abgabeBezeichnung(detail.snapshot)}`
      : abgabeBezeichnung(detail.snapshot);

  return (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="steuern"
      title={titel}
      lead="Entwurf aus den festgeschriebenen Steuerfakten aller Betriebe; nicht übermittelt."
    >
      <Kopf clientId={id} detail={detail} />
      {detail.latestRevision && istUeberholt(detail.snapshot) ? (
        <UeberholteFassung fassung={detail.snapshot} />
      ) : null}
      {detail.latestRevision ? <VorjahrGeaendert zahl={vorjahrGeaendert(detail.snapshot)} /> : null}
      <NichtFestgeschrieben
        clientId={id}
        offen={detail.unpostedTransactions}
        zeitraum="in diesem Zeitraum"
      />
      <VatReturnPanel
        clientId={id}
        snapshot={{
          id: detail.snapshot.id,
          returnType: detail.snapshot.returnType,
          period: detail.snapshot.period,
          status: detail.snapshot.status,
          latestRevision: detail.latestRevision,
          transmittable: detail.snapshot.transmittable,
          outdated: istUeberholt(detail.snapshot),
          periodEnded: detail.periodEnded,
        }}
        permissions={{ book: rechte.book, post: rechte.post }}
        elster={elster}
      />
      <Fields detail={detail} />
      <Reconciliation detail={detail} />
      <ElsterHistory detail={detail} />
      <ElsterProtokoll clientId={id} zeilen={protokoll} darfNachholen={rechte.post} />
      <Revisions clientId={id} detail={detail} />
      <FibuDraftNotice />
    </FibuFrame>
  );
}
