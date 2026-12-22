// Fachkatalog: DOC-UPLOAD-JOURNAL-001, PORTAL-INBOX-SUBMISSION-001 (Entwurf)
// Eine unterbrochene Übernahme zeigt Titel und Dokumenttyp des ersten Versuchs
// und sendet genau diese; nur eine neue Übernahme ist frei wählbar.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('../actions', () => ({
  acceptInboxAttachmentAction: vi.fn(),
  rejectInboxAttachmentAction: vi.fn(),
}));

import { InboxAttachmentReview } from '../attachment-review';

const TYPE_ID = '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';

function render(begun: Parameters<typeof InboxAttachmentReview>[0]['begun']): string {
  return renderToStaticMarkup(
    <InboxAttachmentReview
      attachmentId="7a2b3c4d-5e6f-4a7b-9c8d-0e1f2a3b4c5d"
      defaultTitle="scan_0815.pdf"
      begun={begun}
      documentTypes={[{ id: TYPE_ID, name: 'Kontoauszug' }]}
    />,
  );
}

const field = (html: string, name: string) =>
  html.match(new RegExp(`<(?:input|select)[^>]*name="${name}"[^>]*>`))?.[0];

describe('Übernahme einer Portal-Anlage', () => {
  it('schlägt für eine neue Übernahme den Dateinamen vor und lässt den Typ wählen', () => {
    const html = render(null);
    expect(field(html, 'title')).toContain('value="scan_0815.pdf"');
    expect(field(html, 'title')).not.toContain('readOnly');
    expect(field(html, 'documentTypeId')).toMatch(/^<select/);
    expect(html).toContain('>Übernehmen</button>');
  });

  it('legt eine begonnene Übernahme auf Titel und Typ des ersten Versuchs fest', () => {
    const html = render({
      title: 'Kontoauszug Mai',
      documentTypeId: TYPE_ID,
      documentTypeName: 'Kontoauszug',
    });
    expect(field(html, 'title')).toContain('value="Kontoauszug Mai"');
    expect(field(html, 'title')).toMatch(/readonly/i);
    expect(field(html, 'documentTypeId')).toContain('type="hidden"');
    expect(field(html, 'documentTypeId')).toContain(`value="${TYPE_ID}"`);
    expect(html).not.toContain('scan_0815.pdf');
    expect(html).toContain('>Übernahme fortsetzen</button>');
    expect(html).toContain('>Ablehnen</button>');
  });
});
