// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-RISK-REVIEW-001,
// GWG-IDENTIFICATION-EVIDENCE-001, GWG-REPRESENTATIVE-AUTHORITY-001
//
// Schlussprüfung 2026-12-22: Der offene Rollenbereich einer Person behielt Angaben und
// Revision vom ersten Öffnen. Nach einer eigenen Änderung der allgemeinen Angaben
// wurden „Rollendaten speichern“ und das Entfernen abgewiesen. Echte Seite und Actions
// gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung, next/cache, Router und
// Bestätigungsdialog.
import { randomUUID } from 'node:crypto';
import { startTransition, use, useLayoutEffect, useState, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  // Wie in Next bleibt der Router über alle Render dasselbe Objekt.
  return { session: null as unknown, router: { refresh: vi.fn(), push: vi.fn() } };
});
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => h.session,
}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => h.router,
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: async () => true,
}));
// Eigener Datenlader der Beteiligungsstruktur; hier ohne Bedeutung.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { DEFAULT_FACTORS } from '@/server/gwg/risk-score';
import GwgPage from '../page';

dbSuite('GwG-Rollenbereich nach neuem Stand (PostgreSQL)', () => {
  let f: InboxDbFixture;
  let clientId: string;
  let ownerId: string;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  beforeEach(async () => {
    h.router.refresh.mockClear();
    const check = await owner.gwgCheck.create({
      data: {
        tenant: { connect: { id: f.tenantId } },
        client: {
          create: { tenantId: f.tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
        },
        status: 'DRAFT',
        beneficialOwners: {
          create: {
            fullName: 'Anna Muster',
            birthDate: new Date('1980-01-01T00:00:00.000Z'),
            birthPlace: 'Berlin',
            nationality: 'DE',
            residence: 'Marktplatz 1, 10115 Berlin',
            ownershipPct: '50',
          },
        },
      },
      select: { clientId: true, beneficialOwners: { select: { id: true } } },
    });
    clientId = check.clientId;
    ownerId = check.beneficialOwners[0]!.id;
  });
  afterEach(cleanup);
  afterAll(async () => {
    if (f) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([f.tenantId]);
    }
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  });

  const seite = () =>
    GwgPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({}) });
  const stand = async () => {
    const row = await owner.gwgBeneficialOwner.findUnique({ where: { id: ownerId } });
    return row && { nationality: row.nationality, pct: row.ownershipPct?.toString() ?? null };
  };
  const bereich = (titel: string) =>
    within(screen.getByText(titel, { selector: 'summary span' }).closest<HTMLElement>('details')!);
  const knopf = (titel: string, name: string | RegExp) =>
    bereich(titel).getByRole('button', { name, hidden: true });
  /** Bedienen lässt sich nur, was aufgeklappt ist; jsdom prüft das nicht. */
  const aufklappen = (element: HTMLElement) => {
    for (let box = element.closest('details'); box; box = box.parentElement!.closest('details'))
      box.open = true;
  };
  /** Wartet auch auf Zustände, die React nach dem Klick erst im nächsten Takt zeigt. */
  const klicken = async (button: HTMLElement) => {
    aufklappen(button);
    await act(async () => void fireEvent.click(button));
  };
  const absenden = async (button: HTMLElement) => {
    const form = button.closest('form')!;
    await klicken(button);
    // Nicht vi.waitFor: Dessen 1 s reicht unter Last nicht für eine Action gegen PostgreSQL.
    // Die Frist aus dom-setup.ts begrenzt nur den Fehlerfall.
    await waitFor(() =>
      expect(form.isConnected && form.getAttribute('aria-busy') === 'true').toBe(false),
    );
    // Schließt sich das Formular schon in der Action, steht ihr Ergebnis noch aus; der
    // Testmodus von React verwirft sonst den nächsten Klick.
    await act(async () => {});
  };
  const anteil = () => bereich('Rolle(n)').getByLabelText<HTMLInputElement>('Anteil (%)');
  /** Eigene Eingaben, die laut Hinweis ein fremder Stand ersetzt hat. */
  const ersetzteEingaben = () =>
    screen
      .queryAllByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen', hidden: true })
      .flatMap((button) => [...button.parentElement!.querySelectorAll('dl > div')])
      .map((eintrag) => eintrag.textContent);

  /** Rollenbereich öffnen; danach die Staatsangehörigkeit in den allgemeinen Angaben ändern. */
  async function offenUndGeaendert(vorher?: () => void) {
    const { rerender } = render(await seite());
    await klicken(knopf('Rolle(n)', 'Bearbeiten'));
    vorher?.();
    await klicken(knopf('Allgemeine Angaben', 'Bearbeiten'));
    fireEvent.change(bereich('Allgemeine Angaben').getByLabelText('Staatsangehörigkeit'), {
      target: { value: 'AT' },
    });
    await absenden(knopf('Allgemeine Angaben', /speichern$/i));
    expect((await stand())?.nationality).toBe('AT');
    rerender(await seite());
    return rerender;
  }

  it('speichert den Anteil nach einer Änderung der allgemeinen Angaben', async () => {
    // Der Anteil war beim Speichern der allgemeinen Angaben schon eingegeben.
    const rerender = await offenUndGeaendert(() =>
      fireEvent.change(anteil(), { target: { value: '40' } }),
    );
    expect(anteil().value).toBe('40');
    await absenden(knopf('Rolle(n)', 'Rollendaten speichern'));
    expect(await stand()).toEqual({ nationality: 'AT', pct: '40' });
    rerender(await seite());
    expect(bereich('Rolle(n)').getByText(/^Anteil: 40/)).toBeTruthy();
    expect(bereich('Rolle(n)').getByText('Gespeichert.')).toBeTruthy();
    // Neben einem neu eingegebenen Anteil steht sie nicht: Der ist es noch nicht.
    fireEvent.change(anteil(), { target: { value: '60' } });
    expect(bereich('Rolle(n)').queryByText('Gespeichert.')).toBeNull();
  });

  it('vereinheitlicht einen kopierten Namen und speichert danach ohne neuen Stand weiter', async () => {
    render(await seite());
    const name = async () =>
      (await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } })).fullName;
    for (const [eingabe, gespeichert] of [
      ['Erika\u00a0 Beispiel ', 'Erika Beispiel'],
      ['Erika  Muster', 'Erika Muster'],
    ]) {
      await klicken(knopf('Allgemeine Angaben', 'Bearbeiten'));
      fireEvent.change(bereich('Allgemeine Angaben').getByLabelText(/^Name/), {
        target: { value: eingabe },
      });
      await absenden(knopf('Allgemeine Angaben', /speichern$/i));
      expect(await name()).toBe(gespeichert);
    }
  });

  it('entfernt die Person nach einer Änderung der allgemeinen Angaben', async () => {
    await offenUndGeaendert();
    await absenden(knopf('Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
    expect(await stand()).toBeNull();
  });

  it('überschreibt einen anderswo geänderten Anteil nicht mit der offenen Eingabe', async () => {
    const { rerender } = render(await seite());
    await klicken(knopf('Rolle(n)', 'Bearbeiten'));
    fireEvent.change(anteil(), { target: { value: '40' } });
    await owner.gwgBeneficialOwner.update({
      where: { id: ownerId },
      data: { ownershipPct: '75' },
    });
    rerender(await seite());
    expect(anteil().value).toBe('40');
    await absenden(knopf('Rolle(n)', 'Rollendaten speichern'));
    expect(bereich('Rolle(n)').getByText(/zwischenzeitlich geändert/)).toBeTruthy();
    expect((await stand())?.pct).toBe('75');
    expect(bereich('Rolle(n)').getByText(/^Anteil: 75/)).toBeTruthy();
    expect(h.router.refresh).toHaveBeenCalled();

    // Nach der Abweisung und mit dem fremden Anteil vor Augen gilt die Eingabe.
    rerender(await seite());
    expect(anteil().value).toBe('40');
    await absenden(knopf('Rolle(n)', 'Rollendaten speichern'));
    expect((await stand())?.pct).toBe('40');
    expect(bereich('Rolle(n)').getByText('Gespeichert.')).toBeTruthy();

    // Ein fremder Anteil steht nicht neben der eigenen Erfolgsmeldung.
    await owner.gwgBeneficialOwner.update({
      where: { id: ownerId },
      data: { ownershipPct: '75' },
    });
    rerender(await seite());
    expect(anteil().value).toBe('75');
    expect(bereich('Rolle(n)').queryByText('Gespeichert.')).toBeNull();
  });

  // Die Namen aller Vertretungen gehören zur Revision des Rechtsträgers. Sie stand im
  // Schlüssel des Rollenbereichs: Jede Namensänderung verwarf dessen offene Eingaben.
  describe('Name einer Vertretung geändert, während ein Rollenbereich offen ist', () => {
    let checkId: string;
    let doppelId: string;
    let repId: string;

    beforeEach(async () => {
      const person = await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } });
      checkId = person.gwgCheckId;
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { fullName: 'Max Mustermann' },
      });
      // Pflichtangaben, ohne die sich keine Rolle speichern lässt.
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          legalForm: 'GmbH',
          registerNumber: 'HRB 1',
          registerAuthority: 'AG Berlin',
          ownershipStructureNotes: 'Zwei Gesellschafter',
          representativeNames: ['Anna Muster'],
        },
      });
      const angaben = {
        gwgCheckId: checkId,
        fullName: 'Anna Muster',
        birthDate: person.birthDate,
        birthPlace: person.birthPlace,
        nationality: person.nationality,
        residence: person.residence,
      };
      const doppel = { ...angaben, ownershipPct: '50' };
      ({ id: doppelId } = await owner.gwgBeneficialOwner.create({ data: doppel }));
      ({ id: repId } = await owner.gwgRepresentative.create({
        data: { ...angaben, position: 0, linkedBeneficialOwnerId: doppelId },
      }));
    });

    const karte = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('details.details-box')].find(
        (box) => box.querySelector(':scope > summary > span')?.textContent === name,
      )!;
    const teil = (name: string, titel: string) =>
      within(
        within(karte(name))
          .getByText(titel, { selector: 'summary span' })
          .closest<HTMLElement>('details')!,
      );
    const taste = (name: string, titel: string, text: string | RegExp) =>
      teil(name, titel).getByRole('button', { name: text, hidden: true });
    const anteilVon = (name: string) =>
      teil(name, 'Rolle(n)').queryByLabelText<HTMLInputElement>('Anteil (%)');
    const anteilIn = async (id: string) =>
      (
        await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id } })
      ).ownershipPct?.toString();

    async function umbenennen(): Promise<void> {
      await klicken(taste('Anna Muster', 'Allgemeine Angaben', 'Bearbeiten'));
      fireEvent.change(teil('Anna Muster', 'Allgemeine Angaben').getByLabelText(/^Name/), {
        target: { value: 'Anna Beispiel' },
      });
      await absenden(taste('Anna Muster', 'Allgemeine Angaben', /speichern$/i));
      const vertretung = await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: repId } });
      expect(vertretung.fullName).toBe('Anna Beispiel');
    }

    it.each([
      ['derselben Person', 'Anna Muster', 'Anna Beispiel', () => doppelId],
      ['einer anderen Person', 'Max Mustermann', 'Max Mustermann', () => ownerId],
    ])('behält und speichert den offenen Anteil %s', async (_fall, vorher, nachher, id) => {
      const { rerender } = render(await seite());
      await klicken(taste(vorher, 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon(vorher)!, { target: { value: '40' } });
      await umbenennen();
      rerender(await seite());
      expect(anteilVon(nachher)?.value).toBe('40');
      await absenden(taste(nachher, 'Rolle(n)', 'Rollendaten speichern'));
      expect(await anteilIn(id())).toBe('40');
    });

    it('zeigt nach einem Erfolg im selben Bereich keinen Grund einer früheren Abweisung mehr', async () => {
      const abgewiesen = () =>
        teil('Max Mustermann', 'Rolle(n)').queryAllByText(/zwischenzeitlich geändert/);
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { ownershipPct: '75' },
      });
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
      expect(abgewiesen()).toHaveLength(1);
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      expect(abgewiesen()).toHaveLength(1);
      rerender(await seite());
      expect(abgewiesen()).toHaveLength(1);
      // Der offene Anteil hält den Bereich offen, während die Rollen gespeichert werden.
      fireEvent.click(teil('Max Mustermann', 'Rolle(n)').getByLabelText('Gesetzliche Vertretung'));
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
      expect(anteilVon('Max Mustermann')?.value).toBe('40');
      expect(abgewiesen()).toEqual([]);
    }, 30_000);

    it('behält und speichert offene Rechtsträger-Angaben', async () => {
      const nummer = () => screen.getByLabelText<HTMLInputElement>('Registernummer');
      const speichern = () =>
        screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true });
      const { rerender } = render(await seite());
      fireEvent.change(nummer(), { target: { value: 'HRB 7' } });
      await umbenennen();
      rerender(await seite());
      expect(nummer().value).toBe('HRB 7');
      h.router.refresh.mockClear();
      await absenden(speichern());
      const pruefung = () => owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
      expect(await pruefung()).toMatchObject({
        registerNumber: 'HRB 7',
        representativeNames: ['Anna Beispiel'],
      });
      // Ohne neuen Stand wiesen die Rollenbereiche danach jedes Speichern ab.
      expect(h.router.refresh).toHaveBeenCalledTimes(1);

      // Weitergeschrieben, bevor der gespeicherte Stand auf der Seite ankommt.
      const struktur = () => screen.getByLabelText<HTMLTextAreaElement>(/^Eigentums- und Kontroll/);
      fireEvent.change(struktur(), { target: { value: 'Drei Gesellschafter' } });
      rerender(await seite());
      expect([nummer().value, struktur().value]).toEqual(['HRB 7', 'Drei Gesellschafter']);

      // Anderswo geänderte Rechtsträger-Angaben überschreibt eine offene Eingabe nicht.
      fireEvent.change(nummer(), { target: { value: 'HRB 8' } });
      await owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 9' } });
      await absenden(speichern());
      expect((await pruefung()).registerNumber).toBe('HRB 9');
      expect(h.router.refresh).toHaveBeenCalledTimes(2);
      rerender(await seite());
      expect(nummer().value).toBe('HRB 9');
      // Die Abweisung bleibt sichtbar: Gespeichert ist die eigene Eingabe nicht.
      expect(screen.getByText(/zwischenzeitlich geändert.*nichts gespeichert/)).toBeTruthy();
      expect(ersetzteEingaben()).toEqual([
        'Registernummer: „HRB 8“',
        'Eigentums- und Kontrollstruktur: „Drei Gesellschafter“',
      ]);
    });

    // Gegenprüfung 13, Fund 0.2: Nach jedem Nachladen, auch dem einer abgewiesenen Einreichung,
    // ersetzte ein fremder Stand offene Eingaben, ohne sie zu nennen.
    it('nennt offene Rechtsträger-Angaben, die ein fremder Stand ersetzt', async () => {
      const feld = (name: string | RegExp) =>
        screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(name);
      const eingeben = (name: string | RegExp, value: string) =>
        fireEvent.change(feld(name), { target: { value } });
      const fremd = (data: { registerAuthority: string }) =>
        owner.gwgCheck.update({ where: { id: checkId }, data });
      const { rerender } = render(await seite());
      const bereich = feld('Registernummer').closest('details')!;
      eingeben('Registernummer', 'HRB 7');
      eingeben(/^Eigentums- und Kontroll/, 'Drei Gesellschafter');
      expect(bereich.open).toBe(false);

      await fremd({ registerAuthority: 'AG Hamburg' });
      rerender(await seite());
      expect(feld('Registernummer').value).toBe('HRB 1');
      expect(feld('Register / Registergericht').value).toBe('AG Hamburg');
      const alle = [
        'Registernummer: „HRB 7“',
        'Eigentums- und Kontrollstruktur: „Drei Gesellschafter“',
      ];
      expect(ersetzteEingaben()).toEqual(alle);
      expect(bereich.open).toBe(true);

      // Ein weiterer fremder Stand nimmt den Hinweis nicht weg.
      await fremd({ registerAuthority: 'AG Köln' });
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual(alle);
      // Was wieder so dasteht, braucht keinen Hinweis; das Speichern erledigt ihn ganz.
      eingeben('Registernummer', 'HRB 7');
      expect(ersetzteEingaben()).toEqual(alle.slice(1));
      await absenden(screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern' }));
      expect(ersetzteEingaben()).toEqual([]);
      expect(await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({
        registerNumber: 'HRB 7',
        registerAuthority: 'AG Köln',
      });
    }, 30_000);

    it('nennt den Anteil einer Doppelrolle, die jemand anderes mit einem anderen ergänzt hat', async () => {
      const { id: neueId } = await owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', position: 7 },
      });
      const { rerender } = render(await seite());
      await klicken(taste('Erika Beispiel', 'Rolle(n)', 'Bearbeiten'));
      const rollen = () => teil('Erika Beispiel', 'Rolle(n)');
      fireEvent.click(rollen().getByLabelText('Wirtschaftlich berechtigt'));
      fireEvent.change(rollen().getByLabelText('Anteil (%)'), { target: { value: '25' } });
      const { id: neueRolle } = await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', ownershipPct: '30' },
      });
      await owner.gwgRepresentative.update({
        where: { id: neueId },
        data: { linkedBeneficialOwnerId: neueRolle },
      });
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual(['Anteil (%): „25“']);
      await klicken(
        screen.getByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen' }),
      );
      expect(ersetzteEingaben()).toEqual([]);
    }, 30_000);

    // GWG-BENEFICIAL-OWNERS-001: Abgewiesen sein muss der Anteil selbst, nicht die Rollenwahl.
    it('überschreibt einen fremden Anteil auch nach abgewiesener Rollenwahl nicht', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Anna Muster')!, { target: { value: '40' } });
      await owner.gwgBeneficialOwner.update({
        where: { id: doppelId },
        data: { ownershipPct: '75' },
      });
      await owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 7' } });
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Rollen speichern'));
      expect(teil('Anna Muster', 'Rolle(n)').getByText(/zwischenzeitlich geändert/)).toBeTruthy();

      rerender(await seite());
      expect(anteilVon('Anna Muster')!.value).toBe('40');
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Rollendaten speichern'));
      expect(await anteilIn(doppelId)).toBe('75');

      rerender(await seite());
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Rollendaten speichern'));
      expect(await anteilIn(doppelId)).toBe('40');
    });

    it('nennt einen ersetzten Anteil, bis der Hinweis geschlossen ist', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Anna Muster')!, { target: { value: '40' } });
      await owner.gwgBeneficialOwner.delete({ where: { id: doppelId } });
      // Jedes weitere Speichern auf der Seite lädt sie neu.
      for (let geladen = 0; geladen < 2; geladen++) {
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual(['Anteil (%): „40“']);
      }
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Rollenbearbeitung schließen'));
      expect(ersetzteEingaben()).toEqual(['Anteil (%): „40“']);
      await klicken(
        screen.getByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen' }),
      );
      expect(ersetzteEingaben()).toEqual([]);
    });

    it('nennt den offenen Anteil, wenn jemand die wirtschaftliche Berechtigung entfernt', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      const rollen = () => teil('Anna Muster', 'Rolle(n)');
      fireEvent.change(rollen().getByLabelText('Anteil (%)'), { target: { value: '40' } });
      await owner.gwgBeneficialOwner.delete({ where: { id: doppelId } });
      rerender(await seite());
      expect(rollen().queryByLabelText('Anteil (%)')).toBeNull();
      expect(ersetzteEingaben()).toEqual(['Anteil (%): „40“']);
      await klicken(
        screen.getByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen' }),
      );
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual([]);
    });

    it('nennt den offenen Anteil nicht nach eigenem Entfernen der Berechtigung', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(teil('Anna Muster', 'Rolle(n)').getByLabelText('Anteil (%)'), {
        target: { value: '40' },
      });
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
      expect(await owner.gwgBeneficialOwner.count({ where: { id: doppelId } })).toBe(0);
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual([]);
    });

    it.each([
      ['mit geänderter Vertretung', true],
      ['ohne weitere Änderung', false],
    ])('zeigt den vor dem Neuladen zurückgesetzten Stand (%s)', async (_fall, mitVertretung) => {
      const nummer = () => screen.getByLabelText<HTMLInputElement>('Registernummer');
      const gespeichert = () => screen.queryByText('Rechtsträger-Angaben gespeichert.');
      const { rerender } = render(await seite());
      fireEvent.change(nummer(), { target: { value: 'HRB 7' } });
      await absenden(
        screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true }),
      );
      expect(gespeichert()).toBeTruthy();
      await owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 1' } });
      if (mitVertretung) await umbenennen();
      rerender(await seite());
      expect(nummer().value).toBe('HRB 1');
      expect(gespeichert()).toBeNull();
    });

    it('löst mit unverändertem Speichern nichts aus, auch bei älterem Text mit CRLF', async () => {
      const antworten = Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0]));
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          status: 'IN_REVIEW',
          reviewSubmittedAt: new Date(),
          reviewSubmittedBy: f.adminId,
          riskAnswers: antworten,
          riskScore: 0,
          riskLevel: 'LOW',
          ownershipStructureNotes: 'Zeile 1\r\nZeile 2',
        },
      });
      const pruefung = () =>
        owner.gwgCheck.findUniqueOrThrow({
          where: { id: checkId },
          select: { status: true, riskLevel: true, registerNumber: true },
        });
      const { rerender } = render(await seite());
      const nummer = () => screen.getByLabelText<HTMLInputElement>('Registernummer');
      const speichern = () =>
        screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true });
      const zurueckgesetzt = () => screen.queryByText(/Risikobewertung zurückgesetzt/);
      const unveraendert = { status: 'IN_REVIEW', riskLevel: 'LOW', registerNumber: 'HRB 1' };

      await absenden(speichern());
      expect(await pruefung()).toEqual(unveraendert);
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      await klicken(taste('Max Mustermann', 'Allgemeine Angaben', 'Bearbeiten'));
      await absenden(taste('Max Mustermann', 'Allgemeine Angaben', /speichern$/i));
      expect(await pruefung()).toEqual(unveraendert);
      expect(zurueckgesetzt()).toBeNull();

      // Eine eigene Rollenänderung verwirft offene Rechtsträger-Angaben nicht.
      fireEvent.change(nummer(), { target: { value: 'HRB 7' } });
      fireEvent.click(
        teil('Max Mustermann', 'Rolle(n)').getByLabelText<HTMLInputElement>(
          'Gesetzliche Vertretung',
        ),
      );
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
      expect(await pruefung()).toMatchObject({ status: 'DRAFT', riskLevel: null });
      expect(zurueckgesetzt()).toBeTruthy();
      rerender(await seite());
      expect(nummer().value).toBe('HRB 7');
      await absenden(speichern());
      expect((await pruefung()).registerNumber).toBe('HRB 7');
    }, 30_000);

    it('behält beim Rollenwechsel offene Angaben und den Anteil derselben Person', async () => {
      const geburtsort = () =>
        teil('Max Mustermann', 'Allgemeine Angaben').queryByLabelText<HTMLInputElement>(
          'Geburtsort',
        );
      const vertretung = () =>
        teil('Max Mustermann', 'Rolle(n)').getByLabelText<HTMLInputElement>(
          'Gesetzliche Vertretung',
        );
      const hinweis = () =>
        teil('Max Mustermann', 'Rolle(n)').queryByText(/Anteil ist noch nicht gespeichert/);
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Allgemeine Angaben', 'Bearbeiten'));
      fireEvent.change(geburtsort()!, { target: { value: 'Hamburg' } });
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      for (const angehakt of [true, false]) {
        fireEvent.click(vertretung());
        await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
        rerender(await seite());
        expect(vertretung().checked).toBe(angehakt);
        expect(anteilVon('Max Mustermann')?.value).toBe('40');
        expect(geburtsort()?.value).toBe('Hamburg');
        expect(hinweis()).toBeTruthy();
      }
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      expect(hinweis()).toBeNull();
      rerender(await seite());
      await absenden(taste('Max Mustermann', 'Allgemeine Angaben', /speichern$/i));
      const person = await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } });
      expect([person.birthPlace, person.ownershipPct?.toString()]).toEqual(['Hamburg', '40']);

      // Ohne offenen Anteil schließt sich der Bereich nach dem Speichern wie bisher.
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
      expect(anteilVon('Max Mustermann')).toBeNull();
    }, 30_000);

    it.each([
      ['Rolle(n)', 'Rollen speichern'],
      ['Rolle(n)', 'Rollendaten speichern'],
      ['Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'],
      ['Allgemeine Angaben', /speichern$/i],
    ])(
      'nennt den Grund, wenn die Person inzwischen anderswo entfernt wurde (%s, %s)',
      async (titel, name) => {
        const { rerender } = render(await seite());
        await klicken(taste('Max Mustermann', titel, 'Bearbeiten'));
        if (name === 'Rollen speichern')
          fireEvent.click(teil('Max Mustermann', titel).getByLabelText('Gesetzliche Vertretung'));
        await owner.gwgBeneficialOwner.delete({ where: { id: ownerId } });
        await absenden(taste('Max Mustermann', titel, name));
        expect(h.router.refresh).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('button', { name: 'Meldung schließen' })).toBeNull();
        // Mit dem neuen Stand verschwindet die Karte samt Formular und dessen Meldung.
        rerender(await seite());
        expect(karte('Max Mustermann')).toBeUndefined();
        expect(screen.getByRole('alert').textContent).toMatch(
          /^Max Mustermann: Die Person oder ihre Rollen wurden zwischenzeitlich geändert\. Es wurde nichts gespeichert/,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
        expect(screen.queryByRole('alert')).toBeNull();
      },
    );

    it('speichert allgemeine Angaben erst, wenn die Seite die geltenden Rollen zeigt', async () => {
      const ort = () =>
        teil('Anna Muster', 'Allgemeine Angaben').getByLabelText<HTMLInputElement>('Geburtsort');
      const speichern = () => absenden(taste('Anna Muster', 'Allgemeine Angaben', /speichern$/i));
      const geburtsort = async () =>
        (await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: doppelId } })).birthPlace;
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Allgemeine Angaben', 'Bearbeiten'));
      fireEvent.change(ort(), { target: { value: 'Hamburg' } });
      // Nur die Vertretung endete anderswo; die Person bleibt wirtschaftlich berechtigt.
      await owner.gwgRepresentative.delete({ where: { id: repId } });
      await speichern();
      expect(await geburtsort()).toBe('Berlin');
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      rerender(await seite());
      expect(screen.getByText(/Rollen wurden zwischenzeitlich geändert/)).toBeTruthy();
      expect(ort().value).toBe('Hamburg');
      await speichern();
      expect(await geburtsort()).toBe('Hamburg');
      expect(screen.queryByText(/zwischenzeitlich geändert/)).toBeNull();
    }, 30_000);

    it('legt eine anderswo schon ergänzte Doppelrolle nicht noch einmal an', async () => {
      const berechtigte = () => owner.gwgBeneficialOwner.count({ where: { gwgCheckId: checkId } });
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: null, isPep: false },
      });
      const { rerender } = render(await seite());
      const rolleVon = () =>
        [...document.querySelectorAll<HTMLElement>('details.details-box')].filter(
          (box) => box.querySelector(':scope > summary > span')?.textContent === 'Anna Muster',
        );
      // Bis dahin sind es zwei Personen gleichen Namens; die zweite ist nur Vertretung.
      expect(rolleVon()).toHaveLength(2);
      const rollen = within(
        rolleVon()
          .map((box) =>
            within(box)
              .getByText('Rolle(n)', { selector: 'summary span' })
              .closest<HTMLElement>('details')!,
          )
          .find((box) => !/wirtschaftlich/i.test(box.querySelector('summary')!.textContent!))!,
      );
      await klicken(rollen.getByRole('button', { name: 'Bearbeiten', hidden: true }));
      fireEvent.click(rollen.getByLabelText('Wirtschaftlich berechtigt'));
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: doppelId },
      });
      await absenden(rollen.getByRole('button', { name: 'Doppelrolle speichern', hidden: true }));
      expect(await berechtigte()).toBe(2);
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      rerender(await seite());
      expect(rolleVon()).toHaveLength(1);
      expect(screen.getAllByText(/bereits als wirtschaftlich berechtigt erfasst/)).toHaveLength(1);
    }, 30_000);

    it('zeigt eine mit der Rollenbearbeitung geschlossene Abweisung nicht noch einmal', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { ownershipPct: '30' },
      });
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      expect(screen.getByText(/zwischenzeitlich geändert/)).toBeTruthy();
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Rollenbearbeitung schließen'));
      expect(screen.queryByText(/zwischenzeitlich geändert/)).toBeNull();
      await owner.gwgBeneficialOwner.delete({ where: { id: ownerId } });
      rerender(await seite());
      expect(karte('Max Mustermann')).toBeUndefined();
      expect(screen.queryByText(/zwischenzeitlich geändert/)).toBeNull();
    }, 30_000);

    it('fordert nach einer Abweisung und dem Abschluss der Prüfung nicht zum Speichern auf', async () => {
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { ownershipPct: '30' },
      });
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      const nummer = screen.getByLabelText<HTMLInputElement>('Registernummer');
      fireEvent.change(nummer, { target: { value: 'HRB 7' } });
      await owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 9' } });
      await absenden(
        screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true }),
      );
      expect(screen.getAllByText(/zwischenzeitlich geändert/)).toHaveLength(2);

      await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'REJECTED' } });
      rerender(await seite());
      // Übrig sind nur die Hinweise über der Seite, dass nichts gespeichert wurde.
      expect(screen.getAllByRole('alert').map((entry) => entry.textContent)).toEqual([
        expect.stringMatching(/^Die Rechtsträger-Angaben wurden zwischenzeitlich geändert/),
        expect.stringMatching(
          /^Max Mustermann: Die Personendaten wurden zwischenzeitlich geändert/,
        ),
      ]);
      expect(screen.getAllByText(/zwischenzeitlich geändert/)).toHaveLength(2);
      expect(screen.queryByText(/erneut speichern/)).toBeNull();
      expect(screen.queryByText(/gespeichert\.$/)).toBeNull();
    }, 30_000);

    it('zeigt nach dem Abschluss der Prüfung nur Gespeichertes', async () => {
      const nummer = () => screen.getByLabelText<HTMLInputElement>('Registernummer');
      const { rerender } = render(await seite());
      fireEvent.change(nummer(), { target: { value: 'HRB 7' } });
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      await klicken(taste('Max Mustermann', 'Allgemeine Angaben', 'Bearbeiten'));
      await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'REJECTED' } });
      rerender(await seite());
      expect([nummer().value, nummer().disabled]).toEqual(['HRB 1', true]);
      for (const titel of ['Rolle(n)', 'Allgemeine Angaben']) {
        expect(
          teil('Max Mustermann', titel).queryAllByRole('button', {
            name: /speichern|Bearbeiten/,
            hidden: true,
          }),
        ).toEqual([]);
      }
    });

    it('zeigt nach dem Entfernen der wirtschaftlichen Berechtigung die geltenden Rollen', async () => {
      const wahl = (name: string) =>
        teil('Anna Muster', 'Rolle(n)').getByLabelText<HTMLInputElement>(name);
      const rollen = () => ({
        berechtigt: wahl('Wirtschaftlich berechtigt').checked,
        vertretung: wahl('Gesetzliche Vertretung').checked,
        zusatz: Boolean(
          teil('Anna Muster', 'Rolle(n)').queryByRole('button', {
            name: 'Doppelrolle speichern',
            hidden: true,
          }),
        ),
      });
      const bearbeiten = () => klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      const entfernen = async () => {
        await absenden(taste('Anna Muster', 'Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
        rerender(await seite());
        await bearbeiten();
      };
      const nurVertretung = { berechtigt: false, vertretung: true, zusatz: false };
      const { rerender } = render(await seite());
      await bearbeiten();
      // Abgewählt, aber nicht gespeichert.
      fireEvent.click(wahl('Gesetzliche Vertretung'));
      await entfernen();
      expect(rollen()).toEqual(nurVertretung);

      fireEvent.click(wahl('Wirtschaftlich berechtigt'));
      expect(rollen().zusatz).toBe(true);
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Doppelrolle speichern'));
      rerender(await seite());
      await bearbeiten();
      expect(rollen()).toEqual({ berechtigt: true, vertretung: true, zusatz: false });
      await entfernen();
      expect(rollen()).toEqual(nurVertretung);
      expect(await owner.gwgRepresentative.count({ where: { gwgCheckId: checkId } })).toBe(1);
    }, 30_000);

    const rolle = (name: string, titel = 'Gesetzliche Vertretung') =>
      teil(name, 'Rolle(n)').getByLabelText<HTMLInputElement>(titel);
    const rollenSpeichern = (name: string) => absenden(taste(name, 'Rolle(n)', 'Rollen speichern'));
    const vertretungsnamen = async () =>
      (
        await owner.gwgRepresentative.findMany({
          where: { gwgCheckId: checkId },
          orderBy: { position: 'asc' },
          select: { fullName: true },
        })
      ).map((entry) => entry.fullName);

    it('speichert die Rolle ein zweites Mal, bevor der neue Stand der Seite ankommt', async () => {
      const { rerender } = render(await seite());
      for (const namen of [['Anna Muster', 'Max Mustermann'], ['Anna Muster']]) {
        // Zweimal ohne neuen Stand: vergeben, entfernen, erneut vergeben und entfernen.
        await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
        fireEvent.click(rolle('Max Mustermann'));
        await rollenSpeichern('Max Mustermann');
        expect(teil('Max Mustermann', 'Rolle(n)').queryByText(/geändert|vorhanden/)).toBeNull();
        expect(await vertretungsnamen()).toEqual(namen);
      }
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      expect(rolle('Max Mustermann').checked).toBe(false);
      fireEvent.click(rolle('Max Mustermann'));
      // Auch ein zweiter Klick ohne weitere Änderung legt die Person nicht erneut an.
      for (const klick of ['erster', 'zweiter']) {
        if (klick === 'zweiter') await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
        await rollenSpeichern('Max Mustermann');
        expect(
          teil('Max Mustermann', 'Rolle(n)').queryByText(/geändert|vorhanden/),
          `${klick} Klick`,
        ).toBeNull();
        expect(await vertretungsnamen()).toEqual(['Anna Muster', 'Max Mustermann']);
      }
      rerender(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      expect(rolle('Max Mustermann').checked).toBe(true);
    }, 30_000);

    // Eine vor dem Speichern geladene Seite nahm Eingaben zurück, die danach entstanden.
    it('behält Eingaben nach dem Speichern, wenn eine ältere Seite eintrifft', async () => {
      const { rerender } = render(await seite());
      const nummer = () => screen.getByLabelText<HTMLInputElement>('Registernummer');
      const angabenSpeichern = () =>
        absenden(
          screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true }),
        );
      let ueberholt = await seite();
      fireEvent.change(nummer(), { target: { value: 'HRB 7' } });
      await angabenSpeichern();
      fireEvent.change(nummer(), { target: { value: 'HRB 8' } });
      rerender(ueberholt);
      expect(nummer().value).toBe('HRB 8');
      await angabenSpeichern();
      expect(
        (await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).registerNumber,
      ).toBe('HRB 8');
      rerender(await seite());

      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      ueberholt = await seite();
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      rerender(ueberholt);
      expect(teil('Max Mustermann', 'Rolle(n)').getByText(/^Anteil: 40/)).toBeTruthy();
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '45' } });
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern'));
      expect(await anteilIn(ownerId)).toBe('45');
      rerender(await seite());

      ueberholt = await seite();
      fireEvent.click(rolle('Max Mustermann'));
      await rollenSpeichern('Max Mustermann');
      expect(await vertretungsnamen()).toEqual(['Anna Muster', 'Max Mustermann']);
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.click(rolle('Max Mustermann'));
      rerender(ueberholt);
      expect(rolle('Max Mustermann').checked).toBe(false);
      await rollenSpeichern('Max Mustermann');
      expect(await vertretungsnamen()).toEqual(['Anna Muster']);
    }, 30_000);

    it('behält eine nach dem Speichern getroffene Wahl, wenn der gespeicherte Stand ankommt', async () => {
      const hinweis = () =>
        teil('Max Mustermann', 'Rolle(n)').queryByText(/Anteil ist noch nicht gespeichert/);
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.change(anteilVon('Max Mustermann')!, { target: { value: '40' } });
      fireEvent.click(rolle('Max Mustermann'));
      await rollenSpeichern('Max Mustermann');
      expect(hinweis()).toBeTruthy();
      fireEvent.click(rolle('Max Mustermann'));
      expect(hinweis()).toBeNull();
      rerender(await seite());
      expect([rolle('Max Mustermann').checked, anteilVon('Max Mustermann')?.value]).toEqual([
        false,
        '40',
      ]);
      await rollenSpeichern('Max Mustermann');
      expect(await vertretungsnamen()).toEqual(['Anna Muster']);
    }, 30_000);

    it.each([
      ['Rollen speichern', () => fireEvent.click(rolle('Max Mustermann'))],
      ['Rollendaten speichern', () => undefined],
      ['Nicht mehr wirtschaftlich berechtigt', () => undefined],
    ])(
      'zeigt eine Abweisung auch, wenn sich der Bereich mit dem neuen Stand schließt (%s)',
      async (name, eingabe) => {
        const { rerender } = render(await seite());
        await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
        eingabe();
        // In einer anderen Sitzung: neuer Anteil und zusätzlich die Vertreterrolle.
        await owner.gwgBeneficialOwner.update({
          where: { id: ownerId },
          data: { ownershipPct: '40' },
        });
        await owner.gwgRepresentative.create({
          data: {
            gwgCheckId: checkId,
            fullName: 'Max Mustermann',
            position: 1,
            linkedBeneficialOwnerId: ownerId,
          },
        });
        await absenden(taste('Max Mustermann', 'Rolle(n)', name));
        rerender(await seite());
        const bereichVonMax = () => teil('Max Mustermann', 'Rolle(n)');
        expect(anteilVon('Max Mustermann')).toBeNull();
        expect(bereichVonMax().getByText(/zwischenzeitlich geändert/)).toBeTruthy();
        await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
        expect(bereichVonMax().queryByText(/zwischenzeitlich geändert/)).toBeNull();
        expect(rolle('Max Mustermann').checked).toBe(true);
      },
      30_000,
    );

    it('speichert die allgemeinen Angaben einer nur mit Namen erfassten Vertretung sofort', async () => {
      const { id } = await owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', position: 1 },
      });
      render(await seite());
      const allgemein = () => teil('Erika Beispiel', 'Allgemeine Angaben');
      await klicken(taste('Erika Beispiel', 'Allgemeine Angaben', 'Bearbeiten'));
      for (const [titel, value] of [
        ['Geburtsdatum', '1985-05-05'],
        ['Geburtsort', 'Köln'],
        ['Staatsangehörigkeit', 'DE'],
        ['Wohnsitz', 'Domplatz 1, 50667 Köln'],
        ['PEP-Status', 'false'],
      ] as const)
        fireEvent.change(allgemein().getByLabelText(titel), { target: { value } });
      await absenden(taste('Erika Beispiel', 'Allgemeine Angaben', /speichern$/i));
      expect(allgemein().queryByText(/zwischenzeitlich|eingearbeitet/)).toBeNull();
      expect(await owner.gwgRepresentative.findUniqueOrThrow({ where: { id } })).toMatchObject({
        birthPlace: 'Köln',
        isPep: false,
      });
    });

    it('wertet Leerzeichen in einem gespeicherten Namen nicht als Änderung', async () => {
      await owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Erika  Beispiel', position: 1 },
      });
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          status: 'IN_REVIEW',
          reviewSubmittedAt: new Date(),
          reviewSubmittedBy: f.adminId,
          representativeNames: ['Anna Muster', 'Erika  Beispiel'],
        },
      });
      render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      await rollenSpeichern('Max Mustermann');
      expect(await vertretungsnamen()).toEqual(['Anna Muster', 'Erika  Beispiel']);
      const { status } = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
      expect(status).toBe('IN_REVIEW');
    });

    it('bietet eine eben gespeicherte Doppelrolle nicht noch einmal an', async () => {
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: null, isPep: false },
      });
      await owner.gwgBeneficialOwner.delete({ where: { id: doppelId } });
      const berechtigt = () => rolle('Anna Muster', 'Wirtschaftlich berechtigt');
      const { rerender } = render(await seite());
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.click(berechtigt());
      await absenden(taste('Anna Muster', 'Rolle(n)', 'Doppelrolle speichern'));
      expect(h.router.refresh).toHaveBeenCalledTimes(1);

      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      expect([berechtigt().checked, berechtigt().disabled]).toEqual([true, true]);
      expect(
        teil('Anna Muster', 'Rolle(n)').queryByRole('button', {
          name: 'Doppelrolle speichern',
          hidden: true,
        }),
      ).toBeNull();
      rerender(await seite());
      expect(anteilVon('Anna Muster')).toBeNull();
      await klicken(taste('Anna Muster', 'Rolle(n)', 'Bearbeiten'));
      expect(anteilVon('Anna Muster')).toBeTruthy();
    }, 30_000);

    it('behält und speichert die offene Rollenwahl, ohne neuere Angaben zu überschreiben', async () => {
      const wahl = () =>
        teil('Max Mustermann', 'Rolle(n)').queryByLabelText<HTMLInputElement>(
          'Gesetzliche Vertretung',
        );
      const { rerender } = render(await seite());
      await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
      fireEvent.click(wahl()!);
      await umbenennen();
      await owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 2' } });
      rerender(await seite());
      expect(wahl()?.checked).toBe(true);
      await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
      const vertretungen = () =>
        owner.gwgRepresentative.findMany({
          where: { gwgCheckId: checkId },
          orderBy: { position: 'asc' },
          select: { fullName: true },
        });
      expect(await vertretungen()).toEqual([
        { fullName: 'Anna Beispiel' },
        { fullName: 'Max Mustermann' },
      ]);
      const { registerNumber } = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
      expect(registerNumber).toBe('HRB 2');

      // Danach lässt sich die Rolle wieder entfernen und erneut vergeben.
      for (const anzahl of [1, 2]) {
        rerender(await seite());
        await klicken(taste('Max Mustermann', 'Rolle(n)', 'Bearbeiten'));
        fireEvent.click(wahl()!);
        await absenden(taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern'));
        expect(await vertretungen()).toHaveLength(anzahl);
      }
    }, 30_000);
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-REPRESENTATIVE-AUTHORITY-001
  describe('Ausweis einer Person mit offener Seite', () => {
    let checkId: string;
    let setId: string;

    beforeEach(async () => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      checkId = (await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } }))
        .gwgCheckId;
      setId = await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster');
    });
    afterEach(() => vi.unstubAllGlobals());

    async function belegAnlegen(title: string): Promise<string> {
      const { id } = await owner.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${f.tenantId},true), set_config('app.current_actor_id',${f.adminId},true), set_config('app.current_actor_type','STAFF',true)`;
        return tx.document.create({
          data: {
            tenantId: f.tenantId,
            clientId,
            title,
            classification: 'GWG_EVIDENCE',
            mimeType: 'image/jpeg',
            versions: {
              create: {
                versionNo: 1,
                storageBucket: 'gwg',
                storageKey: `tenants/${f.tenantId}/gwg/${randomUUID()}/v1`,
                sha256: Buffer.alloc(32, 0x7a),
                sizeBytes: 1n,
                scanStatus: 'CLEAN',
                scanCompletedAt: new Date(),
                createdById: f.adminId,
              },
            },
          },
        });
      });
      return id;
    }

    async function ausweisVon(
      person: { beneficialOwnerSubjectId: string } | { representativeSubjectId: string },
      ownerName: string,
      angaben: {
        number?: string;
        issuedBy?: string;
        verifiedAt?: Date;
        documentSetId?: string;
      } = {},
    ): Promise<string> {
      const { verifiedAt, ...felder } = angaben;
      const documentId = await belegAnlegen(`Ausweis ${ownerName}`);
      const { documentSetId } = await owner.gwgIdDocument.create({
        data: {
          gwgCheckId: checkId,
          documentId,
          type: 'PERSONALAUSWEIS',
          ownerName,
          number: 'L01X00T47',
          issuedBy: 'Stadt Berlin',
          issueDate: new Date('2024-01-15T00:00:00.000Z'),
          expiryDate: new Date('2034-01-14T00:00:00.000Z'),
          ...person,
          ...felder,
          ...(verifiedAt && {
            verifiedAt,
            identityAssignmentConfirmedAt: verifiedAt,
            identityAssignmentConfirmedBy: f.adminId,
          }),
        },
      });
      return documentSetId;
    }
    const zeile = (documentSetId = setId) =>
      owner.gwgIdDocument.findFirstOrThrow({ where: { documentSetId } });
    const karte = (nummer = 'L01X00T47') =>
      within(
        screen
          .getAllByText((_text, element) =>
            Boolean(
              element?.matches('details.group > summary p') &&
              element.textContent?.includes(`Nr. ${nummer}`),
            ),
          )[0]!
          .closest<HTMLElement>('details')!,
      );
    const kopf = (nummer?: string) => karte(nummer).getByText(/ · Nr\. /).textContent;
    /** Nummer im geöffneten Ausweis, nicht die im Formular für einen Ersatz. */
    const nummer = () =>
      screen
        .getAllByLabelText<HTMLInputElement>('Ausweisnummer')
        .find((input) => !input.form?.querySelector('[name="replacementMode"]'))!;
    const bestaetigen = () =>
      absenden(karte().getByRole('button', { name: 'Als geprüft markieren', hidden: true }));
    /** Erster Knopf dieses Namens: Weiter unten folgt das Formular für einen Ersatz. */
    const imAusweis = (name: string, nr?: string) =>
      karte(nr).getAllByRole('button', { name, hidden: true })[0]!;
    const meldungOben = () =>
      screen.queryByRole('button', { name: 'Meldung schließen' })?.closest('[role=alert]')
        ?.textContent;
    /** Meldungen, die ohne Aufklappen zu lesen sind. */
    const sichtbareMeldungen = () =>
      [...document.querySelectorAll('.alert-error-sm')]
        .filter((meldung) => !meldung.closest('details:not([open])'))
        .map((meldung) => meldung.textContent);
    const personenbereich = (element: HTMLElement) =>
      element.closest<HTMLDetailsElement>('details.details-box')!;
    const zuklappen = (box: HTMLDetailsElement) =>
      act(async () => {
        box.open = false;
      });
    /** Ausgabedatum im geöffneten Ausweis, nicht das im Formular für einen Ersatz. */
    const ausgestellt = () =>
      screen
        .getAllByLabelText<HTMLInputElement>('Ausgestellt am')
        .find((input) => !input.form?.querySelector('[name="replacementMode"]'))!;
    const speichernKnopf = () =>
      screen.getByRole('button', { name: 'Angaben speichern', hidden: true });
    const ZUKUNFT = /^Das Ausstellungsdatum darf nicht in der Zukunft/;
    /** Wie eine andere Sitzung, die den Ausweis inzwischen berichtigt und bestätigt hat. */
    async function fremdBestaetigen(data: { number?: string } = {}): Promise<Date> {
      const verifiedAt = new Date();
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: {
          ...data,
          verifiedAt,
          identityAssignmentConfirmedAt: verifiedAt,
          identityAssignmentConfirmedBy: f.adminId,
        },
      });
      return verifiedAt;
    }
    /** Wählt im geöffneten Ausweis einen Beleg der Akte und fügt ihn dem Satz hinzu. */
    async function ergaenzen(title: string, nr?: string): Promise<void> {
      await klicken(imAusweis('Aus Akte auswählen', nr));
      const beleg = within(screen.getByRole('dialog')).getByText(title).closest('li')!;
      await klicken(within(beleg).getByRole('button', { name: 'Zum Ausweissatz hinzufügen' }));
      await klicken(screen.getByRole('button', { name: 'Auswahl übernehmen' }));
      await absenden(imAusweis('Auswahl zum Ausweissatz hinzufügen', nr));
    }
    const vertretungGeben = () =>
      owner.gwgRepresentative.create({
        data: {
          gwgCheckId: checkId,
          fullName: 'Anna Muster',
          position: 0,
          linkedBeneficialOwnerId: ownerId,
        },
      });

    it('bestätigt ihn erst gegen die aktuellen Angaben der Person', async () => {
      const { rerender } = render(await seite());
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { fullName: 'Anna Beispiel', birthPlace: 'Hamburg' },
      });
      await bestaetigen();
      expect(karte().getByText(/Es wurde nichts bestätigt/)).toBeTruthy();
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      expect((await zeile()).verifiedAt).toBeNull();

      rerender(await seite());
      expect(kopf()).toMatch(/^Anna Beispiel ·/);
      expect(karte().getByText(/Es wurde nichts bestätigt/)).toBeTruthy();
      await bestaetigen();
      expect(await zeile()).toMatchObject({
        ownerName: 'Anna Beispiel',
        verifiedAt: expect.any(Date),
      });
      rerender(await seite());
      expect(karte().getByText('Angaben bestätigt')).toBeTruthy();
    }, 30_000);

    it.each([
      ['im offenen Bereich', false],
      ['in einem zugeklappten Bereich', true],
    ])(
      'zeigt die Abweisung eines anderswo bestätigten Ausweises %s',
      async (_fall, zu) => {
        const { rerender } = render(await seite());
        await klicken(karte().getByRole('button', { name: 'Bearbeiten', hidden: true }));
        fireEvent.change(nummer(), { target: { value: 'L09X00T99' } });
        const verifiedAt = await fremdBestaetigen();
        await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
        expect(h.router.refresh).toHaveBeenCalledTimes(1);
        expect(meldungOben()).toBeUndefined();
        if (zu) await zuklappen(personenbereich(nummer()));
        rerender(await seite());
        const text =
          /Der Ausweissatz wurde zwischenzeitlich geändert\. Es wurde nichts gespeichert/;
        expect(sichtbareMeldungen()).toEqual([expect.stringMatching(text)]);
        // Die ersetzte Eingabe deckt den Bereich auf; darin steht auch die Abweisung.
        expect(meldungOben()).toBeUndefined();
        expect(ersetzteEingaben()).toEqual(['Ausweisnummer: „L09X00T99“']);
        expect(personenbereich(nummer()).open).toBe(true);
        expect(await zeile()).toMatchObject({ number: 'L01X00T47', verifiedAt });
      },
      30_000,
    );

    it('zeigt sie auch nach „Als geprüft markieren“ und nach dem Schließen nicht wieder', async () => {
      const { rerender } = render(await seite());
      const verifiedAt = await fremdBestaetigen({ number: 'L09X00T99' });
      await bestaetigen();
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      await zuklappen(personenbereich(screen.getByText(/ · Nr\. /)));
      rerender(await seite());
      expect(meldungOben()).toMatch(/^Anna Muster: Der Ausweissatz wurde zwischenzeitlich/);
      expect(await zeile()).toMatchObject({ number: 'L09X00T99', verifiedAt });
      fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
      expect(meldungOben()).toBeUndefined();
      rerender(await seite());
      expect(meldungOben()).toBeUndefined();
    }, 30_000);

    it('ergänzt und entfernt Dateien gleich nach dem eigenen Speichern', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect((await zeile()).number).toBe('L03X00T49');
      await klicken(imAusweis('Bearbeiten', 'L03X00T49'));
      await ergaenzen('Rückseite', 'L03X00T49');
      const dateien = () => owner.gwgIdDocument.count({ where: { documentSetId: setId } });
      expect(await dateien()).toBe(2);

      rerender(await seite());
      const entfernen = () =>
        karte('L03X00T49').getAllByRole('button', { name: /^Falschen Upload/, hidden: true });
      expect(entfernen()).toHaveLength(2);
      await absenden(entfernen()[0]!);
      expect(await dateien()).toBe(1);
    }, 30_000);

    /** Lösen-Knöpfe im geöffneten Ausweis, einer je Datei. */
    const loesenKnoepfe = (nr?: string) =>
      karte(nr).getAllByRole('button', { name: /^Falschen Upload/, hidden: true });
    const dateienImSatz = () => owner.gwgIdDocument.count({ where: { documentSetId: setId } });
    async function nummerSpeichern(vorher: string, neu: string): Promise<void> {
      await klicken(imAusweis('Bearbeiten', vorher));
      fireEvent.change(nummer(), { target: { value: neu } });
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect((await zeile()).number).toBe(neu);
    }

    // Die zurückgenommene Bestätigung ergibt genau den Stand vor dem Bestätigen. Die Seite
    // hielt ihn für überholt und sendete dauerhaft den Stand der eigenen Bestätigung.
    it.each([
      ['mit', true],
      ['ohne', false],
    ])(
      'ergänzt ihn nach Bestätigung und Personenänderung (%s Neuladen dazwischen)',
      async (_fall, neuladen) => {
        await belegAnlegen('Rückseite');
        const { rerender } = render(await seite());
        await bestaetigen();
        if (neuladen) rerender(await seite());
        await klicken(knopf('Allgemeine Angaben', 'Bearbeiten'));
        fireEvent.change(bereich('Allgemeine Angaben').getByLabelText('Geburtsort'), {
          target: { value: 'Hamburg' },
        });
        await absenden(knopf('Allgemeine Angaben', /speichern$/i));
        expect((await zeile()).verifiedAt).toBeNull();
        rerender(await seite());
        await klicken(imAusweis('Bearbeiten'));
        await ergaenzen('Rückseite');
        expect(karte().queryByText(/^Ein betroffener Ausweis wurde geändert/)).toBeNull();
        expect(await dateienImSatz()).toBe(2);
      },
      30_000,
    );

    it('löst ihn, nachdem jemand die eigene Änderung zurückgestellt hat', async () => {
      const zuruecksetzen = () =>
        owner.gwgIdDocument.updateMany({
          where: { documentSetId: setId },
          data: { number: 'L01X00T47' },
        });
      const { rerender } = render(await seite());
      await nummerSpeichern('L01X00T47', 'L03X00T49');
      rerender(await seite());
      await zuruecksetzen();
      rerender(await seite());
      // Zurückgestellt, bevor der eigene Stand geladen war: Der frühere Stand gilt wieder.
      await nummerSpeichern('L01X00T47', 'L03X00T49');
      await zuruecksetzen();
      rerender(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await absenden(loesenKnoepfe()[0]!);
      expect(await dateienImSatz()).toBe(0);
    }, 30_000);

    /** Wie eine andere Sitzung, die eine eben ergänzte Datei wieder löst. */
    const fremdLoesen = async (title: string) =>
      owner.gwgIdDocument.deleteMany({ where: { documentSetId: setId, document: { title } } });
    const pruefknopf = (nr?: string) =>
      karte(nr).queryByRole('button', { name: 'Als geprüft markieren', hidden: true });

    it('bestätigt ihn, nachdem jemand die eben ergänzte Datei wieder gelöst hat', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await ergaenzen('Rückseite');
      await klicken(imAusweis('Abbrechen'));
      expect(pruefknopf()).toBeNull();
      await fremdLoesen('Rückseite');
      rerender(await seite());
      await bestaetigen();
      expect((await zeile()).verifiedAt).toEqual(expect.any(Date));
      rerender(await seite());
      expect(karte().getByText('Angaben bestätigt')).toBeTruthy();
    }, 30_000);

    it('bestätigt ihn, nachdem jemand die nach dem Ergänzen gespeicherte Nummer zurückgestellt hat', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await ergaenzen('Rückseite');
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect(pruefknopf('L03X00T49')).toBeNull();
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { number: 'L01X00T47' },
      });
      rerender(await seite());
      await bestaetigen();
      expect(await zeile()).toMatchObject({ number: 'L01X00T47', verifiedAt: expect.any(Date) });
    }, 30_000);

    // Die Abweisung am zweiten Ausweis nahm der Karte des ersten das Wissen, dass die Seite
    // seine Dateien noch nicht zeigt.
    it('bestätigt keine ungezeigte Datei, wenn ein anderer Ausweis abgewiesen wurde', async () => {
      const max = await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Max Beispiel', ownershipPct: '50' },
      });
      const zweiter = await ausweisVon({ beneficialOwnerSubjectId: max.id }, 'Max Beispiel', {
        number: 'L07X00T51',
      });
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      const ueberholt = await seite();
      await klicken(imAusweis('Bearbeiten'));
      await ergaenzen('Rückseite');
      await klicken(imAusweis('Abbrechen'));

      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: zweiter },
        data: { issuedBy: 'Stadt Hamburg' },
      });
      await absenden(pruefknopf('L07X00T51')!);
      expect(karte('L07X00T51').getByText(/zwischenzeitlich geändert/)).toBeTruthy();
      rerender(ueberholt);
      expect(pruefknopf()).toBeNull();
      rerender(await seite());
      const gezeigt = { name: 'Unverändertes Original herunterladen', hidden: true };
      expect(karte().getAllByRole('link', gezeigt)).toHaveLength(2);
      await bestaetigen();
      expect((await zeile()).verifiedAt).toEqual(expect.any(Date));
    }, 30_000);

    describe('mit „Abbrechen“ vor der Antwort des Servers', () => {
      /** Hält die Anmeldung der Action an, bis `weiter` läuft. */
      async function abgebrochen(absendeknopf: () => HTMLElement): Promise<void> {
        const session = h.session;
        let weiter!: () => void;
        h.session = new Promise((resolve) => {
          weiter = () => resolve(session);
        });
        h.router.refresh.mockClear();
        await klicken(absendeknopf());
        await klicken(imAusweis('Abbrechen'));
        expect(
          screen.queryByRole('button', { name: 'Angaben speichern', hidden: true }),
        ).toBeNull();
        expect(h.router.refresh).not.toHaveBeenCalled();
        h.session = session;
        await act(async () => weiter());
        await waitFor(() => expect(h.router.refresh).toHaveBeenCalledTimes(1));
        await act(async () => {});
      }

      it('lädt nach dem Ergänzen neu', async () => {
        await belegAnlegen('Rückseite');
        const { rerender } = render(await seite());
        await klicken(imAusweis('Bearbeiten'));
        await klicken(imAusweis('Aus Akte auswählen'));
        const beleg = within(screen.getByRole('dialog')).getByText('Rückseite').closest('li')!;
        await klicken(within(beleg).getByRole('button', { name: 'Zum Ausweissatz hinzufügen' }));
        await klicken(screen.getByRole('button', { name: 'Auswahl übernehmen' }));
        await abgebrochen(() => imAusweis('Auswahl zum Ausweissatz hinzufügen'));
        expect(await dateienImSatz()).toBe(2);
        expect(pruefknopf()).toBeNull();
        rerender(await seite());
        expect(pruefknopf()).toBeTruthy();
      }, 30_000);

      it('lädt nach dem Lösen neu', async () => {
        await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          documentSetId: setId,
        });
        const { rerender } = render(await seite());
        await klicken(imAusweis('Bearbeiten'));
        await abgebrochen(() => loesenKnoepfe()[0]!);
        expect(await dateienImSatz()).toBe(1);
        expect(pruefknopf()).toBeNull();
        rerender(await seite());
        expect(pruefknopf()).toBeTruthy();
      }, 30_000);

      it('lädt nach dem Festlegen des aktuellen Ausweises neu', async () => {
        const zweiter = await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          number: 'L07X00T51',
        });
        render(await seite());
        await klicken(imAusweis('Bearbeiten'));
        await abgebrochen(() => imAusweis('Diesen Ausweis als aktuell festlegen'));
        expect((await zeile(zweiter)).supersededAt).toEqual(expect.any(Date));
      }, 30_000);
    });

    it('ergänzt und löst Dateien nacheinander, ohne dass die Seite neu geladen ist', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await ergaenzen('Rückseite');
      expect(await dateienImSatz()).toBe(2);
      await absenden(loesenKnoepfe()[0]!);
      expect(await dateienImSatz()).toBe(1);

      await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
        documentSetId: setId,
      });
      rerender(await seite());
      const beide = loesenKnoepfe();
      expect(beide).toHaveLength(2);
      for (const [index, taste] of beide.entries()) {
        await absenden(taste);
        expect(await dateienImSatz()).toBe(1 - index);
      }
    }, 30_000);

    it('behält beim Ergänzen die offene Nummer und speichert sie auch vor dem Neuladen', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      const speichern = () =>
        absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      await ergaenzen('Rückseite', 'L03X00T49');
      expect(nummer().value).toBe('L03X00T49');
      await speichern();
      expect((await zeile()).number).toBe('L03X00T49');
      // Bestätigen lässt sich der Satz erst, wenn die Seite beide Dateien zeigt.
      expect(pruefknopf('L03X00T49')).toBeNull();
      rerender(await seite());
      expect(pruefknopf('L03X00T49')).toBeTruthy();

      await klicken(imAusweis('Bearbeiten', 'L03X00T49'));
      fireEvent.change(nummer(), { target: { value: 'L05X00T50' } });
      await absenden(loesenKnoepfe('L05X00T50')[0]!);
      rerender(await seite());
      expect(nummer().value).toBe('L05X00T50');
      await speichern();
      expect(await zeile()).toMatchObject({ number: 'L05X00T50', verifiedAt: null });
    }, 30_000);

    it('löst eine Datei auch, wenn ein Stand zwischen zwei eigenen Änderungen eintrifft', async () => {
      const { rerender } = render(await seite());
      await nummerSpeichern('L01X00T47', 'L03X00T49');
      const ueberholt = await seite();
      await nummerSpeichern('L03X00T49', 'L05X00T50');
      rerender(ueberholt);
      await klicken(imAusweis('Bearbeiten', 'L05X00T50'));
      await absenden(loesenKnoepfe('L05X00T50')[0]!);
      expect(await dateienImSatz()).toBe(0);
    }, 30_000);

    const ohneOffeneEingaben = () =>
      expect(screen.queryByText(/^Ungespeicherte Änderungen/)).toBeNull();

    // Die Karte wechselt mit der Person den Abschnitt und begann dort mit den Angaben der
    // überholten Seite, sendete aber die Revision der eigenen Änderung.
    it.each([
      ['nach dem Speichern', true],
      ['während des Speicherns', false],
    ])(
      'zeigt die eigene Nummer, wenn er %s mit einem überholten Stand umzieht',
      async (_fall, abwarten) => {
        await owner.gwgBeneficialOwner.create({
          data: { gwgCheckId: checkId, fullName: 'Max Mustermann', ownershipPct: '50' },
        });
        const { rerender } = render(await seite());
        await klicken(imAusweis('Bearbeiten'));
        const person = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
        const max = [...person.options].find((option) => option.text.startsWith('Max'))!;
        fireEvent.change(person, { target: { value: max.value } });
        await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
        const ueberholt = await seite();

        await klicken(imAusweis('Bearbeiten'));
        fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
        const speichern = screen.getByRole('button', { name: 'Angaben speichern', hidden: true });
        if (abwarten) {
          await absenden(speichern);
          rerender(ueberholt);
        } else {
          fireEvent.click(speichern);
          rerender(ueberholt);
          // Die Antwort ist da, wenn auch das zweite Speichern die Seite neu anfordert.
          await waitFor(() => expect(h.router.refresh).toHaveBeenCalledTimes(2));
          await act(async () => {});
          expect((await zeile()).number).toBe('L03X00T49');
        }
        for (const stand of ['überholt', 'frisch']) {
          if (stand === 'frisch') rerender(await seite());
          expect(kopf('L03X00T49'), stand).toMatch(/^Max Mustermann ·/);
          ohneOffeneEingaben();
        }
        // Zog die Karte mit der offenen Nummer um, steht sie am neuen Ort noch offen.
        if (abwarten) await klicken(imAusweis('Bearbeiten', 'L03X00T49'));
        await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
        expect((await zeile()).number).toBe('L03X00T49');
      },
      30_000,
    );

    // Bis 2026-12-23 stand im offenen Formular weiter der alte Wert, bestätigt wurde gegen den neuen.
    it('zeigt im offenen Personenformular die Angaben, gegen die er bestätigt wird', async () => {
      const { rerender } = render(await seite());
      const feld = (name: string) =>
        bereich('Allgemeine Angaben').getByLabelText<HTMLInputElement>(name);
      await klicken(knopf('Allgemeine Angaben', 'Bearbeiten'));
      fireEvent.change(feld('Geburtsort'), { target: { value: 'Köln' } });
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { birthDate: new Date('1985-05-05T00:00:00.000Z'), birthPlace: 'Hamburg' },
      });
      await bestaetigen();
      expect((await zeile()).verifiedAt).toBeNull();

      rerender(await seite());
      expect(feld('Geburtsdatum').value).toBe('1985-05-05');
      expect(feld('Geburtsort').value).toBe('Köln');
      expect(
        bereich('Allgemeine Angaben').getByText(
          /Gespeichert ist abweichend davon: Geburtsort: Hamburg\./,
        ),
      ).toBeTruthy();

      // Eine Rücknahme nennt er ebenso; bestätigt wird jetzt gegen Berlin.
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { birthPlace: 'Berlin' },
      });
      rerender(await seite());
      expect(feld('Geburtsort').value).toBe('Köln');
      expect(bereich('Allgemeine Angaben').getByText(/Geburtsort: Berlin\.$/)).toBeTruthy();
      expect(bereich('Allgemeine Angaben').queryByText(/Hamburg/)).toBeNull();
      await bestaetigen();
      expect((await zeile()).verifiedAt).not.toBeNull();
    }, 30_000);

    it('nennt den Grund der Abweisung auch, wenn er dabei den Abschnitt wechselt', async () => {
      await vertretungGeben();
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      const ausgestellt = screen
        .getAllByLabelText<HTMLInputElement>('Ausgestellt am')
        .find((input) => !input.form?.querySelector('[name="replacementMode"]'))!;
      fireEvent.change(ausgestellt, { target: { value: '2099-01-01' } });
      const speichern = screen.getByRole('button', { name: 'Angaben speichern', hidden: true });
      aufklappen(speichern);
      // Der neue Stand der Rollen trifft ein, während das Speichern noch läuft.
      await klicken(knopf('Rolle(n)', 'Bearbeiten'));
      await absenden(knopf('Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
      const wahl = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
      fireEvent.change(wahl, { target: { value: wahl.options[1]!.value } });
      fireEvent.click(speichern);
      rerender(await seite());
      await waitFor(() =>
        expect(nummer().closest('details.details-box')?.textContent).toMatch(/^Nicht zugeordnete/),
      );
      const grund = await screen.findByText(/^Das Ausstellungsdatum darf nicht in der Zukunft/);
      // Der Abschnitt entsteht erst mit dem Umzug und wäre sonst zugeklappt.
      expect(grund.closest('details:not([open])')).toBeNull();
      expect((await zeile()).issueDate).toEqual(new Date('2024-01-15T00:00:00.000Z'));
    }, 30_000);

    // Die Seite klappte den Bereich einer Person mit bestätigtem Ausweis zu, auch mit
    // offener Eingabe und Meldung darin.
    it('lässt einen offenen Bereich offen, wenn die Seite den Ausweis als bestätigt zeigt', async () => {
      const { rerender } = render(await seite());
      await bestaetigen();
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(ausgestellt(), { target: { value: '2099-01-01' } });
      await absenden(speichernKnopf());
      rerender(await seite());
      expect(personenbereich(ausgestellt()).textContent).toMatch(/Ausweis bestätigt/);
      expect(ausgestellt().value).toBe('2099-01-01');
      expect(sichtbareMeldungen()).toEqual([expect.stringMatching(ZUKUNFT)]);

      // Zugeklappt bleibt er zu, bis der Ausweis wieder zu prüfen ist.
      await zuklappen(personenbereich(ausgestellt()));
      rerender(await seite());
      expect(personenbereich(ausgestellt()).open).toBe(false);
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: {
          verifiedAt: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
        },
      });
      rerender(await seite());
      expect(personenbereich(screen.getByText(/ · Nr\. /)).open).toBe(true);
    }, 30_000);

    it('deckt auch dieselbe Abweisung wieder auf, wenn der Bereich beim Speichern zu ist', async () => {
      render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(ausgestellt(), { target: { value: '2099-01-01' } });
      for (const versuch of [1, 2]) {
        aufklappen(speichernKnopf());
        fireEvent.click(speichernKnopf());
        await zuklappen(personenbereich(ausgestellt()));
        await waitFor(() => expect(sichtbareMeldungen(), `Versuch ${versuch}`).toHaveLength(1));
        expect(sichtbareMeldungen()[0]).toMatch(ZUKUNFT);
      }
    }, 30_000);

    it('nennt in einem zugeklappten Abschnitt die ersetzten Eingaben statt des überholten Grundes', async () => {
      await vertretungGeben();
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      await klicken(knopf('Rolle(n)', 'Bearbeiten'));
      await absenden(knopf('Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
      rerender(await seite());
      const abschnitt = () => personenbereich(nummer());
      expect(abschnitt().textContent).toMatch(/^Nicht zugeordnete/);
      expect(abschnitt().open).toBe(true);
      const wahl = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
      fireEvent.change(wahl, { target: { value: wahl.options[1]!.value } });
      fireEvent.change(ausgestellt(), { target: { value: '2099-01-01' } });
      await absenden(speichernKnopf());
      expect(sichtbareMeldungen()).toEqual([expect.stringMatching(ZUKUNFT)]);
      await zuklappen(abschnitt());
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { number: 'L09X00T99' },
      });
      rerender(await seite());
      expect(nummer().value).toBe('L09X00T99');
      expect(screen.queryByText(ZUKUNFT)).toBeNull();
      expect(ersetzteEingaben()).toEqual([
        expect.stringMatching(/^Identifizierte Person: /),
        'Ausweisnummer: „L03X00T49“',
        'Ausgestellt am: „01.01.2099“',
      ]);
      expect(abschnitt().open).toBe(true);
    }, 30_000);

    // Gegenprüfung 13, Fund 0.2.
    it('nennt offene Angaben und die gewählte Person, die ein fremder Stand ersetzt', async () => {
      await owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', position: 0 },
      });
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      fireEvent.change(ausgestellt(), { target: { value: '2024-03-01' } });
      const wahl = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
      const andere = [...wahl.options].find((option) => !option.disabled && !option.selected)!;
      const gewaehlt = andere.textContent;
      fireEvent.change(wahl, { target: { value: andere.value } });
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { issuedBy: 'Stadt Hamburg' },
      });
      await zuklappen(personenbereich(nummer()));
      rerender(await seite());
      expect(nummer().value).toBe('L01X00T47');
      expect(ersetzteEingaben()).toEqual([
        `Identifizierte Person: „${gewaehlt}“`,
        'Ausweisnummer: „L03X00T49“',
        'Ausgestellt am: „01.03.2024“',
      ]);
      expect(personenbereich(nummer()).open).toBe(true);
      // Nur eine Ersetzung klappt auf, nicht jedes Nachladen und kein Rollenwechsel.
      await zuklappen(personenbereich(nummer()));
      rerender(await seite());
      expect(personenbereich(nummer()).open).toBe(false);
      await owner.gwgRepresentative.updateMany({
        where: { gwgCheckId: checkId },
        data: { fullName: 'Erika Muster' },
      });
      rerender(await seite());
      expect(ersetzteEingaben()[0]).toMatch(/„Erika Muster /);
      expect(personenbereich(nummer()).open).toBe(false);

      // Auch die geschlossene Bearbeitung nennt sie, bis der Hinweis geschlossen ist.
      await klicken(imAusweis('Abbrechen'));
      expect(ersetzteEingaben()).toHaveLength(3);
      await klicken(
        screen.getByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen' }),
      );
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual([]);
    }, 30_000);

    describe('mit offenen Eingaben, wenn er nicht mehr aktuell ist', () => {
      const HINWEIS = /^Der Ausweis von „Anna Muster“ ist nicht mehr aktuell/;
      const eingeben = async () => {
        await klicken(imAusweis('Bearbeiten'));
        fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      };
      const loesen = () =>
        owner.gwgIdDocument.updateMany({
          where: { documentSetId: setId },
          data: { supersededAt: new Date() },
        });

      it('nennt sie, nachdem jemand ihn ersetzt hat', async () => {
        const { rerender } = render(await seite());
        await eingeben();
        await loesen();
        await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          number: 'L09X00T55',
        });
        rerender(await seite());
        expect(kopf('L09X00T55')).toBeTruthy();
        expect(screen.getByText(HINWEIS)).toBeTruthy();
        expect(ersetzteEingaben()).toEqual(['Ausweisnummer: „L03X00T49“']);
        await klicken(
          screen.getByRole('button', { name: 'Hinweis auf ersetzte Eingaben schließen' }),
        );
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual([]);
      });

      it('nennt sie auch, wenn mit ihm die Person verschwunden ist', async () => {
        const { rerender } = render(await seite());
        await eingeben();
        await loesen();
        await owner.gwgBeneficialOwner.delete({ where: { id: ownerId } });
        rerender(await seite());
        expect(screen.getByText(HINWEIS)).toBeTruthy();
        expect(ersetzteEingaben()).toEqual(['Ausweisnummer: „L03X00T49“']);
      });

      it('nennt nichts, wenn der neue Ausweis dieselbe Eingabe schon zeigt oder nichts offen war', async () => {
        const { rerender } = render(await seite());
        await eingeben();
        await loesen();
        const neu = await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          number: 'L03X00T49',
        });
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual([]);
        await owner.gwgIdDocument.updateMany({
          where: { documentSetId: neu },
          data: { supersededAt: new Date() },
        });
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual([]);
      });

      it('nennt sie auch, wenn der Ausweis einer anderen Person denselben Wert zeigt', async () => {
        const { id } = await owner.gwgBeneficialOwner.create({
          data: { gwgCheckId: checkId, fullName: 'Max Mustermann' },
        });
        await ausweisVon({ beneficialOwnerSubjectId: id }, 'Max Mustermann', {
          number: 'L05X00T51',
          issuedBy: 'Stadt Hamburg',
        });
        const { rerender } = render(await seite());
        await klicken(imAusweis('Bearbeiten'));
        const behoerde = nummer().form!.querySelector<HTMLInputElement>('[name="issuedBy"]')!;
        fireEvent.change(behoerde, { target: { value: 'Stadt Hamburg' } });
        await loesen();
        await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          number: 'L09X00T55',
          issuedBy: 'Stadt Kiel',
        });
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual(['Ausstellende Behörde: „Stadt Hamburg“']);
      });

      it('nennt sie nicht mehr, sobald der neue Ausweis sie zeigt', async () => {
        const { rerender } = render(await seite());
        await eingeben();
        await loesen();
        await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
          number: 'L09X00T55',
        });
        rerender(await seite());
        expect(ersetzteEingaben()).toHaveLength(1);
        await klicken(imAusweis('Bearbeiten', 'L09X00T55'));
        fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
        await absenden(speichernKnopf());
        rerender(await seite());
        expect(kopf('L03X00T49')).toBeTruthy();
        expect(ersetzteEingaben()).toEqual([]);
      });

      describe('mit gewählter anderer Person', () => {
        const mitGewaehlterPerson = async () => {
          const anlegen = (fullName: string) =>
            owner.gwgBeneficialOwner.create({ data: { gwgCheckId: checkId, fullName } });
          const erika = await anlegen('Erika Beispiel');
          const max = await anlegen('Max Mustermann');
          const { rerender } = render(await seite());
          await eingeben();
          const wahl = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
          fireEvent.change(wahl, { target: { value: `owner:${max.id}` } });
          await loesen();
          return {
            max: max.id,
            entfernen: () => owner.gwgBeneficialOwner.delete({ where: { id: erika.id } }),
            neuLaden: async () => rerender(await seite()),
          };
        };
        const ausweisVonMax = (max: string) =>
          ausweisVon({ beneficialOwnerSubjectId: max }, 'Max Mustermann', { number: 'L03X00T49' });

        // Der Text der Auswahl nennt Rollen und Nummer des Eintrags; beides wechselte dabei.
        it.each([
          ['eine andere Person entfernt', async () => undefined],
          [
            'die gewählte zugleich Vertretung ist',
            async (max: string) => {
              await owner.gwgRepresentative.create({
                data: {
                  gwgCheckId: checkId,
                  fullName: 'Max Mustermann',
                  position: 0,
                  linkedBeneficialOwnerId: max,
                },
              });
            },
          ],
        ])('nennt nichts, wenn der neue Ausweis ihr gehört und %s', async (_fall, vertreten) => {
          const { max, entfernen, neuLaden } = await mitGewaehlterPerson();
          await ausweisVonMax(max);
          await entfernen();
          await vertreten(max);
          await neuLaden();
          expect(kopf('L03X00T49')).toBeTruthy();
          expect(ersetzteEingaben()).toEqual([]);
        });

        it('nennt sie mit ihrem geltenden Eintrag, bis der neue Ausweis ihr gehört', async () => {
          const { max, entfernen, neuLaden } = await mitGewaehlterPerson();
          const zweiter = await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
            number: 'L09X00T55',
          });
          await neuLaden();
          const genannt = (eintrag: number) => [
            `Identifizierte Person: „Max Mustermann — wirtschaftlich berechtigt · Eintrag ${eintrag}“`,
            'Ausweisnummer: „L03X00T49“',
          ];
          expect(ersetzteEingaben()).toEqual(genannt(3));
          await entfernen();
          await neuLaden();
          expect(ersetzteEingaben()).toEqual(genannt(2));
          await owner.gwgIdDocument.updateMany({
            where: { documentSetId: zweiter },
            data: { supersededAt: new Date() },
          });
          await ausweisVonMax(max);
          await neuLaden();
          expect(ersetzteEingaben()).toEqual([]);
        });
      });

      it.each([
        ['offene', false],
        ['schon genannte', true],
      ])('übernimmt %s Eingaben nicht in die Folgeprüfung', async (_fall, genannt) => {
        const { rerender } = render(await seite());
        await eingeben();
        if (genannt) {
          await loesen();
          await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
            number: 'L09X00T55',
          });
          rerender(await seite());
          expect(ersetzteEingaben()).toHaveLength(1);
        }
        await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'REJECTED' } });
        rerender(await seite());
        expect(ersetzteEingaben()).toEqual([]);
        await absenden(screen.getByRole('button', { name: 'Korrekturprüfung starten' }));
        rerender(await seite());
        expect(await owner.gwgCheck.count({ where: { clientId } })).toBe(2);
        expect(kopf(genannt ? 'L09X00T55' : 'L01X00T47')).toBeTruthy();
        expect(ersetzteEingaben()).toEqual([]);
      });
    });

    it('nennt die gewählte Person auch, wenn sie mit der Änderung des Ausweises verschwindet', async () => {
      const { id } = await owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', position: 0 },
      });
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      const wahl = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
      const andere = [...wahl.options].find((o) => o.value === `representative:${id}`)!;
      const gewaehlt = andere.textContent;
      fireEvent.change(wahl, { target: { value: andere.value } });
      await owner.gwgRepresentative.delete({ where: { id } });
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { issuedBy: 'Stadt Hamburg' },
      });
      rerender(await seite());
      expect(ersetzteEingaben()).toEqual([`Identifizierte Person: „${gewaehlt}“`]);
    });

    // Die Bestätigung kann auch entfallen, während die Prüfansicht den Bereich zugeklappt und
    // die Karte darin geöffnet zeigt; deren Aufklappen meldete sich auch beim Bereich.
    it('öffnet den Bereich in der Prüfansicht, wenn jemand den Ausweis wieder ändert', async () => {
      await owner.staffUser.update({ where: { id: f.adminId }, data: { isProfessional: true } });
      await owner.clientResponsibility.create({
        data: { tenantId: f.tenantId, clientId, staffId: f.adminId, role: 'BERUFSTRAEGER' },
      });
      await fremdBestaetigen();
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          status: 'IN_REVIEW',
          reviewSubmittedAt: new Date(),
          reviewSubmittedBy: f.adminId,
        },
      });
      const box = () => personenbereich(screen.getByText(/ · Nr\. /));
      const ausweis = () => screen.getByText(/ · Nr\. /).closest<HTMLDetailsElement>('details')!;
      const toggleAbwarten = () =>
        act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
      const { rerender } = render(await seite());
      await toggleAbwarten();
      expect([box().open, ausweis().open]).toEqual([false, true]);

      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: {
          issuedBy: 'Stadt Hamburg',
          verifiedAt: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
        },
      });
      await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'DRAFT' } });
      rerender(await seite());
      await toggleAbwarten();
      expect(box().open).toBe(true);
    }, 30_000);

    describe('nach einer Abweisung, solange der neue Stand der Seite aussteht', () => {
      let zeigen: (stand: ReactNode | Promise<ReactNode>) => void;
      /** Wie der Router: Ein nachgeladener Stand hält die Action offen, bis er da ist. */
      function Router({ erster }: { erster: ReactNode }) {
        const [stand, setStand] = useState<{ inhalt: ReactNode | Promise<ReactNode> }>({
          inhalt: erster,
        });
        useLayoutEffect(() => {
          zeigen = (inhalt) => startTransition(() => setStand({ inhalt }));
        }, []);
        return stand.inhalt instanceof Promise ? use(stand.inhalt) : stand.inhalt;
      }
      afterEach(() => h.router.refresh.mockReset());

      const speichereAusweis = async (wert: string) => {
        fireEvent.change(nummer(), { target: { value: wert } });
        await klicken(speichernKnopf());
      };
      const speichereRechtstraeger = async (wert: string) => {
        fireEvent.change(screen.getByLabelText('Registernummer'), { target: { value: wert } });
        await klicken(
          screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true }),
        );
      };
      const speichereAnteil = async (wert: string) => {
        fireEvent.change(anteil(), { target: { value: wert } });
        await klicken(knopf('Rolle(n)', 'Rollendaten speichern'));
      };
      const speichereRolle = async () => {
        const rolle =
          bereich('Rolle(n)').getByLabelText<HTMLInputElement>('Gesetzliche Vertretung');
        if (!rolle.checked) fireEvent.click(rolle);
        await klicken(knopf('Rolle(n)', 'Rollen speichern'));
      };
      const rechtstraegerGeaendert = () =>
        owner.gwgCheck.update({ where: { id: checkId }, data: { registerNumber: 'HRB 9' } });
      const pruefung = () =>
        owner.gwgCheck.findUniqueOrThrow({
          where: { id: checkId },
          include: { representatives: true },
        });

      it.each<
        [string, () => Promise<unknown>, (wert: string) => Promise<void>, () => Promise<unknown>]
      >([
        [
          'Ausweis',
          () =>
            owner.gwgIdDocument.updateMany({
              where: { documentSetId: setId },
              data: { issuedBy: 'Stadt Hamburg' },
            }),
          speichereAusweis,
          async () => (await zeile()).number === 'HRB 5',
        ],
        [
          'Rechtsträger',
          rechtstraegerGeaendert,
          speichereRechtstraeger,
          async () => (await pruefung()).registerNumber === 'HRB 5',
        ],
        [
          'Rollen',
          rechtstraegerGeaendert,
          speichereRolle,
          async () => (await pruefung()).representatives.length === 1,
        ],
        [
          'Anteil',
          () =>
            owner.gwgBeneficialOwner.update({
              where: { id: ownerId },
              data: { ownershipPct: '30' },
            }),
          (wert) => speichereAnteil(wert.replace('HRB ', '')),
          async () => (await stand())?.pct === '5',
        ],
      ])(
        'nennt ein gelungener zweiter Versuch den alten Grund nicht mehr: %s',
        async (was, fremdeAenderung, speichern, gespeichert) => {
          await owner.gwgCheck.update({
            where: { id: checkId },
            data: {
              legalForm: 'GmbH',
              registerNumber: 'HRB 1',
              registerAuthority: 'AG Berlin',
              ownershipStructureNotes: 'Eine Gesellschafterin',
            },
          });
          // Die Vertretung, ohne die sich keine Rechtsträger-Angaben speichern lassen.
          if (was === 'Rechtsträger') await vertretungGeben();
          const grund = () => screen.queryAllByText(/nichts gespeichert/);
          render(<Router erster={await seite()} />);
          await klicken(
            was === 'Ausweis' ? imAusweis('Bearbeiten') : knopf('Rolle(n)', 'Bearbeiten'),
          );

          await fremdeAenderung();
          await speichern('HRB 4');
          await waitFor(() => expect(grund().length).toBeGreaterThan(0));
          await act(async () => zeigen(await seite()));
          expect(await gespeichert()).toBe(false);

          let eintreffen!: (stand: ReactNode) => void;
          const angefordert = new Promise<ReactNode>((resolve) => (eintreffen = resolve));
          h.router.refresh.mockImplementation(() => zeigen(angefordert));
          await speichern('HRB 5');
          // vi.waitFor kennt die Frist aus dom-setup.ts nicht; auch hier begrenzt sie nur den
          // Fehlerfall.
          await vi.waitFor(
            async () => {
              await act(async () => {});
              expect(await gespeichert()).toBe(true);
              expect(h.router.refresh).toHaveBeenCalled();
            },
            { timeout: 10_000 },
          );
          await act(async () => {});
          expect(grund()).toEqual([]);
          const neueSeite = await seite();
          await act(async () => eintreffen(neueSeite));
          expect(grund()).toEqual([]);
        },
        30_000,
      );
    });

    // Während der Action gölte der eingetroffene Stand sonst bei jedem Rendern neu.
    it('behält Eingaben in einem Ausweis, während ein anderer gespeichert wird', async () => {
      const max = await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Max Mustermann', ownershipPct: '50' },
      });
      const maxSatz = await ausweisVon({ beneficialOwnerSubjectId: max.id }, 'Max Mustermann', {
        number: 'L02X00T48',
      });
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await klicken(imAusweis('Bearbeiten', 'L02X00T48'));
      const behoerde = (nr: string) =>
        karte(nr)
          .getAllByLabelText<HTMLInputElement>('Ausstellende Behörde')
          .find((input) => !input.form?.querySelector('[name="replacementMode"]'))!;
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: maxSatz },
        data: { issuedBy: 'Stadt Hamburg' },
      });
      const fremderStand = await seite();
      fireEvent.change(behoerde('L01X00T47'), { target: { value: 'Stadt Kiel' } });
      const speichern =
        behoerde('L01X00T47').form!.querySelector<HTMLButtonElement>('button[type=submit]')!;
      expect(speichern.textContent).toBe('Angaben speichern');
      fireEvent.click(speichern);
      rerender(fremderStand);
      expect(speichern.closest('form')!.getAttribute('aria-busy')).toBe('true');
      expect(behoerde('L02X00T48').value).toBe('Stadt Hamburg');
      fireEvent.change(behoerde('L02X00T48'), { target: { value: 'Stadt Bremen' } });
      expect(behoerde('L02X00T48').value).toBe('Stadt Bremen');
      await waitFor(async () => expect((await zeile()).issuedBy).toBe('Stadt Kiel'));
      await act(async () => {});
      expect(behoerde('L02X00T48').value).toBe('Stadt Bremen');
      rerender(await seite());
      expect(behoerde('L02X00T48').value).toBe('Stadt Bremen');
    }, 30_000);

    it('zeigt den Grund einer Abweisung nicht neben einem fremden Stand', async () => {
      const { rerender } = render(await seite());
      const grund = () => screen.queryByText(/^Das Ausstellungsdatum darf nicht in der Zukunft/);
      const speichern = async () => {
        const ausgestellt = screen
          .getAllByLabelText<HTMLInputElement>('Ausgestellt am')
          .find((input) => !input.form?.querySelector('[name="replacementMode"]'))!;
        fireEvent.change(ausgestellt, { target: { value: '2099-01-01' } });
        await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      };
      await klicken(imAusweis('Bearbeiten'));
      await speichern();
      expect(grund()).toBeTruthy();
      // Beim selben Stand bleibt er stehen.
      rerender(await seite());
      expect(grund()).toBeTruthy();
      await owner.gwgIdDocument.updateMany({
        where: { beneficialOwnerSubjectId: ownerId },
        data: { number: 'L09X00T99' },
      });
      rerender(await seite());
      expect(nummer().value).toBe('L09X00T99');
      expect(grund()).toBeNull();
    }, 30_000);

    it('behält die offene Nummer, wenn die wirtschaftliche Berechtigung endet', async () => {
      await vertretungGeben();
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      await klicken(knopf('Rolle(n)', 'Bearbeiten'));
      await absenden(knopf('Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt'));
      rerender(await seite());
      // Der Ausweis steht jetzt unter „Nicht zugeordnete Nachweise“, dort weiter geöffnet.
      expect(nummer().closest('details.details-box')?.textContent).toMatch(/^Nicht zugeordnete/);
      expect(karte('L03X00T49').getByRole('button', { name: 'Abbrechen' })).toBeTruthy();
      expect(nummer().value).toBe('L03X00T49');
      const person = nummer().form!.querySelector<HTMLSelectElement>('[name="subjectKey"]')!;
      expect(person.value).toBe('');
      fireEvent.change(person, { target: { value: person.options[1]!.value } });
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect(await zeile()).toMatchObject({
        number: 'L03X00T49',
        representativeSubjectId: expect.any(String),
      });
    }, 30_000);

    // Gezeigt wurde wieder der alte Geburtsort, bestätigt aber gegen den neuen.
    it.each([
      ['nach dem Speichern', true],
      ['während des Speicherns', false],
    ])(
      'bestätigt gegen den gezeigten Geburtsort, wenn %s ein älterer Stand eintrifft',
      async (_fall, abwarten) => {
        const { rerender } = render(await seite());
        const ueberholt = await seite();
        await klicken(knopf('Allgemeine Angaben', 'Bearbeiten'));
        fireEvent.change(bereich('Allgemeine Angaben').getByLabelText('Geburtsort'), {
          target: { value: 'Hamburg' },
        });
        const speichern = knopf('Allgemeine Angaben', /speichern$/i);
        if (abwarten) await absenden(speichern);
        else fireEvent.click(speichern);
        rerender(ueberholt);
        await waitFor(() =>
          expect(bereich('Allgemeine Angaben').getByText('Hamburg')).toBeTruthy(),
        );
        expect(bereich('Allgemeine Angaben').queryByText('Berlin')).toBeNull();
        await bestaetigen();
        expect((await zeile()).verifiedAt).not.toBeNull();
        rerender(await seite());
        expect(bereich('Allgemeine Angaben').getByText('Hamburg')).toBeTruthy();
        expect(karte().getByText('Angaben bestätigt')).toBeTruthy();
      },
      30_000,
    );

    it('speichert ihn, nachdem die Rechtsträger-Angaben den Namen der Vertretung angeglichen haben', async () => {
      // Altbestand: Die Vertretung heißt anders als die verknüpfte Person.
      const { id } = await vertretungGeben();
      await owner.gwgRepresentative.update({
        where: { id },
        data: { fullName: 'Max Mustermann' },
      });
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { beneficialOwnerSubjectId: null, representativeSubjectId: id },
      });
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          legalForm: 'GmbH',
          registerNumber: 'HRB 1',
          registerAuthority: 'AG Berlin',
          ownershipStructureNotes: 'Eine Gesellschafterin',
          representativeNames: ['Max Mustermann'],
        },
      });
      render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });
      fireEvent.change(screen.getByLabelText('Registernummer'), { target: { value: 'HRB 7' } });
      await absenden(
        screen.getByRole('button', { name: 'Rechtsträger-Angaben speichern', hidden: true }),
      );
      expect(screen.getByText(/^Rechtsträger-Angaben gespeichert/)).toBeTruthy();
      expect((await owner.gwgRepresentative.findUniqueOrThrow({ where: { id } })).fullName).toBe(
        'Anna Muster',
      );
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect(screen.queryByText(/zwischenzeitlich geändert/)).toBeNull();
      expect((await zeile()).number).toBe('L03X00T49');
    }, 30_000);

    it('löst keinen Ausweis, den inzwischen jemand bestätigt hat', async () => {
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      const verifiedAt = await fremdBestaetigen();
      await absenden(karte().getByRole('button', { name: /^Falschen Upload/, hidden: true }));
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      expect(await zeile()).toMatchObject({ verifiedAt });
      rerender(await seite());
      const grund = karte().getByText(/^Ein betroffener Ausweis wurde geändert/);
      expect(grund.closest('details:not([open])')).toBeNull();
    }, 30_000);

    it('nennt den Grund, wenn der Satz inzwischen voll ist und das Formular verschwindet', async () => {
      await belegAnlegen('Rückseite');
      const { rerender } = render(await seite());
      await klicken(imAusweis('Bearbeiten'));
      await ausweisVon({ beneficialOwnerSubjectId: ownerId }, 'Anna Muster', {
        documentSetId: setId,
      });
      await ergaenzen('Rückseite');
      expect(karte().getByText(/^Ein betroffener Ausweis wurde geändert/)).toBeTruthy();
      expect(await owner.gwgIdDocument.count({ where: { documentSetId: setId } })).toBe(2);
      rerender(await seite());
      expect(karte().getByText(/bereits die maximal zulässigen zwei Dateien/)).toBeTruthy();
      expect(meldungOben()).toMatch(/^Anna Muster: Ein betroffener Ausweis wurde geändert/);

      // Mit einer gelösten Datei ist wieder Platz; die geschlossene Meldung kommt nicht zurück.
      fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
      await absenden(loesenKnoepfe()[0]!);
      expect(await dateienImSatz()).toBe(1);
      rerender(await seite());
      expect(karte().getByText('Vorder-/Rückseite ergänzen')).toBeTruthy();
      expect(screen.queryByText(/Ein betroffener Ausweis wurde geändert/)).toBeNull();
    }, 30_000);

    it('ersetzt ihn nur für die Person, der er gehört', async () => {
      await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', ownershipPct: '50' },
      });
      render(await seite());
      await klicken(karte().getAllByRole('button', { name: 'Ausweis ersetzen', hidden: true })[0]!);
      const ersatz = document.querySelector<HTMLFormElement>(
        'form:has(input[name="replaceDocumentSetId"])',
      )!;
      expect(new FormData(ersatz).get('subjectKey')).toBe(`owner:${ownerId}`);
      expect(ersatz.querySelector('select[name="subjectKey"]')).toBeNull();
      expect(within(ersatz).getByText(/^Anna Muster/)).toBeTruthy();
      expect(within(ersatz).queryByText(/Erika Beispiel/)).toBeNull();
    });

    it('behält die offene Ausweisnummer, wenn die Person wirtschaftlich berechtigt wird', async () => {
      const { id: vertreterId } = await owner.gwgRepresentative.create({
        data: {
          gwgCheckId: checkId,
          fullName: 'Max Mustermann',
          birthDate: new Date('1980-01-01T00:00:00.000Z'),
          birthPlace: 'Berlin',
          nationality: 'DE',
          residence: 'Marktplatz 1, 10115 Berlin',
          isPep: false,
          position: 0,
        },
      });
      const maxSatz = await ausweisVon({ representativeSubjectId: vertreterId }, 'Max Mustermann', {
        number: 'L02X00T48',
        verifiedAt: new Date(),
      });
      const { rerender } = render(await seite());
      await klicken(karte('L02X00T48').getByRole('button', { name: 'Bearbeiten', hidden: true }));
      fireEvent.change(nummer(), { target: { value: 'L03X00T49' } });

      const rollen = () =>
        within(
          screen
            .getAllByText('Rolle(n)', { selector: 'summary span' })
            .map((titel) => titel.closest<HTMLElement>('details')!)
            .find((box) => box.parentElement!.closest('details')?.textContent?.startsWith('Max'))!,
        );
      await klicken(rollen().getByRole('button', { name: 'Bearbeiten', hidden: true }));
      fireEvent.click(rollen().getByLabelText('Wirtschaftlich berechtigt'));
      await absenden(rollen().getByRole('button', { name: 'Doppelrolle speichern', hidden: true }));
      expect((await zeile(maxSatz)).verifiedAt).toBeNull();
      expect(nummer().value).toBe('L03X00T49');
      rerender(await seite());
      expect(nummer().value).toBe('L03X00T49');
      await absenden(screen.getByRole('button', { name: 'Angaben speichern', hidden: true }));
      expect(await zeile(maxSatz)).toMatchObject({ number: 'L03X00T49', verifiedAt: null });
    }, 30_000);

    it('folgt der Person, wenn ihre Vertretung inzwischen anderswo endete', async () => {
      const { id } = await vertretungGeben();
      const { rerender } = render(await seite());
      await owner.gwgRepresentative.delete({ where: { id } });
      await bestaetigen();
      expect(karte().getByText(/gehört nicht mehr zu den erfassten/)).toBeTruthy();
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      rerender(await seite());
      await bestaetigen();
      expect(await zeile()).toMatchObject({
        beneficialOwnerSubjectId: ownerId,
        verifiedAt: expect.any(Date),
      });
    }, 30_000);

    it('bleibt bestätigt, wenn die eben bestätigte Person ihre Vertretung verliert', async () => {
      await vertretungGeben();
      const { rerender } = render(await seite());
      await bestaetigen();
      rerender(await seite());
      await klicken(knopf('Rolle(n)', 'Bearbeiten'));
      fireEvent.click(bereich('Rolle(n)').getByLabelText('Gesetzliche Vertretung'));
      await absenden(knopf('Rolle(n)', 'Rollen speichern'));
      for (const stand of ['Browser', 'Seite']) {
        if (stand === 'Seite') rerender(await seite());
        expect(karte().getByText('Angaben bestätigt'), stand).toBeTruthy();
        expect(karte().queryByText(/Ungespeicherte Änderungen/), stand).toBeNull();
      }
      expect((await zeile()).verifiedAt).not.toBeNull();
    }, 30_000);

    it('zeigt eine anderswo erfasste Person mit ihrem bestätigten Ausweis richtig an', async () => {
      const { rerender } = render(await seite());
      const erika = await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', ownershipPct: '50' },
      });
      await ausweisVon({ beneficialOwnerSubjectId: erika.id }, 'Erika Beispiel', {
        number: 'L02X00T48',
        verifiedAt: new Date(),
      });
      rerender(await seite());
      expect(kopf('L02X00T48')).toMatch(/^Erika Beispiel ·/);
      expect(karte('L02X00T48').getByText('Angaben bestätigt')).toBeTruthy();
      expect(karte('L02X00T48').queryByText(/Ungespeicherte Änderungen/)).toBeNull();
    });

    it('schlägt für den Ausweis einer entfernten Person keine andere vor', async () => {
      await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Max Mustermann', ownershipPct: '50' },
      });
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { beneficialOwnerSubjectId: null },
      });
      await owner.gwgBeneficialOwner.delete({ where: { id: ownerId } });
      render(await seite());
      expect(kopf()).toMatch(/^Anna Muster ·/);
      fireEvent.click(karte().getByRole('button', { name: 'Bearbeiten', hidden: true }));
      expect(karte().getByLabelText<HTMLSelectElement>('Identifizierte Person').value).toBe('');
    });

    it('wertet Leerzeichen am Rand gespeicherter Angaben nicht als Änderung', async () => {
      await owner.gwgIdDocument.updateMany({
        where: { documentSetId: setId },
        data: { number: 'L01X00T47 ', issuedBy: ' Stadt Berlin' },
      });
      render(await seite());
      await bestaetigen();
      expect((await zeile()).verifiedAt).not.toBeNull();
    });
  });
});
