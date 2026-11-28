import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  MaxLength,
  Matches,
  ValidateIf,
} from 'class-validator';
import { documentTypes } from '../../application/report-generation/document-types';

export class GenerationOperationDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,80}$/)
  operationId?: string;
}

export class GenerateDocumentsDto extends GenerationOperationDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(documentTypes.length)
  @IsIn(documentTypes, { each: true })
  documentTypes?: string[];
}

export class RegenerateDocumentDto extends GenerationOperationDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[a-z0-9-]{1,80}$/)
  sectionId?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(4000)
  @Matches(/\S/)
  replacementText?: string;
}
