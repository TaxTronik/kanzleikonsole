// Was der Wissenseditor speichert, zeigt die Anzeige als Inhalt und nicht als
// Rohtext: Maskierungen, Entitäten, Umbrüche, Schachtelung, Aufgabenlisten.
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../markdown';

describe('Zeilenelemente', () => {
  it.each([
    ['Muster &amp; Partner', '<p>Muster &amp; Partner</p>'],
    ['a &lt; b &gt; c &quot;d&quot;', '<p>a &lt; b &gt; c &quot;d&quot;</p>'],
    ['5&nbsp;€ &#8211; &#x20AC;', '<p>5\u00a0€ – €</p>'],
    ['&unbekannt; &#0; &#xD800;', '<p>&amp;unbekannt; &amp;#0; &amp;#xD800;</p>'],
    ['&amp;lt; bleibt', '<p>&amp;lt; bleibt</p>'],
    ['\\*kein Kursiv\\*, a\\_b, \\[x\\](y)', '<p>*kein Kursiv*, a_b, [x](y)</p>'],
    ['1986\\. war ein Jahr', '<p>1986. war ein Jahr</p>'],
    ['\\\\ und \\a', '<p>\\ und \\a</p>'],
  ])('löst Maskierungen und Entitäten auf: %s', (source, html) => {
    expect(renderMarkdown(source)).toBe(html);
  });

  it.each([
    ['Ablage: \\\\server\\freigabe\\_neu', '<p>Ablage: \\\\server\\freigabe\\_neu</p>'],
    ['C:\\Daten\\_alt\\x.pdf', '<p>C:\\Daten\\_alt\\x.pdf</p>'],
    ['C:\\\\Daten\\\\\\_alt', '<p>C:\\Daten\\_alt</p>'],
    ['https://example.test/_a_/b_c', '<p>https://example.test/_a_/b_c</p>'],
    ['Ort: ____Datum____', '<p>Ort: ____Datum____</p>'],
  ])('lässt Pfade, Adressen und Unterschriftslinien stehen: %s', (source, html) => {
    expect(renderMarkdown(source)).toBe(html);
  });

  it.each([
    ['Zeile 1  \nZeile 2', '<p>Zeile 1<br>Zeile 2</p>'],
    ['Zeile 1\\\nZeile 2', '<p>Zeile 1<br>Zeile 2</p>'],
    ['Zeile 1<br>Zeile 2<br/>Zeile 3', '<p>Zeile 1<br>Zeile 2<br>Zeile 3</p>'],
    ['Zeile 1\nZeile 2', '<p>Zeile 1 Zeile 2</p>'],
  ])('unterscheidet harten und weichen Umbruch: %j', (source, html) => {
    expect(renderMarkdown(source)).toBe(html);
  });

  it.each([
    ['***beides***', '<p><em><strong>beides</strong></em></p>'],
    ['**fett *und kursiv***', '<p><strong>fett <em>und kursiv</em></strong></p>'],
    ['**a *b* c**', '<p><strong>a <em>b</em> c</strong></p>'],
    ['*a **b** c*', '<p><em>a <strong>b</strong> c</em></p>'],
    ['**fett***kursiv*', '<p><strong>fett</strong><em>kursiv</em></p>'],
    ['~~**weg**~~', '<p><s><strong>weg</strong></s></p>'],
    ['_kursiv_ und snake_case_name', '<p><em>kursiv</em> und snake_case_name</p>'],
    ['2 * 3 * 4', '<p>2 * 3 * 4</p>'],
    ['**Titel:**Text', '<p><strong>Titel:</strong>Text</p>'],
    [
      '**[Link](https://example.test)**',
      '<p><strong><a href="https://example.test">Link</a></strong></p>',
    ],
    ['``a ` b``', '<p><code>a ` b</code></p>'],
  ])('kombiniert Auszeichnungen: %s', (source, html) => {
    expect(renderMarkdown(source)).toBe(html);
  });

  it('liest Linkziele mit Klammern, Titel und spitzen Klammern', () => {
    expect(renderMarkdown('[a](https://example.test/x_(y))')).toBe(
      '<p><a href="https://example.test/x_(y)">a</a></p>',
    );
    expect(renderMarkdown('[a](https://example.test "Zur \'Seite\'")')).toBe(
      '<p><a href="https://example.test" title="Zur &#39;Seite&#39;">a</a></p>',
    );
    expect(renderMarkdown('<https://example.test/a>')).toBe(
      '<p><a href="https://example.test/a">https://example.test/a</a></p>',
    );
  });

  it('macht aus aufgelösten Entitäten und Maskierungen nie HTML', () => {
    expect(renderMarkdown('&lt;img src=x onerror=alert(1)&gt;')).toBe(
      '<p>&lt;img src=x onerror=alert(1)&gt;</p>',
    );
    expect(renderMarkdown('&#60;script&#62; \\<script>')).toBe(
      '<p>&lt;script&gt; &lt;script&gt;</p>',
    );
    expect(renderMarkdown('[x](javascript:alert(1)) <javascript:alert(1)>')).toBe(
      '<p><a href="#">x</a> &lt;javascript:alert(1)&gt;</p>',
    );
    expect(renderMarkdown('[x](https://example.test "a" onclick="b")')).not.toContain(' onclick="');
    expect(renderMarkdown('![x&quot; onerror=&quot;y](https://example.test "&quot; z")')).toBe(
      '<p><img src="#" alt="x&quot; onerror=&quot;y" title="&amp;quot; z" loading="lazy"></p>',
    );
    expect(renderMarkdown('<br onclick=x> <u onclick=x>a</u>')).toBe(
      '<p>&lt;br onclick=x&gt; &lt;u onclick=x&gt;a&lt;/u&gt;</p>',
    );
  });
});

describe('Blöcke', () => {
  it('schachtelt Listen in beliebiger Mischung', () => {
    expect(renderMarkdown('- a\n  - b\n    1. c\n- d')).toBe(
      '<ul><li>a<ul><li>b<ol><li>c</li></ol></li></ul></li><li>d</li></ul>',
    );
    expect(renderMarkdown('1. a\n   - b\n2. c')).toBe(
      '<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>',
    );
  });

  it('hält Listen mit Leerzeilen, Folgezeilen und weiteren Absätzen zusammen', () => {
    expect(renderMarkdown('1. a\n\n2. b\n   weiter')).toBe('<ol><li>a</li><li>b weiter</li></ol>');
    expect(renderMarkdown('- a\n\n  zweiter Absatz\n- b')).toBe(
      '<ul><li><p>a</p><p>zweiter Absatz</p></li><li>b</li></ul>',
    );
    expect(renderMarkdown('- a\n\n  ```\n  x\n\n    y\n  ```')).toBe(
      '<ul><li>a<pre><code>x\n\n  y</code></pre></li></ul>',
    );
  });

  it('übernimmt die erste Nummer einer Liste', () => {
    expect(renderMarkdown('5. a\n6. b')).toBe('<ol start="5"><li>a</li><li>b</li></ol>');
    expect(renderMarkdown('1. a\nZwischentext\n2. b')).toBe(
      '<ol><li>a</li></ol>\n<p>Zwischentext</p>\n<ol start="2"><li>b</li></ol>',
    );
  });

  it('macht aus einem Datum am Zeilenanfang keine Liste', () => {
    expect(renderMarkdown('Frist bis zum\n15. Januar')).toBe('<p>Frist bis zum 15. Januar</p>');
  });

  it('zeigt Aufgabenlisten mit ihrem Stand', () => {
    expect(renderMarkdown('- [x] fertig\n- [ ] offen')).toBe(
      '<ul><li class="list-none"><input type="checkbox" disabled checked aria-label="Erledigt"> fertig</li>' +
        '<li class="list-none"><input type="checkbox" disabled aria-label="Offen"> offen</li></ul>',
    );
  });

  it.each([
    ['>25.000 € Umsatz', '<p>&gt;25.000 € Umsatz</p>'],
    ['Beteiligung\n>50 %', '<p>Beteiligung &gt;50 %</p>'],
    ['- >50 % Beteiligung', '<ul><li>&gt;50 % Beteiligung</li></ul>'],
    ['1. > 25.000 €', '<ol><li>&gt; 25.000 €</li></ol>'],
    ['- [ ] > EUR 600', null],
    ['Gewinn 100\n+ 5 Zuschlag', '<p>Gewinn 100 + 5 Zuschlag</p>'],
    ['+ 5 % Zuschlag', '<p>+ 5 % Zuschlag</p>'],
  ])('lässt Vergleichs- und Pluszeichen vor Beträgen stehen: %j', (source, html) => {
    if (html) expect(renderMarkdown(source)).toBe(html);
    else expect(renderMarkdown(source)).toContain('&gt; EUR 600</li>');
  });

  it('zeigt mehrteilige und geschachtelte Zitate', () => {
    expect(renderMarkdown('> a\n>\n> b')).toBe('<blockquote><p>a</p><p>b</p></blockquote>');
    expect(renderMarkdown('> a\n> > b\n>\n> - c')).toBe(
      '<blockquote>a<blockquote>b</blockquote><ul><li>c</li></ul></blockquote>',
    );
  });

  it('liest Tabellen mit Ausrichtung, maskierten Strichen und ungleichen Zeilen', () => {
    expect(renderMarkdown('| a | b |\n| :-- | --: |\n| x \\| y | **z** | über |')).toBe(
      '<table><thead><tr><th style="text-align: left">a</th><th style="text-align: right">b</th><th></th></tr></thead>' +
        '<tbody><tr><td style="text-align: left">x | y</td><td style="text-align: right"><strong>z</strong></td><td>über</td></tr></tbody></table>',
    );
  });

  it('schließt Codeblöcke erst mit einem gleich langen Zaun', () => {
    expect(renderMarkdown('````md\n```\nx\n```\n````')).toBe('<pre><code>```\nx\n```</code></pre>');
  });

  it('entfernt schließende Rauten und verträgt leere Überschriften', () => {
    expect(renderMarkdown('## Titel ##')).toBe('<h2>Titel</h2>');
    expect(renderMarkdown('# C#')).toBe('<h1>C#</h1>');
    expect(renderMarkdown('# ')).toBe('<h1></h1>');
  });

  it('beendet tief geschachtelte Eingaben und bewahrt ihren Text', () => {
    for (const source of [
      `${'> '.repeat(5_000)}Ende`,
      `${'- '.repeat(5_000)}Ende`,
      `${'*a '.repeat(5_000)}Ende${'*'.repeat(5_000)}`,
      `${'['.repeat(5_000)}Ende${'](x)'.repeat(5_000)}`,
      `${'<u>'.repeat(5_000)}Ende${'</u>'.repeat(5_000)}`,
    ]) {
      expect(renderMarkdown(source)).toContain('Ende');
    }
  });
});
