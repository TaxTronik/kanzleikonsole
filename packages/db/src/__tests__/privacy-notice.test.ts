// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIVACY_CONFIG, renderPrivacyNotice } from '../privacy-notice';

const hinweis = (responsibleBody: string, supervisoryAuthority: string) =>
  renderPrivacyNotice({
    kanzleiName: 'Musterkanzlei',
    config: { ...DEFAULT_PRIVACY_CONFIG, responsibleBody, supervisoryAuthority },
    providers: [],
  });

describe('renderPrivacyNotice', () => {
  // Das Onboarding bindet die Einwilligung an den Hash dieses Textes.
  it('ergibt für ältere Angaben mit CRLF denselben Text wie nach erneutem Speichern', () => {
    const neu = hinweis('Musterkanzlei\nMarktplatz 1', 'Aufsicht\nBerlin');
    expect(hinweis('Musterkanzlei\r\nMarktplatz 1', 'Aufsicht\r\nBerlin')).toBe(neu);
    expect(neu).toContain('Musterkanzlei\nMarktplatz 1');
    expect(hinweis('Musterkanzlei\nMarktplatz 2', 'Aufsicht\nBerlin')).not.toBe(neu);
  });
});
