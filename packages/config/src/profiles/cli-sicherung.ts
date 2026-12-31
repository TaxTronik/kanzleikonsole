// Erster Import von apps/web/scripts/sicherung.ts:
// wählt das ENV-Profil „cli-sicherung“ (packages/config/src/env-schema.ts), bevor
// @taxtronik/config die ENV validiert.
import { selectEnvProfile } from '../profile';

selectEnvProfile('cli-sicherung');
