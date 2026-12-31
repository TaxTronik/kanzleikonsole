# CSP der Datei-Routen (31. Dezember 2026)

- Anlass: Fund einer Nachprüfung am Stand `38bb2c935`, auch in `main` (`32b33fb1`) enthalten. DOC-PORTAL-SHARING-001
  verlangt für Vorschauen als `text/plain` die CSP `sandbox`; im Browser kam sie nicht an.
- Geprüfter Stand: `731f9e0e9`.
- Commit-Kennungen: Außer `32b33fb1` sind es Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regel: DOC-PORTAL-SHARING-001, bleibt ungeprüfter Entwurf.
- Gelesen: die früheren Berichte zu CSP und Vorschau; keiner führt dazu einen offenen Punkt.

**Ursache:** Der Proxy setzt die CSP der Seiten auf jede Antwort, bevor der Route Handler läuft. Next überträgt eine Kopfzeile
des Handlers nur, wenn sie noch fehlt. So ging jede eigene CSP verloren. Die Tests riefen die Handler
unmittelbar auf und sahen sie deshalb.

- [x] **Die eigene CSP kommt an:** Auf zwölf Wegen lässt der Proxy seine weg, und der Handler setzt immer eine
      (`apps/web/src/lib/datei-csp.ts`). **Nachweis:** `route-csp-erreicht-browser.test.ts`, vorher rot.
- [x] **Keine Antwort ohne CSP:** Ohne eigene gilt auf diesen Wegen `default-src 'none'` mit Stilen für die Fehlerseite, auch bei
      Ablehnungen. Alle anderen behalten die des Proxys. **Nachweis:** `datei-routen-csp.test.ts` geht alle Route Handler durch. Er
      fand dabei `eingang/[id]/stand`: Der Weg passt auf das Muster der Eingangsdatei und stünde sonst ohne CSP da.
- [x] **Weitere Einstiege:** Wissensanlagen, Portal, Signaturlink, Ausweisquelle, Assistenz und taxone gehen über dieselben zwölf
      Wege. **Nachweis:** derselbe Test folgt jedem Aufruf bis zur Stelle, die eine CSP setzt. Von den übrigen Wegen liefert nur
      der Kalender (`api/portal/ical/[token]`) `inline`, als `text/calendar` mit der CSP des Proxys (im Code nachgesehen).
- [x] **PDF bleibt sichtbar:** Mit der neuen CSP zeigen Chromium und Firefox eine PDF, oben und im Rahmen. Auch mit `sandbox`
      zeigten beide sie noch; ältere Versionen und Safari sind nicht geprüft, deshalb bleibt PDF ohne `sandbox`.
      **Nachweis:** Bedienprobe mit einem kleinen HTTP-Server, je sechs CSP-Fassungen, Bildschirmfotos angesehen.
- [x] **Text-, Bild-, PDF- und Vollmachtsansicht am Produktionsbuild:** sichtbar, Text ohne Zugriff auf die Herkunft der
      Anwendung. **Nachweis:** `35-dateivorschau.spec.ts` in Chromium, 2 von 2, Bildschirmfotos angesehen.

## Offen

- [ ] Dasselbe gilt für Kopfzeilen aus `next.config.mjs`. `referrer-policy: no-referrer` an Lohnanlagen und an Dateien früherer
      Formularstände kommt deshalb vermutlich als `strict-origin-when-cross-origin` an. Gelesen, nicht ausgeführt.
