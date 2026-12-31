# Erstinstallation und Neuaufbau mit eigenem nginx (31. Dezember 2026)

- Stand: `23e17691b`, Version 0.3.0 (unveröffentlicht), Images für diese Prüfung frisch gebaut und über einen
  eigenen Release-Kanal mit eigenem Schlüssel bezogen. Zwei leere Debian-13-Server als Container, Platzhalterdaten.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Weg: README und [Erstinstallation](../operations/initial-deploy.md), Standardmethode, Assistent im Dialog, nginx
  1.26.3 nach der Vorlage, selbst erzeugte Zertifikate; danach Tax-CMS, fibu, signal (extern), n8n und der
  [Neuaufbau](../operations/disaster-recovery.md#8-checkliste-server-kompletter-neuaufbau).
- Frühere Berichte: [Umstieg und Rückweg](2026-12-31-umstieg-und-rueckweg.md). Die Prüfung lief durch KI-Werkzeuge
  und ist keine fachliche Freigabe.

## Behoben

- [x] **n8n-Eigentümer über die öffentliche Adresse:** n8n fragt bei der Ersteinrichtung nach keinem Zugang. Ursache:
      Die Vorlage leitet jeden Pfad des n8n-VHosts weiter. **Nachweis:** Im Labor entstand das Konto von einem fremden
      Rechner aus (200); „n8n bekommt seinen Eigentümer nicht über die öffentliche Adresse“ in
      `nginx-template.test.mjs` ist ohne die Sperre rot.
- [x] **`doctor` warnt zu Unrecht:** `TCMS_NETZ_portal` und `FIBU_NETZ_portal` verlangten das Netz der Kanzlei, das
      Portal hat aber je Dienst ein eigenes. **Nachweis:** Fälle in `ops-tcms.test.sh` und `ops-fibu.test.sh`;
      auf dem neu aufgebauten Server melden beide Zeilen `OK`.
- [x] **Reihenfolge beim eigenen Proxy:** Ohne laufenden Proxy oder mit einem Zertifikat, dem der Server nicht
      vertraut, endet der erste `deploy` nach der Migration mit einem Fehler. Die Anleitung nennt jetzt, was vorher
      stehen muss. **Nachweis:** zwei gescheiterte Läufe, der dritte endet mit rc 0.
- [x] **Neuaufbau:** Befehl für die n8n-Datenbank, Herkunft des Hashes und Vorrang der Checkliste vor der
      Reihenfolge in 3.8 ergänzt. **Nachweis:** Ablauf auf leerem Server, `deploy` und `doctor` rc 0, Anmeldung mit
      zweitem Faktor, Dokument bytegleich, Prüfkette intakt.

## Offen

- [x] Für einen Mandanten ohne abgeschlossene GwG-Prüfung meldet das Hochladen „Bitte später erneut versuchen“ (500), die
      Einrichtung der Buchhaltung „Die Stammdaten … können nicht … übergeben werden“. Beide nennen die GwG-Prüfung nicht.
      Das Dokument liegt dann schon im Speicher. Betroffen sein können auch neue Fassungen; nicht geprüft.
      **Nachtrag 31. Dezember:** [behoben](2026-12-31-erstinstallation-nacharbeit.md), alle Einstiege dort.
- [ ] Die n8n-Einstellungen zeigen eine Ablehnung nur am Ende des Formulars, unterhalb des sichtbaren Bereichs.
- [ ] Mandantenportal samt taxone mit freigegebenem Mandanten, signal verwaltet, Ereignisse an n8n: nicht geprüft.

**Nachtrag 31. Dezember:** Vier weitere Meldungen aus diesem Lauf (`deploy` ohne Terminal und `.env`, Ort der Zugangsdaten,
`AUTH_SECRET` doppelt in `doctor`, Stand des fibu-Lesedienstes bei jedem Compose-Aufruf) sind
[behoben](2026-12-31-erstinstallation-nacharbeit.md#kleine-meldungen-der-betriebs-cli).
