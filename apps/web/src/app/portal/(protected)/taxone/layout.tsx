// =============================================================================
// Rahmen von taxone im Portal („Mein Betrieb“, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// Basis-Pfade und Bezeichnung der betreuenden Stelle für die Ansichten aus
// @taxone/ui, darüber die Bereichsnavigation. Routen und Aktionen nennen den
// angezeigten Mandanten (_components/ansicht.tsx); ist eine Seite oder dieses
// Layout für einen anderen gerendert, steht dort der Hinweis zum Neuladen (K-N01).
// Einstieg wie jede Seite über
// fibuPortalSeite() (Sitzung, Modul `fibu`, Dienst eingerichtet, Akteur der
// Kontaktperson; Mandant nur aus der Sitzung). Ohne Dienst, ohne Freischaltung
// oder bei Störung steht statt der Ansichten der feste Hinweis; ihn zeigt die
// Seite, denn jede prüft dasselbe selbst (Layouts rendern bei Navigation nicht
// neu). Das Layout gibt die Seite deshalb immer aus: Ließe es sie weg, käme auch
// ihr „nicht gefunden“ für eine ungültige Kennung nicht an (HTTP 200 statt 404).
// Sind nur die Einstellungen nicht lesbar, gelten die Vorgaben des Kerns.
// Ohne Assistent und Lesedienst (TX1-KI-003); den Bereich „Betreuung“ führt
// nur die Kanzlei. Quellstand: 76ca3380, portal/(protected)/taxone/layout.tsx.
// =============================================================================

import type { ReactNode } from 'react';
import { DEFAULT_SETTINGS } from '@taxone/core';
import '@taxone/ui/styles/taxone.css';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { dismissHint } from './_aktionen/stammdaten';
import { TaxonePortalProvider } from './_components/ansicht';
import { Bereichsleiste } from './_components/bereichsleiste';

async function TaxonePortalLayout({ children }: { children: ReactNode }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return children;
  const einstellungen = await taxoneLesen(seite, 'portalEinstellungenLesen');
  const settings = einstellungen.ok ? einstellungen.daten : DEFAULT_SETTINGS;
  return (
    <TaxonePortalProvider
      basePath={TAXONE_PORTAL_BASE}
      advisorLabel={settings.advisorLabel}
      assistant={false}
      hints={{ dismissed: settings.onboarding.dismissedHints, dismiss: dismissHint }}
    >
      {einstellungen.ok ? <Bereichsleiste /> : null}
      {children}
    </TaxonePortalProvider>
  );
}

export default portalPage(TaxonePortalLayout);
