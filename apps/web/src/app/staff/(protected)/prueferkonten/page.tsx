// =============================================================================
// /staff/prueferkonten — Prüferkonten-Verwaltung (E18, K-R17)
// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001 (ungeprüfte Entwürfe)
//
// Nur mit dem Einzelrecht FIBU_AUDITOR_MANAGE (ADMIN und PARTNER implizit, die
// Leitung weist es in der Benutzerverwaltung zu); ohne das Recht zeigt die Seite
// „Seite nicht gefunden“ (notFound(), unter staff/(protected) wegen loading.tsx
// mit HTTP 200) und die Navigation blendet sie aus. Bewusst nicht unter
// /staff/admin (dort nur Leitung) und ohne Modul-Gate: Gesperrt werden muss ein
// Prüferkonto auch, wenn die Finanzbuchführung ausgeschaltet ist. Neue
// Prüferkonten entstehen nur beim Erteilen eines Prüferzugangs in der
// Finanzbuchführung des Mandanten; gelöscht werden Konten nicht.
// =============================================================================

import { notFound } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { fmtDateNumeric } from '@/lib/fmt';
import { hasStaffPermission } from '@/server/auth/rbac';
import { requireStaffPage } from '@/server/auth/staff-page';
import { PRUEFERKONTO_RECHT } from '@/server/fibu/prueferkonto';
import { prueferkontenListeTx } from '@/server/fibu/prueferkonto-verwaltung';
import { PrueferkontoAktionen } from './konten';

export default async function PrueferkontenPage() {
  const session = await requireStaffPage();
  if (!hasStaffPermission(session, PRUEFERKONTO_RECHT)) notFound();
  const { tenantId, staffId } = session.user;
  const konten = await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
    prueferkontenListeTx(tx, tenantId),
  );

  return (
    <div className="max-w-6xl p-8">
      <div className="mb-6">
        <h1 className="mb-1 text-2xl font-bold text-primary">Prüferkonten</h1>
        <p className="text-sm text-muted">
          Anmeldekonten externer Prüferinnen und Prüfer für den Lesezugang zur Finanzbuchführung.
          Was ein Konto sieht, regeln die Freigaben beim Mandanten. Neue Prüferkonten entstehen beim
          Erteilen eines Prüferzugangs; gesperrte Konten melden sich nicht mehr an.
        </p>
      </div>

      {konten.length === 0 ? (
        <p className="card p-6 text-sm text-muted">Noch keine Prüferkonten.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Prüferkonten</caption>
            <thead>
              <tr className="border-b border-default bg-gray-50 text-left text-xs uppercase text-muted">
                <th scope="col" className="px-3 py-3 font-medium">
                  Prüfer
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Anmeldung
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Letzte Anmeldung
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Angelegt
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Aktionen
                </th>
              </tr>
            </thead>
            <tbody>
              {konten.map((konto) => (
                <tr
                  key={konto.id}
                  className={`border-b border-default align-top last:border-b-0 ${
                    konto.aktiv ? '' : 'bg-surface-page'
                  }`}
                >
                  <td className="px-3 py-3">
                    <div className="font-medium text-primary">{konto.name}</div>
                    <div className="break-all text-xs text-secondary">{konto.email}</div>
                  </td>
                  <td className="px-3 py-3">
                    {konto.aktiv ? (
                      <span className="badge-green">Aktiv</span>
                    ) : (
                      <span className="badge-gray">Gesperrt</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs">
                    {konto.zweiterFaktor ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Passwort + 2FA
                      </span>
                    ) : (
                      <span className="text-amber-800">Einrichtung offen</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs text-muted">
                    {konto.letzteAnmeldung ? fmtDateNumeric(konto.letzteAnmeldung) : '—'}
                  </td>
                  <td className="px-3 py-3 text-xs text-muted">{fmtDateNumeric(konto.angelegt)}</td>
                  <td className="px-3 py-3">
                    <PrueferkontoAktionen
                      userId={konto.id}
                      name={konto.name}
                      email={konto.email}
                      aktiv={konto.aktiv}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
