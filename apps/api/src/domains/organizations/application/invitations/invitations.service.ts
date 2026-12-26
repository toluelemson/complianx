import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { randomBytes } from 'crypto';
import { EmailService } from '../../../../platform/email/email.service';
import type {
  OrganizationActor,
  OrganizationRole,
} from '../../domain/membership/organization-membership.types';

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  private async resolveRoleForNewMember(
    companyId: string,
    requestedRole: OrganizationRole = 'USER',
  ): Promise<'USER' | 'REVIEWER' | 'ADMIN'> {
    const memberCount = await this.prisma.userCompany.count({
      where: { companyId },
    });
    if (memberCount === 0) {
      return 'ADMIN';
    }
    return requestedRole === 'COMPANY_ADMIN' ? 'ADMIN' : requestedRole;
  }

  private ensureAdmin(user: OrganizationActor, companyId: string) {
    const membership = (user.companies ?? []).find(
      (entry) => entry.companyId === companyId,
    );
    const legacy =
      !user.companies?.length &&
      (user.companyId === companyId || user.defaultCompanyId === companyId);
    const membershipRole = membership?.role ?? (legacy ? user.role : undefined);
    if (membershipRole !== 'ADMIN' && membershipRole !== 'COMPANY_ADMIN') {
      throw new ForbiddenException('Admin privileges required');
    }
  }

  async createInvitation(
    user: OrganizationActor,
    email: string,
    companyId: string,
  ) {
    this.ensureAdmin(user, companyId);
    const normalizedEmail = email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { companies: true },
    });
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
    // Auto-attach existing users to the company to avoid a stalled invite flow
    if (existingUser) {
      const membership = await this.prisma.userCompany.findUnique({
        where: { userId_companyId: { userId: existingUser.id, companyId } },
      });
      if (!membership) {
        const roleToAssign = await this.resolveRoleForNewMember(
          companyId,
          'USER',
        );
        await this.prisma.userCompany.create({
          data: { userId: existingUser.id, companyId, role: roleToAssign },
        });
        if (roleToAssign === 'ADMIN' && existingUser.role !== 'ADMIN') {
          await this.prisma.user.update({
            where: { id: existingUser.id },
            data: { role: 'ADMIN' },
          });
        }
      }
    }
    const invitation = await (this.prisma as any).invitation.create({
      data: {
        email: normalizedEmail,
        token,
        companyId,
        invitedById: user.userId,
        expiresAt,
        acceptedAt: existingUser ? new Date() : null,
      },
    });
    if (existingUser) {
      await this.emailService.sendCustomEmail(
        normalizedEmail,
        'You were added to a company on NeuralDocx',
        'An admin added you to their workspace. Log in to access the company.',
      );
    } else {
      await this.emailService.sendInvitation(normalizedEmail, token);
    }
    return invitation;
  }

  async listInvitations(user: OrganizationActor, companyId: string) {
    this.ensureAdmin(user, companyId);
    return (this.prisma as any).invitation.findMany({
      where: {
        companyId,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getInvitationByToken(token: string) {
    const invitation = await (this.prisma as any).invitation.findUnique({
      where: { token },
      include: { company: true },
    });
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.expiresAt < new Date()
    ) {
      throw new NotFoundException('Invitation invalid or expired');
    }
    return invitation;
  }

  async acceptInvitationForUser(
    token: string,
    userId: string,
    userEmail: string,
  ) {
    const invitation = await this.getInvitationByToken(token);
    if (
      invitation.email &&
      invitation.email.toLowerCase() !== (userEmail || '').toLowerCase()
    ) {
      throw new ForbiddenException('Invitation email mismatch');
    }
    const membership = await this.prisma.userCompany.findUnique({
      where: { userId_companyId: { userId, companyId: invitation.companyId } },
    });
    if (!membership) {
      const roleToAssign = await this.resolveRoleForNewMember(
        invitation.companyId,
        'USER',
      );
      await this.prisma.userCompany.create({
        data: { userId, companyId: invitation.companyId, role: roleToAssign },
      });
      if (roleToAssign === 'ADMIN') {
        await this.prisma.user.update({
          where: { id: userId },
          data: { role: 'ADMIN' },
        });
      }
    }
    await (this.prisma as any).invitation.update({
      where: { token },
      data: { acceptedAt: new Date() },
    });
    return { companyId: invitation.companyId };
  }

  async markAccepted(token: string) {
    return (this.prisma as any).invitation.update({
      where: { token },
      data: { acceptedAt: new Date() },
    });
  }
}
