# Erstinstallation mit verwaltetem Traefik (31. Dezember 2026)

- Anlass: Updates und Rückwege sind [belegt](2026-12-31-umstieg-und-rueckweg.md), dort ohne verwaltetes Traefik. Dass eine
  Installation auf einem leeren Rechner nach Anleitung gelingt, war es nicht.
- Geprüfter Stand: `23e17691b`. Die Behebungen kamen danach und sind einzeln geprüft.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Aufbau: leeres Debian 13 mit systemd in einem Container, von außen nur über ein eigenes Netz erreichbar. Beide Images frisch
  gebaut, signiertes Testrelease in lokaler Registry, Zertifikate von Pebble, Post an Mailpit, Browser von einer zweiten
  Adresse. Der Assistent lief im Dialog. Das Testrelease weicht nur im Prüfschlüssel und in der Zertifikatswurzel für Traefik ab.
- Grenzen des Aufbaus: Die inotify-Plätze des gemeinsam genutzten Rechners waren zeitweise erschöpft. Traefik lud dann keine
  Routen und wurde neu gestartet; das zählt nicht als Befund am Programm.

## Installation

- [x] **Leerer Rechner bis zur Anmeldeseite:** Der Assistent weist falsche Eingaben mit Grund ab, installiert Basispakete,
      Docker und Node, danach 459 Migrationen und alle Dienste. Ein abgebrochener Lauf setzt mit demselben Befehl fort.
      `doctor` ohne Fehler und Warnung.
- [x] **Behoben: Der Weg zum Release fehlte.** README und Anleitung nannten weder Git noch Klon noch `git checkout`. Wer nur
      klont, durchläuft Assistent und Host-Installation und endet an einer Meldung ohne Abhilfe. Die Anleitung nennt den Weg,
      die Meldung den Befehl.
- [x] **Zweites `deploy`:** 64 s, Zeilenzahlen von Mandanten, Kontakten, Dokumenten und Anforderungen unverändert.
- [x] **Behoben: Schlussmeldung.** Sie nannte Platzhalter statt der Adressen und einen eigenen Proxy auch bei Traefik.
      **Nachweis:** „deploy ends with the real addresses and the way to the n8n owner“, vorher rot.
- [x] **Behoben: Rat zu `--remove-orphans`.** Aufrufe mit einem Teil der Compose-Dateien hielten Traefik oder die Anwendungen
      für verwaist. **Nachweis:** „calls with a part of the compose files …“, vorher rot.
- [x] **Behoben: Node im Checkout.** Der Assistent legt es unter `/opt/taxtronik/runtime` ab. Liegt dort auch der Klon, meldete
      Git den Ordner als fremd, und `git clean -fd` hätte ihn gelöscht. **Nachweis:** `git check-ignore runtime/`.

## Erreichbarkeit

- [x] Offen sind von außen nur die TCP-Ports 80 und 443, geprüft über alle 65.535. Port 80 leitet auf HTTPS um.
- [x] Kanzleipfade antworten unter der Portaladresse mit 404 und umgekehrt, samt `/api/`. Unbekannte Namen und die
      nackte IP-Adresse ebenso. Jeder Name hat sein eigenes Zertifikat mit P-256.
- [x] **Behoben: Der erste Aufrufer wurde Eigentümer von n8n.** Nach dem Deploy stand die Ersteinrichtung unter der
      öffentlichen Adresse offen, und Zertifikatsverzeichnisse machen den Namen bekannt. Traefik beantwortet
      `/rest/owner/setup` jetzt mit 403, auch in anderer Schreibweise. **Nachweis:** „n8n bekommt seinen ersten Eigentümer nicht über
      die öffentliche Adresse“ mit echtem Traefik, vorher rot. An der laufenden Installation von außen vorher 400 (Eingabeprüfung
      von n8n), nachher 403 mit der Route aus der CLI. Anlage über den Loopback-Port und
      Anmeldung über die öffentliche Adresse gelingen.
- [ ] Beim eigenen Proxy bleibt es Sache des Betreibers; Anleitung und Schlussmeldung nennen es. `doctor` prüft nicht, ob n8n
      schon einen Eigentümer hat. Bestehende Installationen ohne Eigentümer sind bis zum nächsten `deploy` oder `update` offen.
      **Nachtrag 31. Dezember:** `doctor` [warnt jetzt](2026-12-31-erstinstallation-nacharbeit.md#n8n-ohne-eigentümer).
- [ ] Lädt Traefik seine Routen nicht, meldet sein Healthcheck trotzdem „gesund“. Beide öffentlichen Adressen waren im Versuch
      tot, `doctor` und `backup-full` endeten ohne Hinweis; nur `deploy` prüft sie.

## Bedienung im Browser

- [x] Admin mit zweitem Faktor, erste Berufsträgerin, Mandant, GwG-Selbstauskunft per Mail, Freigabe, Ansprechpartner,
      Portaleinladung per Mail, Anmeldung unter der Portaladresse.
- [x] Datei aus dem Portal liegt mit gleicher Prüfsumme in der Akte. Die EICAR-Datei wird abgewiesen, Portal und Kanzlei melden es.
- [x] „DATEV-Belege (ZIP)“ mit einem Beleg: Datei, Begleitliste und Prüfsumme stimmen.
- [x] **Behoben: Der Mailserver war nicht beschrieben.** Ohne STARTTLS auf Port 587 geht keine Mail hinaus; die Oberfläche nannte
      STARTTLS „opportunistisch“. Text und Anleitung nennen die Regel aus `packages/mail/src/send.ts`.
- [ ] Die Angaben aus dem Assistenten prüft niemand: `deploy` und `doctor` verschicken nichts, das Testformular verlangt sie noch
      einmal. Die Anleitung nennt den Schritt.
- [ ] Die Einladung zur Selbstauskunft geht hinaus, auch wenn die Datenschutzangaben fehlen. Der Mandant sieht dann nur, dass das
      Formular nicht freigegeben ist; die Kanzlei erfährt beim Versenden nichts davon.
      **Nachtrag 31. Dezember:** [behoben](2026-12-31-erstinstallation-nacharbeit.md#einladung-zur-gwg-selbstauskunft-gwg-self-onboarding-001).

## Sicherung

- [x] **Behoben: `backup-full` hielt die Kanzlei an und scheiterte dann am fehlenden Schlüssel,** in der Probe nach 112 s.
      Es prüft `age`, Empfänger und beide Schlüssel vorher und nennt alles Fehlende zusammen.
      **Nachweis:** „backup-full names a missing key setup before any service stops“, vorher rot.
- [x] **Behoben: Einrichtung.** Die Anleitung führte `backup-full` ohne die nötigen Schlüssel auf; `age-keygen` stand nirgends.
- [x] Mit Schlüsseln: Sicherung in 65 s, Signaturprüfung und Entschlüsselung gelingen. Der Dump daraus ergibt in einer zweiten
      Datenbank dieselben Mandanten, Dokumente und Anforderungen; die vier Dateien haben die Prüfsummen der Originale.
      `werkzeug restore-selftest` ist erfolgreich.
- [ ] Neuaufbau eines zweiten Servers allein aus der Sicherung mit verwaltetem Traefik. Ohne Traefik ist er
      [geprüft](2026-12-31-umstieg-und-rueckweg.md#vollsicherung-mit-age).

## Nachtrag vom 31. Dezember 2026: neue Installation am Stand `e8a397f36`

Leere Maschine wie oben, frisch gebaute Images, Testrelease aus dem Stand `e8a397f36`.

- [x] **Nach Anleitung im ersten Anlauf:** Git, Klon, `git checkout` und `./taxtronik deploy` enden nach 167 s mit rc 0. Die
      Schlussmeldung nennt die echten Adressen und den Weg zum n8n-Eigentümer.
- [x] **n8n:** `POST /rest/owner/setup` über die öffentliche Adresse ergibt 403, mit leerem und mit gültigem Inhalt, mit leerem
      auch nach dem zweiten `deploy`. `doctor` warnt mit `N8N_EIGENTUEMER`; nach der Anlage über `127.0.0.1` steht dort „vorhanden“, und die
      Anmeldung über die öffentliche Adresse gelingt.
- [x] **`backup-full` ohne Einrichtung** nennt alle vier fehlenden Angaben in unter einer Sekunde, kein Dienst hält an. Nach der
      Einrichtung laut Anleitung dauert die Sicherung mit echtem `age` 62 s; Signaturprüfung und Entschlüsselung gelingen.
- [x] `doctor` danach ohne Warnung, zweites `deploy` in 61 s, Kanzlei, Portal und n8n antworten von außen.

## Nicht geprüft

- [ ] Let's Encrypt selbst, Registry mit Anmeldung, Ubuntu als Host, Einrichtung ohne root.
- [ ] Zustellung über Port 587 mit STARTTLS: Der Testserver bot es nicht an, die Mails liefen danach über Port 25.
- [ ] Verwaltetes Signal, Tax-CMS, fibu, Zeitstempeldienst, Offsite-Sicherung.
