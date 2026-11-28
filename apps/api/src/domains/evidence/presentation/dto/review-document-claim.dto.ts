import { DocumentClaimDecision } from '@prisma/client';
import { IsEnum, IsString, Matches, MaxLength } from 'class-validator';

export class ReviewDocumentClaimDto {
  @IsEnum(DocumentClaimDecision)
  decision!: DocumentClaimDecision;

  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  note!: string;
}
