import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from '../src/platform/database/prisma.service';
import { EmailService } from '../src/platform/email/email.service';
import { ReportGenerationQueueService } from '../src/domains/reporting/application/report-generation/report-generation-queue.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../src/platform/files/file-storage.port';
import bcrypt from 'bcrypt';
import { promises as fs } from 'node:fs';

process.env.MONETIZATION_ENABLED = 'false';

describe('API security (e2e)', () => {
  let app: INestApplication<App>;
  const sendVerificationEmail = jest.fn().mockResolvedValue(undefined);

  beforeEach(async () => {
    sendVerificationEmail.mockClear();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailService)
      .useValue({
        sendVerificationEmail,
        sendInvitation: jest.fn().mockResolvedValue(undefined),
        sendPasswordReset: jest.fn().mockResolvedValue(undefined),
        sendReminder: jest.fn().mockResolvedValue(undefined),
        sendCustomEmail: jest.fn().mockResolvedValue(undefined),
      } satisfies Pick<EmailService, keyof EmailService>)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated access to tenant billing data', () => {
    return request(app.getHttpServer()).get('/api/billing/plan').expect(401);
  });

  it('protects and validates V2 callbacks before lookup', async () => {
    const configuration = app.get(ConfigService);
    const get = configuration.get.bind(configuration);
    const configured = jest
      .spyOn(configuration, 'get')
      .mockImplementation(((key: string) =>
        key === 'AIKI_WORKER_URL'
          ? 'http://worker.example.invalid'
          : key === 'AIKI_SERVICE_TOKEN'
            ? 'stage-fixture-token'
            : get(key)) as typeof configuration.get);
    try {
      const endpoint = '/api/internal/aiki/report-generation/v2/prepare';
      const http = request(app.getHttpServer());
      const payload = {
        generationId: 'test-run',
        projectId: 'test-project',
        operationId: 'test-operation',
        attempt: 1,
      };
      await http.post(endpoint).send(payload).expect(403);
      await http
        .post(endpoint)
        .set('authorization', 'Bearer wrong')
        .send(payload)
        .expect(403);
      await http
        .post(endpoint)
        .set('authorization', 'Bearer stage-fixture-token')
        .send({ ...payload, attempt: 0 })
        .expect(400);
      await http
        .post(endpoint)
        .set('authorization', 'Bearer stage-fixture-token')
        .send(payload)
        .expect(403)
        .expect(({ body }) =>
          expect(body.code).toBe('GENERATION_SCOPE_MISMATCH'),
        );
    } finally {
      configured.mockRestore();
    }
  });

  it('rejects unauthenticated package verification', () => {
    return request(app.getHttpServer())
      .get('/api/ai-systems/project-1/reports/packages/package-1/verify')
      .expect(401);
  });

  it('rejects unauthenticated evidence downloads', () => {
    return request(app.getHttpServer())
      .get('/api/artifacts/artifact-1/download')
      .expect(401);
  });

  it('authenticates the deterministic E2E fixture', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'e2e-test-password',
      })
      .expect(201);
    expect(response.body.token).toEqual(expect.any(String));
    await request(app.getHttpServer())
      .get('/api/billing/plan')
      .set('Authorization', `Bearer ${response.body.token}`)
      .set('x-company-id', 'e2e-company')
      .expect(200);
  });

  it('scopes team permissions and profile responses to current memberships', async () => {
    const prisma = app.get(PrismaService);
    const http = request(app.getHttpServer());
    const email = `workspace-owner-${Date.now()}@example.invalid`;
    const company = await prisma.company.create({
      data: { name: 'Team workspace' },
    });
    const owner = await prisma.user.create({
      data: {
        email,
        emailVerified: true,
        passwordHash: await bcrypt.hash('local-e2e-password', 4),
        role: 'ADMIN',
        companyId: company.id,
        defaultCompanyId: company.id,
        companies: { create: { companyId: company.id, role: 'USER' } },
      },
    });
    const login = await http
      .post('/api/auth/login')
      .send({ email, password: 'local-e2e-password' })
      .expect(201);
    const headers = (id: string) => ({
      Authorization: `Bearer ${login.body.token}`,
      'x-company-id': id,
    });
    const created = await http
      .post('/api/company/create')
      .set(headers(company.id))
      .send({ name: 'New workspace' })
      .expect(201);
    const newCompanyId = created.body.companyId;
    const member = await prisma.user.create({
      data: {
        email: `workspace-member-${Date.now()}@example.invalid`,
        passwordHash: 'test-only',
        companies: {
          create: [{ companyId: company.id }, { companyId: newCompanyId }],
        },
      },
    });
    await http.get('/api/users').set(headers(company.id)).expect(403);
    await http
      .patch(`/api/users/${member.id}/role`)
      .set(headers(company.id))
      .send({ role: 'ADMIN' })
      .expect(403);
    await http
      .post('/api/invitations')
      .set(headers(company.id))
      .send({ email: member.email })
      .expect(403);
    const team = await http
      .get('/api/users')
      .set(headers(newCompanyId))
      .expect(200);
    expect(team.body).toEqual(
      expect.arrayContaining([
        { id: owner.id, email, role: 'ADMIN', createdAt: expect.any(String) },
        {
          id: member.id,
          email: member.email,
          role: 'USER',
          createdAt: expect.any(String),
        },
      ]),
    );
    const updated = await http
      .patch(`/api/users/${member.id}/role`)
      .set(headers(newCompanyId))
      .send({ role: 'REVIEWER' })
      .expect(200);
    expect(updated.body).toEqual({
      id: member.id,
      email: member.email,
      role: 'REVIEWER',
      createdAt: expect.any(String),
    });
    const profile = await http
      .patch('/api/users/me')
      .set(headers(newCompanyId))
      .send({ firstName: 'Alex' })
      .expect(200);
    expect(profile.body).not.toHaveProperty('passwordHash');
    expect(profile.body).not.toHaveProperty('passwordResetToken');
    expect(profile.body).not.toHaveProperty('emailVerificationToken');
    expect(profile.body.companies).toEqual(
      expect.arrayContaining([
        { companyId: company.id, companyName: company.name, role: 'USER' },
        {
          companyId: newCompanyId,
          companyName: 'New workspace',
          role: 'ADMIN',
        },
      ]),
    );
    await http
      .post('/api/company/leave')
      .set(headers(newCompanyId))
      .expect(403);
    await http
      .patch(`/api/company/members/${member.id}/remove`)
      .set(headers(newCompanyId))
      .expect(200, { ok: true });
    expect(
      await prisma.userCompany.findMany({ where: { userId: member.id } }),
    ).toEqual([{ userId: member.id, companyId: company.id, role: 'USER' }]);
    await http.post('/api/company/leave').set(headers(company.id)).expect(201);
    await http.get('/api/company').set(headers(company.id)).expect(403);
    await http.get('/api/company').set(headers(newCompanyId)).expect(200);
  });

  it('creates a tenant-scoped project with the authenticated fixture', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'e2e-test-password',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/projects')
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .send({ name: `E2E project ${Date.now()}` })
      .expect(201)
      .expect(({ body }) => {
        expect(body.companyId).toBe('e2e-company');
        expect(body.sections).toEqual([
          expect.objectContaining({ name: 'Evidence' }),
        ]);
      });
  });

  it('queues an explicit regeneration for the owning project and preserves the saved PDF', async () => {
    const http = request(app.getHttpServer());
    const login = await http
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'e2e-test-password',
      })
      .expect(201);
    const headers = {
      Authorization: `Bearer ${login.body.token}`,
      'x-company-id': 'e2e-company',
    };
    const first = await http
      .post('/api/projects')
      .set(headers)
      .send({ name: 'Fictional document regeneration' })
      .expect(201);
    const other = await http
      .post('/api/projects')
      .set(headers)
      .send({ name: 'Separate project' })
      .expect(201);
    const prisma = app.get(PrismaService);
    const storage = app.get<FileStorage>(FILE_STORAGE);
    const content = Buffer.from('%PDF-1.7\nImmutable document fixture');
    const fileName = `${first.body.id}-document-fixture.pdf`;
    await storage.write('documents', fileName, content);
    const document = await prisma.document.create({
      data: { projectId: first.body.id, type: 'model_card', url: fileName },
    });
    await prisma.section.createMany({
      data: [
        {
          name: 'system_overview',
          content: {
            purpose: 'Fixture',
            intendedUsers: 'QA',
            deploymentContext: 'Lab',
          },
        },
        {
          name: 'model_info',
          content: {
            modelType: 'Synthetic',
            trainingData: 'Fixture only',
            metrics: 'Measured in QA',
          },
        },
        {
          name: 'data_governance',
          content: { dataSources: 'Fixture only', privacy: 'No personal data' },
        },
        {
          name: 'risk_assessment',
          content: {
            risks: 'Synthetic case',
            likelihood: 'Low',
            impact: 'Lab only',
          },
        },
      ].map((row) => ({ ...row, projectId: first.body.id })),
    });
    const queue = jest
      .spyOn(app.get(ReportGenerationQueueService), 'enqueue')
      .mockResolvedValue({
        runId: 'test-run',
        operationId: 'test-operation',
      });
    await http
      .post(`/api/projects/${other.body.id}/generate/${document.id}/regenerate`)
      .set(headers)
      .send({ operationId: 'test-operation' })
      .expect(404);
    expect(queue).not.toHaveBeenCalled();
    const download = `/api/documents/${document.id}/download`;
    const pre = await http.get(download).set(headers).expect(200);
    expect(pre.body).toEqual(content);
    await http
      .post(`/api/projects/${first.body.id}/generate/${document.id}/regenerate`)
      .set(headers)
      .send({ operationId: 'test-operation' })
      .expect(202)
      .expect({ runId: 'test-run', operationId: 'test-operation' });
    expect(queue).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: first.body.id,
        companyId: 'e2e-company',
        documentTypes: ['model_card'],
        regeneratedFromId: document.id,
        operationId: 'test-operation',
      }),
    );
    const runsPath = `/api/projects/${first.body.id}/generate/runs`;
    await http.get(runsPath).expect(401);
    const { body: runs } = await http.get(runsPath).set(headers).expect(200);
    expect(runs).toEqual([
      expect.objectContaining({
        operationId: 'test-operation',
        state: 'QUEUED',
        totalSections: 5,
      }),
    ]);
    await http
      .post(`/api/projects/${other.body.id}/generate/runs/${runs[0].id}/cancel`)
      .set(headers)
      .expect(404);
    await http
      .post(`${runsPath}/${runs[0].id}/cancel`)
      .set(headers)
      .expect(204);
    await http
      .get(runsPath)
      .set(headers)
      .expect(200)
      .expect(({ body }) => {
        expect(body[0].state).toBe('CANCELLED');
      });
    const post = await http.get(download).set(headers).expect(200);
    expect(post.body).toEqual(content);
    expect(
      await prisma.document.findUnique({ where: { id: document.id } }),
    ).toEqual(document);
  });

  it('registers an AI system inside the active tenant', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'e2e-test-password',
      })
      .expect(201);
    const response = await request(app.getHttpServer())
      .post('/api/ai-systems')
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .send({ name: `E2E AI system ${Date.now()}` })
      .expect(201);
    expect(response.body.companyId).toBe('e2e-company');
  });

  it('rejects signup into an existing company without an invitation', async () => {
    const email = `uninvited-${Date.now()}@example.invalid`;
    await request(app.getHttpServer())
      .post('/api/auth/signup')
      .send({
        email,
        password: 'e2e-test-password',
        companyId: 'e2e-company',
      })
      .expect(409)
      .expect(({ body }) => {
        expect(body.message).toBe(
          'A valid invitation is required to join an existing company',
        );
      });

    const prisma = app.get(PrismaService);
    await expect(
      prisma.user.findUnique({ where: { email } }),
    ).resolves.toBeNull();
  });

  it('keeps a checker result in signup and resend verification links without accepting arbitrary redirects', async () => {
    const http = request(app.getHttpServer());
    const email = `checker-owner-${Date.now()}@example.invalid`;
    const publicResultId = 'public_0123456789abcdefabcd';
    await http
      .post('/api/auth/signup')
      .send({
        email,
        password: 'local-e2e-password',
        accountType: 'personal',
        publicResultId: 'https://outside.example',
      })
      .expect(400);
    await http
      .post('/api/auth/signup')
      .send({
        email,
        password: 'local-e2e-password',
        accountType: 'personal',
        publicResultId,
      })
      .expect(201);
    expect(sendVerificationEmail).toHaveBeenCalledWith(
      email,
      expect.any(String),
      publicResultId,
    );
    sendVerificationEmail.mockClear();
    await http
      .post('/api/auth/resend-verification')
      .send({ email, publicResultId })
      .expect(201);
    expect(sendVerificationEmail).toHaveBeenCalledWith(
      email,
      expect.any(String),
      publicResultId,
    );
  });

  it('registers a new organization owner and opens their AI system workflow', async () => {
    const http = request(app.getHttpServer());
    const email = `recruitment-owner-${Date.now()}@example.invalid`;
    const password = 'local-e2e-password';
    const signup = await http
      .post('/api/auth/signup')
      .send({
        email,
        password,
        accountType: 'organization',
        companyName: 'Fictional Recruitment Ltd',
      })
      .expect(201);
    const companyId = signup.body.user.companyId;
    expect(companyId).toEqual(expect.any(String));
    expect(sendVerificationEmail).toHaveBeenCalledWith(
      email,
      expect.any(String),
    );
    const user = await app.get(PrismaService).user.findUniqueOrThrow({
      where: { email },
      select: { emailVerificationToken: true },
    });
    await http
      .post('/api/auth/verify-email')
      .send({ token: user.emailVerificationToken })
      .expect(201);
    const login = await http
      .post('/api/auth/login')
      .send({ email, password })
      .expect(201);
    const headers = {
      Authorization: `Bearer ${login.body.token}`,
      'X-Company-Id': companyId,
    };
    await http.get('/api/company').set(headers).expect(200);
    const project = await http
      .post('/api/projects')
      .set(headers)
      .send({
        name: 'Candidate ranking',
        intendedUse: 'Rank applications for human review',
      })
      .expect(201);
    await http
      .get(`/api/projects/${project.body.id}/workflow-summary`)
      .set(headers)
      .expect(200)
      .expect(({ body }) => {
        expect(body.completedStages).toEqual(['register']);
        expect(body.nextAction.stage).toBe('assess');
      });
  });

  it('runs preliminary EU AI Act classification for the system', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'e2e-test-password',
      })
      .expect(201);
    const system = await request(app.getHttpServer())
      .post('/api/ai-systems')
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .send({ name: `E2E classified system ${Date.now()}` })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/ai-systems/${system.body.id}/assessments/preliminary`)
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .expect(201);
    const obligations = await request(app.getHttpServer())
      .get(`/api/ai-systems/${system.body.id}/obligations`)
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .expect(200);
    expect(obligations.body).toEqual(expect.any(Array));
    const sections = await request(app.getHttpServer())
      .get(`/api/projects/${system.body.id}/sections`)
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('x-company-id', 'e2e-company')
      .expect(200);
    expect(sections.body).toEqual(expect.any(Array));
    if (sections.body[0]) {
      const upload = await request(app.getHttpServer())
        .post(
          `/api/projects/${system.body.id}/sections/${sections.body[0].id}/artifacts`,
        )
        .set('Authorization', `Bearer ${login.body.token}`)
        .set('x-company-id', 'e2e-company')
        .attach('file', Buffer.from('E2E evidence'), 'evidence.txt')
        .expect(201);
      expect(upload.body.checksum).toEqual(expect.any(String));
      expect(upload.body.version).toBe(1);
      await request(app.getHttpServer())
        .patch(`/api/artifacts/${upload.body.id}/review`)
        .set('Authorization', `Bearer ${login.body.token}`)
        .set('x-company-id', 'e2e-company')
        .send({ status: 'APPROVED', comment: 'E2E evidence review' })
        .expect(200);
      if (obligations.body[0]) {
        await request(app.getHttpServer())
          .post(
            `/api/ai-systems/${system.body.id}/obligations/${obligations.body[0].id}/evidence`,
          )
          .set('Authorization', `Bearer ${login.body.token}`)
          .set('x-company-id', 'e2e-company')
          .send({ artifactId: upload.body.id, linkType: 'SUPPORTING' })
          .expect(201);
        const traceability = await request(app.getHttpServer())
          .get(
            `/api/ai-systems/${system.body.id}/obligations/${obligations.body[0].id}/traceability`,
          )
          .set('Authorization', `Bearer ${login.body.token}`)
          .set('x-company-id', 'e2e-company')
          .expect(200);
        expect(traceability.body.evidence).toEqual(expect.any(Array));
      }
    }
  });

  it('completes and protects the compliance-package golden path', async () => {
    const prisma = app.get(PrismaService);
    const storage = app.get<FileStorage>(FILE_STORAGE);
    const adminId = '10000000-0000-4000-8000-000000000001';
    const memberId = '10000000-0000-4000-8000-000000000002';
    const outsiderId = '10000000-0000-4000-8000-000000000003';
    const reviewerId = '10000000-0000-4000-8000-000000000004';
    const otherCompanyId = 'e2e-other-company';
    const passwordHash = await bcrypt.hash('e2e-test-password', 4);
    await prisma.company.upsert({
      where: { id: otherCompanyId },
      update: {},
      create: { id: otherCompanyId, name: 'E2E Other Company' },
    });
    for (const fixture of [
      {
        id: adminId,
        email: 'e2e-admin@example.invalid',
        companyId: 'e2e-company',
        role: 'ADMIN' as const,
      },
      {
        id: memberId,
        email: 'e2e-member@example.invalid',
        companyId: 'e2e-company',
        role: 'USER' as const,
      },
      {
        id: outsiderId,
        email: 'e2e-outsider@example.invalid',
        companyId: otherCompanyId,
        role: 'ADMIN' as const,
      },
      {
        id: reviewerId,
        email: 'e2e-reviewer@example.invalid',
        companyId: 'e2e-company',
        role: 'REVIEWER' as const,
      },
    ]) {
      await prisma.user.upsert({
        where: { id: fixture.id },
        update: {
          email: fixture.email,
          passwordHash,
          companyId: fixture.companyId,
          defaultCompanyId: fixture.companyId,
          role: fixture.role,
          emailVerified: true,
        },
        create: {
          id: fixture.id,
          email: fixture.email,
          passwordHash,
          companyId: fixture.companyId,
          defaultCompanyId: fixture.companyId,
          role: fixture.role,
          emailVerified: true,
        },
      });
      await prisma.userCompany.upsert({
        where: {
          userId_companyId: {
            userId: fixture.id,
            companyId: fixture.companyId,
          },
        },
        update: { role: fixture.role },
        create: {
          userId: fixture.id,
          companyId: fixture.companyId,
          role: fixture.role,
        },
      });
    }

    const login = async (email: string) =>
      (
        await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email, password: 'e2e-test-password' })
          .expect(201)
      ).body.token as string;
    const adminToken = await login('e2e-admin@example.invalid');
    const memberToken = await login('e2e-member@example.invalid');
    const outsiderToken = await login('e2e-outsider@example.invalid');
    const reviewerToken = await login('e2e-reviewer@example.invalid');
    const authenticated = (token: string, companyId = 'e2e-company') => ({
      Authorization: `Bearer ${token}`,
      'x-company-id': companyId,
    });

    const project = await request(app.getHttpServer())
      .post('/api/ai-systems')
      .set(authenticated(adminToken))
      .send({
        name: `Fictional recruitment AI ${Date.now()}`,
        industry: 'software',
        description: 'Deterministic E2E AI system',
        businessPurpose: 'Compliance workflow verification',
        intendedUse: 'Help recruiters rank applications for human review',
        intendedUsers: 'Compliance staff',
        affectedPersons: 'Employees',
        deploymentGeography: 'EU',
        operatorRoles: ['provider'],
        lifecycleStage: 'PRODUCTION',
        responsibleOwner: 'E2E Admin',
        providerOrDeveloper: 'Neuraldocx',
        generatesContent: false,
        useCaseIndicators: [],
      })
      .expect(201);

    const base = `/api/ai-systems/${project.body.id}`;
    const summaryUrl = `/api/projects/${project.body.id}/workflow-summary`;
    const ownerHeaders = authenticated(adminToken);
    await request(app.getHttpServer()).get(summaryUrl).expect(401);
    await request(app.getHttpServer())
      .get(summaryUrl)
      .set(authenticated(outsiderToken, otherCompanyId))
      .expect(403);
    const registered = await request(app.getHttpServer())
      .get(summaryUrl)
      .set(ownerHeaders)
      .expect(200);
    expect(registered.body).toMatchObject({
      completedStages: ['register'],
      nextAction: { stage: 'assess' },
    });
    const asset = await request(app.getHttpServer())
      .post(`${base}/system-assets`)
      .set(ownerHeaders)
      .send({
        name: 'Candidate ranking model',
        assetType: 'MODEL',
        lifecycleStage: 'PRODUCTION',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`${base}/lifecycle-events`)
      .set(ownerHeaders)
      .send({ stage: 'PRODUCTION', happenedAt: new Date().toISOString() })
      .expect(201);
    await request(app.getHttpServer())
      .post(`${base}/stakeholders`)
      .set(ownerHeaders)
      .send({ role: 'PROVIDER', name: 'Fictional Recruitment Ltd' })
      .expect(201);
    const assessment = await request(app.getHttpServer())
      .post(`${base}/assessments`)
      .set(ownerHeaders)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .put(`${base}/assessments/${assessment.body.id}/answers`)
      .set(ownerHeaders)
      .send({
        answers: {
          is_ai_system: true,
          used_in_eu: true,
          company_role: 'provider',
          intended_use: 'Rank job applications for recruiter review',
          affected_persons: 'Candidates for open roles',
          high_risk_contexts: ['employment'],
          prohibited_use_cases: [],
          annex_i_safety_component: false,
          art_6_3_exception: false,
          profiling: false,
          gpai_involvement: false,
          transparency_triggers: [],
        },
      })
      .expect(200);
    const classification = await request(app.getHttpServer())
      .post(`${base}/assessments/${assessment.body.id}/classify`)
      .set(authenticated(adminToken))
      .expect(201);
    await request(app.getHttpServer())
      .post(
        `/api/ai-systems/${project.body.id}/assessments/classifications/${classification.body.id}/review`,
      )
      .set(authenticated(adminToken))
      .send({ status: 'REVIEWED', reason: 'Human classification review' })
      .expect(201);

    const sectionsResponse = await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/sections`)
      .set(authenticated(adminToken))
      .expect(200);
    const completeContent = {
      purpose: 'Documented purpose',
      intendedUsers: 'Compliance staff',
      deploymentContext: 'EU production',
      modelType: 'Rules and language model',
      trainingData: 'Documented data sources',
      metrics: 'Quality metrics',
      dataSources: 'Approved sources',
      qualityChecks: 'Validated checks',
      privacy: 'Privacy review',
      risks: 'Documented risks',
      likelihood: 'Medium',
      impact: 'Medium',
      roles: 'Assigned reviewers',
      escalations: 'Escalation procedure',
      monitoringPlan: 'Continuous monitoring',
      maintenance: 'Quarterly maintenance',
    };
    const requiredSectionNames = [
      'system_overview',
      'model_info',
      'data_governance',
      'risk_assessment',
      'human_oversight',
      'monitoring',
    ];
    const sections = [...sectionsResponse.body];
    for (const name of requiredSectionNames) {
      if (sections.some((section) => section.name === name)) continue;
      sections.push(
        (
          await request(app.getHttpServer())
            .post(`/api/projects/${project.body.id}/sections`)
            .set(authenticated(adminToken))
            .send({ name, content: completeContent })
            .expect(201)
        ).body,
      );
    }
    for (const section of sections) {
      await request(app.getHttpServer())
        .put(`/api/projects/${project.body.id}/sections/${section.id}`)
        .set(authenticated(adminToken))
        .send({ content: completeContent })
        .expect(200);
    }

    const initialEvidence = await request(app.getHttpServer())
      .post(
        `/api/projects/${project.body.id}/sections/${sections[0].id}/artifacts`,
      )
      .set(authenticated(adminToken))
      .attach('file', Buffer.from('Reviewed golden-path evidence'), {
        filename: 'evidence.txt',
        contentType: 'text/plain',
      })
      .expect(201);
    await prisma.project.update({
      where: { id: project.body.id },
      data: { reviewerId },
    });
    await request(app.getHttpServer())
      .patch(`/api/artifacts/${initialEvidence.body.id}/review`)
      .set(authenticated(reviewerToken))
      .send({
        status: 'REJECTED',
        comment: 'Provide the redacted recruitment test results',
      })
      .expect(200);
    const evidence = await request(app.getHttpServer())
      .post(
        `/api/projects/${project.body.id}/sections/${sections[0].id}/artifacts`,
      )
      .set(ownerHeaders)
      .attach('file', Buffer.from('Redacted recruitment validation results'), {
        filename: 'replacement.txt',
        contentType: 'text/plain',
      })
      .expect(201);
    expect(evidence.body).toMatchObject({
      previousArtifactId: initialEvidence.body.id,
      version: 2,
      status: 'PENDING',
    });
    await request(app.getHttpServer())
      .patch(`/api/artifacts/${evidence.body.id}/review`)
      .set(authenticated(reviewerToken))
      .send({ status: 'APPROVED', comment: 'Human evidence review' })
      .expect(200);

    const obligations = await request(app.getHttpServer())
      .get(`/api/ai-systems/${project.body.id}/obligations`)
      .set(authenticated(adminToken))
      .expect(200);
    const evidenceLinks: Array<{ id: string }> = [];
    const scoringRows: Array<{
      obligationId: string;
      score: number;
      state: string;
      rationale: string;
    }> = [];
    expect(obligations.body.length).toBeGreaterThan(0);
    for (const obligation of obligations.body) {
      await request(app.getHttpServer())
        .put(`${base}/obligations/${obligation.id}/assets`)
        .set(ownerHeaders)
        .send({ assetIds: [asset.body.id] })
        .expect(200);
      await request(app.getHttpServer())
        .post(`${base}/obligations/${obligation.id}/technical-measures`)
        .set(ownerHeaders)
        .send({
          title: 'Human oversight and validation',
          status: 'COMPLETE',
          verificationNotes: 'Verified against test evidence',
        })
        .expect(201);
      const link = await request(app.getHttpServer())
        .post(
          `/api/ai-systems/${project.body.id}/obligations/${obligation.id}/evidence`,
        )
        .set(authenticated(adminToken))
        .send({ artifactId: evidence.body.id, linkType: 'SUPPORTING' })
        .expect(201);
      evidenceLinks.push(link.body);
      await request(app.getHttpServer())
        .patch(
          `/api/ai-systems/${project.body.id}/obligations/${obligation.id}`,
        )
        .set(authenticated(adminToken))
        .send({
          ownerId: adminId,
          status: 'COMPLETE',
          approvalState: 'APPROVED',
        })
        .expect(200);
      scoringRows.push({
        obligationId: obligation.id,
        score: 100,
        state: 'SATISFIED',
        rationale: 'Reviewed test evidence and implementation',
      });
    }
    await request(app.getHttpServer())
      .put(`${base}/assessments/${assessment.body.id}/scoring`)
      .set(ownerHeaders)
      .send({ rows: scoringRows })
      .expect(200);
    await request(app.getHttpServer())
      .post(`${base}/assessments/${assessment.body.id}/finalize`)
      .set(ownerHeaders)
      .expect(201);

    const obligationId = obligations.body[0].id;
    const reviewerHeaders = authenticated(reviewerToken);
    const finding = await request(app.getHttpServer())
      .post(`${base}/findings`)
      .set(ownerHeaders)
      .send({
        obligationId,
        source: 'MANUAL_REVIEW',
        severity: 'MEDIUM',
        description: 'Verify the candidate-ranking validation results',
      })
      .expect(201);
    const findingUrl = `${base}/findings/${finding.body.id}`;
    for (const status of ['ACKNOWLEDGED', 'IN_REMEDIATION']) {
      await request(app.getHttpServer())
        .patch(findingUrl)
        .set(ownerHeaders)
        .send({ status })
        .expect(200);
    }
    const action = await request(app.getHttpServer())
      .post(`${base}/obligations/${obligationId}/actions`)
      .set(ownerHeaders)
      .send({
        title: 'Collect reviewed candidate-ranking results',
        findingId: finding.body.id,
      })
      .expect(201);
    const actionUrl = `${base}/actions/${action.body.id}`;
    await request(app.getHttpServer())
      .patch(actionUrl)
      .set(ownerHeaders)
      .send({
        status: 'READY_FOR_REVIEW',
        closureNotes: 'Linked redacted validation results',
        closureEvidenceId: evidenceLinks[0].id,
      })
      .expect(200);
    await request(app.getHttpServer())
      .patch(actionUrl)
      .set(reviewerHeaders)
      .send({ status: 'COMPLETED' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(findingUrl)
      .set(ownerHeaders)
      .send({
        status: 'READY_FOR_REVIEW',
        resolutionSummary: 'Reviewer confirmed the redacted test results',
      })
      .expect(200);
    await request(app.getHttpServer())
      .patch(findingUrl)
      .set(reviewerHeaders)
      .send({
        status: 'RESOLVED',
        reviewerDecision: 'Verified closure evidence',
      })
      .expect(200);

    const documentName = `${project.body.id}-approved-e2e.pdf`;
    await storage.write(
      'documents',
      documentName,
      Buffer.from('%PDF-1.7\nE2E'),
    );
    const document = await prisma.document.create({
      data: {
        projectId: project.body.id,
        type: 'technical_documentation',
        url: documentName,
        lifecycleStatus: 'CURRENT',
        provenanceStatus: 'COMPLETE',
      },
    });
    await request(app.getHttpServer())
      .patch(`/api/documents/${document.id}/approve`)
      .set(authenticated(adminToken))
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/submit`)
      .set(authenticated(adminToken))
      .send({
        reviewerId,
        approverId: adminId,
        note: 'Ready for review',
      })
      .expect(201);
    const duplicate = await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/submit`)
      .set(ownerHeaders)
      .send({ reviewerId, approverId: adminId });
    expect(duplicate.status).toBeGreaterThanOrEqual(400);
    expect(duplicate.status).toBeLessThan(500);
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/start-review`)
      .set(authenticated(reviewerToken))
      .send({ note: 'Review started' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/request-changes`)
      .set(authenticated(reviewerToken))
      .send({ note: 'Review rejected pending changes' })
      .expect(201);
    const rejectedReview = await request(app.getHttpServer())
      .post(`/api/ai-systems/${project.body.id}/reports/package`)
      .set(authenticated(adminToken))
      .expect(400);
    expect(rejectedReview.body.gaps).toEqual(
      expect.arrayContaining(['Project approval is outstanding']),
    );
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/resubmit`)
      .set(authenticated(adminToken))
      .send({ note: 'Review changes addressed' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/start-review`)
      .set(authenticated(reviewerToken))
      .send({ note: 'Review restarted' })
      .expect(201);
    for (const section of sections) {
      await request(app.getHttpServer())
        .post(`/api/sections/${section.id}/workflow/start-review`)
        .set(authenticated(reviewerToken))
        .send({ note: 'Section reviewed' })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/sections/${section.id}/workflow/approve`)
        .set(authenticated(reviewerToken))
        .send({ signature: 'E2E Reviewer', note: 'Section approved' })
        .expect(201);
    }

    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/approve`)
      .set(authenticated(memberToken))
      .send({ signature: 'Unauthorized Member' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/approve`)
      .set(authenticated(adminToken))
      .send({ signature: 'E2E Approver', note: 'Project approved' })
      .expect(201);

    const compliancePackage = await request(app.getHttpServer())
      .post(`/api/ai-systems/${project.body.id}/reports/package`)
      .set(authenticated(adminToken))
      .expect(201);
    expect(compliancePackage.body.status).toBe('COMPLETE');
    const verification = await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/verify`,
      )
      .set(authenticated(adminToken))
      .expect(200);
    expect(verification.body).toMatchObject({
      valid: true,
      manifestValid: true,
      archiveValid: true,
    });
    const download = await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/download`,
      )
      .set(authenticated(adminToken))
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', /application\/zip/);
    expect(download.body.length).toBeGreaterThan(0);
    const current = await request(app.getHttpServer())
      .get(summaryUrl)
      .set(ownerHeaders)
      .expect(200);
    expect(current.body).toMatchObject({
      packageStatus: 'CURRENT',
      completedStages: ['register', 'assess', 'comply', 'review', 'report'],
    });
    const list = await request(app.getHttpServer())
      .get('/api/projects')
      .set(ownerHeaders)
      .expect(200);
    const { actions, owner, intendedUse, ...compactSummary } = current.body;
    expect(actions).toEqual([]);
    expect(owner).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        email: expect.any(String),
      }),
    );
    expect(intendedUse).toBe(
      'Help recruiters rank applications for human review',
    );
    expect(
      list.body.find(({ id }: { id: string }) => id === project.body.id)
        ?.workflowSummary,
    ).toEqual(compactSummary);
    await request(app.getHttpServer())
      .patch(`/api/projects/${project.body.id}`)
      .set(ownerHeaders)
      .send({
        name: project.body.name,
        intendedUse: 'Select candidates without prior screening',
      })
      .expect(200);
    const changed = await request(app.getHttpServer())
      .get(summaryUrl)
      .set(ownerHeaders)
      .expect(200);
    expect(changed.body).toMatchObject({
      packageStatus: 'HISTORICAL',
      nextAction: { stage: 'assess', title: 'Reassessment required' },
    });
    await request(app.getHttpServer())
      .post(`${base}/reports/package`)
      .set(ownerHeaders)
      .expect(400);
    await request(app.getHttpServer())
      .get(`${base}/reports/packages/${compliancePackage.body.id}/verify`)
      .set(ownerHeaders)
      .expect(200)
      .expect(({ body }) => expect(body.valid).toBe(true));

    await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/download`,
      )
      .expect(401);
    for (const action of ['verify', 'download']) {
      await request(app.getHttpServer())
        .get(
          `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/${action}`,
        )
        .set(authenticated(outsiderToken, otherCompanyId))
        .expect(403);
    }

    const outsiderHeaders = authenticated(outsiderToken, otherCompanyId);
    const feedbackPayload = {
      projectId: project.body.id,
      sectionId: sections[0].id,
      fieldName: 'purpose',
      suggestion: 'Reviewed purpose statement',
      liked: true,
    };
    await request(app.getHttpServer())
      .post('/api/suggestions/feedback')
      .set(authenticated(adminToken))
      .send(feedbackPayload)
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/suggestions/feedback/${sections[0].id}/purpose`)
      .set(authenticated(adminToken))
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              suggestion: 'Reviewed purpose statement',
            }),
          ]),
        );
      });
    await request(app.getHttpServer())
      .get(`/api/suggestions/feedback/${sections[0].id}/purpose`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/suggestions/feedback')
      .set(outsiderHeaders)
      .send(feedbackPayload)
      .expect(403);
    const outsiderProject = await request(app.getHttpServer())
      .post('/api/projects')
      .set(outsiderHeaders)
      .send({ name: `Outside project ${Date.now()}` })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/suggestions/feedback')
      .set(outsiderHeaders)
      .send({ ...feedbackPayload, projectId: outsiderProject.body.id })
      .expect(404);
    await request(app.getHttpServer())
      .post('/api/autosave/sections')
      .set(authenticated(adminToken))
      .send({ sectionId: sections[0].id, content: completeContent })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/autosave/sections/${sections[0].id}`)
      .set(authenticated(adminToken))
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/autosave/sections/${sections[0].id}`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/autosave/sections')
      .set(outsiderHeaders)
      .send({
        sectionId: sections[0].id,
        content: { stolen: true },
      })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/autosave/sections/${sections[0].id}`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/autosave/sections/${sections[0].id}`)
      .set(authenticated(adminToken))
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/projects')
      .set({
        Authorization: `Bearer ${outsiderToken}`,
        'x-company-id': 'e2e-company',
      })
      .send({ name: 'Cross-tenant project' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/projects/${project.body.id}`)
      .set(outsiderHeaders)
      .send({ name: 'Cross-tenant overwrite' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/sections`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .put(`/api/projects/${project.body.id}/sections/${sections[0].id}`)
      .set(outsiderHeaders)
      .send({ content: { stolen: true } })
      .expect(403);
    await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/assessments/${classification.body.assessmentId}`,
      )
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .put(
        `/api/ai-systems/${project.body.id}/assessments/${classification.body.assessmentId}/answers`,
      )
      .set(outsiderHeaders)
      .send({ answers: { used_in_eu: false } })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/ai-systems/${project.body.id}/obligations`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/obligations/${obligations.body[0].id}/traceability`,
      )
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .patch(
        `/api/ai-systems/${project.body.id}/obligations/${obligations.body[0].id}`,
      )
      .set(outsiderHeaders)
      .send({ status: 'NOT_APPLICABLE' })
      .expect(403);
    await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/obligations/${obligations.body[0].id}/evidence`,
      )
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .delete(
        `/api/ai-systems/${project.body.id}/obligations/${obligations.body[0].id}/evidence/${evidenceLinks[0].id}`,
      )
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(
        `/api/projects/${project.body.id}/sections/${sections[0].id}/artifacts`,
      )
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/artifacts/${evidence.body.id}/download`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/artifacts/${evidence.body.id}/review`)
      .set(outsiderHeaders)
      .send({ status: 'REJECTED', comment: 'Cross-tenant review' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/artifacts/${evidence.body.id}`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/documents/${document.id}/download`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/documents`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/workflow`)
      .set(outsiderHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/workflow/history`)
      .set(outsiderHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/sections/${sections[0].id}/workflow`)
      .set(outsiderHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/workflow/approve`)
      .set(outsiderHeaders)
      .send({ signature: 'Cross-tenant approver' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/audit-events`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/ai-systems/${project.body.id}/reports`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/ai-systems/${project.body.id}/reports/packages`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/ai-systems/${project.body.id}/reports/package`)
      .set(outsiderHeaders)
      .expect(403);
    const reminder = await request(app.getHttpServer())
      .post(`/api/projects/${project.body.id}/reminders`)
      .set(authenticated(adminToken))
      .send({ message: 'Review package', dueAt: '2099-01-01T00:00:00.000Z' })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/projects/${project.body.id}/reminders`)
      .set(outsiderHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/projects/${project.body.id}/reminders/${reminder.body.id}`)
      .set(outsiderHeaders)
      .send({ completed: true })
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/company')
      .set({
        Authorization: `Bearer ${outsiderToken}`,
        'x-company-id': 'e2e-company',
      })
      .expect(403);

    const packageRecord = await prisma.compliancePackage.findUniqueOrThrow({
      where: { id: compliancePackage.body.id },
    });
    const archivePath = storage.resolve('packages', packageRecord.archiveFile!);
    const originalArchive = await fs.readFile(archivePath);
    await fs.writeFile(
      archivePath,
      Buffer.concat([originalArchive, Buffer.from('tampered')]),
    );
    const archiveTampered = await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/verify`,
      )
      .set(authenticated(adminToken))
      .expect(200);
    expect(archiveTampered.body).toMatchObject({
      valid: false,
      archiveValid: false,
    });
    await fs.writeFile(archivePath, originalArchive);

    await prisma.compliancePackage.update({
      where: { id: compliancePackage.body.id },
      data: { manifest: { tampered: true } },
    });
    const manifestTampered = await request(app.getHttpServer())
      .get(
        `/api/ai-systems/${project.body.id}/reports/packages/${compliancePackage.body.id}/verify`,
      )
      .set(authenticated(adminToken))
      .expect(200);
    expect(manifestTampered.body).toMatchObject({
      valid: false,
      manifestValid: false,
    });

    await prisma.obligationEvidence.deleteMany({
      where: { obligation: { projectId: project.body.id } },
    });
    const missingEvidence = await request(app.getHttpServer())
      .post(`/api/ai-systems/${project.body.id}/reports/package`)
      .set(authenticated(adminToken))
      .expect(400);
    expect(missingEvidence.body.message).toBe(
      'Compliance package generation is blocked',
    );
    expect(missingEvidence.body.gaps).toEqual(
      expect.arrayContaining([
        expect.stringContaining('lacks valid supporting evidence'),
      ]),
    );
  });

  it('rate limits repeated authentication attempts', async () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: 'e2e-user@example.invalid',
          password: 'incorrect-password',
        })
        .expect(401);
    }
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'e2e-user@example.invalid',
        password: 'incorrect-password',
      })
      .expect(429);
  });
});
