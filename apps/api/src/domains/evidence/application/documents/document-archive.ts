import { ConflictException, NotFoundException } from '@nestjs/common';
import type {
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentFileFormat,
} from '@complianx/contracts/ai-systems';
import type { DocumentFile, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { FileStorage } from '../../../../platform/files/file-storage.port';
import { canonicalizeManifest } from '../../../reporting/application/readiness-report/compliance-package-manifest';
import { jsonRecord } from '../../../reporting/application/report-generation/document-publication';

const DOWNLOAD_LIMIT = 32 * 1024 * 1024;
export const documentMimeTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} satisfies Record<DocumentFileFormat, string>;

export function supportedDocumentFormats(
  files: Array<{ format: string }>,
): DocumentFileFormat[] {
  return files.some(({ format }) => format === 'docx')
    ? ['pdf', 'docx']
    : ['pdf'];
}

export function storedDocumentFiles(document: {
  url: string;
  fileChecksum: string | null;
  files: DocumentFile[];
}) {
  const pdf = document.files.find(({ format }) => format === 'pdf');
  if (
    pdf &&
    (pdf.storageKey !== document.url || pdf.checksum !== document.fileChecksum)
  )
    throw new ConflictException(
      'Stored PDF metadata does not match this document version',
    );
  return [
    pdf ?? {
      format: 'pdf',
      storageKey: document.url,
      checksum: document.fileChecksum,
      byteSize: null,
    },
    ...document.files.filter(({ format }) => format !== 'pdf'),
  ];
}

export async function readVersionFile(
  storage: FileStorage,
  file: ReturnType<typeof storedDocumentFiles>[number],
) {
  const path = file.storageKey;
  if (!path || basename(path) !== path || !storage.exists('documents', path))
    throw new NotFoundException('File missing from storage');
  if (!file.checksum) return storage.createReadStream('documents', path);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of storage.createReadStream('documents', path)) {
    const bytes = Buffer.from(chunk as Uint8Array);
    total += bytes.length;
    if (total > (file.byteSize ?? DOWNLOAD_LIMIT))
      throw new ConflictException(
        'Stored file size does not match this document version',
      );
    chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks);
  if (
    (file.byteSize !== null && total !== file.byteSize) ||
    createHash('sha256').update(bytes).digest('hex') !== file.checksum
  ) {
    throw new ConflictException(
      'Stored file checksum does not match this document version',
    );
  }
  return bytes;
}

export const archiveDocumentInclude = {
  files: { orderBy: { format: 'asc' } },
  content: true,
  claimReviews: { orderBy: { claimId: 'asc' } },
} satisfies Prisma.DocumentInclude;

export type ArchiveDocument = Prisma.DocumentGetPayload<{
  include: typeof archiveDocumentInclude;
}>;

export function citedEvidence(document: ArchiveDocument) {
  return (document.content?.evidence ??
    []) as unknown as DocumentEvidencePassage[];
}

function documentSourceIds(document: ArchiveDocument) {
  const sections = (document.content?.sections ??
    []) as unknown as DocumentDraftSection[];
  return [
    ...new Set([
      ...(document.sourceSnapshotId ? [document.sourceSnapshotId] : []),
      ...sections.flatMap(({ sourceSnapshotId }) =>
        sourceSnapshotId ? [sourceSnapshotId] : [],
      ),
    ]),
  ];
}

export async function documentVersionManifest(
  tx: Prisma.TransactionClient,
  projectId: string,
  companyId: string,
  docs: ArchiveDocument[],
) {
  const snapshots = [...new Set(docs.flatMap(documentSourceIds))];
  const [sources, events] = await Promise.all([
    tx.documentSourceSnapshot.findMany({
      where: { id: { in: snapshots }, projectId },
      select: { id: true, checksum: true, content: true, createdAt: true },
    }),
    tx.auditEvent.findMany({
      where: {
        projectId,
        companyId,
        entityType: 'Document',
        entityId: { in: docs.map(({ id }) => id) },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        entityId: true,
        action: true,
        actorId: true,
        createdAt: true,
        beforeSnapshot: true,
        afterSnapshot: true,
      },
    }),
  ]);
  const byId = new Map(sources.map((source) => [source.id, source]));
  return docs.map((document) => ({
    id: document.id,
    type: document.type,
    version: document.version,
    url: document.url,
    approvalState: document.approvalState,
    lifecycleStatus: document.lifecycleStatus,
    provenanceStatus: document.provenanceStatus,
    templateVersion: document.templateVersion,
    frameworkKey: document.frameworkKey,
    regulatoryContentVersion: document.regulatoryContentVersion,
    contentChecksum: document.contentChecksum,
    fileChecksum: document.fileChecksum,
    createdAt: document.createdAt,
    approvedAt: document.approvedAt,
    approvedById: document.approvedById,
    regeneratedFromId: document.regeneratedFromId,
    sourceSnapshots: documentSourceIds(document).map((id) => {
      const source = byId.get(id);
      if (!source)
        throw new ConflictException(
          'A document source snapshot is missing from this project',
        );
      const content = jsonRecord(source.content);
      const checksum = createHash('sha256')
        .update(canonicalizeManifest(source.content))
        .digest('hex');
      if (checksum !== source.checksum)
        throw new ConflictException(
          'A document source snapshot failed integrity validation',
        );
      return {
        id,
        checksum: source.checksum,
        capturedAt: source.createdAt,
        regulatoryRecord: content.regulatory ?? null,
        requirements: content.traceability ?? [],
      };
    }),
    approvalHistory: events.filter(({ entityId }) => entityId === document.id),
    claimDecisions: document.claimReviews,
    citedEvidence: citedEvidence(document).map(
      ({
        artifactId,
        version,
        citationKey,
        passageId,
        checksum,
        location,
        requirementIds,
      }) => ({
        artifactId,
        version,
        citationKey,
        passageId,
        checksum,
        location,
        requirementIds,
      }),
    ),
  }));
}
