// =============================================================================
// taxone in der Mandantenakte: Freischaltung und Bankkonten (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001; im Dienst FIBU-BANK-001
//
// Stand der Freischaltung (`taxonePortalLesen`) und Bankkonten der Bankquelle
// (`bankkontenLesen`) aus fibu, dazu die Betriebe für die Zuordnung eines Bankkontos
// (`uebersichtLesen`). Ohne eingerichtete Buchhaltung (404) der
// Hinweis auf die Einrichtung. Kontobuchungen eines Bankkontos werden erst mit
// Geldkonto buchbar (FIBU-BANK-001). Quellstand: 76ca3380, taxone/page.tsx.
// =============================================================================

import { BANK_GELDKONTEN, ENDPUNKTE } from '@taxtronik/fibu-contract';
import { zeitpunktBerlin } from '@taxtronik/fibu-contract/anzeige';
import { fibuLesenOptional, fibuMandantSeite } from '@/server/fibu/seite';
import { FibuNoPermission, fibuRechte } from '../fibu/_components/fibu-frame';
import { assignMoneyAccount, saveBankAccount, setTaxonePortal } from './_aktionen/taxone';
import { PortalSettings } from './_components/portal-settings';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from './_components/rahmen';
import { kanzleiHinweis } from './_components/seite';

export default async function TaxoneKanzleiPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const [stand, konten, uebersicht] = await Promise.all([
    fibuLesenOptional(seite, ENDPUNKTE.taxonePortalLesen),
    fibuLesenOptional(seite, ENDPUNKTE.bankkontenLesen),
    fibuLesenOptional(seite, ENDPUNKTE.uebersichtLesen),
  ]);
  const hinweis = kanzleiHinweis(seite.mandantId, stand, konten, uebersicht);
  if (hinweis || !stand.ok || !konten.ok || !uebersicht.ok) return hinweis;
  if (!stand.daten || !konten.daten || !uebersicht.daten) return hinweis;
  const mandantId = seite.mandantId;
  return (
    <PortalSettings
      portalEnabled={stand.daten.enabled}
      changedAt={stand.daten.changedAt ? zeitpunktBerlin(stand.daten.changedAt) : null}
      accounts={konten.daten.accounts.filter((konto) => !konto.archived)}
      betriebe={uebersicht.daten.units.map(({ id: betriebId, name, active }) => ({
        id: betriebId,
        name,
        active,
      }))}
      moneyAccountKeys={BANK_GELDKONTEN}
      darfVerwalten={rechte.admin}
      actions={{
        setTaxonePortal: setTaxonePortal.bind(null, mandantId),
        saveBankAccount: saveBankAccount.bind(null, mandantId),
        assignMoneyAccount: assignMoneyAccount.bind(null, mandantId),
      }}
    />
  );
}
