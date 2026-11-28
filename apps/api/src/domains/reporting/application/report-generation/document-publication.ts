import type {
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentRequirementTrace,
} from '@complianx/contracts/ai-systems';
import type { Prisma } from '@prisma/client';
import { asMarkdownText } from '../../../../platform/ai/document-markdown';

export type DocumentCover = {
  title: string;
  systemName: string;
  companyName: string;
  owner: string;
  version: number;
  frameworkKey: string;
  regulatoryContentVersion: string | null;
  templateVersion: string;
  generatedAt: string;
};

export type DocumentPublication = {
  cover: DocumentCover;
  markdown: string;
};

export function coverFields(cover: DocumentCover): Array<[string, string]> {
  return [
    ['Version', String(cover.version)],
    ['Approval status at generation', 'Draft'],
    ['AI system', cover.systemName],
    ['Organization', cover.companyName],
    ['Responsible owner', cover.owner],
    ['Framework', cover.frameworkKey],
    [
      'Regulatory content version',
      cover.regulatoryContentVersion ?? 'Not applicable or unavailable',
    ],
    ['Template revision', cover.templateVersion],
    ['Generated on (UTC)', cover.generatedAt.slice(0, 10)],
  ];
}

export function jsonRecord(
  value: Prisma.JsonValue | undefined,
): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function table(headers: string[], rows: string[][]) {
  if (!rows.length) return '';
  const line = (cells: string[]) =>
    `| ${cells.map(asMarkdownText).join(' | ')} |`;
  return [
    line(headers),
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(line),
  ].join('\n');
}

export function publicationMarkdown(
  markdown: string,
  sections: DocumentDraftSection[],
  evidence: DocumentEvidencePassage[],
  requirements: DocumentRequirementTrace[],
  history: Array<{ version: number; createdAt: Date; approvalState: string }>,
  version: { version: number; createdAt: Date },
  change: string,
) {
  const passageRows = evidence.map((item) => [
    `${item.citationKey} v${item.version} / ${item.passageId}`,
    item.originalName,
    item.location,
    item.text,
  ]);
  const traceRows = requirements.map((item) => [
    [item.legalReference, item.title].filter(Boolean).join(' — '),
    item.assessment?.state ?? 'Awaiting assessment',
    item.documentation.map(({ title }) => title).join(', ') || 'None recorded',
    item.artifactIds
      .map(
        (id) =>
          evidence.find(({ artifactId }) => artifactId === id)?.citationKey ??
          id,
      )
      .join(', ') || 'None recorded',
  ]);
  const gapRows = sections.flatMap((item) =>
    item.missingInformation.map(({ description }) => [item.title, description]),
  );
  return [
    markdown,
    '## Cited evidence',
    table(
      ['Citation', 'File', 'Source location', 'Extracted passage'],
      passageRows,
    ) || 'No cited passages were recorded for this version.',
    '## Regulatory traceability',
    table(['Requirement', 'Assessment', 'Documents', 'Evidence'], traceRows) ||
      'No linked requirements were recorded for this version.',
    '## Revision history',
    table(
      ['Version', 'Generated (UTC)', 'Status or change at export'],
      [
        [
          String(version.version),
          version.createdAt.toISOString().slice(0, 10),
          change,
        ],
        ...history.map((item) => [
          String(item.version),
          item.createdAt.toISOString().slice(0, 10),
          item.approvalState.replaceAll('_', ' ').toLowerCase(),
        ]),
      ],
    ),
    '## Missing information',
    table(['Section', 'Information required'], gapRows) ||
      'No gaps were recorded in the structured sections.',
  ].join('\n\n');
}
