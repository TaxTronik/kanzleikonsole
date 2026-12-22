// =============================================================================
// Seiten-Guard der Prüferansicht /staff/pruefer (Vertragsregel
// FIBU-AUDITOR-ACCESS-001 von fibu; Quelle 76ca3380, die Seiten folgen in F6)
//
// Nur ein Prüferkonto (`staff_user.account_kind = FIBU_AUDITOR`) mit gültiger
// Sitzung kommt durch; eine Staff-Sitzung geht zurück in die Staff-Oberfläche,
// ohne Sitzung zur Anmeldung und danach zurück zur aufgerufenen Seite. Die Sitzung allein zeigt keine Daten: Jede Seite
// liest über die Prüfer-Einstiege in server/fibu/seite.ts, die je Anfrage eine
// an die Freigabe gebundene Akteursbestätigung ausstellen; fibu prüft die
// Freigabe. Umgekehrt weist `staffAuth()` Prüferkonten überall in der
// Staff-Oberfläche ab.
// =============================================================================

import { redirect } from 'next/navigation';
import { loginPath } from './login-path';
import { fibuAuditorAuth, staffAuth, type StaffSession } from './staff';

export async function requireFibuAuditorPage(): Promise<StaffSession> {
  const session = await fibuAuditorAuth();
  if (session) return session;
  if (await staffAuth()) redirect('/staff/dashboard');
  redirect(await loginPath('staff'));
}
