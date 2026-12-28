// @vitest-environment jsdom
// TCMS Stufe 3, Bereich A: Bausteine der Oberflächen „Programm &
// Dokumentation“ – Bestätigungsdialog und Ein-Klick-Aktion (erst bestätigen,
// dann senden; Fehler bleiben sichtbar; kein Doppelaufruf), Bausteine der
// CMS-Beschreibung (lebend: Namen der kanzleikonsole, eingefroren: eingefrorene
// Namen), Auswahl von Kontakten (nur bekannte Kontakte dieses Mandanten).
// Fachkatalog: TCMS-DIENST-001
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BausteinSatzDaten, BausteinSatzSnapshotDaten } from '@taxtronik/tcms-contract';
import { leeresProfil } from '@taxtronik/tcms-domain';
import { BausteinBlock, BeschreibungFassung, type BausteinQuelle } from '../beschreibung';
import { TcmsAktionsDialog, type TcmsAktionsErgebnis } from '../dialog';
import { codeText } from '../freigaben';
import { TcmsKnopfAktion } from '../knopf';
import { ansprechpersonen, kontaktPersonen, rollenText, type KontaktRolle } from '../kontakte';
import { ProfilAnzeige } from '../profil-anzeige';

const A = 'b1000000-0000-4000-8000-000000000001';
const J = 'b1000000-0000-4000-8000-000000000011';
const M = 'b1000000-0000-4000-8000-000000000012';
const X = 'b1000000-0000-4000-8000-0000000000ff';

function verzoegert() {
  let loesen!: (r: TcmsAktionsErgebnis) => void;
  const aktion = vi.fn(
    (_v: TcmsAktionsErgebnis | null, _fd: FormData) =>
      new Promise<TcmsAktionsErgebnis>((r) => {
        loesen = r;
      }),
  );
  return { aktion, loesen: (r: TcmsAktionsErgebnis) => act(async () => loesen(r)) };
}

describe('TcmsAktionsDialog', () => {
  function dialog(aktion: ReturnType<typeof verzoegert>['aktion'], extra = {}) {
    return render(
      <TcmsAktionsDialog
        ausloeser="Neu adressieren"
        titel="Anforderung neu adressieren"
        beschreibung={<p>Ein ausgestellter Code verfällt.</p>}
        bestaetigen="Bestätigen"
        gefahr
        aktion={aktion}
        versteckt={{ freigabeId: 'f-1' }}
        erfolg="Erledigt."
        fieldIds={{ empfaengerId: 'empf' }}
        {...extra}
      >
        <label htmlFor="empf">Empfänger</label>
        <select id="empf" name="empfaengerId" defaultValue="">
          <option value="">Bitte wählen …</option>
          <option value={J}>Jana Beispiel</option>
        </select>
      </TcmsAktionsDialog>,
    );
  }

  it('ruft die Aktion erst nach Bestätigung, mit festen Werten und Auswahl', async () => {
    const { aktion, loesen } = verzoegert();
    dialog(aktion);
    fireEvent.click(screen.getByRole('button', { name: 'Neu adressieren' }));
    expect(aktion).not.toHaveBeenCalled();
    const d = screen.getByRole('dialog');
    expect(d.textContent).toContain('Ein ausgestellter Code verfällt.');
    fireEvent.change(within(d).getByRole('combobox', { name: 'Empfänger' }), {
      target: { value: J },
    });
    const senden = within(d).getByRole('button', { name: 'Bestätigen' });
    expect(senden.className).toContain('bg-red-600');
    fireEvent.click(senden);
    // Zweiter Klick während der Übertragung: kein zweiter Aufruf.
    fireEvent.submit(senden.closest('form')!);
    expect(aktion).toHaveBeenCalledTimes(1);
    const fd = aktion.mock.calls[0]![1];
    expect(Object.fromEntries(fd.entries())).toEqual({ freigabeId: 'f-1', empfaengerId: J });
    await loesen({ ok: true, meldung: 'An Jana Beispiel adressiert.' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('An Jana Beispiel adressiert.');
  });

  it('Ablehnung bleibt im Dialog sichtbar, Eingaben bleiben stehen', async () => {
    const { aktion, loesen } = verzoegert();
    dialog(aktion);
    fireEvent.click(screen.getByRole('button', { name: 'Neu adressieren' }));
    const d = screen.getByRole('dialog');
    fireEvent.change(within(d).getByRole('combobox'), { target: { value: J } });
    fireEvent.click(within(d).getByRole('button', { name: 'Bestätigen' }));
    await loesen({
      ok: false,
      error: 'Diese Person ist kein Kontakt dieses Mandanten.',
      fieldErrors: { empfaengerId: ['Bitte wählen Sie eine Person dieses Mandanten.'] },
    });
    const offen = screen.getByRole('dialog');
    const fehler = within(offen).getByRole('alert');
    expect(fehler.textContent).toContain('Das hat nicht geklappt.');
    // Feldfehler mit Sprungmarke zum Feld (die Sammelmeldung tritt dahinter zurück).
    expect(
      within(fehler)
        .getByRole('link', { name: 'Bitte wählen Sie eine Person dieses Mandanten.' })
        .getAttribute('href'),
    ).toBe('#empf');
    expect((within(offen).getByRole('combobox') as HTMLSelectElement).value).toBe(J);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Abbrechen sendet nichts; gesperrt mit sichtbarem Grund', () => {
    const { aktion } = verzoegert();
    const { unmount } = dialog(aktion);
    fireEvent.click(screen.getByRole('button', { name: 'Neu adressieren' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(aktion).not.toHaveBeenCalled();
    unmount();

    dialog(aktion, { deaktiviert: true, deaktiviertGrund: 'Keine gesetzliche Vertretung.' });
    const knopf = screen.getByRole('button', { name: 'Neu adressieren' });
    expect(knopf).toHaveProperty('disabled', true);
    expect(document.getElementById(knopf.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Keine gesetzliche Vertretung.',
    );
  });
});

describe('TcmsKnopfAktion', () => {
  it('ein Aufruf je Klickfolge; Fehler als Alarm, Erfolg als Status', async () => {
    const { aktion, loesen } = verzoegert();
    render(
      <TcmsKnopfAktion aktion={aktion} versteckt={{ versionId: 'v-1' }} erfolg="Eingereicht.">
        Einreichen
      </TcmsKnopfAktion>,
    );
    const knopf = screen.getByRole('button', { name: 'Einreichen' });
    fireEvent.click(knopf);
    fireEvent.submit(knopf.closest('form')!);
    expect(aktion).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(aktion.mock.calls[0]![1].entries())).toEqual({ versionId: 'v-1' });
    await loesen({ ok: false, error: 'Nur Entwürfe lassen sich einreichen.' });
    expect(screen.getByRole('alert').textContent).toBe('Nur Entwürfe lassen sich einreichen.');

    fireEvent.click(screen.getByRole('button', { name: 'Einreichen' }));
    await loesen({ ok: true });
    expect(screen.getByRole('status').textContent).toBe('Eingereicht.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gesperrt: kein Aufruf, Grund sichtbar und verknüpft', () => {
    const aktion = vi.fn();
    render(
      <TcmsKnopfAktion aktion={aktion} erfolg="x" deaktiviert deaktiviertGrund="Kein Recht.">
        Aufnehmen
      </TcmsKnopfAktion>,
    );
    const knopf = screen.getByRole('button', { name: 'Aufnehmen' });
    fireEvent.submit(knopf.closest('form')!);
    expect(aktion).not.toHaveBeenCalled();
    expect(document.getElementById(knopf.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Kein Recht.',
    );
  });
});

describe('BausteinBlock VERANTWORTUNG', () => {
  // Lebend und in neuen Snapshots (TCMS s7): Name ohne Endung, Kennzeichen als Feld.
  const satz = {
    VERANTWORTUNG: {
      rollen: [
        { rolle: 'Gesetzliche Vertretung', name: 'Jana (eingefroren)', personId: J },
        { rolle: 'Tax-Compliance-Beauftragte:r', name: '—', personId: X },
      ],
      kontrollen: [
        {
          code: 'K-EC-02',
          titel: 'Review',
          partei: 'MANDANT',
          durchfuehrend: 'Murat (eingefroren)',
          vertretung: '—',
          gegenzeichnung: 'Jana (eingefroren)',
          durchfuehrendId: M,
          vertretungId: null,
          gegenzeichnungId: J,
          gegenzeichnungMandant: true,
        },
        {
          code: 'K-EC-03',
          titel: 'Kanzlei',
          partei: 'KANZLEI',
          durchfuehrend: 'Murat (eingefroren)',
          vertretung: '—',
          gegenzeichnung: 'Jana (eingefroren)',
          durchfuehrendId: M,
          vertretungId: null,
          gegenzeichnungId: J,
          gegenzeichnungMandant: false,
        },
      ],
    },
  } as unknown as BausteinSatzDaten;
  /** Ältere Snapshots (vor s7): Endung im eingefrorenen Namen, ohne Kennzeichen. */
  const altform = {
    VERANTWORTUNG: {
      rollen: [],
      kontrollen: [
        {
          code: 'K-EC-23',
          titel: 'Export',
          partei: 'MANDANT',
          durchfuehrend: 'Murat (eingefroren)',
          vertretung: '—',
          gegenzeichnung: 'Jana (eingefroren) (Mandant)',
        },
      ],
    },
  } as unknown as Partial<BausteinSatzSnapshotDaten>;

  function zellen(container: HTMLElement, code: string): string[] {
    const zeile = [...container.querySelectorAll('tr')].find((tr) =>
      tr.textContent?.includes(code),
    )!;
    return [...zeile.querySelectorAll('td')].map((td) => td.textContent ?? '');
  }

  it('lebend: Namen der kanzleikonsole, „(Mandant)“ nach dem Kennzeichen, unbekannte ID als „Unbekannte Person“', () => {
    const quelle: BausteinQuelle = {
      modus: 'live',
      stand: '2026-10-19',
      satz,
      namen: { [J]: 'Jana Beispiel', [M]: 'Murat Beispiel' },
    };
    const { container } = render(<BausteinBlock art="VERANTWORTUNG" quelle={quelle} />);
    const text = container.textContent!;
    expect(text).toContain('Gesetzliche Vertretung: Jana Beispiel');
    expect(text).toContain('Tax-Compliance-Beauftragte:r: Unbekannte Person');
    expect(zellen(container, 'K-EC-02')[4]).toBe('Jana Beispiel (Mandant)');
    expect(zellen(container, 'K-EC-03')[4]).toBe('Jana Beispiel');
    expect(text).not.toContain('eingefroren)');
    expect(text).toContain('automatisch · Stand 19.10.2026');
  });

  it('eingefroren (neue Form): eingefrorene Namen, „(Mandant)“ nach dem Kennzeichen', () => {
    const quelle: BausteinQuelle = { modus: 'snapshot', stand: '2026-09-30', satz };
    const { container } = render(<BausteinBlock art="VERANTWORTUNG" quelle={quelle} />);
    const text = container.textContent!;
    expect(text).toContain('Gesetzliche Vertretung: Jana (eingefroren)');
    expect(zellen(container, 'K-EC-02')[4]).toBe('Jana (eingefroren) (Mandant)');
    expect(zellen(container, 'K-EC-03')[4]).toBe('Jana (eingefroren)');
    expect(text).not.toContain('Jana Beispiel');
    expect(text).toContain('eingefroren · Stand 30.09.2026');
  });

  it('eingefroren (Altform ohne Kennzeichen): Name unverändert, keine doppelte Endung', () => {
    const quelle: BausteinQuelle = { modus: 'snapshot', stand: '2026-03-31', satz: altform };
    const { container } = render(<BausteinBlock art="VERANTWORTUNG" quelle={quelle} />);
    expect(zellen(container, 'K-EC-23')[4]).toBe('Jana (eingefroren) (Mandant)');
    expect(container.textContent).not.toContain('(Mandant) (Mandant)');
  });
});

describe('BausteinBlock LAENDER', () => {
  it('kennzeichnet Beträge früherer Jahre; ältere eingefrorene Inhalte ohne Kennzeichen bleiben lesbar', () => {
    const land = {
      land: 'FR',
      name: 'Frankreich',
      fernverkaeufeLfdEur: 1200,
      lagerSeit: null,
      oss: true,
      lokaleUstNr: false,
      registrierung: 'VOLLSTAENDIG',
    };
    const satz = {
      LAENDER: {
        laender: [
          { ...land, nichtAktuell: true },
          { ...land, land: 'IT', name: 'Italien' },
        ],
        summeLfd: 0,
        summeVorjahr: 2400,
        schwelle: 'unter der Schwelle',
      },
    } as unknown as BausteinSatzSnapshotDaten;
    const { container } = render(
      <BausteinBlock art="LAENDER" quelle={{ modus: 'snapshot', stand: '2027-01-15', satz }} />,
    );
    const zeilen = [...container.querySelectorAll('tbody tr')].map((z) => z.textContent);
    expect(zeilen[0]).toContain('(nicht aktuell)');
    expect(zeilen[1]).toContain('Italien');
    expect(zeilen[1]).not.toContain('nicht aktuell');
  });
});

describe('BeschreibungFassung (Kanzlei und Portal, Integration Stufe 3)', () => {
  const abschnitte = [
    {
      key: 'teilbereich' as const,
      bloecke: [
        { typ: 'text' as const, text: 'Umsatzsteuer der Talwind GmbH.' },
        { typ: 'baustein' as const, art: 'VERANTWORTUNG' as const },
      ],
    },
  ];
  const satz = {
    VERANTWORTUNG: {
      rollen: [{ rolle: 'Gesetzliche Vertretung', name: 'Jana (eingefroren)', personId: J }],
      kontrollen: [],
    },
  } as unknown as BausteinSatzDaten;

  it('eingefroren: SHA-256, alle Abschnitte der Domain, eingefrorene Namen', () => {
    const { container } = render(
      <BeschreibungFassung
        abschnitte={abschnitte}
        quelle={{ modus: 'snapshot', stand: null, satz }}
        snapshotSha256={'ab'.repeat(32)}
        lueckenHinweis={false}
        idPraefix="freigabe-1"
      />,
    );
    expect(screen.getByText('Vorgelegte Fassung, durch SHA-256 gebunden.')).toBeTruthy();
    // Abschnitte 0–7 und Anhang in fester Reihenfolge (fehlende leer, ohne Lückenhinweis).
    expect(container.querySelectorAll('h4')).toHaveLength(9);
    expect(screen.queryByText(/Lücke in diesem Abschnitt/)).toBeNull();
    expect(container.textContent).toContain('Umsatzsteuer der Talwind GmbH.');
    expect(container.textContent).toContain('Gesetzliche Vertretung: Jana (eingefroren)');
    // IDs mit Präfix: mehrere Fassungen auf einer Seite kollidieren nicht.
    expect(container.querySelector('#freigabe-1-teilbereich')).not.toBeNull();
    expect(container.querySelector('#abschnitt-teilbereich')).toBeNull();
  });

  it('lebend: kein Hash, Namen aus der kanzleikonsole, ohne Datenstand des Dienstes kein Stand', () => {
    const { container } = render(
      <BeschreibungFassung
        abschnitte={abschnitte}
        quelle={{ modus: 'live', stand: null, satz, namen: { [J]: 'Jana Beispiel' } }}
        snapshotSha256={'ab'.repeat(32)}
      />,
    );
    expect(screen.queryByText('Vorgelegte Fassung, durch SHA-256 gebunden.')).toBeNull();
    expect(container.textContent).toContain('Gesetzliche Vertretung: Jana Beispiel');
    expect(container.textContent).not.toContain('Jana (eingefroren)');
    expect(container.textContent).toContain('automatisch');
    expect(container.textContent).not.toContain('Stand');
    // Kanzlei-Gesamtansicht: Lückenhinweis für Abschnitte ohne Freitext.
    expect(screen.getAllByText(/Lücke in diesem Abschnitt/).length).toBe(8);
  });

  it('Freitext nur aus unsichtbaren Zeichen bleibt eine Lücke (TCMS-DIENST-001)', () => {
    const mitText = (text: string) => [
      { key: 'teilbereich' as const, bloecke: [{ typ: 'text' as const, text }] },
    ];
    const luecken = (text: string) => {
      const { container, unmount } = render(
        <BeschreibungFassung
          abschnitte={mitText(text)}
          quelle={{ modus: 'live', stand: null, satz: null, namen: {} }}
          snapshotSha256={null}
        />,
      );
      const anzahl = container.textContent!.split('Lücke in diesem Abschnitt').length - 1;
      unmount();
      return anzahl;
    };
    expect(luecken('Umsatzsteuer der Talwind GmbH.')).toBe(8);
    expect(luecken('\u200b\u2800\u2060')).toBe(9);
  });
});

describe('ProfilAnzeige', () => {
  it('zeigt den B2B-Anteil mit Dezimalkomma', () => {
    const profil = leeresProfil();
    profil.p3.b2bAnteilProzent = 37.5;
    render(<ProfilAnzeige profil={profil} />);
    expect(screen.getByText('B2B-Anteil').parentElement!.textContent).toBe('B2B-Anteil37,5 %');
  });
});

describe('Kontakte und Freigaben', () => {
  const rollen: KontaktRolle[] = [
    { kontaktId: J, rolle: 'GESETZLICHER_VERTRETER', funktion: 'Geschäftsführerin' },
    { kontaktId: J, rolle: 'MITARBEITER', funktion: null },
    { kontaktId: M, rolle: 'TAX_COMPLIANCE_BEAUFTRAGTER', funktion: null },
    { kontaktId: X, rolle: 'GESETZLICHER_VERTRETER', funktion: null },
  ];
  const namen = {
    name: (id: string | null) =>
      ({ [J]: 'Jana Beispiel', [M]: 'Anton Murat', [A]: 'Anna' })[id ?? ''] ?? 'Unbekannte Person',
    bekannt: (id: string | null) => id === J || id === M || id === A,
  };

  it('nur bekannte Kontakte (Namen der kanzleikonsole), ohne Dubletten, nach Name', () => {
    expect(kontaktPersonen(rollen, namen)).toEqual([
      { id: M, name: 'Anton Murat' },
      { id: J, name: 'Jana Beispiel' },
    ]);
    expect(kontaktPersonen(rollen, namen, ['GESETZLICHER_VERTRETER'])).toEqual([
      { id: J, name: 'Jana Beispiel' },
    ]);
    expect(ansprechpersonen(rollen, namen).map((p) => p.id)).toEqual([J, M]);
    expect(rollenText(rollen, J.toUpperCase())).toBe('Gesetzliche Vertretung, Mitarbeitende');
    expect(rollenText(rollen, A)).toBeNull();
  });

  it('Codezustand ohne den Code selbst; Kenntnisnahme ohne Code', () => {
    const d = (iso: string | null) => `D(${iso})`;
    expect(
      codeText({ art: 'BESCHREIBUNG', codeStatus: 'AKTIV', codeAblauf: '2026-10-20' }, d),
    ).toBe('Code gültig bis D(2026-10-20)');
    expect(codeText({ art: 'KENNTNISNAHME', codeStatus: 'AKTIV', codeAblauf: null }, d)).toBe(
      'ohne Code',
    );
    expect(codeText({ art: 'ZIELE', codeStatus: 'GESPERRT', codeAblauf: null }, d)).toContain(
      'gesperrt',
    );
  });
});
