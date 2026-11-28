import {
  AlignmentType,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import {
  coverFields,
  type DocumentPublication,
} from '../../application/report-generation/document-publication';

const markdownIt = new MarkdownIt({ html: false });
const headings = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
];

function inlineRuns(token: Token) {
  const runs: TextRun[] = [];
  let bold = false;
  let italics = false;
  for (const item of token.children ?? []) {
    switch (item.type) {
      case 'strong_open':
        bold = true;
        break;
      case 'strong_close':
        bold = false;
        break;
      case 'em_open':
        italics = true;
        break;
      case 'em_close':
        italics = false;
        break;
      case 'text':
      case 'code_inline':
      case 'image':
        runs.push(new TextRun({ text: item.content, bold, italics }));
        break;
      case 'softbreak':
        runs.push(new TextRun(' '));
        break;
      case 'hardbreak':
        runs.push(new TextRun({ break: 1 }));
        break;
    }
  }
  return runs;
}

function tableRow(cells: TableCell[], header: boolean) {
  return new TableRow({
    children: cells,
    tableHeader: header,
    cantSplit: true,
  });
}

function renderBlocks(markdown: string) {
  const blocks: Array<Paragraph | Table> = [];
  let rows: TableRow[] = [];
  let cells: TableCell[] = [];
  let inTable = false;
  let tableHeader = false;
  const listCounters: Array<number | null> = [];
  const tokens = markdownIt.parse(markdown, {});
  for (const [index, token] of tokens.entries()) {
    switch (token.type) {
      case 'inline': {
        const parent = tokens[index - 1];
        const children = inlineRuns(token);
        if (inTable) {
          cells.push(
            new TableCell({
              children: [new Paragraph({ children, spacing: { after: 0 } })],
              shading: tableHeader ? { fill: 'EDF2F7' } : undefined,
            }),
          );
        } else if (parent?.type === 'heading_open') {
          const heading =
            headings[
              Math.min(Number(parent.tag.slice(1)), headings.length) - 1
            ];
          blocks.push(
            new Paragraph({
              heading,
              children,
              keepNext: true,
              spacing: { before: 220, after: 100 },
            }),
          );
        } else {
          const depth = listCounters.length;
          const counter = listCounters.at(-1);
          if (typeof counter === 'number') {
            children.unshift(new TextRun(`${counter}. `));
            listCounters[depth - 1] = counter + 1;
          }
          blocks.push(
            new Paragraph({
              children,
              bullet:
                depth && counter === null
                  ? { level: Math.min(depth - 1, 8) }
                  : undefined,
              spacing: { after: 140 },
            }),
          );
        }
        break;
      }
      case 'code_block':
      case 'fence':
        blocks.push(
          new Paragraph({
            children: [
              new TextRun({ text: token.content, font: 'Courier New' }),
            ],
          }),
        );
        break;
      case 'table_open':
        inTable = true;
        rows = [];
        break;
      case 'thead_open':
        tableHeader = true;
        break;
      case 'thead_close':
        tableHeader = false;
        break;
      case 'tr_open':
        cells = [];
        break;
      case 'tr_close':
        rows.push(tableRow(cells, tableHeader));
        break;
      case 'table_close':
        blocks.push(
          new Table({
            rows,
            width: { size: 100, type: WidthType.PERCENTAGE },
            margins: { top: 100, bottom: 100, left: 100, right: 100 },
          }),
        );
        inTable = false;
        break;
      case 'bullet_list_open':
        listCounters.push(null);
        break;
      case 'ordered_list_open':
        listCounters.push(Number(token.attrGet('start') ?? 1));
        break;
      case 'bullet_list_close':
      case 'ordered_list_close':
        listCounters.pop();
        break;
    }
  }
  return blocks;
}

export function renderDocx(publication: DocumentPublication) {
  const { cover, markdown } = publication;
  const document = new Document({
    title: cover.title,
    creator: 'Neuraldocx',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1000, bottom: 1000, left: 1050, right: 1050 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    children: ['Page ', PageNumber.CURRENT],
                    color: '475569',
                    size: 18,
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            text: cover.title,
            heading: HeadingLevel.TITLE,
            spacing: { after: 360 },
          }),
          ...coverFields(cover).map(
            ([label, value]) =>
              new Paragraph({
                children: [
                  new TextRun({ text: `${label}  `, bold: true }),
                  new TextRun(value),
                ],
                spacing: { after: 120 },
              }),
          ),
          new Paragraph({ pageBreakBefore: true, children: [] }),
          ...renderBlocks(markdown),
        ],
      },
    ],
  });
  return Packer.toBuffer(document);
}
