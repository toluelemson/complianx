import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { CompanyService } from '../../application/companies/company.service';
import { JwtAuthGuard } from '../../../../platform/auth/jwt-auth.guard';
import { CompanyContextService } from '../../application/membership/company-context.service';
import { UpdateCompanyProfileDto } from '../dto/update-company-profile.dto';
import { IsOptional, IsString, MaxLength } from 'class-validator';

class CreateCompanyDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;
}

@UseGuards(JwtAuthGuard)
@Controller('company')
export class CompanyController {
  constructor(
    private readonly companyService: CompanyService,
    private readonly companyContext: CompanyContextService,
  ) {}

  private resolveCompanyId(req: any) {
    return this.companyContext.resolveCompany(
      req.user,
      (req.headers?.['x-company-id'] as string | undefined) ?? undefined,
    ).companyId;
  }

  @Get()
  me(@Request() req) {
    const companyId = this.resolveCompanyId(req);
    return this.companyService.getCompanyForUser(req.user.userId, companyId);
  }

  @Post('create')
  create(@Request() req, @Body() dto: CreateCompanyDto) {
    return this.companyService.createCompanyForUser(req.user.userId, dto.name);
  }

  @Patch()
  rename(@Request() req, @Body('name') name: string) {
    const companyId = this.resolveCompanyId(req);
    return this.companyService.updateCompanyName(
      req.user.userId,
      companyId,
      name,
    );
  }

  @Patch('profile')
  updateProfile(
    @Request() req,
    @Body()
    profile: UpdateCompanyProfileDto,
  ) {
    return this.companyService.updateProfile(
      req.user.userId,
      this.resolveCompanyId(req),
      profile,
    );
  }

  @Patch('members/:memberId/remove')
  removeMember(@Request() req, @Param('memberId') memberId: string) {
    const companyId = this.resolveCompanyId(req);
    return this.companyService.removeMember(
      req.user.userId,
      companyId,
      memberId,
    );
  }

  @Post('leave')
  leave(@Request() req) {
    const companyId = this.resolveCompanyId(req);
    return this.companyService.leaveCompany(req.user.userId, companyId);
  }
}
