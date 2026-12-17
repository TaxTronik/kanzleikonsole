// =============================================================================
// taxone in der Mandantenakte: Rahmen (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001
//
// Einstieg fibuMandantSeite(id) (Mandantenzugriff zuerst, Modul `fibu`,
// Dienst eingerichtet, Akteur mit `cli`). Ohne fibu-Recht, ohne eingerichtete
// Buchhaltung (taxone-Endpunkte antworten dann 404, `buchhaltungPflicht` in
// fibu) oder bei Störung steht statt der Ansichten der feste Hinweis. Die
// Seiten prüfen dasselbe selbst (Layouts rendern bei Navigation nicht neu).
// Quellstand: 76ca3380, staff/(protected)/clients/[id]/taxone/layout.tsx.
// =============================================================================

import type { ReactNode } from 'react';
import { TaxoneProvider } from '@taxone/ui';
import '@taxone/ui/styles/taxone.css';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneKanzleiBasis } from '@/server/fibu/taxone/pfade';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { FibuNoPermission, FibuNotSetUp, fibuRechte } from '../fibu/_components/fibu-frame';
import {
  TaxoneKanzleiHinweis,
  TaxoneKanzleiRahmen,
  TaxoneKanzleiZustand,
} from './_components/rahmen';

export default async function TaxoneKanzleiLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <TaxoneKanzleiRahmen mandantId={id}>
        <TaxoneKanzleiZustand zustand={seite.zustand} />
      </TaxoneKanzleiRahmen>
    );
  }
  const rahmen = { mandantId: seite.mandantId, mandantName: seite.mandant.name };
  if (!fibuRechte(seite.akteur).any) {
    return (
      <TaxoneKanzleiRahmen {...rahmen}>
        <TaxoneKanzleiHinweis>
          <FibuNoPermission />
        </TaxoneKanzleiHinweis>
      </TaxoneKanzleiRahmen>
    );
  }
  const einstellungen = await taxoneLesenOptional(seite, 'taxoneEinstellungenLesen');
  if (!einstellungen.ok || einstellungen.daten === null) {
    return (
      <TaxoneKanzleiRahmen {...rahmen}>
        {einstellungen.ok ? (
          <TaxoneKanzleiHinweis>
            <FibuNotSetUp clientId={seite.mandantId} />
          </TaxoneKanzleiHinweis>
        ) : (
          <TaxoneKanzleiZustand zustand={einstellungen.zustand} />
        )}
      </TaxoneKanzleiRahmen>
    );
  }
  return (
    <TaxoneProvider
      basePath={taxoneKanzleiBasis(seite.mandantId)}
      advisorLabel={einstellungen.daten.advisorLabel}
      assistant={false}
    >
      <TaxoneKanzleiRahmen {...rahmen}>{children}</TaxoneKanzleiRahmen>
    </TaxoneProvider>
  );
}
