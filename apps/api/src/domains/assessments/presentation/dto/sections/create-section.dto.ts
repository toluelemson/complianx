import { IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateSectionDto {
  @IsString()
  name: string;

  @IsObject()
  content: Record<string, any>;

  @IsOptional()
  @IsBoolean()
  createIfMissing?: boolean;
}
