// =============================================================================
// taxone in der Mandantenakte: Rahmen (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001
//
// Einstieg fibuMandantSeite(id) (Mandantenzugriff zuerst, Modul `fibu`,
// Dienst eingerichtet, Akteur mit `cli`). Ohne fibu-Recht, ohne eingerichtete
// Buchhaltung (taxone-Endpunkte antworten dann 404, `buchhaltungPflicht` in
// fibu) oder bei Störung steht statt der Ansichten der feste Hinweis; ihn zeigt
// die Seite, denn jede prüft dasselbe selbst (Layouts rendern bei Navigation
// nicht neu). Das Layout gibt die Seite immer aus, damit ihr „nicht gefunden“
// für eine ungültige Kennung ankommt (wie im Portal, taxone/layout.tsx).
// Quellstand: 76ca3380, staff/(protected)/clients/[id]/taxone/layout.tsx.
// =============================================================================

import type { ReactNode } from 'react';
import { DEFAULT_SETTINGS } from '@taxone/core';
import { TaxoneProvider } from '@taxone/ui';
import '@taxone/ui/styles/taxone.css';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneKanzleiBasis } from '@/server/fibu/taxone/pfade';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { fibuRechte } from '../fibu/_components/fibu-frame';
import { TaxoneKanzleiRahmen } from './_components/rahmen';

export default async function TaxoneKanzleiLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiRahmen mandantId={id}>{children}</TaxoneKanzleiRahmen>;
  const rahmen = { mandantId: seite.mandantId, mandantName: seite.mandant.name };
  if (!fibuRechte(seite.akteur).any) {
    return <TaxoneKanzleiRahmen {...rahmen}>{children}</TaxoneKanzleiRahmen>;
  }
  const einstellungen = await taxoneLesenOptional(seite, 'taxoneEinstellungenLesen');
  const settings = (einstellungen.ok ? einstellungen.daten : null) ?? DEFAULT_SETTINGS;
  return (
    <TaxoneProvider
      basePath={taxoneKanzleiBasis(seite.mandantId)}
      advisorLabel={settings.advisorLabel}
      assistant={false}
    >
      <TaxoneKanzleiRahmen {...rahmen} ansicht={einstellungen.ok && einstellungen.daten !== null}>
        {children}
      </TaxoneKanzleiRahmen>
    </TaxoneProvider>
  );
}
