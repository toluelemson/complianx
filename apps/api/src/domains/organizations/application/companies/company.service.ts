import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../platform/database/prisma.service';

@Injectable()
export class CompanyService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureMembership(userId: string, companyId: string) {
    const membership = await this.prisma.userCompany.findUnique({
      where: { userId_companyId: { userId, companyId } },
    });
    if (!membership) {
      throw new NotFoundException('User is not assigned to this company');
    }
    return membership;
  }

  async getCompanyForUser(userId: string, companyId: string) {
    await this.ensureMembership(userId, companyId);
    const company = await this.prisma.company.findFirst({
      where: { id: companyId },
    });
    if (!company) {
      throw new NotFoundException('Company not found');
    }
    const memberships = await this.prisma.userCompany.findMany({
      where: { companyId },
      orderBy: { user: { createdAt: 'asc' } },
      select: {
        role: true,
        user: { select: { id: true, email: true, createdAt: true } },
      },
    });
    const members = memberships.map(({ user, role }) => ({ ...user, role }));
    return { company, members };
  }

  async updateCompanyName(userId: string, companyId: string, name: string) {
    const membership = await this.ensureMembership(userId, companyId);
    if (membership.role !== 'ADMIN') {
      throw new ForbiddenException('Only company admins can rename company');
    }
    return this.prisma.company.update({
      where: { id: companyId },
      data: { name },
    });
  }

  async updateProfile(
    userId: string,
    companyId: string,
    profile: {
      legalName?: string;
      organizationName?: string;
      website?: string;
      industry?: string;
      address?: string;
      contactEmail?: string;
      registrationNumber?: string;
      country?: string;
      role?: 'provider' | 'deployer';
    },
  ) {
    const membership = await this.ensureMembership(userId, companyId);
    if (membership.role !== 'ADMIN') {
      throw new ForbiddenException('Only company admins can edit the profile');
    }
    const { organizationName, role, ...details } = profile;
    return this.prisma.company.update({
      where: { id: companyId },
      data: {
        ...(organizationName !== undefined
          ? { name: organizationName.trim() }
          : {}),
        ...(role !== undefined
          ? { aiActRole: role.toUpperCase() as 'PROVIDER' | 'DEPLOYER' }
          : {}),
        ...Object.fromEntries(
          Object.entries(details).map(([key, value]) => [
            key,
            value?.trim() || null,
          ]),
        ),
      },
    });
  }

  async removeMember(userId: string, companyId: string, memberId: string) {
    const membership = await this.ensureMembership(userId, companyId);
    if (membership.role !== 'ADMIN') {
      throw new ForbiddenException('Only company admins can remove members');
    }
    if (memberId === userId) {
      throw new ForbiddenException('Admin cannot remove themselves');
    }

    return this.removeMembership(memberId, companyId);
  }

  async leaveCompany(userId: string, companyId: string) {
    return this.removeMembership(userId, companyId);
  }

  private async removeMembership(userId: string, companyId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const where = { userId_companyId: { userId, companyId } };
        const target = await tx.userCompany.findUnique({
          where,
          include: {
            user: { select: { companyId: true, defaultCompanyId: true } },
          },
        });
        if (!target)
          throw new NotFoundException('User is not assigned to this company');
        if (target.role === 'ADMIN') {
          const adminCount = await tx.userCompany.count({
            where: { companyId, role: 'ADMIN' },
          });
          if (adminCount <= 1)
            throw new ForbiddenException(
              'Company must retain at least one admin',
            );
        }
        await tx.userCompany.delete({ where });
        const { companyId: home, defaultCompanyId: preferred } = target.user;
        if (home === companyId || preferred === companyId) {
          const remaining = await tx.userCompany.findMany({
            where: { userId },
            orderBy: { companyId: 'asc' },
            select: { companyId: true, role: true },
          });
          const next =
            remaining.find((m) => m.companyId === preferred) ??
            remaining.find((m) => m.companyId === home) ??
            remaining[0];
          await tx.user.update({
            where: { id: userId },
            data: {
              companyId: home === companyId ? (next?.companyId ?? null) : home,
              defaultCompanyId: next?.companyId ?? null,
              role: next?.role ?? 'USER',
            },
          });
        }
        return { ok: true };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async createCompanyForUser(userId: string, name?: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { email: true, companyId: true },
      });
      if (!user) throw new NotFoundException('User not found');
      const company = await tx.company.create({
        data: {
          name:
            name?.trim() ||
            `${user.email.split('@')[0] || 'Workspace'}'s workspace`,
          billingEmail: user.email,
        },
      });
      await tx.userCompany.create({
        data: { userId, companyId: company.id, role: 'ADMIN' },
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          defaultCompanyId: company.id,
          companyId: user.companyId ?? company.id,
        },
      });
      return { companyId: company.id, company };
    });
  }
}
