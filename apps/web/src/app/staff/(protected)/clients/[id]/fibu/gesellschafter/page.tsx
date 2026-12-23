// =============================================================================
// Gesellschafter bzw. Inhaber eines Mandanten (C1, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-EUER-001
// (ungeprüfte Entwürfe)
//
// Jede Zeile auf einem Privatkonto nennt die Person, der sie zuzurechnen ist; ohne
// Eintrag hier lassen sich Entnahmen und Einlagen nicht buchen. Auch bei einem
// Einzelunternehmen steht deshalb eine Person hier, der Inhaber. Die Liste sieht,
// wer ein fibu-Recht hat; erfassen und ändern kann nur, wer verwalten darf.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { kalendertag, LEER } from '@taxtronik/fibu-contract/anzeige';
import type { ReactNode } from 'react';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuRechte,
} from '../_components/fibu-frame';
import { naechstesKuerzel } from './personen';
import { PersonAktionen, PersonAnlegenForm, type Person } from './personen-formulare';

const TITEL = 'Gesellschafter und Inhaber';
const LEAD =
  'Personen, denen Entnahmen und Einlagen zugerechnet werden. Bei einem Einzelunternehmen ist das nur der Inhaber; auch er wird einmal erfasst.';

function Personenliste({
  clientId,
  personen,
  verwalten,
}: {
  clientId: string;
  personen: readonly Person[];
  verwalten: boolean;
}) {
  return (
    // `relative`: Sonst verbreitert die unsichtbare Überschrift der Aktionen die Seite.
    <Rollbereich label="Gesellschafter und Inhaber" className="card relative">
      <table className="w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th px-3 py-2">Kürzel</th>
            <th className="th px-3 py-2">Name</th>
            <th className="th px-3 py-2">Beteiligt ab</th>
            <th className="th px-3 py-2">Bis</th>
            {verwalten ? (
              <th className="th px-3 py-2">
                <span className="sr-only">Aktionen</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {personen.map((person) => (
            <tr key={person.id}>
              <td className="px-3 py-2 font-mono text-xs">{person.code}</td>
              <td className="px-3 py-2">
                <span className="text-primary">{person.displayName}</span>
                {person.validTo ? <span className="badge-gray ml-2">ausgetreten</span> : null}
                {person.inUse && !person.validTo ? (
                  <span className="block text-xs text-muted">
                    Schon gebucht: Kürzel, Name und Beginn stehen fest.
                  </span>
                ) : null}
              </td>
              <td className="px-3 py-2 tabular-nums">{kalendertag(person.validFrom)}</td>
              <td className="px-3 py-2 tabular-nums">
                {person.validTo ? kalendertag(person.validTo) : LEER}
              </td>
              {verwalten ? (
                <td className="px-3 py-2">
                  <PersonAktionen clientId={clientId} person={person} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}

export default async function FibuShareholdersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        section="gesellschafter"
        title={TITEL}
        zustand={seite.zustand}
      />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const rahmen = (inhalt: ReactNode) => (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="gesellschafter"
      title={TITEL}
      lead={LEAD}
    >
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="gesellschafter"
      title={TITEL}
      zustand={zustand}
    />
  );
  const uebersicht = await fibuLesen(seite, ENDPUNKTE.uebersichtLesen);
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (uebersicht.daten.ledger === null) return rahmen(<FibuNotSetUp clientId={id} />);
  const liste = await fibuLesen(seite, ENDPUNKTE.gesellschafterLesen);
  if (!liste.ok) return zustandSeite(liste.zustand);
  const personen = liste.daten.shareholders;

  return rahmen(
    <>
      {personen.length === 0 ? (
        <p className="alert-info leading-relaxed" role="status">
          Noch keine Person erfasst. Entnahmen und Einlagen lassen sich erst buchen, wenn hier der
          Inhaber oder die Gesellschafter stehen.
          {rechte.admin ? ' Erfassen Sie sie im Formular darunter.' : ''}
        </p>
      ) : (
        <Personenliste clientId={id} personen={personen} verwalten={rechte.admin} />
      )}
      {rechte.admin ? (
        // Der Schlüssel leert das Formular, sobald die neue Person in der Liste steht.
        <PersonAnlegenForm
          key={personen.length}
          clientId={id}
          kuerzel={naechstesKuerzel(personen.map((person) => person.code))}
        />
      ) : (
        <p className="text-xs text-muted">
          Erfassen und ändern kann diese Angaben, wer die Buchhaltung verwalten darf. Das Recht
          vergibt die Leitung in der Benutzerverwaltung.
        </p>
      )}
    </>,
  );
}
