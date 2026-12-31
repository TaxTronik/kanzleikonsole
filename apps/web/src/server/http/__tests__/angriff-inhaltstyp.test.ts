// Next liest einen Action-Aufruf nur dann als Formular, wenn der Inhaltstyp genau
// `application/x-www-form-urlencoded` lautet (server-action-request-meta.js); jede andere
// Schreibweise liest es als JSON. Die Prüfung muss dieselbe Grenze ziehen, sonst gilt für das
// JSON keine: 2 MB hielten Portal und Kanzlei ohne Anmeldung bis zu 1,3 Sekunden an.
import { describe, expect, it } from 'vitest';
import { MAX_JSON_EINTRAEGE } from '@/lib/anfragegrenzen';
import { pruefeInhalt } from '../anfragepruefung';

const AUFRUF = { 'next-action': 'a'.repeat(42) };
const ZU_VIEL = Buffer.from(
  `[${Array(MAX_JSON_EINTRAEGE + 1)
    .fill('{}')
    .join(',')}]`,
);

describe('Angriff: Action-Aufruf mit abweichend geschriebenem Formulartyp', () => {
  it.each([
    'text/plain;charset=UTF-8',
    'application/x-www-form-urlencoded; charset=utf-8',
    'application/x-www-form-urlencoded;',
    'Application/X-WWW-Form-Urlencoded',
    'application/x-www-form-urlencoded-x',
  ])('%s: zu viele Einträge werden abgelehnt', (typ) => {
    expect(pruefeInhalt({ ...AUFRUF, 'content-type': typ }, ZU_VIEL)).not.toBeNull();
  });
});
