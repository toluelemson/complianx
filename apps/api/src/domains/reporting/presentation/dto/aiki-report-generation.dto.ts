import type {
  AssemblyRequest,
  ContextResult,
  FailureRequest,
  FinalizeRequest,
  RenderRequest,
  GenerationReference,
  ObligationResult,
  SectionReference,
  SnapshotReference,
} from '@complianx/contracts/report-generation';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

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

export class AikiAssembleDto
  extends AikiSnapshotDto
  implements AssemblyRequest
{
  @IsString()
  @Matches(identifier)
  validationId!: string;

  @IsString()
  @Matches(identifier)
  documentType!: string;
}

export class AikiRenderDto extends AikiGenerationDto implements RenderRequest {
  @IsString()
  @Matches(identifier)
  contentId!: string;

  @IsString()
  @Matches(identifier)
  documentType!: string;

  @IsInt()
  @Min(1)
  @Max(4)
  revision!: number;
}

export class AikiFinalizeDto extends AikiRenderDto implements FinalizeRequest {
  @IsString()
  @Matches(identifier)
  renderId!: string;
}

export class AikiFailureDto
  extends AikiGenerationDto
  implements FailureRequest
{
  @IsString()
  @Matches(/^[A-Z_]{1,64}$/)
  failureCode!: string;
}
