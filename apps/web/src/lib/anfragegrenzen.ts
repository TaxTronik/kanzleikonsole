// Grenzen einer einzelnen Anfrage. Der Webprozess prüft sie vor Next (server/http/
// anfragepruefung.ts), parseFormData je Aktion noch einmal (server/actions/form-data.ts).
//
// Next und React lesen Adresse, Cookies, Formulare und Action-Argumente, bevor eigener Code
// läuft, und brauchen dafür teils quadratisch viel Zeit. Ein Prozess bedient alle Anfragen
// nacheinander: Eine Anfrage ohne Anmeldung hielt so den ganzen Prozess an.

/** Größter Umfang eines Formulars: Zahl der Felder und Zeichen aller Textfelder. */
export interface Formulargrenzen {
  felder: number;
  zeichen: number;
}

/**
 * Jedes Formular der Anwendung; `zeichen` gilt auch für jeden anderen Inhalt ohne Dateien. Größte
 * berechtigte Werte: 1.000.000 Zeichen eines Nachweises, zwei Logos als Data-URL (zusammen rund
 * 860.000 Zeichen), einige hundert Felder.
 */
export const FORMULARGRENZEN: Formulargrenzen = Object.freeze({
  felder: 2_500,
  zeichen: 2 * 1024 * 1024,
});

/**
 * Felder und Dateien eines Formulars, das Dateien enthält. Der Belegeingang von taxone verarbeitet
 * 20 Dateien auf einmal und nennt die übrigen; die übrigen Formulare haben höchstens zwanzig Felder.
 */
export const MAX_TEILE_MIT_DATEI = 50;

/**
 * Größtes Formular ohne JavaScript, samt Dateien. Next liest es am Stück, auf jeder Seite, auch
 * einer unbekannten unter `/api/`: 26 MB hielten den Prozess rund 100 ms an. Aufrufe aus dem
 * Browser und die Uploadrouten dürfen so groß sein wie die größte Upload-Art.
 */
export const MAX_BYTES_OHNE_SKRIPT = 10 * 1024 * 1024;

/** Routen, an die die Oberfläche Dateien ohne Server-Action schickt. */
export const UPLOADROUTEN =
  /^\/api\/(?:(?:staff|portal)\/documents\/commit|staff\/documents\/[\w-]+\/new-version\/commit|staff\/knowledge\/attachments|portal\/inbox\/batches\/[\w-]+\/files|portal\/taxone\/[\w-]+\/eingang)$/;

/** Formulare vor der Anmeldung: wenige kurze Felder. */
export const ANMELDEGRENZEN: Formulargrenzen = Object.freeze({ felder: 20, zeichen: 10_000 });

/** Suchparameter einer Adresse und Cookies einer Anfrage. */
export const MAX_SUCHPARAMETER = 200;
export const MAX_COOKIES = 200;

/**
 * Zeichen im `User-Agent`; Browser senden unter 500. Next sucht darin mehrmals je Anfrage nach
 * Suchmaschinen und rechnet dabei quadratisch: 14.500 Zeichen hielten den Prozess eine Sekunde an.
 */
export const MAX_USER_AGENT = 1_000;

/**
 * Texte, Objekte, Listen und deren Einträge in JSON, dazu die Zeichen aller Verweise (`"$…"`):
 * React braucht je Verweis rund zehn Mikrosekunden. Die größte Sammelaktion schickt 1.000
 * Kennungen (2.000 Einträge), ein Formularfeld der Vorlagen hat rund 30, jede Auswahl darin sechs.
 */
export const MAX_JSON_EINTRAEGE = 20_000;

/**
 * Formulare über `FORMULARGRENZEN.zeichen`, also Uploads, die ein Prozess zugleich bearbeitet;
 * weitere warten. Next, Busboy und die Route halten vom selben Inhalt mehrere Kopien: 14 Uploads
 * zugleich beendeten das Portal (1 GB), zu zweit nacheinander bleibt es unter 900 MB.
 */
export const MAX_GROSSE_ZUGLEICH = 2;

/** So lange belegt ein Upload seinen Platz höchstens, auch wenn der Virenscanner nicht antwortet. */
export const GROSSE_FRIST_MS = 5_000;
