// =============================================================================
// Simulierte Betriebsprüfung und Prüferzugang (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-BP-SIM-001,
// FIBU-AUDITOR-ACCESS-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, pruefung/page.tsx). Fester,
// transparenter Regelkatalog über festgeschriebene Daten (`pruefungenLesen`);
// Befunde sind Prüfhinweise, keine Feststellungen. Die Bearbeitung der
// Befunde bietet der Vertrag nicht an (offener Punkt wie im Quellstand).
//
// Prüferzugang: Personen mit dem Recht „Verwalten“ sehen die Freigaben des
// Mandanten (`prueferfreigabenLesen`, ergänzt um die Prüferkonten der Konsole)
// und erteilen oder widerrufen sie mit erneuter Anmeldung; ohne dieses Recht
// liest die Seite die Freigaben gar nicht (fibu verlangt „verwalten“). Ein
// neues Prüferkonto verlangt zusätzlich FIBU_AUDITOR_MANAGE (E18); ohne das
// Recht nennt das Formular nur vorhandene Prüferkonten. Die
// Leseansicht des Prüfers liegt unter /staff/pruefer. Vorbelegungen:
// `./vorgaben.ts` (Berliner Kalendertag).
// =============================================================================

import {
  ENDPUNKTE,
  PRUEFER_STEUERBEREICHE,
  type FreigabeAuswahlAntwortSchema,
  type PruefungenAntwortSchema,
  type UebersichtAntwortSchema,
} from '@taxtronik/fibu-contract';
import {
  BEFUND_STATUS,
  berlinerKalendertag,
  betrag,
  kalendertag,
  PRUEFUNG_STATUS,
  text,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { hasStaffPermission } from '@/server/auth/rbac';
import {
  PRUEFERKONTO_RECHT,
  prueferkontenLesenTx,
  type PrueferkontoAnzeige,
} from '@/server/fibu/prueferkonto';
import {
  fibuLesen,
  fibuLesenOptional,
  fibuMandantSeite,
  fibuTenantLesen,
  type FibuMandantSeite,
} from '@/server/fibu/seite';
import { listenSeite, seitenAbfrage, vorhandeneSeiteLesen } from '@/server/fibu/blaettern';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { AuditorGrantForm, type AuditorScopeOptions } from '../_components/auditor-access';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuHref,
  fibuRechte,
} from '../_components/fibu-frame';
import { Kuerzungshinweis, ListenSeiten } from '../_components/listen-seiten';
import { AuditRequestForm } from '../_components/request-forms';
import { AuditorGrantList, type Freigabe } from './freigaben';
import { pruefungZeitraumVorgabe } from './vorgaben';

type Pruefungsfall = z.output<typeof PruefungenAntwortSchema>['cases'][number];
type Uebersicht = z.output<typeof UebersichtAntwortSchema>;
type Auswahl = z.output<typeof FreigabeAuswahlAntwortSchema>;

const TITEL = 'Simulierte Betriebsprüfung';
const LEAD =
  'Prüfhinweise aus einem festen Regelkatalog über festgeschriebene Daten; keine Feststellungen.';

function AuditCase({ auditCase }: { auditCase: Pruefungsfall }) {
  return (
    <article className="card space-y-3 p-4">
      <h3 className="text-base font-semibold text-primary">
        {auditCase.label} <TonBadge zustand={zustand(PRUEFUNG_STATUS, auditCase.status)} />
      </h3>
      <p className="text-xs text-muted">
        {kalendertag(auditCase.periodFrom)}–{kalendertag(auditCase.periodTo)} ·{' '}
        {auditCase.snapshots} Bestand/Bestände · mögliche Steuerwirkung{' '}
        {betrag(auditCase.potentialTaxTotal)}
      </p>
      {auditCase.findings.length === 0 ? (
        <p className="text-sm text-muted">Keine Befunde.</p>
      ) : (
        <ul className="divide-y divide-border-subtle text-sm">
          {auditCase.findings.map((finding) => (
            <li key={finding.id} className="py-2">
              <p className="font-medium text-primary">
                {finding.title}{' '}
                <span className="badge-gray">{text(BEFUND_STATUS, finding.status)}</span>{' '}
                <span className="badge-yellow">Risiko {finding.ruleRisk}</span>
              </p>
              <p className="text-secondary">{finding.explanation}</p>
              <p className="text-xs text-muted">
                Regel {finding.testId} · Reichweite {finding.reach}
                {finding.potentialTaxAmount
                  ? ` · Steuerwirkung ${betrag(finding.potentialTaxAmount)}`
                  : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** Auswahl für das Formular; Wirtschaftsjahre mit Zeitraum aus der Übersicht. */
function auswahlOptionen(auswahl: Auswahl, stamm: Uebersicht): AuditorScopeOptions {
  const zeitraum = new Map(stamm.fiscalYears.map((fy) => [fy.id, fy]));
  return {
    businessUnits: auswahl.businessUnits,
    fiscalYears: auswahl.fiscalYears.map((jahr) => {
      const fy = zeitraum.get(jahr.id);
      const bis = fy ? ` (${kalendertag(fy.startsOn)} bis ${kalendertag(fy.endsOn)})` : '';
      return { id: jahr.id, label: `${jahr.businessUnitName} ${jahr.year}${bis}` };
    }),
  };
}

interface Prueferzugang {
  grants: readonly Freigabe[];
  konten: ReadonlyMap<string, PrueferkontoAnzeige>;
  optionen: AuditorScopeOptions;
}

/** Freigaben und Auswahl (nur mit „verwalten“), ergänzt um die Prüferkonten der Konsole. */
async function prueferzugangLesen(
  seite: FibuMandantSeite,
  stamm: Uebersicht,
): Promise<{ ok: true; daten: Prueferzugang } | { ok: false; zustand: FibuSeitenZustand }> {
  const [freigaben, auswahl] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.prueferfreigabenLesen),
    fibuLesen(seite, ENDPUNKTE.prueferfreigabeAuswahlLesen),
  ]);
  if (!freigaben.ok) return freigaben;
  if (!auswahl.ok) return auswahl;
  const grants = freigaben.daten.grants;
  const konten = await fibuTenantLesen(seite, (tx) =>
    prueferkontenLesenTx(
      tx,
      seite.session.user.tenantId,
      grants.map((g) => g.pruefer.id),
    ),
  );
  return { ok: true, daten: { grants, konten, optionen: auswahlOptionen(auswahl.daten, stamm) } };
}

export default async function FibuAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="pruefung" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const rahmen = (inhalt: ReactNode) => (
    <FibuFrame clientId={id} clientName={mandant.name} section="pruefung" title={TITEL} lead={LEAD}>
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  const zustandSeite = (fehler: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="pruefung"
      title={TITEL}
      zustand={fehler}
    />
  );
  const wunsch = listenSeite((await searchParams)['seite']);
  // `pruefungenLesen` antwortet ohne Buchhaltung mit 404 (→ null).
  const [uebersicht, pruefungen] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    vorhandeneSeiteLesen(wunsch, (nr) =>
      fibuLesenOptional(seite, ENDPUNKTE.pruefungenLesen, { query: seitenAbfrage(nr) }),
    ),
  ]);
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!pruefungen.ok) return zustandSeite(pruefungen.zustand);
  if (uebersicht.daten.ledger === null || pruefungen.daten === null) {
    return rahmen(<FibuNotSetUp clientId={id} />);
  }
  const zugang = rechte.admin ? await prueferzugangLesen(seite, uebersicht.daten) : null;
  if (zugang && !zugang.ok) return zustandSeite(zugang.zustand);
  const heute = berlinerKalendertag();
  const zeitraum = pruefungZeitraumVorgabe(heute);
  const cases = pruefungen.daten.cases;

  return rahmen(
    <>
      {rechte.book ? (
        <AuditRequestForm clientId={id} defaultFrom={zeitraum.von} defaultTo={zeitraum.bis} />
      ) : null}
      <Kuerzungshinweis umfang={pruefungen.daten} einheit="Prüfungen" />
      {cases.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Noch keine Prüfung gelaufen.</p>
      ) : (
        cases.map((auditCase) => <AuditCase key={auditCase.id} auditCase={auditCase} />)
      )}
      <ListenSeiten umfang={pruefungen.daten} basis={fibuHref(id, 'pruefung')} />
      {zugang?.ok ? (
        <section className="space-y-3" aria-labelledby="fibu-auditor-access">
          <h2 id="fibu-auditor-access" className="text-lg font-semibold text-primary">
            Prüferzugang
          </h2>
          <AuditorGrantList
            clientId={id}
            grants={zugang.daten.grants}
            konten={zugang.daten.konten}
          />
          <AuditorGrantForm
            clientId={id}
            today={heute}
            options={zugang.daten.optionen}
            taxScopeOptions={PRUEFER_STEUERBEREICHE}
            kontenAnlegen={hasStaffPermission(seite.session, PRUEFERKONTO_RECHT)}
          />
        </section>
      ) : null}
      <FibuDraftNotice />
    </>,
  );
}
