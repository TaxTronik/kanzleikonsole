// @vitest-environment jsdom
// Fachkatalog: FIBU-NACHWEIS-001
// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Was die Konsole auf den Seiten Belege, Jahresabschluss,
// Konten und Prüfung selbst entscheidet.
// - Dokumente zu Referenzen aus fibu (belege/dokumente.ts): nur mit Bindung in
//   fibu_document_reference desselben Mandanten, genau diese Version, nicht
//   gelöscht; Download über die Dokumentauslieferung der Konsole.
// - Filter der Kontenliste wie im Quellstand (konten/filter.ts).
// - Liste der Prüferfreigaben (pruefung/freigaben.tsx): Konto der Konsole
//   (E-Mail, Aktivstatus), „Prüferkonto fehlt“ ohne Konto, Berliner
//   Kalendertage aus fibu (Vertragsregel FIBU-AUDITOR-ACCESS-001 von fibu).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('../_aktionen/prueferzugang', () => ({
  prueferfreigabeErteilenAction: vi.fn(),
  prueferfreigabeWiderrufenAction: vi.fn(),
}));

import { FibuFeedbackScope } from '../_components/feedback-scope';
import {
  dokumentDownloadHref,
  dokumentHref,
  dokumenteZuReferenzenTx,
  referenzSchluessel,
} from '../belege/dokumente';
import { kontenFiltern } from '../konten/filter';
import { AuditorGrantList, type Freigabe } from '../pruefung/freigaben';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const DOK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const DOK_ALT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const DOK_GELOESCHT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const DOK_OHNE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const V1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const V2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const PRUEFER = '44444444-4444-4444-8444-444444444444';
const OHNE_KONTO = '66666666-6666-4666-8666-666666666666';

afterEach(() => cleanup());

describe('dokumenteZuReferenzenTx (belege/dokumente.ts)', () => {
  it('liefert Titel nur für gebundene, nicht gelöschte Dokumente genau dieser Version', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        documentId: DOK,
        documentVersionId: V1,
        document: { id: DOK, title: 'EXTF_Buchungsstapel_2027.zip', deletedAt: null },
      },
      // Bindung an eine andere Version als die Referenz aus fibu.
      {
        documentId: DOK_ALT,
        documentVersionId: V2,
        document: { id: DOK_ALT, title: 'falsche-version.pdf', deletedAt: null },
      },
      {
        documentId: DOK_GELOESCHT,
        documentVersionId: V1,
        document: { id: DOK_GELOESCHT, title: 'geloescht.pdf', deletedAt: new Date() },
      },
    ]);
    const tx = { fibuDocumentReference: { findMany } } as never;
    const referenzen = [
      { dokumentId: DOK.toUpperCase(), versionId: V1 },
      { dokumentId: DOK_ALT, versionId: V1 },
      { dokumentId: DOK_GELOESCHT, versionId: V1 },
      { dokumentId: DOK_OHNE, versionId: V1 },
      { dokumentId: 'kein-dokument', versionId: V1 },
    ];
    const ablage = await dokumenteZuReferenzenTx(
      tx,
      { tenantId: TENANT, mandantId: MANDANT },
      referenzen,
    );
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        clientId: MANDANT,
        OR: [
          { documentId: { in: [DOK, DOK_ALT, DOK_GELOESCHT, DOK_OHNE] } },
          { fibuAbholungId: { in: [V1] } },
        ],
      },
      select: {
        documentId: true,
        documentVersionId: true,
        fibuAbholungId: true,
        document: { select: { id: true, title: true, deletedAt: true } },
      },
    });
    expect([...ablage.keys()]).toEqual([referenzSchluessel({ dokumentId: DOK, versionId: V1 })]);
    const dokument = ablage.get(referenzSchluessel(referenzen[0]!))!;
    expect(dokument).toEqual({ id: DOK, titel: 'EXTF_Buchungsstapel_2027.zip' });
    expect(dokumentDownloadHref(dokument)).toBe(`/api/staff/documents/${DOK}/download`);
    expect(dokumentHref(dokument)).toBe(`/staff/documents/${DOK}`);
  });

  it('findet Ausgangsrechnungen, die fibu ausstellt, über ihre Abhol-ID', async () => {
    // fibu nennt eine eigene Dokument-ID und als Version die Abhol-ID.
    const referenz = { dokumentId: DOK_OHNE, versionId: V2 };
    const zeile = (abholung: string, title: string) => ({
      documentId: DOK,
      documentVersionId: V1,
      fibuAbholungId: abholung,
      document: { id: DOK, title, deletedAt: null },
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([zeile(V2, 'RE-2026-0001.pdf'), zeile(DOK_ALT, 'fremd.pdf')]);
    const ablage = await dokumenteZuReferenzenTx(
      { fibuDocumentReference: { findMany } } as never,
      { tenantId: TENANT, mandantId: MANDANT },
      [referenz],
    );
    expect([...ablage]).toEqual([
      [referenzSchluessel(referenz), { id: DOK, titel: 'RE-2026-0001.pdf' }],
    ]);
  });

  it('fragt ohne gültige Referenz nicht nach', async () => {
    const findMany = vi.fn();
    const ablage = await dokumenteZuReferenzenTx(
      { fibuDocumentReference: { findMany } } as never,
      { tenantId: TENANT, mandantId: MANDANT },
      [{ dokumentId: 'x', versionId: 'y' }],
    );
    expect(ablage.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('kontenFiltern (konten/filter.ts)', () => {
  const konto = (code: string, name: string, soll = '0.00', haben = '0.00') => ({
    code,
    name,
    kind: 'EXPENSE',
    tags: [],
    validFromYear: 2026,
    postedDebit: soll,
    postedCredit: haben,
  });
  const KONTEN = [
    konto('1200', 'Bank', '100.00'),
    konto('4930', 'Bürobedarf'),
    konto('8400', 'Erlöse 19 % USt', '0.00', '250.00'),
  ];

  it('Nummer beginnt mit der Eingabe oder Name enthält sie; nur bebuchte Konten', () => {
    expect(kontenFiltern(KONTEN, '', false).map((k) => k.code)).toEqual(['1200', '4930', '8400']);
    expect(kontenFiltern(KONTEN, '12', false).map((k) => k.code)).toEqual(['1200']);
    expect(kontenFiltern(KONTEN, 'büro', false).map((k) => k.code)).toEqual(['4930']);
    expect(kontenFiltern(KONTEN, '00', false).map((k) => k.code)).toEqual([]);
    expect(kontenFiltern(KONTEN, '', true).map((k) => k.code)).toEqual(['1200', '8400']);
  });
});

function freigabe(teil: Partial<Freigabe> = {}): Freigabe {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    pruefer: { id: PRUEFER, name: 'Name aus fibu' },
    scopeKind: 'PERIOD',
    periodFrom: '2025-01-01',
    periodTo: '2025-12-31',
    businessUnits: ['Vermietung'],
    fiscalYears: [],
    taxScopes: ['VAT_ADVANCE', 'EUER'],
    includeInternalAuditCases: false,
    validFrom: '2027-01-01',
    validUntil: '2027-03-31',
    reason: 'Prüfungsanordnung vom 01.12.2026',
    grantedBy: { id: '22222222-2222-4222-8222-222222222222', name: 'Anna Muster' },
    // 31.12.2026 23:30 UTC: in Berlin schon der 01.01.2027 (fibu liefert den Berliner Tag).
    createdAt: '2026-12-31T23:30:00.000Z',
    createdOn: '2027-01-01',
    revokedAt: null,
    revokedOn: null,
    revokedBy: null,
    revocationReason: null,
    state: 'ACTIVE',
    ...teil,
  };
}

describe('AuditorGrantList (pruefung/freigaben.tsx)', () => {
  it('zeigt Konto der Konsole, Umfang, Zustand und den Berliner Tag des Erteilens', () => {
    render(
      <FibuFeedbackScope>
        <AuditorGrantList
          clientId={MANDANT}
          grants={[freigabe()]}
          konten={
            new Map([
              [PRUEFER, { name: 'Max Mustermann', email: 'max@example.test', aktiv: false }],
            ])
          }
        />
      </FibuFeedbackScope>,
    );
    expect(screen.getByText(/Max Mustermann/)).toBeTruthy();
    expect(screen.getByText('(max@example.test)')).toBeTruthy();
    expect(screen.getByText('Konto deaktiviert')).toBeTruthy();
    expect(screen.queryByText(/Name aus fibu/)).toBeNull();
    expect(screen.getByText('Gültig')).toBeTruthy();
    expect(screen.getByText(/01\.01\.2025 bis 31\.12\.2025, Vermietung/)).toBeTruthy();
    expect(screen.getByText(/Umsatzsteuer-Voranmeldung, Einnahmenüberschussrechnung/)).toBeTruthy();
    expect(screen.getByText(/erteilt von Anna Muster am 01\.01\.2027/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Widerrufen' })).toBeTruthy();
  });

  it('ohne Prüferkonto der Konsole: „Prüferkonto fehlt“; widerrufene Freigaben ohne Formular', () => {
    render(
      <FibuFeedbackScope>
        <AuditorGrantList
          clientId={MANDANT}
          grants={[
            freigabe({ pruefer: { id: OHNE_KONTO, name: 'Erika Beispiel' } }),
            freigabe({
              id: '88888888-8888-4888-8888-888888888888',
              state: 'REVOKED',
              revokedAt: '2027-01-02T08:00:00.000Z',
              revokedOn: '2027-01-02',
              revokedBy: { id: '22222222-2222-4222-8222-222222222222', name: 'Anna Muster' },
              revocationReason: 'Prüfung abgeschlossen',
            }),
          ]}
          konten={new Map()}
        />
      </FibuFeedbackScope>,
    );
    expect(screen.getAllByText('Prüferkonto fehlt')).toHaveLength(2);
    expect(screen.getByText('Widerrufen', { selector: 'span' }).className).toBe('badge-red');
    expect(
      screen.getByText(/Widerrufen am 02\.01\.2027 von Anna Muster: Prüfung abgeschlossen/),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Widerrufen' })).toHaveLength(1);
  });
});
