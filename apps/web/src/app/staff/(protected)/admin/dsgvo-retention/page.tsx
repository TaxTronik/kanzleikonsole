import Link from 'next/link';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { CLIENT_KIND_LABELS } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';
import {
  findAnonymizedClientsWithResidues,
  findDueClientAnonymizations,
  findDuePoaSignerAnonymizations,
} from '@/server/dsgvo/client-retention';
import {
  ClientAnonymizeButton,
  CompleteAnonymizationButton,
  PoaSignerAnonymizeButton,
} from './anonymize-button';

export default async function DsgvoRetentionPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const [due, incomplete, duePoaSigners] = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) =>
      Promise.all([
        findDueClientAnonymizations(tx),
        findAnonymizedClientsWithResidues(tx),
        findDuePoaSignerAnonymizations(tx),
      ]),
  );

  return (
    <div className="p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary mb-1">DSGVO-Anonymisierung (Mandanten)</h1>
        <p className="text-muted text-sm max-w-3xl">
          Beendete Mandate natürlicher Personen, deren gesetzliche Aufbewahrungsfristen vollständig
          abgelaufen sind (regelmäßig längste Frist: Handakte zehn Jahre nach § 66 StBerG ab Schluss
          des Mandatsende-Jahres; daneben dokumentartabhängige 6/8/10-Jahres- und GwG-Fristen).
          Danach entfällt die Rechtsgrundlage der Speicherung (DSGVO Art. 17, Art. 5 Abs. 1 lit. e)
          — Name, Adresse und Custom-Felder werden entfernt, verknüpfte Kontakte mit-anonymisiert,
          Freitexte in Formularen, Wiedervorlagen, Workflows, Subsumtion und offenen Anforderungen
          ersetzt. Ein Skelett-Datensatz mit Vernichtungsvermerk bleibt erhalten. Die Anonymisierung
          bestätigt der Berufsträger manuell und ist unwiderruflich.
        </p>
        <p className="mt-2 text-muted text-sm max-w-3xl">
          Unverändert bleiben Datensätze mit eigener Aufbewahrung oder festem Nachweis: Dokumente,
          Rechnungen, Steuer- und BWA-Daten, Zeiten, Protokoll, Posteingang, Personal- und
          Assistenzvorgänge, persönliche Rückmeldungen, Struktur-, Screening- und Übergabenachweise.
          Darin kann der Name weiter vorkommen; diese Bestände sind gesondert zu prüfen.
        </p>
      </div>

      <div className="card overflow-hidden">
        {due.length === 0 ? (
          <div className="px-6 py-16 text-center text-muted text-sm">
            Aktuell keine anonymisierungsreifen Mandanten.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted">
                <th className="px-4 py-3 font-medium">Mandant</th>
                <th className="px-4 py-3 font-medium">Kontakte</th>
                <th className="px-4 py-3 font-medium">Mandatsende</th>
                <th className="px-4 py-3 font-medium">Frist abgelaufen</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {due.map((item) => (
                <tr key={item.clientId} className="border-b last:border-0">
                  <td className="px-4 py-3">{item.clientName}</td>
                  <td className="px-4 py-3">{item.contacts}</td>
                  <td className="px-4 py-3">{fmtDateShort(item.mandateEndedAt)}</td>
                  <td className="px-4 py-3">{fmtDateShort(item.anonymizationDeadline)}</td>
                  <td className="px-4 py-3 text-right">
                    <ClientAnonymizeButton
                      clientId={item.clientId}
                      label={item.clientName}
                      disabledReason={
                        item.openGwgItems > 0
                          ? `Erst ${item.openGwgItems} GwG-Eintr${item.openGwgItems === 1 ? 'ag' : 'äge'} vernichten (GwG-Pflichtlöschung)`
                          : undefined
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {incomplete.length > 0 && (
        <section aria-labelledby="unvollstaendig-anonymisiert">
          <div className="mt-8 mb-3">
            <h2 id="unvollstaendig-anonymisiert" className="text-lg font-semibold text-primary">
              Bereits anonymisiert, Angaben vorhanden
            </h2>
            <p className="text-muted text-sm max-w-3xl">
              Diese Mandate sind anonymisiert, enthalten aber noch Freitext: Er wurde damals nicht
              ersetzt oder kam später hinzu. Der Nachlauf ersetzt die verbliebenen Angaben und wird
              eigens protokolliert.
            </p>
          </div>
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted">
                  <th className="px-4 py-3 font-medium">Datensatz</th>
                  <th className="px-4 py-3 font-medium">Mandatsende</th>
                  <th className="px-4 py-3 font-medium">Anonymisiert am</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {incomplete.map((item) => (
                  <tr key={item.clientId} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      <Link
                        href={`/staff/clients/${item.clientId}`}
                        className="text-brand-700 hover:underline"
                      >
                        {item.clientId.slice(0, 8)}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{fmtDateShort(item.mandateEndedAt)}</td>
                    <td className="px-4 py-3">{fmtDateShort(item.anonymizedAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <CompleteAnonymizationButton clientId={item.clientId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="mt-8 mb-3">
        <h2 className="text-lg font-semibold text-primary">PoA-Unterzeichner von Gesellschaften</h2>
        <p className="text-muted text-sm max-w-3xl">
          Bei juristischen Personen und Personengesellschaften bleibt der Mandant selbst erhalten.
          Personenbezogene Daten natürlicher Vollmachts-Unterzeichner werden nach Ablauf derselben
          längsten Aufbewahrungsfrist separat redigiert; der Vorgang wird revisionsfest
          protokolliert.
        </p>
      </div>
      <div className="card overflow-hidden">
        {duePoaSigners.length === 0 ? (
          <div className="px-6 py-12 text-center text-muted text-sm">
            Aktuell keine redaktionsreifen PoA-Unterzeichnerdaten.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted">
                <th className="px-4 py-3 font-medium">Mandant</th>
                <th className="px-4 py-3 font-medium">Art</th>
                <th className="px-4 py-3 font-medium">Vollmachten</th>
                <th className="px-4 py-3 font-medium">Mandatsende</th>
                <th className="px-4 py-3 font-medium">Frist abgelaufen</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {duePoaSigners.map((item) => (
                <tr key={item.clientId} className="border-b last:border-0">
                  <td className="px-4 py-3">{item.clientName}</td>
                  <td className="px-4 py-3">{CLIENT_KIND_LABELS[item.clientKind]}</td>
                  <td className="px-4 py-3">{item.poas}</td>
                  <td className="px-4 py-3">{fmtDateShort(item.mandateEndedAt)}</td>
                  <td className="px-4 py-3">{fmtDateShort(item.anonymizationDeadline)}</td>
                  <td className="px-4 py-3 text-right">
                    <PoaSignerAnonymizeButton
                      clientId={item.clientId}
                      label={item.clientName}
                      poas={item.poas}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
