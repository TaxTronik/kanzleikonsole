// Modul-Einstellungen: Mailtexte zu Vollmachten und Rechnungen stehen nur in der
// Vorlagenverwaltung; das Formular verweist darauf und bietet keine eigenen Felder.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('../actions', () => ({ saveModulesAction: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  unstable_rethrow: () => undefined,
  unstable_isUnrecognizedActionError: () => false,
}));

import { moduleConfigFromSetting } from '@/server/settings/modules';
import { ModulesForm } from '../modules-form';

it('verweist für Mailtexte auf die E-Mail-Vorlagen', () => {
  const html = renderToStaticMarkup(
    <ModulesForm initial={moduleConfigFromSetting(undefined)} revision="stand" />,
  );
  expect(html).not.toContain('<textarea');
  expect(html).not.toContain('Begleittext');
  expect(html.match(/href="\/staff\/admin\/email-templates"/g)).toHaveLength(2);
});
