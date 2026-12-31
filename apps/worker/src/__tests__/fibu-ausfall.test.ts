// Ausfall oder Ablehnung (Fachkatalog: FIBU-DIENST-001). Ein nicht zugelassener
// Zugang trifft jeden Gegenstand gleich: Er beendet den Lauf und gilt nie als
// Ablehnung des einzelnen Belegs oder Mandanten.

import { describe, expect, it } from 'vitest';
import {
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuNichtZugelassen,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import { beendetLauf, istAusfall } from '../fibu/ausfall';

describe('istAusfall und beendetLauf', () => {
  it.each([
    new FibuNichtZugelassen({ status: 403, code: 'ZUGANG_NICHT_ZUGELASSEN' }),
    new FibuNichtAuthentifiziert({ status: 401, code: 'NICHT_AUTHENTIFIZIERT' }),
    new FibuNichtVerfuegbar('TRANSPORT'),
  ])('$name: Ausfall, der erste beendet den Lauf', (fehler) => {
    expect(istAusfall(fehler)).toBe(true);
    expect(beendetLauf(fehler, 1)).toBe(true);
  });

  it('ein 503 des Dienstes beendet den Lauf erst mehrmals in Folge', () => {
    const fehler = new FibuNichtVerfuegbar('STATUS', { status: 503 });
    expect(istAusfall(fehler)).toBe(true);
    expect(beendetLauf(fehler, 1)).toBe(false);
    expect(beendetLauf(fehler, 3)).toBe(true);
  });

  it.each([
    new FibuUngueltig({}, { status: 400 }),
    new FibuNichtGefunden({ status: 404 }),
    new FibuKonflikt({ status: 409 }),
  ])('$name betrifft nur den einzelnen Gegenstand', (fehler) => {
    expect(istAusfall(fehler)).toBe(false);
  });
});
