import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type ArtifactExtractionStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { addAbortSignal } from 'node:stream';
import { validGroundingEvidence } from './grounding-evidence-policy';
import { validateEvidenceFileType } from '../artifacts/evidence-file-type';
import { PrismaService } from '../../../../platform/database/prisma.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../../../platform/files/file-storage.port';
import {
  EVIDENCE_PARSER_VERSION,
  EvidenceExtractionError,
  extractEvidencePassages,
  MAX_EVIDENCE_BYTES,
  type EvidencePassage,
} from './evidence-passages';

export type ExtractedArtifact = {
  artifactId: string;
  sectionName: string;
  version: number;
  checksum: string;
  citationKey: string;
  originalName: string;
  reviewStatus: 'APPROVED';
  source?: string | null;
  uploadedAt?: string;
  reviewedAt?: string | null;
  provenanceNote?: string | null;
  extractedAt: string;
  status: ArtifactExtractionStatus;
  passages: EvidencePassage[];
};
const MAX_ARTIFACTS = 6;
const artifactSelect = {
  id: true,
  projectId: true,
  originalName: true,
  source: true,
  createdAt: true,
  provenanceNote: true,
  storedName: true,
  mimeType: true,
  size: true,
  checksum: true,
  version: true,
  citationKey: true,
  status: true,
  reviewedAt: true,
  reviewedById: true,
  expiresAt: true,
  validFrom: true,
  section: { select: { projectId: true, name: true } },
} satisfies Prisma.SectionArtifactSelect;
type Artifact = Prisma.SectionArtifactGetPayload<{
  select: typeof artifactSelect;
}>;

function parsePassages(value: Prisma.JsonValue): EvidencePassage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const { id, location, text } = entry;
    return typeof id === 'string' &&
      typeof location === 'string' &&
      typeof text === 'string'
      ? [{ id, location, text }]
      : [];
  });
}

@Injectable()
export class EvidenceExtractionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  async capture(
    projectId: string,
    linkedArtifactIds: string[],
    now: Date,
  ): Promise<ExtractedArtifact[]> {
    const where: Prisma.SectionArtifactWhereInput = {
      projectId,
      section: { projectId },
      status: 'APPROVED',
      reviewedAt: { not: null },
      reviewedById: { not: null },
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
      ],
    };
    const orderBy: Prisma.SectionArtifactOrderByWithRelationInput[] = [
      { reviewedAt: 'desc' },
      { id: 'asc' },
    ];
    const linked = linkedArtifactIds.length
      ? await this.prisma.sectionArtifact.findMany({
          where: { ...where, id: { in: linkedArtifactIds } },
          select: artifactSelect,
          orderBy,
          take: MAX_ARTIFACTS,
        })
      : [];
    const others =
      linked.length < MAX_ARTIFACTS
        ? await this.prisma.sectionArtifact.findMany({
            where: { ...where, id: { notIn: linked.map(({ id }) => id) } },
            select: artifactSelect,
            orderBy,
            take: MAX_ARTIFACTS - linked.length,
          })
        : [];
    const extracted: ExtractedArtifact[] = [];
    for (const artifact of [...linked, ...others]) {
      if (validGroundingEvidence(artifact, projectId, now)) {
        extracted.push(await this.extract(artifact));
      }
    }
    return extracted;
  }

  private async extract(artifact: Artifact): Promise<ExtractedArtifact> {
    const key = {
      artifactId: artifact.id,
      parserVersion: EVIDENCE_PARSER_VERSION,
    };
    const identity = {
      artifactId: artifact.id,
      originalName: artifact.originalName,
      sectionName: artifact.section.name,
      version: artifact.version,
      citationKey: artifact.citationKey,
      checksum: artifact.checksum,
      reviewStatus: 'APPROVED' as const,
      source: artifact.source,
      uploadedAt: artifact.createdAt.toISOString(),
      reviewedAt: artifact.reviewedAt?.toISOString() ?? null,
      provenanceNote: artifact.provenanceNote,
    };
    let status: ArtifactExtractionStatus;
    let passages: EvidencePassage[] = [];
    let reason: string | null = null;
    try {
      const extension = extname(artifact.originalName).toLowerCase();
      if (
        ![
          '.pdf',
          '.docx',
          '.txt',
          '.md',
          '.markdown',
          '.json',
          '.csv',
        ].includes(extension)
      ) {
        status = 'UNSUPPORTED';
      } else {
        const bytes = await this.readVerified(artifact);
        const cached = await this.prisma.artifactExtraction.findUnique({
          where: { artifactId_parserVersion: key },
        });
        if (
          cached &&
          cached.checksum === artifact.checksum &&
          cached.status !== 'FAILED'
        ) {
          return {
            ...identity,
            status: cached.status,
            passages: parsePassages(cached.passages),
            extractedAt: cached.extractedAt.toISOString(),
          };
        }
        const checked = validateEvidenceFileType({
          originalname: artifact.originalName,
          mimetype: artifact.mimeType,
          size: bytes.length,
          buffer: bytes,
        });
        if (!checked.valid || checked.detectedType === 'doc') {
          throw new EvidenceExtractionError('INVALID_SOURCE');
        }
        const result = await extractEvidencePassages(
          checked.detectedType,
          bytes,
        );
        passages = result.passages;
        status = result.partial
          ? 'PARTIAL'
          : passages.length
            ? 'EXTRACTED'
            : 'EMPTY';
      }
    } catch (error) {
      status = 'FAILED';
      reason =
        error instanceof EvidenceExtractionError
          ? error.reason
          : 'INVALID_SOURCE';
    }
    const extractedAt = new Date();
    const data = {
      checksum: artifact.checksum,
      status,
      passages,
      reason,
      extractedAt,
    };
    await this.prisma.artifactExtraction.upsert({
      where: { artifactId_parserVersion: key },
      create: { ...key, ...data },
      update: data,
    });
    return {
      ...identity,
      status,
      passages,
      extractedAt: extractedAt.toISOString(),
    };
  }

  private async readVerified(artifact: Artifact) {
    if (artifact.size > MAX_EVIDENCE_BYTES)
      throw new EvidenceExtractionError('LIMIT_EXCEEDED');
    if (
      !artifact.storedName ||
      basename(artifact.storedName) !== artifact.storedName
    ) {
      throw new EvidenceExtractionError('INVALID_SOURCE');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of addAbortSignal(
      AbortSignal.timeout(6000),
      this.storage.createReadStream('artifacts', artifact.storedName),
    )) {
      if (!Buffer.isBuffer(chunk))
        throw new EvidenceExtractionError('INVALID_SOURCE');
      size += chunk.length;
      if (size > MAX_EVIDENCE_BYTES)
        throw new EvidenceExtractionError('LIMIT_EXCEEDED');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (
      bytes.length !== artifact.size ||
      createHash('sha256').update(bytes).digest('hex') !== artifact.checksum
    ) {
      throw new EvidenceExtractionError('INVALID_SOURCE');
    }
    return bytes;
  }
}
