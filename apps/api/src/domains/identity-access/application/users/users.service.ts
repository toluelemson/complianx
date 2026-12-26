import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { User, UserCompany } from '@prisma/client';
import type {
  IdentityRole,
  UpdateUserProfileCommand,
  UpdateUserRoleCommand,
} from './user.commands';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  create(
    email: string,
    passwordHash: string,
    companyId?: string,
    role?: IdentityRole,
  ): Promise<User> {
    return this.prisma.user.create({
      data: {
        email,
        passwordHash,
        companyId,
        defaultCompanyId: companyId ?? undefined,
        role: role ?? undefined,
      },
    });
  }

  findByEmail(email: string): Promise<
    | (User & {
        companies: (UserCompany & { company?: { id: string; name: string } })[];
      })
    | null
  > {
    return this.prisma.user.findUnique({
      where: { email },
      include: {
        companies: {
          include: { company: { select: { id: true, name: true } } },
        },
        company: { select: { id: true, name: true } },
      },
    });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async listByCompany(companyId: string) {
    const members = await this.prisma.userCompany.findMany({
      where: { companyId },
      orderBy: { user: { createdAt: 'asc' } },
      select: {
        role: true,
        user: { select: { id: true, email: true, createdAt: true } },
      },
    });
    return members.map(({ user, role }) => ({ ...user, role }));
  }

  async listAdminsByCompany(companyId: string) {
    const memberships = await this.prisma.userCompany.findMany({
      where: { companyId, role: 'ADMIN' },
      select: { user: { select: { id: true, email: true } } },
    });
    return memberships.map((membership) => membership.user);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        companyId: true,
        defaultCompanyId: true,
        emailVerified: true,
        createdAt: true,
        updatedAt: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        phone: true,
        timezone: true,
        preferredLocale: true,
        companies: {
          select: {
            companyId: true,
            role: true,
            company: { select: { name: true } },
          },
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return {
      ...user,
      companies: user.companies.map(({ companyId, role, company }) => ({
        companyId,
        role,
        companyName: company.name,
      })),
    };
  }

  async updateProfile(userId: string, dto: UpdateUserProfileCommand) {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName ?? undefined,
        lastName: dto.lastName ?? undefined,
        jobTitle: dto.jobTitle ?? undefined,
        phone: dto.phone ?? undefined,
        timezone: dto.timezone ?? undefined,
        preferredLocale: dto.preferredLocale ?? undefined,
      },
    });
    return this.getProfile(userId);
  }

  async updateRole({ targetUserId, companyId, role }: UpdateUserRoleCommand) {
    const where = { userId_companyId: { userId: targetUserId, companyId } };
    return this.prisma.$transaction(
      async (tx) => {
        const membership = await tx.userCompany.findUnique({ where });
        if (!membership)
          throw new NotFoundException('User not part of this company');
        if (membership.role === 'ADMIN' && role !== 'ADMIN') {
          const adminCount = await tx.userCompany.count({
            where: { companyId, role: 'ADMIN' },
          });
          if (adminCount <= 1)
            throw new ForbiddenException(
              'Company must retain at least one admin',
            );
        }
        const updated = await tx.userCompany.update({
          where,
          data: { role },
          select: {
            user: {
              select: {
                id: true,
                email: true,
                createdAt: true,
                companyId: true,
                defaultCompanyId: true,
              },
            },
          },
        });
        const {
          id,
          email,
          createdAt,
          defaultCompanyId,
          companyId: homeCompany,
        } = updated.user;
        if ((defaultCompanyId ?? homeCompany) === companyId) {
          await tx.user.update({ where: { id }, data: { role } });
        }
        return { id, email, createdAt, role };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
