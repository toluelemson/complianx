import archiver from 'archiver';
import {
  MAX_EVIDENCE_BYTES,
  EvidenceExtractionError,
  extractEvidencePassages,
} from './evidence-passages';

describe('bounded evidence extraction', () => {
  it.each([
    ['txt', 'First fixture note', 'Line 1', 'First fixture note'],
    [
      'md',
      '# Controls\nA reviewer records the decision.',
      'Controls · line 2',
      'A reviewer records the decision.',
    ],
    [
      'json',
      '{"controls":{"owner":"QA"}}',
      'JSON pointer /controls/owner',
      'QA',
    ],
    ['csv', 'control,owner\nreview,QA', 'Line 2', 'review,QA'],
  ] as const)(
    'records the origin of a %s passage',
    async (format, input, location, text) => {
      await expect(
        extractEvidencePassages(format, Buffer.from(input)),
      ).resolves.toMatchObject({
        passages: expect.arrayContaining([
          expect.objectContaining({ location, text }),
        ]),
      });
    },
  );

  it('maps PDF text to page positions', async () => {
    await expect(
      extractEvidencePassages(
        'pdf',
        Buffer.from('%PDF-synthetic'),
        async () => 'Page one evidence\fPage two evidence\f',
      ),
    ).resolves.toEqual({
      passages: [
        { id: 'p1', location: 'Page 1', text: 'Page one evidence' },
        { id: 'p2', location: 'Page 2', text: 'Page two evidence' },
      ],
      partial: false,
    });
  });

  it('reads a DOCX body and gives its text stable paragraph locations', async () => {
    const archive = archiver('zip');
    const chunks: Buffer[] = [];
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    const ready = new Promise<Buffer>((resolve, reject) => {
      archive.once('end', () => resolve(Buffer.concat(chunks)));
      archive.once('error', reject);
    });
    archive.append(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      { name: '[Content_Types].xml' },
    );
    archive.append(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Oversight &amp; test notes</w:t></w:r></w:p></w:body></w:document>',
      { name: 'word/document.xml' },
    );
    await archive.finalize();
    await expect(extractEvidencePassages('docx', await ready)).resolves.toEqual(
      {
        passages: [
          { id: 'p1', location: 'Paragraph 1', text: 'Oversight & test notes' },
        ],
        partial: false,
      },
    );
  });

  it('bounds the stored passages and rejects oversized input', async () => {
    const bytes = Buffer.from(
      Array.from({ length: 60 }, (_, index) => `Note ${index}`).join('\n'),
    );
    const result = await extractEvidencePassages('txt', bytes);
    expect(result.passages).toHaveLength(48);
    expect(result.partial).toBe(true);
    await expect(
      extractEvidencePassages('txt', Buffer.alloc(MAX_EVIDENCE_BYTES + 1)),
    ).rejects.toBeInstanceOf(EvidenceExtractionError);
  });
});
