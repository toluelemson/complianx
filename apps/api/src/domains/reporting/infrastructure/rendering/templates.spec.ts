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

  it('includes trusted version metadata on the PDF cover', () => {
    const html = renderDocumentHtml(
      'Risk assessment',
      '- **Company:** Example from draft',
      {
        cover: {
          title: 'Risk assessment',
          systemName: 'Fictional screening assistant',
          companyName: 'Recorded organization',
          owner: 'Compliance team',
          version: 4,
          frameworkKey: 'risk-assessment',
          regulatoryContentVersion: null,
          templateVersion: '1.0.0',
          generatedAt: '2026-11-28T00:00:00.000Z',
        },
      },
    );
    const cover = html
      .split('<section class="cover cover-versioned">')[1]
      .split('</section>')[0];
    expect(cover).toContain('<dt>Version</dt><dd>4</dd>');
    expect(cover).toContain(
      '<dt>Approval status at generation</dt><dd>Draft</dd>',
    );
    expect(cover).toContain(
      '<dt>Organization</dt><dd>Recorded organization</dd>',
    );
    expect(cover).not.toContain('Example from draft');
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
