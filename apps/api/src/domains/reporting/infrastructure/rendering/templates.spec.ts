import { renderDocumentHtml } from './templates';

describe('document HTML rendering', () => {
  it('escapes cover text and table of contents labels and gives repeated headings independent anchors', () => {
    const html = renderDocumentHtml(
      'Finance < Q2',
      '## `Threshold < 10`\n\n## `Threshold < 10`',
    );
    expect(html).toContain('<title>Finance &lt; Q2</title>');
    expect(html).toContain(
      'href="#section-1-threshold-10">Threshold &lt; 10</a>',
    );
    expect(html).toContain(
      'href="#section-2-threshold-10">Threshold &lt; 10</a>',
    );
    expect(html).toContain('id="section-2-threshold-10"');
    expect(html).not.toContain('>Threshold < 10<');
  });

  it('restricts generated links to absolute HTTPS and keeps images as text', () => {
    const html = renderDocumentHtml(
      'Preview',
      [
        '## Evidence',
        '![Diagram](https://example.invalid/image.png)',
        '[local report](file:///example.txt)',
        '[insecure link](http://example.invalid/report)',
        '[reference](https://example.invalid/reference)',
      ].join('\n\n'),
      { preview: true },
    );
    expect(html).toContain('Diagram');
    expect(html).toContain('href="https://example.invalid/reference"');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="file:');
    expect(html).not.toContain('href="http:');
    expect(html).not.toContain('<script');
    expect(html).toContain("default-src 'none'");
  });
});
