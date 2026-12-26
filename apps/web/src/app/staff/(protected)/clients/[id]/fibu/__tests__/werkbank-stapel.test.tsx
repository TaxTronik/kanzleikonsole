// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-PERIOD-LOCK-001
// Fachkatalog: FIBU-POST-IMMUTABLE-001
//
// A2: Transaktion zurückstellen, Entwurf löschen, weitere Neubuchung bestätigen und eine
// Berichtigung aus der Ablehnung des Festschreibens heraus bestätigen. Texte zu
// Konflikten nennen den nächsten Schritt; Texte des Dienstes erscheinen nicht.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { FibuKonflikt } from '@taxtronik/fibu-client';
import { ManuelleBuchungBodySchema } from '@taxtronik/fibu-contract';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/server/actions/types';
import type { StapelDetail } from '../buchungen/[batchId]/_workbench/typen';

const h = vi.hoisted(() => ({
  router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() },
  bestaetigen: vi.fn(),
  aktionen: {
    arbeitspositionAuslagernAction: vi.fn(),
    stapelBefuellenAction: vi.fn(),
    stapelLoeschenAction: vi.fn(),
    vorgangBuchenAction: vi.fn(),
    buchungErfassenAction: vi.fn(),
    buchungLoeschenAction: vi.fn(),
    stapelEinreichenAction: vi.fn(),
    stapelZurueckgebenAction: vi.fn(),
    stapelFestschreibenAction: vi.fn(),
    berichtigungBestaetigenAction: vi.fn(),
    buchungStornierenAction: vi.fn(),
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => h.router }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: h.bestaetigen,
}));
// Nur für den Import von server/fibu/zustand.ts.
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('../_aktionen/buchen', () => h.aktionen);
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));

import { TEXT_JE_URSACHE } from '@/server/fibu/ursache-texte';
import { aktionsFehlerAus } from '@/server/fibu/zustand';
import { Workbench } from '../buchungen/[batchId]/_workbench/workbench';
import {
  auslagernFehlerText,
  festschreibFehlerText,
  loeschFehlerText,
  stapelLoeschFehlerText,
} from '../buchungen/[batchId]/_workbench/rueckmeldung';
import { FibuFeedbackScope } from '../_components/feedback-scope';
import {
  arbeitsposten,
  buchung,
  BUCHUNG,
  KATALOG,
  POSTEN,
  stapel,
  STAPEL,
  storno,
  KEINE_ZUORDNUNGEN,
} from './werkbank-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const ZIEL = '88888888-8888-4888-8888-888888888888';
const ZWEITER = '44444444-4444-4444-8444-444444444445';

const RECHTE = { book: true, post: true, admin: false, lead: true, any: true };

function ansicht(detail: StapelDetail, rechte = RECHTE) {
  return (
    <FibuFeedbackScope>
      <Workbench
        clientId={MANDANT}
        detail={detail}
        catalog={KATALOG}
        titel={{}}
        zuordnungen={KEINE_ZUORDNUNGEN}
        rechte={rechte}
        statusBadge={null}
        today="2026-12-20"
        buchungenHref="/buchungen"
      />
    </FibuFeedbackScope>
  );
}

/** Seite, die beim Neuladen neue Serverdaten bekommt (im selben Übergang wie Next.js). */
function Seite({ vorher, nachher }: { vorher: StapelDetail; nachher: StapelDetail }) {
  const [detail, setDetail] = useState(vorher);
  h.router.refresh.mockImplementation(() => setDetail(nachher));
  return ansicht(detail);
}

/** Buchung mit einer Journalzeile; ohne Zeilen zeigt das Journal sie nicht. */
function mitZeile(entry: StapelDetail['entries'][number]): StapelDetail['entries'][number] {
  return {
    ...entry,
    lines: [
      {
        id: entry.id.replace(/^3/, '9'),
        position: 0,
        accountCode: '4925',
        accountName: 'Internet',
        description: null,
        debit: '10.00',
        credit: '0.00',
        taxCode: null,
        shareholderId: null,
        assetId: null,
      },
    ],
  };
}

const knopf = (name: string | RegExp) => screen.getByRole('button', { name });
const klick = async (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(knopf(name));
  });

function entwurf(
  batch: Partial<StapelDetail['batch']> = {},
  rest: Partial<Omit<StapelDetail, 'batch'>> = {},
) {
  return stapel({ status: 'DRAFT', ...batch }, rest);
}

const mitUmsatz = (status: 'DRAFT' | 'REVIEW' = 'DRAFT') => {
  const vorlage = arbeitsposten('2026-12-10');
  return stapel(
    { status, workItems: 2, openWorkItems: 2 },
    {
      workItems: [
        vorlage,
        { ...vorlage, id: ZWEITER, source: { ...vorlage.source, text: 'Telefon' } },
      ],
    },
  );
};

beforeEach(() => {
  h.bestaetigen.mockReset().mockResolvedValue(true);
  for (const aktion of Object.values(h.aktionen)) aktion.mockReset();
  for (const weg of Object.values(h.router)) weg.mockReset();
});

describe('A2: Transaktion zurückstellen', () => {
  it('legt die offene Transaktion in einen eigenen Stapel und verweist dorthin', async () => {
    h.aktionen.arbeitspositionAuslagernAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      status: 'DRAFT',
      version: 4,
      targetBatchId: ZIEL,
    });
    const vorher = mitUmsatz();
    render(<Seite vorher={vorher} nachher={{ ...vorher, workItems: vorher.workItems.slice(1) }} />);
    await klick('Zurückstellen …');
    expect(h.aktionen.arbeitspositionAuslagernAction).toHaveBeenCalledWith(MANDANT, {
      batchId: STAPEL,
      workItemId: POSTEN,
      body: { expectedVersion: 3 },
    });
    // Die nächste offene Transaktion steht in der Maske, die Meldung bleibt.
    expect(screen.getByLabelText<HTMLInputElement>('Buchungstext').value).toBe('Telefon');
    expect(screen.getByRole('link', { name: 'Zurückgestellte Transaktion öffnen' })).toHaveProperty(
      'pathname',
      `/buchungen/${ZIEL}`,
    );
  });

  it('sagt vorher, dass ein Stapel in Prüfung zurück in den Entwurf geht', async () => {
    h.bestaetigen.mockResolvedValue(false);
    render(ansicht(mitUmsatz('REVIEW')));
    await klick('Zurückstellen …');
    expect(h.bestaetigen.mock.lastCall?.[0]).toContain('zurück in den Entwurf');
    expect(h.aktionen.arbeitspositionAuslagernAction).not.toHaveBeenCalled();
  });

  it('nennt den Geldtransit als möglichen Grund einer Ablehnung', async () => {
    h.aktionen.arbeitspositionAuslagernAction.mockResolvedValue({
      ok: false,
      error: 'x',
      errorCode: 'CONFLICT',
      konflikt: 'STATUS_UNPASSEND',
    });
    render(ansicht(mitUmsatz()));
    await klick('Zurückstellen …');
    expect(screen.getByRole('alert').textContent).toContain('Geldtransit');
  });
});

describe('Ablehnung mit genannter Ursache', () => {
  const abgelehnt = {
    ok: false,
    error: 'Fester Text der Ursache.',
    errorCode: 'CONFLICT',
    konflikt: 'STATUS_UNPASSEND',
  } as ActionResult;

  it('zeigt den Text der Ursache statt der Aufzählung möglicher Gründe', () => {
    const mit = (ursache: string): ActionResult => ({ ...abgelehnt, ursache }) as ActionResult;
    expect(auslagernFehlerText(mit('POSITION_GEBUCHT'))).toBe(abgelehnt.error);
    expect(stapelLoeschFehlerText(mit('GELDTRANSIT_FESTGESCHRIEBEN'))).toBe(abgelehnt.error);
    expect(loeschFehlerText(mit('STAPEL_FESTGESCHRIEBEN'), storno(), [])).toBe(abgelehnt.error);
    expect(loeschFehlerText(mit('STORNO_HAT_NEUBUCHUNG'), storno(), [])).toContain(
      'Neubuchung in einem anderen Stapel',
    );
    expect(festschreibFehlerText(abgelehnt, [])).toContain('Entweder ist er inzwischen');
  });

  it('nennt beim Festschreiben die betroffenen Buchungen', () => {
    const text = festschreibFehlerText(
      {
        ...abgelehnt,
        ursache: 'STEUERSCHLUESSEL_NEU_BELEGT',
        buchungen: { [BUCHUNG]: ['Steuerschlüssel prüfen.'] },
      } as ActionResult,
      [buchung(BUCHUNG, 'RE-1')],
    );
    expect(text).toBe(
      'Fester Text der Ursache.\nBetroffene Buchungen:\nRE-1 vom 15.12.2026: Steuerschlüssel prüfen.',
    );
  });

  it('wiederholt die Ursache nicht je Buchung, wenn die Meldung sie schon nennt', () => {
    const ergebnis = aktionsFehlerAus(
      new FibuKonflikt({
        status: 409,
        konflikt: 'STATUS_UNPASSEND',
        felder: {
          ursache: ['STEUERSCHLUESSEL_NEU_BELEGT'],
          [`buchungen.${BUCHUNG}`]: ['STEUERSCHLUESSEL_NEU_BELEGT'],
        },
      }),
      { schreibend: true },
    )!;
    expect(festschreibFehlerText(ergebnis, [buchung(BUCHUNG, 'RE-1')])).toBe(
      `${TEXT_JE_URSACHE.STEUERSCHLUESSEL_NEU_BELEGT}\nBetroffene Buchungen:\nRE-1 vom 15.12.2026`,
    );
  });
});

describe('A2: Entwurf löschen', () => {
  it('bietet das Löschen für Entwürfe ohne eigene Buchungen an, auch mit Systembuchungen', async () => {
    h.aktionen.stapelLoeschenAction.mockResolvedValue({ ok: true });
    const system = { ...buchung(BUCHUNG, 'TR-1'), systemTransit: true };
    render(ansicht(entwurf({ entryCount: 1 }, { entries: [system] })));
    await klick('Stapel löschen');
    expect(h.bestaetigen.mock.lastCall?.[0]).toContain('Geldtransit');
    expect(h.aktionen.stapelLoeschenAction).toHaveBeenCalledWith(MANDANT, {
      batchId: STAPEL,
      body: { expectedVersion: 3 },
    });
    expect(h.router.replace).toHaveBeenCalledWith('/buchungen?geloescht=1');
    // Die Seite des gelöschten Stapels wird nicht neu geladen (404).
    expect(h.router.refresh).not.toHaveBeenCalled();
  });

  it('nicht mit eigenen Buchungen, in Prüfung, festgeschrieben oder ohne Buchungsrecht', () => {
    const faelle = [
      ansicht(entwurf({}, { entries: [buchung(BUCHUNG, 'RE-1')] })),
      ansicht(stapel({ status: 'REVIEW' })),
      ansicht(stapel({ status: 'POSTED' })),
      ansicht(entwurf(), { ...RECHTE, book: false }),
    ];
    for (const fall of faelle) {
      const { unmount } = render(fall);
      expect(screen.queryByRole('button', { name: 'Stapel löschen' })).toBeNull();
      unmount();
    }
  });
});

describe('A2: Storno mit Neubuchung löschen', () => {
  it('nennt die Neubuchung, die zuerst weg muss', async () => {
    h.aktionen.buchungLoeschenAction.mockResolvedValue({
      ok: false,
      error: 'Der Eintrag steht nicht mehr im passenden Bearbeitungsstand.',
      errorCode: 'CONFLICT',
      konflikt: 'STATUS_UNPASSEND',
    });
    const neubuchung = {
      ...buchung('33333333-3333-4333-8333-333333333334', 'RE-7'),
      correctionOfId: storno().reversalOfId,
    };
    render(ansicht(entwurf({ entryCount: 2 }, { entries: [storno(), neubuchung].map(mitZeile) })));
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Löschen' })[0]!);
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Zu diesem Storno gibt es die Neubuchung RE-7. Löschen Sie zuerst die Neubuchung, danach das Storno.',
    );
  });
});

it('nennt im Journal die Steuerregel mit ihrem Namen statt mit dem Code (FP-G2-N04)', () => {
  const mitRegel = mitZeile(buchung(BUCHUNG, 'RE-1'));
  const regel = KATALOG.taxRules[0]!;
  render(
    ansicht(
      stapel(
        { entryCount: 1 },
        { entries: [{ ...mitRegel, lines: [{ ...mitRegel.lines[0]!, taxCode: regel.code }] }] },
      ),
    ),
  );
  const journal = screen.getByRole('region', { name: 'Journal des Stapels' });
  expect(journal.textContent).toContain(`Steuer: ${regel.label}`);
  expect(journal.textContent).not.toContain(regel.code);
});

describe('A2: weitere Neubuchung', () => {
  const ausfuellen = async () => {
    render(ansicht(entwurf({}, { entries: [mitZeile(storno())] })));
    await klick('Neubuchung erfassen');
    const dialog = screen.getByRole('dialog');
    const eingeben = (label: string, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    eingeben('Konto Zeile 1', '4925');
    eingeben('Soll Zeile 1', '10,00');
    eingeben('Konto Zeile 2', '1200');
    eingeben('Haben Zeile 2', '10,00');
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
  };
  const schonVorhanden = {
    ok: false,
    error: 'Zu dieser Buchung gibt es schon eine Neubuchung.',
    errorCode: 'VALIDATION_ERROR',
    gruende: ['WEITERE_NEUBUCHUNG_BESTAETIGEN'],
  };

  it('fragt nach und sendet die Bestätigung erst dann mit', async () => {
    h.aktionen.buchungErfassenAction
      .mockResolvedValueOnce(schonVorhanden)
      .mockResolvedValueOnce({ ok: true });
    await ausfuellen();
    expect(h.bestaetigen).toHaveBeenCalledOnce();
    const [erste, zweite] = h.aktionen.buchungErfassenAction.mock.calls.map(([, body]) => body);
    expect(erste).not.toHaveProperty('confirmAdditionalCorrection');
    expect(zweite).toEqual({ ...erste, confirmAdditionalCorrection: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['die eigene Buchung', 4, 4],
    ['auch eine fremde Änderung', 5, 3],
  ])(
    'nächster Schritt vor dem Neuladen: Die Antwort enthält %s',
    async (_was, version, naechste) => {
      h.aktionen.buchungErfassenAction.mockResolvedValue({ ok: true, batchId: STAPEL, version });
      h.aktionen.buchungLoeschenAction.mockResolvedValue({ ok: true, version: version + 1 });
      await ausfuellen();
      await klick('Löschen');
      expect(h.aktionen.buchungLoeschenAction.mock.calls[0]?.[1]).toMatchObject({
        body: { expectedVersion: naechste },
      });
    },
  );

  it('bucht ohne Bestätigung nichts und lässt die Eingaben stehen', async () => {
    h.bestaetigen.mockResolvedValue(false);
    h.aktionen.buchungErfassenAction.mockResolvedValue(schonVorhanden);
    await ausfuellen();
    expect(h.aktionen.buchungErfassenAction).toHaveBeenCalledOnce();
    expect(screen.getByLabelText<HTMLInputElement>('Soll Zeile 1').value).toBe('10,00');
  });
});

describe('A1: Neubuchung nach festgeschriebenem Storno', () => {
  const festgeschrieben = () =>
    stapel(
      { status: 'POSTED', label: 'Storno RE-7', periodFrom: null, periodTo: null },
      { entries: [mitZeile({ ...storno(), journalNumber: 12 })] },
    );

  it('bucht in einen eigenen Stapel und führt dorthin', async () => {
    h.aktionen.buchungErfassenAction.mockResolvedValue({ ok: true, batchId: ZIEL });
    render(ansicht(festgeschrieben()));
    await klick('Neubuchung erfassen');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/kommt in einen neuen Stapel „Neubuchung RE-7“/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Original.* übernehmen/ }));
    });
    const eingeben = (label: string, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Zeile hinzufügen' }));
    });
    eingeben('Konto Zeile 2', '1200');
    eingeben('Soll Zeile 2', '10,00');
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
    const [, body] = h.aktionen.buchungErfassenAction.mock.calls[0]!;
    expect(ManuelleBuchungBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      target: { kind: 'CUSTOM', label: 'Neubuchung RE-7' },
      correctionOfEntryId: storno().reversalOfId,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Stapel der Neubuchung öffnen' }).getAttribute('href'),
    ).toBe(`/staff/clients/${MANDANT}/fibu/buchungen/${ZIEL}`);
  });

  it('gibt dem Stapel einer weiteren Neubuchung einen eigenen Namen und nennt ihn vorher', async () => {
    h.aktionen.buchungErfassenAction
      .mockResolvedValueOnce({
        ok: false,
        error: 'Zu dieser Buchung gibt es schon eine Neubuchung.',
        errorCode: 'VALIDATION_ERROR',
        gruende: ['WEITERE_NEUBUCHUNG_BESTAETIGEN'],
      })
      .mockResolvedValueOnce({ ok: true, batchId: ZIEL });
    render(ansicht(festgeschrieben()));
    await klick('Neubuchung erfassen');
    const dialog = screen.getByRole('dialog');
    const eingeben = (label: string, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    eingeben('Konto Zeile 1', '4925');
    eingeben('Soll Zeile 1', '10,00');
    eingeben('Konto Zeile 2', '1200');
    eingeben('Haben Zeile 2', '10,00');
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
    expect(String(h.bestaetigen.mock.lastCall?.[0])).toContain('„Weitere Neubuchung RE-7“');
    const ziele = h.aktionen.buchungErfassenAction.mock.calls.map(([, body]) => {
      expect(ManuelleBuchungBodySchema.safeParse(body).success).toBe(true);
      return body.target;
    });
    expect(ziele).toEqual([
      { kind: 'CUSTOM', label: 'Neubuchung RE-7' },
      { kind: 'CUSTOM', label: 'Weitere Neubuchung RE-7' },
    ]);
  });

  it('nur mit dem Recht „Buchen“ und nur am Storno', () => {
    const { unmount } = render(ansicht(festgeschrieben(), { ...RECHTE, book: false }));
    expect(screen.queryByRole('button', { name: 'Neubuchung erfassen' })).toBeNull();
    unmount();
    render(
      ansicht(stapel({ status: 'POSTED' }, { entries: [mitZeile(buchung(BUCHUNG, 'RE-1'))] })),
    );
    expect(screen.queryByRole('button', { name: 'Neubuchung erfassen' })).toBeNull();
  });

  it('nennt vor dem Festschreiben Stornos, zu denen die Neubuchung fehlt', async () => {
    h.bestaetigen.mockResolvedValue(false);
    const neubuchung = {
      ...buchung('33333333-3333-4333-8333-333333333334', 'RE-7-N'),
      correctionOfId: storno().reversalOfId,
    };
    const hinweis = () => screen.queryByText(/Ohne Neubuchung in diesem Stapel: ST-RE-7\./);
    const { rerender } = render(ansicht(stapel({}, { entries: [mitZeile(storno())] })));
    expect(hinweis()).toBeTruthy();
    await klick('Festschreiben');
    expect(String(h.bestaetigen.mock.lastCall?.[0])).toContain(
      'Zum Storno ST-RE-7 steht hier keine Neubuchung.',
    );
    rerender(ansicht(stapel({}, { entries: [storno(), neubuchung].map(mitZeile) })));
    expect(hinweis()).toBeNull();
    await klick('Festschreiben');
    expect(String(h.bestaetigen.mock.lastCall?.[0])).not.toContain('keine Neubuchung');
  });
});

describe('Begründung mit Mindestlänge', () => {
  const beschreibung = (dialog: HTMLElement) => {
    const feld = within(dialog).getByLabelText<HTMLTextAreaElement>('Begründung');
    const id = feld.getAttribute('aria-describedby');
    return [feld.minLength, id && document.getElementById(id)?.textContent];
  };

  it('nennt sie beim Storno am Feld, statt nur den Knopf zu sperren', async () => {
    h.aktionen.buchungStornierenAction.mockResolvedValue({ ok: true, batchId: STAPEL });
    render(
      ansicht(stapel({ status: 'POSTED' }, { entries: [mitZeile(buchung(BUCHUNG, 'RE-1'))] })),
    );
    await klick('Stornieren …');
    const dialog = screen.getByRole('dialog', { name: 'Buchung stornieren' });
    expect(beschreibung(dialog)).toEqual([10, 'Mindestens 10 Zeichen.']);
    const senden = within(dialog).getByRole('button', { name: /^Stornieren/ });
    expect(senden).toHaveProperty('disabled', false);
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
    // Eine Meldung, und der Weg zur Neubuchung.
    expect(within(dialog).getAllByText(/Storno erstellt/)).toHaveLength(1);
    expect(within(dialog).getByRole('link', { name: 'Korrekturstapel öffnen' })).toBeTruthy();
  });

  it('nennt sie bei der Berichtigung', async () => {
    h.aktionen.stapelFestschreibenAction.mockResolvedValue({
      ok: false,
      error: 'x',
      errorCode: 'CONFLICT',
      konflikt: 'BERICHTIGUNG_NOETIG',
      conflictKeys: ['OSS:2025-Q4'],
    });
    render(ansicht(stapel({ entryCount: 1 }, { entries: [buchung(BUCHUNG, 'RE-1')] })));
    await klick('Festschreiben');
    const dialog = screen.getByRole('dialog', { name: 'Berichtigung bestätigen' });
    expect(beschreibung(dialog)).toEqual([20, 'Mindestens 20 Zeichen.']);
  });
});

describe('A2: Berichtigung aus der Ablehnung heraus', () => {
  const abgelehnt = {
    ok: false,
    error: 'Eine geprüfte oder abgegebene Erklärung ist betroffen.',
    errorCode: 'CONFLICT',
    konflikt: 'BERICHTIGUNG_NOETIG',
    conflictKeys: ['VAT_ANNUAL:2025', 'OSS:2025-Q4'],
  };

  it('öffnet die Bestätigung mit den Zeiträumen der Ablehnung', async () => {
    h.aktionen.stapelFestschreibenAction.mockResolvedValue(abgelehnt);
    h.aktionen.berichtigungBestaetigenAction.mockResolvedValue({ ok: true });
    // Die geladene Ansicht kennt den Konflikt noch nicht.
    render(ansicht(entwurf({ entryCount: 1 }, { entries: [buchung(BUCHUNG, 'RE-1')] })));
    await klick('Festschreiben');
    const dialog = screen.getByRole('dialog', { name: 'Berichtigung bestätigen' });
    expect(within(dialog).getByLabelText('Umsatzsteuer-Jahreserklärung 2025')).toHaveProperty(
      'checked',
      true,
    );
    expect(within(dialog).getByLabelText(/OSS-Meldung .*2025/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Begründung'), {
      target: { value: 'Nachgereichte Rechnung aus dem Vorjahr' },
    });
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
    expect(h.aktionen.berichtigungBestaetigenAction.mock.lastCall?.[1]).toEqual({
      batchId: STAPEL,
      body: {
        batchVersion: 3,
        conflictKeys: ['VAT_ANNUAL:2025', 'OSS:2025-Q4'],
        reason: 'Nachgereichte Rechnung aus dem Vorjahr',
      },
    });
  });

  describe('nach der Bestätigung', () => {
    const betroffen = (version = 3) =>
      stapel(
        { version, entryCount: 1 },
        {
          entries: [buchung(BUCHUNG, 'RE-1')],
          periodCorrectionCandidates: abgelehnt.conflictKeys,
        },
      );
    const verlangt = () => screen.queryByText(/Vor dem Festschreiben bestätigt die Leitung/);
    const bestaetigen = async (ohne?: RegExp) => {
      h.aktionen.berichtigungBestaetigenAction.mockResolvedValue({ ok: true, batchVersion: 3 });
      const seite = render(ansicht(betroffen()));
      expect(verlangt()).toBeTruthy();
      await klick('Berichtigung bestätigen');
      const dialog = screen.getByRole('dialog', { name: 'Berichtigung bestätigen' });
      if (ohne) fireEvent.click(within(dialog).getByLabelText(ohne));
      fireEvent.change(within(dialog).getByLabelText('Begründung'), {
        target: { value: 'Nachgereichte Rechnung aus dem Vorjahr' },
      });
      await act(async () => {
        fireEvent.submit(dialog.querySelector('form')!);
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      return seite;
    };

    it('verlangt der Kopf sie nicht noch einmal, bis sich der Stapel ändert', async () => {
      const { rerender } = await bestaetigen();
      expect(verlangt()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Berichtigung bestätigen' })).toBeNull();
      expect(screen.getByRole('note').textContent).toMatch(
        /Umsatzsteuer-Jahreserklärung 2025.* ist bestätigt/,
      );
      // fibu nimmt die Bestätigung nur für die bestätigte Version an.
      rerender(ansicht(betroffen(4)));
      expect(verlangt()).toBeTruthy();
    });

    it('bleibt der Hinweis, wenn ein Zeitraum fehlt', async () => {
      await bestaetigen(/OSS-Meldung/);
      expect(verlangt()).toBeTruthy();
      const meldung = screen.getByRole('status').textContent;
      expect(meldung).toContain('alle betroffenen Zeiträume');
      expect(meldung).not.toContain('kann jetzt festgeschrieben werden');
    });
  });

  it('nennt ohne Leitungsrecht die Zeiträume und wer bestätigt', async () => {
    h.aktionen.stapelFestschreibenAction.mockResolvedValue(abgelehnt);
    render(
      ansicht(stapel({ entryCount: 1 }, { entries: [buchung(BUCHUNG, 'RE-1')] }), {
        ...RECHTE,
        lead: false,
      }),
    );
    await klick('Festschreiben');
    expect(screen.queryByRole('dialog')).toBeNull();
    const meldung = screen.getByRole('alert').textContent;
    expect(meldung).toContain('Umsatzsteuer-Jahreserklärung 2025');
    expect(meldung).toContain('Leitung');
  });
});

describe('A2: gleichzeitige Änderung', () => {
  it('lädt den aktuellen Stand und lässt die Meldung stehen', async () => {
    h.aktionen.stapelFestschreibenAction.mockResolvedValue({
      ok: false,
      error: 'x',
      errorCode: 'CONFLICT',
      konflikt: 'ZWISCHENZEITLICH_GEAENDERT',
    });
    render(ansicht(entwurf({ entryCount: 1 }, { entries: [buchung(BUCHUNG, 'RE-1')] })));
    await klick('Festschreiben');
    expect(h.router.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toMatch(/andere Änderung läuft noch/);
  });
});
