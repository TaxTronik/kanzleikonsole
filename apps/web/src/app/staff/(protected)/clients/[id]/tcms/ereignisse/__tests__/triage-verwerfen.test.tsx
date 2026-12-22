// @vitest-environment jsdom
// Fachkatalog: TCMS-DIENST-001
// „verwerfen“ sitzt im Auswahlformular „Folgen anlegen“, sein Dialog hängt per
// Portal am body. React reicht dessen Submit im Komponentenbaum weiter; das
// umgebende Formular legte dadurch alle angekreuzten Folgen ohne Klick an.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

const h = vi.hoisted(() => ({ anlegen: vi.fn(), verwerfen: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../actions', () => ({
  ereignisAbschliessenAction: vi.fn(),
  ereignisInPruefungNehmenAction: vi.fn(),
  ereignisVerwerfenAblehnenAction: vi.fn(),
  ereignisVerwerfenBeantragenAction: vi.fn(),
  ereignisVerwerfenBestaetigenAction: vi.fn(),
  folgeErledigenAction: vi.fn(),
  folgeHinzufuegenAction: vi.fn(),
  folgenAnlegenAction: h.anlegen,
  folgeVerwerfenAction: h.verwerfen,
}));

import { TriagePanel } from '../triage';

type Props = ComponentProps<typeof TriagePanel>;

const folge = (id: string, art: Props['e']['folgen'][number]['art']) =>
  ({
    id,
    art,
    ziel: null,
    text: `Vorschlag ${id}`,
    status: 'VORGESCHLAGEN',
  }) as Props['e']['folgen'][number];

const ereignis = {
  id: 'e1',
  nummer: 'E-2026-0001',
  typ: 'SONSTIGES',
  titel: 'Neuer Marktplatz',
  beschreibung: 'Verkauf über einen weiteren Marktplatz.',
  quelle: 'MANUELL',
  status: 'IN_PRUEFUNG',
  ereignisDatum: '2026-12-01',
  gemeldetAm: '2026-12-02',
  gemeldetVon: null,
  anlagen: [],
  folgen: [folge('f1', 'HINWEIS'), folge('f2', 'HINWEIS'), folge('f3', 'FESTSTELLUNG_ANLEGEN')],
  verwerfenAntrag: null,
  verwerfen: null,
  verlauf: [],
  meldung: null,
  rechte: {
    abschliessen: { erlaubt: false, verweigerung: null },
    verwerfen: {
      beantragen: { erlaubt: false, verweigerung: null },
      bestaetigen: { erlaubt: false, verweigerung: null },
    },
  },
} as unknown as Props['e'];

function renderPanel() {
  render(
    <TriagePanel
      mandantId="m1"
      basis="/staff/clients/m1/tcms"
      link={(pfad) => pfad}
      e={ereignis}
      ctx={{ heute: '2026-12-22', risiken: [], kontrollen: [] } as unknown as Props['ctx']}
      namen={{ name: () => 'Anna Muster' } as unknown as Props['namen']}
      personen={{ optionen: [], berufstraeger: null, hauptbearbeitung: null }}
      sperre={null}
      eigeneId="s1"
      standardFrist="2027-01-15"
    />,
  );
}

beforeEach(() => {
  h.anlegen.mockReset().mockResolvedValue({ ok: true });
  h.verwerfen.mockReset().mockResolvedValue({ ok: true });
});

it('Verwerfen einer Folge löst genau diese eine Aktion aus', async () => {
  renderPanel();
  fireEvent.click(screen.getAllByRole('button', { name: 'verwerfen' })[2]!);
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Begründung'), {
    target: { value: 'Der Vorschlag passt nicht zu diesem Mandanten.' },
  });
  await act(async () => {
    fireEvent.click(dialog.getByRole('button', { name: 'Verwerfen' }));
  });
  expect(h.verwerfen).toHaveBeenCalledOnce();
  expect(h.verwerfen.mock.calls[0]!.slice(0, 3)).toEqual(['m1', 'e1', 'f3']);
  expect(h.anlegen).not.toHaveBeenCalled();
});

it('„Ausgewählte Folgen anlegen“ sendet weiter die angekreuzten Folgen', async () => {
  renderPanel();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Ausgewählte Folgen anlegen' }));
  });
  expect(h.anlegen).toHaveBeenCalledOnce();
  expect((h.anlegen.mock.calls[0]![3] as FormData).getAll('folge')).toEqual(['f1', 'f2']);
  expect(h.verwerfen).not.toHaveBeenCalled();
});
