// Seitennavigation zu einer geladenen Liste: erst ab der zweiten Seite, mit den
// übrigen Angaben der Adresse und eigenem Seitenparameter je Liste.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ListPageNav } from '../offset-pagination';

const liste = (page: number, totalCount: number) => ({ page, pageSize: 25, totalCount });

it('entfällt, solange alles auf eine Seite passt', () => {
  expect(renderToStaticMarkup(<ListPageNav list={liste(1, 25)} basePath="/liste" />)).toBe('');
});

it('nennt den Umfang und behält Filter und die Seite der anderen Liste', () => {
  const html = renderToStaticMarkup(
    <ListPageNav
      list={liste(2, 60)}
      basePath="/liste"
      query={{ q: ['Muster', 'zweiter'], leer: '', antraege: '3', meldungen: '9' }}
      pageParam="meldungen"
      label="Seiten der Meldungen"
    />,
  );
  expect(html).toContain('26–50 von 60');
  expect(html).toContain('aria-label="Seiten der Meldungen"');
  expect(html).toContain('href="/liste?q=Muster&amp;antraege=3"');
  expect(html).toContain('href="/liste?q=Muster&amp;antraege=3&amp;meldungen=3"');
});
