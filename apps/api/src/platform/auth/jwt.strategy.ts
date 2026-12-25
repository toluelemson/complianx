import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const secret = configService.get<string>('JWT_SECRET');
    if (!secret) {
      throw new Error('JWT secret not configured');
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: {
    sub: string;
    email: string;
    role?: string;
    companyId?: string;
    defaultCompanyId?: string;
    companies?: { companyId: string; role?: string; companyName?: string }[];
    firstName?: string | null;
    lastName?: string | null;
    jobTitle?: string | null;
    phone?: string | null;
    timezone?: string | null;
  }) {
    // Membership can change while a session is open, including when a user creates or leaves an organization.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        companyId: true,
        defaultCompanyId: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        phone: true,
        timezone: true,
        companies: { select: { companyId: true, role: true } },
      },
    });
    if (!user) throw new UnauthorizedException();
    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      companyId: user.defaultCompanyId ?? user.companyId ?? undefined,
      defaultCompanyId: user.defaultCompanyId ?? undefined,
      companies: user.companies,
      firstName: user.firstName,
      lastName: user.lastName,
      jobTitle: user.jobTitle,
      phone: user.phone,
      timezone: user.timezone,
    };
  }
}
