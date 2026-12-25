import { supportedDocumentFormats } from '../../../evidence/application/documents/document-archive';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DocumentItem,
  ProjectDetail,
  ProjectListItem as ProjectListItemContract,
  SectionArtifactItem,
  SectionComment,
  SectionWithMeta,
  StatusEvent,
} from '@complianx/contracts/ai-systems';
import { PrismaService } from '../../../../platform/database/prisma.service';
import type { CreateAiSystemCommand } from './project.commands';
import {
  buildProjectWorkflowSummary,
  loadMaterialChanges,
  projectWorkflowInclude,
} from './project-workflow-summary';
import { LifecycleStage, Prisma, Project } from '@prisma/client';
import type {
  ProjectAccessOptions,
  ProjectAccessRole,
} from './project-access.types';

const projectDetailInclude = Prisma.validator<Prisma.ProjectInclude>()({
  reviewer: { select: { id: true, email: true, role: true } },
  approver: { select: { id: true, email: true, role: true } },
  sections: {
    include: {
      lastEditor: { select: { id: true, email: true } },
      comments: {
        include: {
          author: { select: { id: true, email: true } },
          resolvedBy: { select: { id: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
      statusEvents: {
        include: { actor: { select: { id: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      },
      artifacts: {
        include: {
          uploadedBy: { select: { id: true, email: true } },
          reviewedBy: { select: { id: true, email: true } },
          previousArtifact: {
            select: {
              id: true,
              version: true,
              checksum: true,
              citationKey: true,
            },
          },
        },
        orderBy: { version: 'desc' },
      },
    },
  },
  documents: true,
  statusEvents: {
    include: { actor: { select: { id: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  },
  owner: { select: { id: true, email: true } },
});

const projectListInclude = Prisma.validator<Prisma.ProjectInclude>()({
  ...projectWorkflowInclude,
  sections: {
    select: { id: true, name: true, updatedAt: true },
  },
  documents: {
    select: {
      id: true,
      type: true,
      files: { select: { format: true } },
      createdAt: true,
      version: true,
      frameworkKey: true,
      regulatoryContentVersion: true,
      approvalState: true,
      lifecycleStatus: true,
      provenanceStatus: true,
    },
    orderBy: { createdAt: 'desc' },
  },
});

const projectCloneInclude = Prisma.validator<Prisma.ProjectInclude>()({
  sections: true,
});

const assessmentProfileFields = [
  'description',
  'businessPurpose',
  'intendedUse',
  'intendedUsers',
  'affectedPersons',
  'deploymentGeography',
  'operatorRoles',
  'lifecycleStage',
  'providerOrDeveloper',
  'deployerOrUser',
  'importer',
  'distributor',
  'authorizedRepresentative',
  'generatesContent',
  'useCaseIndicators',
] as const;

type ProjectListItem = Prisma.ProjectGetPayload<{
  include: typeof projectListInclude;
}>;

function toIso(value: Date | null | undefined) {
  return value ? value.toISOString() : undefined;
}

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapSectionComment(comment: {
  id: string;
  body: string;
  createdAt: Date;
  author?: { id: string; email: string } | null;
  resolvedAt?: Date | null;
  resolvedBy?: { id: string; email: string } | null;
  linkedEntityType?: string | null;
  linkedEntityId?: string | null;
  mentions?: Prisma.JsonValue;
}): SectionComment {
  return {
    id: comment.id,
    body: comment.body,
    createdAt: comment.createdAt.toISOString(),
    author: comment.author ?? undefined,
    resolvedAt: toIso(comment.resolvedAt),
    resolvedBy: comment.resolvedBy ?? undefined,
    linkedEntityType: comment.linkedEntityType,
    linkedEntityId: comment.linkedEntityId,
    mentions: Array.isArray(comment.mentions)
      ? comment.mentions.filter(
          (value): value is string => typeof value === 'string',
        )
      : undefined,
  };
}

function mapStatusEvent(event: {
  id: string;
  status: string;
  note?: string | null;
  signature?: string | null;
  createdAt: Date;
  actor?: { id: string; email: string } | null;
}): StatusEvent {
  return {
    id: event.id,
    status: event.status as StatusEvent['status'],
    note: event.note ?? undefined,
    signature: event.signature ?? undefined,
    createdAt: event.createdAt.toISOString(),
    actor: event.actor ?? undefined,
  };
}

function mapArtifact(artifact: {
  id: string;
  originalName: string;
  description?: string | null;
  source?: string | null;
  validFrom?: Date | null;
  expiresAt?: Date | null;
  externalUrl?: string | null;
  provenanceNote?: string | null;
  createdAt: Date;
  size: number;
  mimeType: string;
  version: number;
  checksum: string;
  citationKey: string;
  status: string;
  reviewComment?: string | null;
  reviewedAt?: Date | null;
  uploadedBy?: { id: string; email: string } | null;
  reviewedBy?: { id: string; email: string } | null;
  previousArtifact?: {
    id: string;
    version: number;
    checksum: string;
    citationKey: string;
  } | null;
}): SectionArtifactItem {
  return {
    id: artifact.id,
    originalName: artifact.originalName,
    description: artifact.description ?? undefined,
    source: artifact.source ?? undefined,
    validFrom: toIso(artifact.validFrom),
    expiresAt: toIso(artifact.expiresAt),
    externalUrl: artifact.externalUrl ?? undefined,
    provenanceNote: artifact.provenanceNote ?? undefined,
    createdAt: artifact.createdAt.toISOString(),
    size: artifact.size,
    mimeType: artifact.mimeType,
    version: artifact.version,
    checksum: artifact.checksum,
    citationKey: artifact.citationKey,
    status: artifact.status as SectionArtifactItem['status'],
    reviewComment: artifact.reviewComment ?? undefined,
    reviewedAt: toIso(artifact.reviewedAt),
    uploadedBy: artifact.uploadedBy ?? undefined,
    reviewedBy: artifact.reviewedBy ?? undefined,
    previousArtifact: artifact.previousArtifact ?? undefined,
  };
}

function mapSection(section: {
  id: string;
  name: string;
  content: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
  workflowStatus: string;
  lastEditor?: { id: string; email: string } | null;
  comments?: Array<{
    id: string;
    body: string;
    createdAt: Date;
    author?: { id: string; email: string } | null;
  }>;
  statusEvents?: Array<{
    id: string;
    status: string;
    note?: string | null;
    signature?: string | null;
    createdAt: Date;
    actor?: { id: string; email: string } | null;
  }>;
  artifacts?: Array<Parameters<typeof mapArtifact>[0]>;
}): SectionWithMeta {
  return {
    id: section.id,
    name: section.name,
    content: asRecord(section.content),
    createdAt: section.createdAt.toISOString(),
    updatedAt: section.updatedAt.toISOString(),
    workflowStatus: section.workflowStatus as SectionWithMeta['workflowStatus'],
    lastEditor: section.lastEditor ?? undefined,
    comments: (section.comments ?? []).map(mapSectionComment),
    statusEvents: section.statusEvents?.map(mapStatusEvent),
    artifacts: section.artifacts?.map(mapArtifact),
  };
}

function mapDocument(document: {
  id: string;
  type: string;
  url: string;
  version?: number;
  frameworkKey?: string;
  regulatoryContentVersion?: string | null;
  approvalState?: string;
  lifecycleStatus?: string;
  provenanceStatus?: string;
  createdAt: Date;
}): DocumentItem {
  return {
    id: document.id,
    type: document.type,
    url: document.url,
    version: document.version,
    frameworkKey: document.frameworkKey,
    regulatoryContentVersion: document.regulatoryContentVersion,
    approvalState: document.approvalState as DocumentItem['approvalState'],
    lifecycleStatus:
      document.lifecycleStatus as DocumentItem['lifecycleStatus'],
    provenanceStatus:
      document.provenanceStatus as DocumentItem['provenanceStatus'],
    createdAt: document.createdAt.toISOString(),
  };
}

function mapProjectDetail(
  project: {
    id: string;
    name: string;
    createdAt: Date;
    updatedAt: Date;
    companyId: string | null;
    workflowStatus: string;
    industry: string | null;
    riskLevel: string | null;
    description: string | null;
    businessPurpose: string | null;
    intendedUse: string | null;
    intendedUsers: string | null;
    affectedPersons: string | null;
    deploymentGeography: string | null;
    operatorRoles: Prisma.JsonValue | null;
    lifecycleStage: string | null;
    responsibleOwner: string | null;
    providerOrDeveloper: string | null;
    deployerOrUser: string | null;
    importer: string | null;
    distributor: string | null;
    authorizedRepresentative: string | null;
    generatesContent: boolean | null;
    useCaseIndicators: Prisma.JsonValue | null;
    sourcePublicResultId: string | null;
    dueDate: Date | null;
    reviewerId: string | null;
    approverId: string | null;
    workflowVersion: number;
    owner?: { id: string; email: string } | null;
    reviewer?: { id: string; email: string; role: string } | null;
    approver?: { id: string; email: string; role: string } | null;
    sections?: Array<Parameters<typeof mapSection>[0]>;
    documents?: Array<{
      id: string;
      type: string;
      url: string;
      createdAt: Date;
    }>;
    statusEvents?: Array<Parameters<typeof mapStatusEvent>[0]>;
  },
  viewerRole?: ProjectDetail['viewerRole'],
): ProjectDetail {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    companyId: project.companyId,
    workflowStatus: project.workflowStatus as ProjectDetail['workflowStatus'],
    industry: project.industry,
    riskLevel: project.riskLevel,
    description: project.description,
    businessPurpose: project.businessPurpose,
    intendedUse: project.intendedUse,
    intendedUsers: project.intendedUsers,
    affectedPersons: project.affectedPersons,
    deploymentGeography: project.deploymentGeography,
    operatorRoles: Array.isArray(project.operatorRoles)
      ? project.operatorRoles.filter(
          (value): value is string => typeof value === 'string',
        )
      : [],
    lifecycleStage: project.lifecycleStage,
    responsibleOwner: project.responsibleOwner,
    providerOrDeveloper: project.providerOrDeveloper,
    deployerOrUser: project.deployerOrUser,
    importer: project.importer,
    distributor: project.distributor,
    authorizedRepresentative: project.authorizedRepresentative,
    generatesContent: project.generatesContent,
    useCaseIndicators: Array.isArray(project.useCaseIndicators)
      ? project.useCaseIndicators.filter(
          (value): value is string => typeof value === 'string',
        )
      : [],
    sourcePublicResultId: project.sourcePublicResultId,
    dueDate: project.dueDate?.toISOString() ?? null,
    reviewerId: project.reviewerId,
    approverId: project.approverId,
    workflowVersion: project.workflowVersion,
    owner: project.owner ?? undefined,
    reviewer: project.reviewer ?? undefined,
    approver: project.approver ?? undefined,
    sections: project.sections?.map(mapSection),
    documents: project.documents?.map(mapDocument),
    statusEvents: project.statusEvents?.map(mapStatusEvent),
    viewerRole,
  };
}

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async updateForUser(
    projectId: string,
    userId: string,
    companyId: string,
    dto: CreateAiSystemCommand,
  ) {
    await this.assertOwnership(projectId, userId, companyId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      const before = await tx.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      const project = await tx.project.update({
        where: { id: projectId },
        data: {
          name: dto.name,
          industry: dto.industry,
          description: dto.description,
          businessPurpose: dto.businessPurpose,
          intendedUse: dto.intendedUse,
          intendedUsers: dto.intendedUsers,
          affectedPersons: dto.affectedPersons,
          deploymentGeography: dto.deploymentGeography,
          operatorRoles: dto.operatorRoles as Prisma.InputJsonValue,
          lifecycleStage: dto.lifecycleStage as LifecycleStage,
          responsibleOwner: dto.responsibleOwner,
          providerOrDeveloper: dto.providerOrDeveloper,
          deployerOrUser: dto.deployerOrUser,
          importer: dto.importer,
          distributor: dto.distributor,
          authorizedRepresentative: dto.authorizedRepresentative,
          generatesContent: dto.generatesContent,
          useCaseIndicators: dto.useCaseIndicators as Prisma.InputJsonValue,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        },
        include: projectDetailInclude,
      });
      const changedFields = assessmentProfileFields.filter(
        (key) => JSON.stringify(before[key]) !== JSON.stringify(project[key]),
      );
      if (changedFields.length) {
        await tx.auditEvent.create({
          data: {
            companyId,
            projectId,
            actorId: userId,
            entityType: 'Project',
            entityId: projectId,
            action: 'AI_SYSTEM_PROFILE_UPDATED',
            metadata: { changedFields },
          },
        });
      }
      return mapProjectDetail(project, 'OWNER');
    });
  }

  private async resolveAccess(
    projectId: string,
    userId: string,
    companyId?: string,
    opts?: ProjectAccessOptions,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<{
    project: Project;
    accessRole: ProjectAccessRole;
    membershipRole?: string | null;
  }> {
    const project = await client.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (companyId && project.companyId && project.companyId !== companyId) {
      throw new ForbiddenException('Access denied');
    }
    const membership = project.companyId
      ? await client.userCompany.findUnique({
          where: { userId_companyId: { userId, companyId: project.companyId } },
        })
      : null;
    const accessRole =
      project.ownerId === userId
        ? 'OWNER'
        : project.reviewerId === userId
          ? 'REVIEWER'
          : project.approverId === userId
            ? 'APPROVER'
            : null;
    const allowOwner = opts?.allowOwner ?? true;
    const allowReviewer = opts?.allowReviewer ?? false;
    const allowApprover = opts?.allowApprover ?? false;
    const allowCompanyMember = opts?.allowCompanyMember ?? false;

    if (accessRole === 'OWNER' && allowOwner) {
      if (project.companyId && !membership && companyId) {
        throw new ForbiddenException('Not a member of the workspace');
      }
      return { project, accessRole, membershipRole: membership?.role ?? null };
    }
    if (!membership || (companyId && membership.companyId !== companyId)) {
      throw new ForbiddenException('Not a member of the workspace');
    }
    if (opts?.allowAdministrator && membership.role === 'ADMIN') {
      return {
        project,
        accessRole: accessRole ?? 'MEMBER',
        membershipRole: membership.role,
      };
    }
    if (allowCompanyMember) {
      return {
        project,
        accessRole: accessRole ?? 'MEMBER',
        membershipRole: membership.role,
      };
    }
    if (accessRole === 'REVIEWER' && allowReviewer) {
      return { project, accessRole, membershipRole: membership.role };
    }
    if (accessRole === 'APPROVER' && allowApprover) {
      return { project, accessRole, membershipRole: membership.role };
    }
    throw new ForbiddenException();
  }

  async listForUser(
    userId: string,
    companyId: string,
  ): Promise<ProjectListItemContract[]> {
    const membership = await this.prisma.userCompany.findUnique({
      where: { userId_companyId: { userId, companyId } },
    });
    if (!membership) {
      throw new ForbiddenException('Not a member of this workspace');
    }
    const projects = await this.prisma.project.findMany({
      where: {
        companyId,
      },
      orderBy: { createdAt: 'desc' },
      include: projectListInclude,
    });
    const materialChanges = await loadMaterialChanges(
      this.prisma,
      companyId,
      projects.map((project) => project.id),
    );
    const now = new Date();
    return projects.map((project: ProjectListItem) => ({
      id: project.id,
      name: project.name,
      owner: project.owner,
      reviewer: project.reviewer,
      approver: project.approver,
      industry: project.industry,
      riskLevel: project.riskLevel,
      description: project.description,
      businessPurpose: project.businessPurpose,
      intendedUse: project.intendedUse,
      intendedUsers: project.intendedUsers,
      affectedPersons: project.affectedPersons,
      deploymentGeography: project.deploymentGeography,
      operatorRoles: Array.isArray(project.operatorRoles)
        ? project.operatorRoles.filter(
            (value): value is string => typeof value === 'string',
          )
        : [],
      lifecycleStage: project.lifecycleStage,
      responsibleOwner: project.responsibleOwner,
      providerOrDeveloper: project.providerOrDeveloper,
      deployerOrUser: project.deployerOrUser,
      importer: project.importer,
      distributor: project.distributor,
      authorizedRepresentative: project.authorizedRepresentative,
      generatesContent: project.generatesContent,
      useCaseIndicators: Array.isArray(project.useCaseIndicators)
        ? project.useCaseIndicators.filter(
            (value): value is string => typeof value === 'string',
          )
        : [],
      sourcePublicResultId: project.sourcePublicResultId,
      dueDate: project.dueDate?.toISOString() ?? null,
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
      workflowStatus: project.workflowStatus,
      workflowVersion: project.workflowVersion,
      workflowSummary: buildProjectWorkflowSummary(
        project,
        { id: userId, membershipRole: membership.role },
        materialChanges.get(project.id),
        now,
      ),
      viewerRole:
        project.ownerId === userId
          ? 'OWNER'
          : project.reviewerId === userId
            ? 'REVIEWER'
            : project.approverId === userId
              ? 'APPROVER'
              : 'MEMBER',
      sections: project.sections.map((section) => ({
        id: section.id,
        name: section.name,
        updatedAt: section.updatedAt.toISOString(),
      })),
      documents: project.documents.map((document) => ({
        id: document.id,
        type: document.type,
        formats: supportedDocumentFormats(document.files),
        createdAt: document.createdAt.toISOString(),
        version: document.version,
        frameworkKey: document.frameworkKey,
        regulatoryContentVersion: document.regulatoryContentVersion,
        approvalState:
          document.approvalState as ProjectListItemContract['documents'][number]['approvalState'],
        lifecycleStatus:
          document.lifecycleStatus as ProjectListItemContract['documents'][number]['lifecycleStatus'],
        provenanceStatus:
          document.provenanceStatus as ProjectListItemContract['documents'][number]['provenanceStatus'],
      })),
    }));
  }

  createForUser(
    userId: string,
    companyId: string,
    dto: CreateAiSystemCommand,
  ): Promise<ProjectDetail> {
    return this.prisma.project
      .create({
        data: {
          ...dto,
          lifecycleStage: dto.lifecycleStage
            ? (dto.lifecycleStage as LifecycleStage)
            : undefined,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
          ownerId: userId,
          companyId,
          sections: {
            create: {
              name: 'Evidence',
              content: {},
            },
          },
        },
        include: projectDetailInclude,
      })
      .then((project) => mapProjectDetail(project, 'OWNER'));
  }

  async getOwnedProject(
    projectId: string,
    userId: string,
    companyId?: string,
  ): Promise<ProjectDetail> {
    await this.resolveAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: false,
      allowApprover: false,
    });
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: projectDetailInclude,
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return mapProjectDetail(project, 'OWNER');
  }

  async getProjectForUser(
    projectId: string,
    userId: string,
    companyId?: string,
  ): Promise<ProjectDetail> {
    const access = await this.resolveAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: projectDetailInclude,
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return mapProjectDetail(project, access.accessRole);
  }

  async getWorkflowSummary(
    projectId: string,
    userId: string,
    companyId: string,
  ) {
    const access = await this.resolveAccess(projectId, userId, companyId, {
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        companyId,
        company: { members: { some: { userId } } },
      },
      include: projectWorkflowInclude,
    });
    if (!project) throw new NotFoundException('Project not found');
    const changes = await loadMaterialChanges(this.prisma, companyId, [
      projectId,
    ]);
    return buildProjectWorkflowSummary(
      project,
      { id: userId, membershipRole: access.membershipRole },
      changes.get(projectId),
      new Date(),
      true,
    );
  }

  async assertOwnership(
    projectId: string,
    userId: string,
    companyId?: string,
    client?: Prisma.TransactionClient,
  ): Promise<Project> {
    const { project } = await this.resolveAccess(
      projectId,
      userId,
      companyId,
      {
        allowOwner: true,
        allowReviewer: false,
        allowApprover: false,
      },
      client,
    );
    return project;
  }

  async assertAccess(
    projectId: string,
    userId: string,
    companyId?: string,
    opts?: ProjectAccessOptions,
  ) {
    return this.resolveAccess(projectId, userId, companyId, opts);
  }

  async cloneProject(
    projectId: string,
    userId: string,
    companyId: string,
    name?: string,
  ) {
    const source = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: projectCloneInclude,
    });
    if (!source) {
      throw new NotFoundException('Project not found');
    }
    if (source.ownerId !== userId || source.companyId !== companyId) {
      throw new ForbiddenException();
    }
    const cloneName = name?.trim() || `${source.name} Copy`;
    const newProject = await this.prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          name: cloneName,
          industry: source.industry,
          riskLevel: source.riskLevel,
          description: source.description,
          businessPurpose: source.businessPurpose,
          intendedUse: source.intendedUse,
          intendedUsers: source.intendedUsers,
          affectedPersons: source.affectedPersons,
          deploymentGeography: source.deploymentGeography,
          operatorRoles: source.operatorRoles ?? undefined,
          lifecycleStage: source.lifecycleStage ?? undefined,
          responsibleOwner: source.responsibleOwner,
          providerOrDeveloper: source.providerOrDeveloper,
          deployerOrUser: source.deployerOrUser,
          importer: source.importer,
          distributor: source.distributor,
          authorizedRepresentative: source.authorizedRepresentative,
          generatesContent: source.generatesContent,
          useCaseIndicators: source.useCaseIndicators ?? undefined,
          sourcePublicResultId: source.sourcePublicResultId,
          dueDate: source.dueDate ?? undefined,
          ownerId: userId,
          companyId,
        },
      });
      if (source.sections.length) {
        await tx.section.createMany({
          data: source.sections.map((section) => ({
            name: section.name,
            content: section.content as Prisma.InputJsonValue,
            projectId: created.id,
          })),
        });
      }
      return created;
    });
    return this.getOwnedProject(newProject.id, userId);
  }
}
