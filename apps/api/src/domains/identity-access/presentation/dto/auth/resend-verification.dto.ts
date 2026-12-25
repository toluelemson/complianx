import { IsEmail, IsOptional, IsString, Matches } from 'class-validator';

export class ResendVerificationDto {
  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  @Matches(/^public_[a-f0-9]{20}$/)
  publicResultId?: string;
}
