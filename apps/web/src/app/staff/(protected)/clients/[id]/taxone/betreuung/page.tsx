// taxone in der Mandantenakte: Betriebe und Rahmendaten (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-UNIT-001
// Speichern verlangt in fibu „Verwalten“; die Aktionen übermitteln vorher die
// Stammdaten des Mandanten (fibu kennt ihn sonst nicht). Lehnt fibu einen neuen
// Beginnmonat ab, zeigt das Formular die Begründung des Dienstes (TAXONE_ABGELEHNT).
import { AdvisorPanel } from '@taxone/ui';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { BeginnmonatErklaerung } from '../../fibu/_components/beginnmonat';
import { FibuNoPermission, fibuRechte } from '../../fibu/_components/fibu-frame';
import { saveAdvisorSettings, saveBusinessUnit } from '../_aktionen/taxone';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from '../_components/rahmen';
import { kanzleiHinweis } from '../_components/seite';

export default async function TaxoneKanzleiAdvisorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  if (!fibuRechte(seite.akteur).any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const [settings, businessUnits] = await Promise.all([
    taxoneLesenOptional(seite, 'taxoneEinstellungenLesen'),
    taxoneLesenOptional(seite, 'taxoneBetriebeLesen'),
  ]);
  const hinweis = kanzleiHinweis(seite.mandantId, settings, businessUnits);
  if (hinweis || !settings.ok || !businessUnits.ok || !settings.daten || !businessUnits.daten) {
    return hinweis;
  }
  return (
    <AdvisorPanel
      key={`${settings.daten.advisorLabel}:${businessUnits.daten.length}`}
      settings={settings.daten}
      businessUnits={businessUnits.daten}
      intro={<BeginnmonatErklaerung />}
      actions={{
        saveAdvisorSettings: saveAdvisorSettings.bind(null, seite.mandantId),
        saveBusinessUnit: saveBusinessUnit.bind(null, seite.mandantId),
      }}
    />
  );
}
