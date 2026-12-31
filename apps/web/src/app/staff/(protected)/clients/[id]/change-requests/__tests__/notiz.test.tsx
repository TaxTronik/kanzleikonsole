// @vitest-environment jsdom
// PS-2: Der Mandant liest die Notiz im Portal, auch bei einer Genehmigung. Das Feld
// sagt das, und zwar auch noch, wenn schon etwas darin steht.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ decide: vi.fn(async () => ({ ok: true })) }));
vi.mock('../actions', () => ({ decideChangeRequestAction: h.decide }));
import { ChangeRequestRow } from '../row';

afterEach(cleanup);

it('beschriftet die Notiz als im Portal sichtbar und sendet sie bei einer Genehmigung mit', async () => {
  render(<ChangeRequestRow requestId="antrag" clientId="mandant" />);
  const feld = screen.getByLabelText('Notiz an den Mandanten, im Portal sichtbar');
  fireEvent.change(feld, { target: { value: 'Übernommen, danke.' } });
  expect(screen.getByText('Notiz an den Mandanten, im Portal sichtbar')).toBeTruthy();
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Genehmigen' })));
  expect(h.decide).toHaveBeenCalledWith({
    requestId: 'antrag',
    clientId: 'mandant',
    approve: true,
    decisionNote: 'Übernommen, danke.',
  });
});

it('verlangt die Notiz bei einer Ablehnung, nicht bei einer Genehmigung', async () => {
  h.decide.mockClear();
  render(<ChangeRequestRow requestId="antrag" clientId="mandant" />);
  fireEvent.click(screen.getByRole('button', { name: 'Ablehnen' }));
  expect(screen.getByText('Bei Ablehnung bitte einen Grund angeben.')).toBeTruthy();
  expect(h.decide).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Genehmigen' })));
  expect(h.decide).toHaveBeenCalledWith(
    expect.objectContaining({ approve: true, decisionNote: null }),
  );
});
