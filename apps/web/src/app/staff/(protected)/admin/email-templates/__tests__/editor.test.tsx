// @vitest-environment jsdom
// TCMS Stufe 4: System-Vorlagen der Mitteilungen des Tax-CMS in der
// Vorlagenverwaltung – Slugs sichtbar (auch ohne eigene Fassung der Kanzlei)
// und Platzhalter erklärt, einschließlich des Hinweises zum Code.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../actions', () => ({
  saveEmailTemplateAction: vi.fn(),
  deleteEmailTemplateAction: vi.fn(),
}));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: vi.fn(), noticeDialog: vi.fn() }));

import { TCMS_VORLAGEN_PLATZHALTER } from '@taxtronik/mail/tcms-vorlagen';
import {
  RECHNUNG_MAIL_VORLAGEN,
  RECHNUNG_VORLAGEN_PLATZHALTER,
} from '@taxtronik/mail/rechnung-vorlagen';
import { renderTemplate } from '@taxtronik/mail';
import { saveEmailTemplateAction } from '../actions';
import { EmailTemplateEditor } from '../editor';
import { SYSTEM_STANDARD } from '../system-vorlagen';

afterEach(() => cleanup());

const CODE = SYSTEM_STANDARD.find((v) => v.slug === 'tcms-freigabe-code')!;

describe('E-Mail-Vorlagen: System-Vorlagen des Tax-CMS', () => {
  it('zeigt fehlende System-Slugs mit Standardtext und ihren Platzhaltern', () => {
    render(
      <EmailTemplateEditor
        instanzName="Muster Steuerberatung"
        initial={[]}
        systemStandard={[CODE]}
      />,
    );
    const bereich = screen.getByRole('region', { name: 'System-Vorlagen mit Standardtext' });
    expect(bereich.textContent).toContain('System · tcms-freigabe-code');
    expect(bereich.textContent).toContain('Tax-CMS: Bestätigungscode');
    for (const p of TCMS_VORLAGEN_PLATZHALTER['tcms-freigabe-code']) {
      expect(bereich.textContent).toContain(`{{${p.name}}}`);
    }
    expect(bereich.textContent).toContain('nie im Betreff');
    // E21 (Fachkatalog: TENANT-DISPLAY-NAME-001): Name der Instanz statt „Ihre Kanzlei“.
    expect(bereich.textContent).toContain(
      'Für diese Anlässe hat Muster Steuerberatung keine eigene Vorlage',
    );
    expect(bereich.textContent).toContain('{{tenant.name}}');
    expect(bereich.textContent).not.toContain('Ihre Kanzlei');
  });

  it('erklärt beim Bearbeiten einer TCMS-System-Vorlage ihre Platzhalter', () => {
    render(
      <EmailTemplateEditor
        instanzName="Muster Steuerberatung"
        initial={[
          {
            id: '11111111-1111-4111-8111-111111111111',
            slug: 'tcms-freigabe-angefordert',
            name: 'Tax-CMS: Freigabe angefordert',
            category: 'System',
            subject: 'Freigabe angefordert: {{freigabe.titel}}',
            bodyMd: 'Text',
            active: true,
          },
        ]}
      />,
    );
    expect(screen.queryByText('Platzhalter dieser System-Vorlage')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'E-Mail-Vorlage „Tax-CMS: Freigabe angefordert“ bearbeiten',
      }),
    );
    const liste = document.getElementById('email-template-placeholders');
    expect(liste?.textContent).toContain('{{freigabe.hinweis}}');
    expect(liste?.textContent).toContain('{{link}}');
    expect(liste?.textContent).not.toContain('{{code}}');
  });

  it('zeigt bei eigenen Vorlagen ohne Slug keine System-Platzhalter', () => {
    render(
      <EmailTemplateEditor
        instanzName="Muster Steuerberatung"
        initial={[
          {
            id: '22222222-2222-4222-8222-222222222222',
            slug: null,
            name: 'Erinnerung Belege',
            category: null,
            subject: 'Belege',
            bodyMd: 'Text',
            active: true,
          },
        ]}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'E-Mail-Vorlage „Erinnerung Belege“ bearbeiten' }),
    );
    expect(document.getElementById('email-template-placeholders')).toBeNull();
    expect(screen.queryByRole('region', { name: 'System-Vorlagen mit Standardtext' })).toBeNull();
  });
});

describe('E-Mail-Vorlagen: Rechnungen', () => {
  it('legt aus dem Standardtext eine eigene Fassung mit System-Slug an', async () => {
    vi.mocked(saveEmailTemplateAction).mockResolvedValue({ ok: true });
    render(
      <EmailTemplateEditor
        instanzName="Muster Steuerberatung"
        initial={[]}
        systemStandard={SYSTEM_STANDARD}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Text von „Rechnung versendet“ anpassen' }));
    const standard = RECHNUNG_MAIL_VORLAGEN['invoice-sent'];
    const feld = screen.getByLabelText<HTMLTextAreaElement>('Mail-Text (Markdown)');
    expect(feld.value).toBe(standard.bodyMd);
    fireEvent.change(feld, { target: { value: 'Rechnung {{invoice.number}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(saveEmailTemplateAction).toHaveBeenCalledTimes(1));
    expect(saveEmailTemplateAction).toHaveBeenCalledWith({
      id: null,
      slug: 'invoice-sent',
      name: 'Rechnung versendet',
      category: 'Rechnung',
      subject: standard.subject,
      bodyMd: 'Rechnung {{invoice.number}}',
      active: true,
    });
  });

  it('erklärt bei eigenen Vorlagen der Kategorie „Rechnung“ die Platzhalter', () => {
    render(<EmailTemplateEditor instanzName="Muster Steuerberatung" initial={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Vorlage' }));
    expect(screen.queryByText('Platzhalter für Rechnungen')).toBeNull();
    fireEvent.change(screen.getByLabelText('Kategorie'), { target: { value: 'Rechnung' } });
    expect(document.getElementById('email-template-placeholders')?.textContent).toContain(
      '{{invoice.total}}',
    );
  });

  it('nennt bei der Vollmacht nur die Bedeutung ihrer eigenen Platzhalter', () => {
    render(
      <EmailTemplateEditor
        instanzName="Muster Steuerberatung"
        initial={[]}
        systemStandard={SYSTEM_STANDARD}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Text von „Vollmacht zur Signatur“ anpassen' }),
    );
    const feld = screen.getByLabelText('Mail-Text (Markdown)');
    const hinweis = document.getElementById(feld.getAttribute('aria-describedby')!);
    expect(hinweis?.textContent).toContain('{{client.name}} – Name der Kanzlei');
    expect(hinweis?.textContent).toContain('{{tenant.name}}');
    expect(document.body.textContent).not.toContain('Mandantennamen ersetzt');
  });

  it('verwirft die Meldung einer abgelehnten Eingabe beim Abbrechen', async () => {
    vi.mocked(saveEmailTemplateAction).mockResolvedValue({
      ok: false,
      error: 'Name bereits vergeben.',
    });
    render(<EmailTemplateEditor instanzName="Muster Steuerberatung" initial={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Vorlage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await screen.findByText('Name bereits vergeben.');
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['invoice-sent', 'invoice-storno'] as const)(
    'erklärt jeden Platzhalter des Standardtexts (%s)',
    (slug) => {
      const { subject, bodyMd } = RECHNUNG_MAIL_VORLAGEN[slug];
      const erklaert = new Set(RECHNUNG_VORLAGEN_PLATZHALTER[slug].map((p) => p.name));
      const benutzt = [...`${subject} ${bodyMd}`.matchAll(/{{([\w.]+)}}/g)].map((m) => m[1]!);
      expect(benutzt.filter((name) => !erklaert.has(name))).toEqual([]);
      expect(renderTemplate(subject, {})).not.toContain('{{');
    },
  );
});
