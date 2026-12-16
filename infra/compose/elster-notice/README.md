# Datenschutzhinweis der Finanzverwaltung (ELSTER)

Dieses Verzeichnis wird im App-Container read-only unter
`/etc/taxtronik/elster-notice` eingebunden (ELSTER-PRIVACY-NOTICE-001). Jede
Person bestätigt den Hinweis vor der ersten Nutzung der ELSTER-Funktionen;
ohne Datei bleiben diese gesperrt, auch die Kontoabfrage.

1. Den Wortlaut aus der ELSTER-Lizenzvereinbarung als UTF-8-Textdatei hier
   ablegen (höchstens 64 KiB). Er gehört nicht ins Repository; `.gitignore`
   lässt nur diese Datei zu.
2. `ELSTER_PRIVACY_NOTICE_FILE=/etc/taxtronik/elster-notice/<datei>.txt`
   setzen und den App-Container neu erstellen.
3. Eine geänderte Fassung verlangt von jeder Person eine neue Bestätigung.

Das Verzeichnis kann über `ELSTER_NOTICE_HOST_DIR` durch einen absoluten
Host-Pfad ersetzt werden.
