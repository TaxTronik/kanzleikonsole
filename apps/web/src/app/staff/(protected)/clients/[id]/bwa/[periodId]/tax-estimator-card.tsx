'use client';

import { useState } from 'react';
import { Calculator } from 'lucide-react';
import {
  estimateTaxes,
  isBwaCapitalCompany,
  isSupportedBwaTaxYear,
  taxEstimateInputError,
  UNSUPPORTED_TAX_YEAR,
  type LegalForm,
} from '@/server/bwa/tax-estimator';

import { fmtEURRound } from '@/lib/fmt';
interface Props {
  /** Belastbares Ergebnis vor Steuern (DATEV 1345). */
  resultBeforeTax?: number | null;
  revenue: number | null;
  inputVat: number | null;
  vatPaid: number | null;
  defaultLegalForm: LegalForm;
  taxYear: number | null;
}

export function TaxEstimatorCard({
  resultBeforeTax,
  revenue,
  inputVat,
  vatPaid,
  defaultLegalForm,
  taxYear,
}: Props) {
  const [legalForm, setLegalForm] = useState<LegalForm>(defaultLegalForm);
  // BWA-TAX-ESTIMATE-001: Der Hebesatz ist eine Eingabe; ohne ihn keine Beträge.
  const [hebesatz, setHebesatz] = useState('');
  const [isFreiberufler, setIsFreiberufler] = useState(false);
  const [show, setShow] = useState(false);

  // BWA-TAX-ESTIMATE-001: Fehlende Werte sind keine Nullbeträge und ein
  // Nachsteuerergebnis kann die Bemessungsgrundlage nicht ersetzen.
  const basis =
    resultBeforeTax != null && Number.isFinite(resultBeforeTax) ? resultBeforeTax : null;
  // Freiberufler-Option nur bei Nicht-Kapitalformen sinnvoll (eine GmbH ist
  // stets Gewerbebetrieb kraft Rechtsform, § 2 Abs. 2 GewStG).
  const isKapitalform = isBwaCapitalCompany(legalForm);
  const freiberuflich = !isKapitalform && isFreiberufler;
  const supportedYear = isSupportedBwaTaxYear(taxYear);
  if (basis === null || !supportedYear) {
    return (
      <div className="card p-6 mb-6">
        <h2 className="text-sm font-medium text-primary">Steuerschätzung {taxYear} (Beta)</h2>
        <p className="text-sm text-muted mt-2">
          {!supportedYear
            ? UNSUPPORTED_TAX_YEAR
            : 'Für die Steuerschätzung fehlt ein belastbares Ergebnis vor Steuern.'}
        </p>
      </div>
    );
  }

  const input = {
    taxYear,
    legalForm,
    result: basis,
    revenue,
    inputVat,
    vatPaid,
    gewerbesteuerHebesatzPct: Number(hebesatz),
    isFreiberufler: freiberuflich,
  };
  const inputError = taxEstimateInputError(input);
  const est = show && !inputError ? estimateTaxes(input) : null;

  return (
    <div className="card p-6 mb-6">
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="w-full flex items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-brand-600" />
          <h2 className="text-sm font-medium text-primary">Steuerschätzung {taxYear} (Beta)</h2>
        </div>
        <span className="text-xs text-muted">{show ? 'Schließen ▴' : 'Öffnen ▾'}</span>
      </button>

      {show && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="legalForm">
                Rechtsform
              </label>
              <select
                id="legalForm"
                className="input"
                value={legalForm}
                onChange={(e) => setLegalForm(e.target.value as LegalForm)}
              >
                <option value="EINZELUNTERNEHMEN">Einzelunternehmen</option>
                <option value="GBR">GbR</option>
                <option value="OHG">OHG</option>
                <option value="KG">KG</option>
                <option value="GMBH">GmbH</option>
                <option value="UG">UG (haftungsbeschränkt)</option>
                <option value="AG">AG</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="hebesatz">
                GewSt-Hebesatz (%)
              </label>
              <input
                id="hebesatz"
                type="number"
                min="200"
                max="900"
                step="any"
                className="input"
                value={hebesatz}
                onChange={(e) => setHebesatz(e.target.value)}
                disabled={freiberuflich}
              />
              <p className="text-xs text-muted mt-1">Aktuell geltender Hebesatz der Gemeinde.</p>
            </div>
          </div>

          {!isKapitalform && (
            <label className="flex items-center gap-2 text-sm text-secondary">
              <input
                type="checkbox"
                checked={isFreiberufler}
                onChange={(e) => setIsFreiberufler(e.target.checked)}
              />
              Freiberufliche Tätigkeit (§ 18 EStG) — keine Gewerbesteuer
            </label>
          )}

          {inputError && (
            <p role="status" className="text-sm text-secondary">
              {inputError}
            </p>
          )}
          {est && (
            <>
              <div className="overflow-hidden rounded-md border border-default">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-border-subtle">
                    <Row
                      label="Gewerbesteuer-Bemessung"
                      value={fmtEURRound(est.gewerbesteuerBemessung)}
                      muted
                    />
                    {est.gewerbesteuerFreibetrag > 0 && (
                      <Row
                        label="abzgl. Freibetrag"
                        value={`-${fmtEURRound(est.gewerbesteuerFreibetrag)}`}
                        muted
                      />
                    )}
                    <Row label="Gewerbesteuer" value={fmtEURRound(est.gewerbesteuer)} bold />
                    {est.koerperschaftsteuer !== null && (
                      <>
                        <Row
                          label="Körperschaftsteuer (15 %)"
                          value={fmtEURRound(est.koerperschaftsteuer)}
                        />
                        <Row
                          label="Solidaritätszuschlag (5,5 %)"
                          value={fmtEURRound(est.solidaritaetszuschlag)}
                        />
                      </>
                    )}
                    {est.einkommensteuerSchaetzung !== null && (
                      <Row
                        label="Einkommensteuer (Single, vereinfacht)"
                        value={fmtEURRound(est.einkommensteuerSchaetzung)}
                      />
                    )}
                    {est.ustZahllast !== null && (
                      <Row
                        label="USt-Zahllast (Jahr, vereinfacht)"
                        value={fmtEURRound(est.ustZahllast)}
                      />
                    )}
                    {est.ustOffenerSaldo !== null && (
                      <Row
                        label="… davon noch offen"
                        value={fmtEURRound(est.ustOffenerSaldo)}
                        muted
                      />
                    )}
                    <Row
                      label="Summe der geschätzten Ertragsteuern einschließlich SolZ"
                      value={fmtEURRound(est.gesamt)}
                      bold
                      highlight
                    />
                  </tbody>
                </table>
              </div>

              <ul className="text-xs text-muted space-y-1">
                {est.disclaimers.map((d, i) => (
                  <li key={i}>· {d}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  value,
  muted,
  bold,
  highlight,
}: {
  label: string;
  value: string;
  muted?: boolean;
  bold?: boolean;
  highlight?: boolean;
}) {
  const cls = highlight ? 'bg-brand-50' : muted ? 'bg-gray-50' : '';
  return (
    <tr className={cls}>
      <td className={`px-4 py-2 ${muted ? 'text-muted' : 'text-secondary'}`}>{label}</td>
      <td
        className={`px-4 py-2 text-right font-mono tabular-nums ${bold ? 'font-bold text-primary' : muted ? 'text-muted' : 'text-primary'}`}
      >
        {value}
      </td>
    </tr>
  );
}
