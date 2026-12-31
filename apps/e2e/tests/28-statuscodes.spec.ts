// Fachkatalog: FIBU-DIENST-001
//
// E3 (Prüfbericht docs/reviews/2026-12-17-fibu-abschluss.md, K-T14): Eine
// Seite des Portals, die es nicht gibt, antwortet mit HTTP 404, nicht mit 200
// und der Nicht-gefunden-Seite im Strom. Ursache war `portal/(protected)/
// loading.tsx`: Die Suspense-Grenze schickte Status 200, bevor die Seite
// notFound() rief (Struktur-Guard src/__tests__/seiten-statuscodes.test.ts).
// Geprüft wird der Status der Dokumentanfrage selbst, je Art des Einstiegs:
// unbekannter Pfad und Seiten mit eigenem notFound() (Anforderung, Verlauf im
// Postfach, auch bei ausgeschaltetem Nachrichtenfach). Gegenprobe: die
// Übersicht des Portals (/portal/dashboard; /portal selbst ist keine Seite) mit 200.
// Voraussetzung: Dev-Seed (Portal-Kontakt), MailHog für den Magic-Link.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { loginAsMandant } from './helpers/portal-auth';

test.describe('Statuscodes im Portal (K-T14)', () => {
  test('nicht vorhandene Seiten antworten mit 404, die Startseite mit 200', async ({
    page,
    request,
  }) => {
    await loginAsMandant(page, request);
    const start = await page.goto(portalUrl('/portal/dashboard'));
    expect(start?.status(), '/portal/dashboard').toBe(200);

    const unbekannt = randomUUID();
    for (const pfad of [
      `/portal/gibt-es-nicht-${unbekannt}`,
      `/portal/requests/${unbekannt}`,
      `/portal/inbox/${unbekannt}`,
    ]) {
      const antwort = await page.goto(portalUrl(pfad));
      expect(antwort?.status(), pfad).toBe(404);
    }
  });
});
