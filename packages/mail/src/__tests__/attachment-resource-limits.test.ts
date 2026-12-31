// Fachkatalog: MAIL-INBOX-001
import { expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ pruefePdf: vi.fn() }));
vi.mock('@taxtronik/lesedienst', async () => ({
  ...(await import('@taxtronik/lesedienst/fehler')),
  pruefePdf: m.pruefePdf,
}));
vi.mock('@taxtronik/storage', () => ({
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  detectMimeFromMagicBytes: () => 'application/pdf',
}));
import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import { classifyInboundAttachment } from '../attachments';

it('blocks a PDF beyond time or memory limits with a generic reason', async () => {
  const bytes = Buffer.from('%PDF');
  m.pruefePdf.mockRejectedValue(new LesedienstFehler('zu-umfangreich', 'synthetic-private-detail'));
  const { blocked } = await classifyInboundAttachment(bytes);
  expect(m.pruefePdf).toHaveBeenCalledWith(bytes);
  expect(blocked).toContain('Ressourcenlimits');
  expect(blocked).not.toContain('synthetic-private');
});
