import type {
  ContextResult,
  GenerationReference,
  ObligationResult,
  SectionReference,
  SnapshotReference,
} from '@complianx/contracts/report-generation';
import { IsInt, IsString, Matches, Min } from 'class-validator';

const identifier = /^[A-Za-z0-9_-]{1,128}$/;

export class AikiGenerationDto implements GenerationReference {
  @IsString()
  @Matches(identifier)
  generationId!: string;

  @IsString()
  @Matches(identifier)
  projectId!: string;

  @IsString()
  @Matches(identifier)
  operationId!: string;

  @IsInt()
  @Min(1)
  attempt!: number;
}

export class AikiSnapshotDto
  extends AikiGenerationDto
  implements SnapshotReference
{
  @IsString()
  @Matches(identifier)
  snapshotId!: string;
}

export class AikiPlanDto extends AikiSnapshotDto implements ObligationResult {
  @IsString()
  @Matches(identifier)
  obligationSetId!: string;
}

export class AikiSectionDto
  extends AikiSnapshotDto
  implements SectionReference
{
  @IsString()
  @Matches(identifier)
  documentType!: string;

  @IsString()
  @Matches(identifier)
  sectionId!: string;
}

export class AikiGenerateSectionDto
  extends AikiSectionDto
  implements ContextResult
{
  @IsString()
  @Matches(identifier)
  contextId!: string;
}
