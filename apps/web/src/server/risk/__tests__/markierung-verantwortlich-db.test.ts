// Fachkatalog: ACCESS-CLIENT-MODE-001, RISK-AI-SUGGESTION-001
//
// Bewertung einer Markierung gegen PostgreSQL mit der App-Rolle, deren
// verantwortliche Person inzwischen deaktiviert ist: Die Bewertung bleibt
// möglich, eine neue Zuweisung an sie nicht. Dazu zwei Personen an derselben
// Bewertung: keine überschreibt still die Eingaben der anderen.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { RiskDbFixture } from './risk-db-fixture';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));

import { updateMarking } from '../markings';
import { riskDbFixture } from './risk-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

describe.skipIf(!enabled)('Markierung mit deaktivierter verantwortlicher Person', () => {
  let f!: RiskDbFixture;
  let analysisId = '';
  beforeAll(async () => {
    f = await riskDbFixture();
    analysisId = (await f.analyse()).id;
  });
  afterAll(async () => f?.close());

  const aktiv = (active: boolean) =>
    f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active } });
  const stand = (id: string) =>
    f.owner.riskMarking.findUniqueOrThrow({
      where: { id },
      select: { notiz: true, verantwortlichId: true },
    });
  beforeEach(() => aktiv(true));

  it('lässt sich weiter bewerten; die Zuweisung bleibt sichtbar bestehen', async () => {
    const { id } = await f.markierung(analysisId, { verantwortlichId: f.kollegeId });
    await aktiv(false);
    await updateMarking(f.ctx, id, { notiz: 'Geprüft', verantwortlichId: f.kollegeId });
    expect(await stand(id)).toEqual({ notiz: 'Geprüft', verantwortlichId: f.kollegeId });
  });

  it('lässt sich auf eine aktive Person oder auf niemanden umstellen', async () => {
    const { id } = await f.markierung(analysisId, { verantwortlichId: f.kollegeId });
    await aktiv(false);
    await updateMarking(f.ctx, id, { verantwortlichId: f.staffId });
    expect(await stand(id)).toMatchObject({ verantwortlichId: f.staffId });
    await updateMarking(f.ctx, id, { verantwortlichId: null });
    expect(await stand(id)).toMatchObject({ verantwortlichId: null });
  });

  it('lässt sich einer deaktivierten Person nicht neu zuweisen', async () => {
    const { id } = await f.markierung(analysisId, { verantwortlichId: f.staffId });
    await aktiv(false);
    await anwendungAbgewiesen(
      updateMarking(f.ctx, id, { notiz: 'Neu', verantwortlichId: f.kollegeId }),
      /nicht gefunden oder inaktiv/,
    );
    expect(await stand(id)).toEqual({ notiz: null, verantwortlichId: f.staffId });
  });

  it('lässt sich keiner Person ohne Zugriff auf den Mandanten zuweisen', async () => {
    const { id } = await f.markierung(analysisId);
    await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: true } });
    try {
      await anwendungAbgewiesen(
        updateMarking(f.ctx, id, { verantwortlichId: f.kollegeId }),
        /keinen Zugriff auf diesen Mandanten/,
      );
      expect(await stand(id)).toMatchObject({ verantwortlichId: null });
    } finally {
      await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: false } });
    }
  });

  // Das Formular sendet immer alle Felder samt den Werten, aus denen sie stammen.
  describe('zwei Personen an derselben Bewertung', () => {
    const GELADEN = { notiz: 'Alt', kontrolle: null, status: 'OFFEN' as const };
    const bewertung = (id: string) =>
      f.owner.riskMarking.findUniqueOrThrow({
        where: { id },
        select: { notiz: true, kontrolle: true, status: true },
      });

    it('verschiedene Felder bleiben beide erhalten', async () => {
      const { id } = await f.markierung(analysisId, GELADEN);
      await updateMarking(f.ctx, id, { ...GELADEN, kontrolle: 'Vier-Augen-Prüfung' }, GELADEN);
      await updateMarking(f.kollegeCtx, id, { ...GELADEN, notiz: 'Neu' }, GELADEN);
      expect(await bewertung(id)).toEqual({
        ...GELADEN,
        kontrolle: 'Vier-Augen-Prüfung',
        notiz: 'Neu',
      });
    });

    it('dasselbe Feld: Die zweite Eingabe wird mit Feldname abgewiesen', async () => {
      const { id } = await f.markierung(analysisId, GELADEN);
      await updateMarking(f.ctx, id, { ...GELADEN, notiz: 'Erste Fassung' }, GELADEN);
      const zweite = { ...GELADEN, kontrolle: 'Vier-Augen-Prüfung', notiz: 'Zweite Fassung' };
      await anwendungAbgewiesen(
        updateMarking(f.kollegeCtx, id, zweite, GELADEN),
        /^Notiz: Der Wert wurde inzwischen geändert\. Bitte die Seite neu laden/,
      );
      expect(await bewertung(id)).toEqual({ ...GELADEN, notiz: 'Erste Fassung' });

      await updateMarking(f.kollegeCtx, id, zweite, { ...GELADEN, notiz: 'Erste Fassung' });
      expect(await bewertung(id)).toEqual(zweite);
    });

    it('dieselbe Eingabe beider Personen ist kein Konflikt', async () => {
      const { id } = await f.markierung(analysisId, GELADEN);
      const gleich = { ...GELADEN, notiz: 'Gemeinsam' };
      await updateMarking(f.ctx, id, gleich, GELADEN);
      await updateMarking(f.kollegeCtx, id, gleich, GELADEN);
      expect(await bewertung(id)).toEqual(gleich);
    });
  });
});
