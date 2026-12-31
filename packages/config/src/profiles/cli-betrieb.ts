// Erster Import der Werkzeuge aus apps/web außerhalb des Webdienstes (Sicherung,
// Wiederherstellung, Demodaten, Nachtrag der Einladungen): wählt das ENV-Profil „cli-betrieb“
// (packages/config/src/env-schema.ts), bevor @taxtronik/config die ENV validiert.
import { selectEnvProfile } from '../profile';

selectEnvProfile('cli-betrieb');
