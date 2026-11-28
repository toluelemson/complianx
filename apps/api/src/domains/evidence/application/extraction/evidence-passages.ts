import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SaxesParser } from 'saxes';

export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;
export const EVIDENCE_PARSER_VERSION = 'passage-extraction-1';
const MAX_PASSAGES = 48;
const MAX_PASSAGE_LENGTH = 800;
const MAX_PDF_PAGES = 40;
const extractTimeoutMs = 6000;

export type EvidencePassage = { id: string; location: string; text: string };
export type EvidenceFileFormat = 'pdf' | 'docx' | 'txt' | 'md' | 'json' | 'csv';
type TextUnit = { location: string; text: string };
type ExternalTextReader = (
  file: 'pdf' | 'docx',
  bytes: Buffer,
) => Promise<string>;

export class EvidenceExtractionError extends Error {
  constructor(
    readonly reason: 'LIMIT_EXCEEDED' | 'INVALID_SOURCE' | 'UNAVAILABLE',
  ) {
    super(reason);
  }
}

const run = promisify(execFile);

async function readDocumentText(format: 'pdf' | 'docx', bytes: Buffer) {
  const directory = await mkdtemp(join(tmpdir(), 'ndx-evidence-'));
  const path = join(directory, `input.${format}`);
  try {
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    const [command, ...args] =
      format === 'pdf'
        ? [
            'pdftotext',
            '-f',
            '1',
            '-l',
            String(MAX_PDF_PAGES),
            '-enc',
            'UTF-8',
            path,
            '-',
          ]
        : ['unzip', '-p', path, 'word/document.xml'];
    const result = await run(command, args, {
      cwd: directory,
      timeout: extractTimeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 384 * 1024,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C' },
    });
    return result.stdout;
  } catch (error) {
    const processError = error as NodeJS.ErrnoException & { killed?: boolean };
    if (processError.code === 'ENOENT')
      throw new EvidenceExtractionError('UNAVAILABLE');
    if (
      processError.killed ||
      processError.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    ) {
      throw new EvidenceExtractionError('LIMIT_EXCEEDED');
    }
    throw new EvidenceExtractionError('INVALID_SOURCE');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function docxParagraphs(xml: string): TextUnit[] {
  const paragraphs: TextUnit[] = [];
  const namespaces = new Set([
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
  ]);
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  let paragraphDepth = 0;
  let bodyDepth = 0;
  let paragraph = '';
  let paragraphIndex = 0;
  let textDepth = 0;
  parser.on('doctype', () => {
    throw new EvidenceExtractionError('INVALID_SOURCE');
  });
  parser.on('opentag', (tag) => {
    depth++;
    if (depth > 100) throw new EvidenceExtractionError('LIMIT_EXCEEDED');
    if (!namespaces.has(tag.uri)) return;
    if (tag.local === 'body') bodyDepth = depth;
    if (bodyDepth && tag.local === 'p' && !paragraphDepth) {
      paragraph = '';
      paragraphDepth = depth;
    }
    if (paragraphDepth && tag.local === 't') textDepth = depth;
    if (paragraphDepth && ['tab', 'br', 'cr'].includes(tag.local))
      paragraph += ' ';
  });
  parser.on('text', (value) => {
    if (textDepth) paragraph += value;
  });
  parser.on('closetag', () => {
    if (textDepth === depth) textDepth = 0;
    if (paragraphDepth === depth) {
      paragraphs.push({
        location: `Paragraph ${++paragraphIndex}`,
        text: paragraph,
      });
      paragraphDepth = 0;
    }
    if (bodyDepth === depth) bodyDepth = 0;
    depth--;
  });
  parser.write(xml).close();
  return paragraphs;
}

function* jsonValues(
  value: unknown,
  path = '',
  depth = 0,
): Generator<TextUnit> {
  if (depth > 32) throw new EvidenceExtractionError('LIMIT_EXCEEDED');
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      yield* jsonValues(
        child,
        `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`,
        depth + 1,
      );
    }
  } else if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    yield { location: `JSON pointer ${path || '/'}`, text: String(value) };
  }
}

function* textLines(text: string, markdown: boolean): Generator<TextUnit> {
  let heading = '';
  let index = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    index++;
    if (markdown)
      heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1]?.trim() || heading;
    yield {
      location: heading
        ? `${heading.slice(0, 100)} · line ${index}`
        : `Line ${index}`,
      text: line,
    };
  }
}

export async function extractEvidencePassages(
  format: EvidenceFileFormat,
  bytes: Buffer,
  readText: ExternalTextReader = readDocumentText,
): Promise<{ passages: EvidencePassage[]; partial: boolean }> {
  if (bytes.length > MAX_EVIDENCE_BYTES)
    throw new EvidenceExtractionError('LIMIT_EXCEEDED');
  let units: Iterable<TextUnit>;
  let partial = false;
  if (format === 'pdf') {
    const text = await readText(format, bytes);
    const pages = text.replace(/\f\s*$/, '').split('\f');
    units = pages.map((page, index) => ({
      location: `Page ${index + 1}`,
      text: page,
    }));
    partial = pages.length >= MAX_PDF_PAGES;
  } else if (format === 'docx') {
    units = docxParagraphs(await readText(format, bytes));
  } else {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    units =
      format === 'json'
        ? jsonValues(JSON.parse(text) as unknown)
        : textLines(text, format === 'md');
  }
  const passages: EvidencePassage[] = [];
  for (const unit of units) {
    const characters = Array.from(
      unit.text
        .replace(/\p{Cc}/gu, (character) => (/\s/.test(character) ? ' ' : ''))
        .replace(/\s+/g, ' ')
        .trim(),
    );
    for (
      let offset = 0;
      offset < characters.length;
      offset += MAX_PASSAGE_LENGTH
    ) {
      if (passages.length === MAX_PASSAGES) return { passages, partial: true };
      const id = `p${passages.length + 1}`;
      passages.push({
        id,
        location: unit.location.slice(0, 200),
        text: characters
          .slice(offset, offset + MAX_PASSAGE_LENGTH)
          .join('')
          .trim(),
      });
    }
  }
  return { passages, partial };
}
