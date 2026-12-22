// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Verweist ein Schritt auf eine deaktivierte Vorlage, benennt der Editor das;
// „Inline-Felder verwenden“ wäre falsch, die Ausführung lehnt den Schritt ab.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../actions', () => ({ saveTemplateAction: vi.fn() }));

import { TemplateEditor } from '../editor';

const auswahl = (
  kind: 'CLIENT_REQUEST' | 'CLIENT_FORM' | 'CLIENT_EMAIL',
  key: string,
  id: string,
) => {
  const vorlagen = [{ id: 'aktiv', name: 'Unterlagen', category: null }];
  render(
    <TemplateEditor
      templateId="ablauf-1"
      revision="stand"
      initialDescription=""
      initialDefaultSkillId=""
      initialSteps={[
        {
          title: 'Schritt',
          description: '',
          dueAfterDays: null,
          skillId: '',
          kind,
          config: { [key]: id },
          n8nEvent: '',
        },
      ]}
      skills={[]}
      formTemplates={vorlagen}
      requestTemplates={vorlagen}
      emailTemplates={vorlagen}
    />,
  );
  return screen.getByLabelText<HTMLSelectElement>(
    {
      CLIENT_REQUEST: /Anforderungs-Vorlage/,
      CLIENT_FORM: /Formularvorlage/,
      CLIENT_EMAIL: /E-Mail-Vorlage/,
    }[kind],
  ).selectedOptions[0]!.textContent;
};

describe('Vorlagenauswahl eines Schritts', () => {
  it.each([
    ['CLIENT_REQUEST', 'requestTemplateId'],
    ['CLIENT_FORM', 'formTemplateId'],
    ['CLIENT_EMAIL', 'emailTemplateId'],
  ] as const)('%s: benennt eine nicht verfügbare Vorlage', (kind, key) => {
    expect(auswahl(kind, key, 'deaktiviert')).toBe('Nicht verfügbare Vorlage (bitte ersetzen)');
  });

  it.each([
    ['CLIENT_REQUEST', 'requestTemplateId'],
    ['CLIENT_FORM', 'formTemplateId'],
    ['CLIENT_EMAIL', 'emailTemplateId'],
  ] as const)('%s: zeigt die gewählte aktive Vorlage', (kind, key) => {
    expect(auswahl(kind, key, 'aktiv')).toBe('Unterlagen');
    expect(screen.queryByText(/Nicht verfügbare Vorlage/)).toBeNull();
  });
});
