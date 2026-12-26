// Fachkatalog: FIBU-USTVA-001
// Fachkatalog: FIBU-ELSTER-USTVA-001
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// Sperrgründe der Knöpfe am Voranmeldungs-Entwurf und Rückmeldungen der
// ELSTER-Aktion (steuern/_components/vat-return-state.ts). fibu und die
// Konsole prüfen dasselbe; hier nur, dass die Oberfläche die Gründe zeigt und
// den Übermittlungsknopf nie freigibt. Quellstand 76ca3380
// (`vat-return-state.test.ts`); Abweichung F6: lokale Prüfung erst nach dem
// Prüfvermerk (fibu nimmt das Ergebnis nur zu einem geprüften Entwurf an).
import { describe, expect, it } from 'vitest';
import {
  elsterMeldung,
  istUeberholt,
  RUECKMELDUNG_TEXT,
  vatReturnBlockers,
  vorjahrGeaendert,
  type ElsterState,
  type VatReturnPanelSnapshot,
} from '../steuern/_components/vat-return-state';

const snapshot: VatReturnPanelSnapshot = {
  id: 's',
  returnType: 'VAT_ADVANCE',
  period: '2026-08',
  status: 'REVIEWED',
  latestRevision: true,
  transmittable: true,
  outdated: false,
  periodEnded: true,
};
const entwurf: VatReturnPanelSnapshot = { ...snapshot, status: 'DRAFT' };
const elster: ElsterState = {
  configured: true,
  notice: { text: 'Hinweis', sha256: 'a'.repeat(64) },
  problem: null,
  acknowledgedAt: '2026-12-16T10:00:00.000Z',
};
const both = { book: true, post: true };

describe('Sperrgründe am Voranmeldungs-Entwurf', () => {
  it('Arbeitsstand: Prüfen, neue Revision und lokale Prüfung frei (wie Quellstand, fibu#13)', () => {
    const blockers = vatReturnBlockers(entwurf, both, elster);
    expect(blockers.review).toBeNull();
    expect(blockers.correction).toBeNull();
    expect(blockers.validate).toBeNull();
  });

  it('geprüft: lokale Prüfung frei, Prüfen nur einmal', () => {
    expect(vatReturnBlockers(snapshot, both, elster)).toEqual({
      review: 'Der Entwurf ist bereits geprüft oder abgegeben.',
      validate: null,
      correction: null,
    });
  });

  it('nennt fehlende Rechte', () => {
    const ohneFestschreiben = vatReturnBlockers(entwurf, { book: true, post: false }, elster);
    expect(ohneFestschreiben.review).toMatch(/Festschreiben/);
    expect(ohneFestschreiben.validate).toMatch(/Festschreiben/);
    expect(vatReturnBlockers(entwurf, { book: false, post: false }, elster).correction).toMatch(
      /Buchen/,
    );
  });

  it('sperrt bei laufendem Zeitraum, sperrender Abweichung, älterer und abgelöster Revision', () => {
    expect(vatReturnBlockers({ ...entwurf, periodEnded: false }, both, elster).review).toMatch(
      /noch nicht abgelaufen/,
    );
    expect(vatReturnBlockers({ ...snapshot, periodEnded: false }, both, elster).validate).toMatch(
      /noch nicht abgelaufen/,
    );
    expect(vatReturnBlockers({ ...snapshot, transmittable: false }, both, elster).validate).toMatch(
      /sperrende Abweichungen/,
    );
    const older = vatReturnBlockers({ ...entwurf, latestRevision: false }, both, elster);
    expect(older.review).toMatch(/jüngste Revision/);
    expect(older.correction).toMatch(/jüngsten Revision/);
    expect(vatReturnBlockers({ ...snapshot, status: 'SUPERSEDED' }, both, elster).validate).toMatch(
      /abgelöst/,
    );
  });

  it('FP-S1-N05: eine überholte Fassung heißt überholt, nicht „sperrende Abweichungen“', () => {
    // fibu meldet sie als nicht übermittelbar; helfen kann nur eine neue Revision.
    const ueberholt = { transmittable: false, outdated: true };
    const review = vatReturnBlockers({ ...entwurf, ...ueberholt }, both, elster);
    const validate = vatReturnBlockers({ ...snapshot, ...ueberholt }, both, elster);
    for (const grund of [review.review, validate.validate]) {
      expect(grund).toMatch(/überholt/);
      expect(grund).toMatch(/neue Revision/);
      expect(grund).not.toMatch(/Abweichung/);
    }
    // Der Ausweg bleibt offen.
    expect(review.correction).toBeNull();
    expect(validate.correction).toBeNull();
  });

  it('überholt ist auch eine Fassung, deren Gestattung der Ist-Versteuerung endete', () => {
    const fassung = { returnType: 'VAT_ADVANCE', entriesSinceCutoff: 0 };
    expect(istUeberholt(fassung)).toBe(false);
    expect(istUeberholt({ ...fassung, cashVatEndedSinceCutoff: true })).toBe(true);
    expect(istUeberholt({ ...fassung, entriesSinceCutoff: 1 })).toBe(true);
  });

  it('eine Sondervorauszahlung bleibt übermittelbar, wenn sich das Vorjahr ändert', () => {
    const fassung = { returnType: 'VAT_SPECIAL_PREPAYMENT', entriesSinceCutoff: 3 };
    expect(istUeberholt(fassung)).toBe(false);
    expect(vorjahrGeaendert(fassung)).toBe(3);
    expect(vorjahrGeaendert({ ...fassung, returnType: 'VAT_ADVANCE' })).toBe(0);
  });

  it('ohne Bridge oder ohne hinterlegten Hinweis keine lokale Prüfung', () => {
    expect(vatReturnBlockers(snapshot, both, { ...elster, configured: false }).validate).toMatch(
      /nicht konfiguriert/,
    );
    expect(
      vatReturnBlockers(snapshot, both, { ...elster, notice: null, problem: 'Hinweis fehlt.' })
        .validate,
    ).toBe('Hinweis fehlt.');
  });

  it('ohne eigene Kenntnisnahme bleibt der Knopf frei (der Dialog öffnet sich davor)', () => {
    expect(vatReturnBlockers(snapshot, both, { ...elster, acknowledgedAt: null }).validate).toBe(
      null,
    );
  });
});

describe('Rückmeldung der ELSTER-Aktion', () => {
  const basis = {
    mode: 'VALIDATE' as const,
    status: 'VALIDATED',
    returnCode: 0,
    rueckmeldung: 'ANGENOMMEN' as const,
    unternehmerAusgelassen: false,
  };

  it('lokale Prüfung: Status aus der Anzeige des Vertrags, nichts an das Finanzamt', () => {
    expect(elsterMeldung(basis)).toBe(
      'Lokale Prüfung abgeschlossen: Lokal geprüft, ohne Fehler (Rückgabecode 0). Nichts wurde an das Finanzamt übermittelt.',
    );
  });

  it('nennt offene oder abgelehnte Rückmeldung und ausgelassene Unternehmerangaben', () => {
    const text = elsterMeldung({
      ...basis,
      status: 'FAILED',
      returnCode: null,
      rueckmeldung: 'AUSSTEHEND',
      unternehmerAusgelassen: true,
    });
    expect(text).toContain('Fehlgeschlagen.');
    expect(text).not.toContain('Rückgabecode');
    expect(text).toContain('Unternehmerangaben ausgelassen');
    expect(text).toContain(RUECKMELDUNG_TEXT.AUSSTEHEND);
    expect(elsterMeldung({ ...basis, rueckmeldung: 'ABGELEHNT' })).toContain(
      RUECKMELDUNG_TEXT.ABGELEHNT,
    );
  });

  it('Testversand ist keine Abgabe', () => {
    expect(elsterMeldung({ ...basis, mode: 'TEST', status: 'TRANSMITTED' })).toBe(
      'Testversand abgeschlossen: Testversand angenommen (Rückgabecode 0). Testversand mit Testmerker; keine Abgabe an das Finanzamt.',
    );
  });
});
