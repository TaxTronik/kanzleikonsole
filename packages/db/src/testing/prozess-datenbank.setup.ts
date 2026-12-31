// Vitest-setupFile der DB-Suiten: läuft in jedem Testprozess vor dem Import der
// Suite und damit bevor @taxtronik/db seine Verbindungen aus der Umgebung liest.
import { verbindungenUmstellen } from './prozess-datenbank';

verbindungenUmstellen(process.env);
