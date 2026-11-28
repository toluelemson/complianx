import type { DocumentPassageReference } from '@complianx/contracts/ai-systems';
import { plainToInstance, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  validateSync,
} from 'class-validator';

export interface DocumentRegulatoryContext {
  assessmentId: string | null;
  classificationId: string | null;
  highRisk?: boolean | null;
  inScope?: boolean | null;
  assessmentVersion: number | null;
  category: string | null;
  reviewStatus: 'PENDING' | 'REVIEWED' | 'OVERRIDDEN' | null;
  regulatoryContentVersion: string | null;
  ruleSetVersion: string | null;
  operatorRoles: string[];
  rationale: string[];
  legalReferences: string[];
  missingInformation: string[];
  reviewIssues: string[];
  obligations: {
    id: string;
    title: string;
    legalReference: string | null;
    applicabilityReason: string | null;
    status: string;
    approvalState: string;
  }[];
}

export type DocumentEvidenceReference = DocumentPassageReference;

export class RegulatoryReference {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;
}

export class EvidenceCitation implements DocumentEvidenceReference {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  artifactId!: string;

  @IsInt()
  @Min(1)
  version!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  citationKey!: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  passageId?: string;
}

export class GeneratedDocumentClaim {
  @IsIn(['CUSTOMER_ASSERTION', 'AI_ASSISTED_EXPLANATION', 'RECOMMENDATION'])
  claimType!:
    | 'CUSTOMER_ASSERTION'
    | 'AI_ASSISTED_EXPLANATION'
    | 'RECOMMENDATION';

  @IsIn(['UNSUPPORTED'])
  supportStatus!: 'UNSUPPORTED';

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  text!: string;

  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  requirementIds!: string[];

  @IsArray()
  @ArrayMaxSize(12)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => EvidenceCitation)
  evidenceReferences!: EvidenceCitation[];
}

export class DocumentMissingInformation {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description!: string;
}

export class GeneratedDocumentSection {
  @IsArray()
  @ArrayMaxSize(18)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => GeneratedDocumentClaim)
  claims!: GeneratedDocumentClaim[];

  @IsArray()
  @ArrayMaxSize(12)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => RegulatoryReference)
  regulatoryReferences!: RegulatoryReference[];

  @IsArray()
  @ArrayMaxSize(12)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DocumentMissingInformation)
  missingInformation!: DocumentMissingInformation[];
}

export class TechnicalOverviewOutput extends GeneratedDocumentSection {}

export class DocumentConclusionOutput extends GeneratedDocumentSection {}

export class LlmDocumentOutputError extends Error {
  constructor(readonly section: string) {
    super(
      `The model returned invalid output for ${section}. Retry generation. If the issue persists, contact an administrator.`,
    );
    this.name = 'LlmDocumentOutputError';
  }
}

const explicitLegalVerdict =
  /\b(?:fully compliant|partially compliant|non[- ]compliant|compliant with|complies with|conforms to|certified (?:as|under)|required (?:to undergo|by law)|qualifies as (?:a )?(?:high[- ]risk|minimal[- ]risk)|is (?:a )?(?:high[- ]risk|low[- ]risk|minimal[- ]risk|prohibited) (?:ai |system|use))\b/i;
const inlineLegalReference =
  /\b(?:article|annex|art\.)\s*\d|\bannex\s+[ivxlcdm]+\b/i;

export function parseDocumentSection(
  content: string,
  title: string,
  schema: typeof GeneratedDocumentSection,
  regulatory: DocumentRegulatoryContext,
  evidence: DocumentEvidenceReference[],
) {
  if (content.length > 45_000) throw new LlmDocumentOutputError(title);
  const trimmed = content.trim();
  const fencedJson =
    /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(trimmed);
  let value: unknown;
  try {
    value = JSON.parse(fencedJson?.[1] ?? trimmed);
  } catch {
    throw new LlmDocumentOutputError(title);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LlmDocumentOutputError(title);
  }
  const output = plainToInstance(schema, value);
  if (
    validateSync(output, {
      forbidNonWhitelisted: true,
      whitelist: true,
      validationError: { target: false, value: false },
    }).length
  ) {
    throw new LlmDocumentOutputError(title);
  }

  const provisions = new Set(regulatory.legalReferences);
  const requirements = new Set(regulatory.obligations.map(({ id }) => id));
  const passages = new Set(evidence.map(evidenceKey));
  const materialText = [
    ...output.claims.map(({ text }) => text),
    ...output.missingInformation.map(({ description }) => description),
  ];
  if (
    output.regulatoryReferences.some(
      ({ reference }) => !provisions.has(reference),
    ) ||
    output.claims.some(
      (claim) =>
        claim.requirementIds.some((id) => !requirements.has(id)) ||
        claim.evidenceReferences.some((ref) => !passages.has(evidenceKey(ref))),
    ) ||
    materialText.some(
      (text) =>
        !text.trim() ||
        explicitLegalVerdict.test(text) ||
        inlineLegalReference.test(text),
    )
  ) {
    throw new LlmDocumentOutputError(title);
  }
  return output;
}

export function evidenceKey(evidence: DocumentEvidenceReference) {
  return JSON.stringify([
    evidence.artifactId,
    evidence.version,
    evidence.citationKey,
    evidence.passageId ?? null,
  ]);
}

export function asMarkdownText(text: string) {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, '\\$&');
}
