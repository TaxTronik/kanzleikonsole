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
// oder bei Störung steht statt der Ansichten der feste Hinweis. Die Seiten
// prüfen dasselbe selbst (Layouts rendern bei Navigation nicht neu).
// Ohne Assistent und Lesedienst (TX1-KI-003); den Bereich „Betreuung“ führt
// nur die Kanzlei. Quellstand: 76ca3380, portal/(protected)/taxone/layout.tsx.
// =============================================================================

import type { ReactNode } from 'react';
import { TaxoneSubNav } from '@taxone/ui';
import '@taxone/ui/styles/taxone.css';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { dismissHint } from './_aktionen/stammdaten';
import { TaxonePortalProvider } from './_components/ansicht';
import { TaxoneZustand } from './_components/zustand';

async function TaxonePortalLayout({ children }: { children: ReactNode }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const einstellungen = await taxoneLesen(seite, 'portalEinstellungenLesen');
  if (!einstellungen.ok) return <TaxoneZustand zustand={einstellungen.zustand} />;
  const settings = einstellungen.daten;
  return (
    <TaxonePortalProvider
      basePath={TAXONE_PORTAL_BASE}
      advisorLabel={settings.advisorLabel}
      assistant={false}
      hints={{ dismissed: settings.onboarding.dismissedHints, dismiss: dismissHint }}
    >
      <TaxoneSubNav hide={['advisor']} />
      {children}
    </TaxonePortalProvider>
  );
}

export default portalPage(TaxonePortalLayout);
