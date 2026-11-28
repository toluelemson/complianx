import { DocumentFormatsService } from './document-formats.service';
import { GeneratorService } from './generator.service';

describe('GeneratorService document lifecycle', () => {
  const prisma = {
    project: { findUnique: jest.fn() },
    document: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
    },
    documentSourceSnapshot: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    documentContent: { create: jest.fn() },
    documentGenerationDraft: { findUnique: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  const projects = { assertOwnership: jest.fn() };
  const llm = { generateDraft: jest.fn(), modelId: 'fixture-model' };
  const pdf = { htmlToPdf: jest.fn() };
  const monetization = {
    reserveDocumentsForProject: jest.fn(),
    commitDocumentReservation: jest.fn(),
    releaseDocumentReservation: jest.fn(),
  };
  const composition = { mergeSections: jest.fn(), renderHtml: jest.fn() };
  const storage = {
    ensure: jest.fn(),
    write: jest.fn(),
    resolve: jest.fn(),
    remove: jest.fn(),
  };
  const audit = { record: jest.fn() };
  const extraction = { capture: jest.fn() };
  const service = new GeneratorService(
    prisma as never,
    projects as never,
    llm as never,
    new DocumentFormatsService(
      pdf as never,
      composition as never,
      storage as never,
    ),
    monetization as never,
    composition as never,
    audit as never,
    extraction as never,
  );

  const fixture = {
    id: 'project-1',
    name: 'Fixture',
    intendedUse: 'Synthetic test',
    documentationItems: [],
    company: { name: 'Fixture org' },
    assessments: [],
    obligations: [],
    auditEvents: [],
    operatorRoles: ['provider'],
    sections: [
      {
        id: 'section-1',
        name: 'system_overview',
        updatedAt: new Date(),
        content: {},
        artifacts: [],
      },
    ],
  };

  beforeEach(() => {
    jest.resetAllMocks();
    projects.assertOwnership.mockResolvedValue({ companyId: 'company-1' });
    prisma.project.findUnique.mockResolvedValue(fixture);
    prisma.document.findFirst.mockResolvedValue(null);
    prisma.document.findMany.mockResolvedValue([]);
    prisma.documentSourceSnapshot.findMany.mockResolvedValue([]);
    prisma.document.findUnique.mockResolvedValue(null);
    prisma.document.aggregate.mockResolvedValue({ _max: { version: 0 } });
    prisma.document.create.mockImplementation(async ({ data }) => data);
    prisma.documentGenerationDraft.findUnique.mockResolvedValue(null);
    prisma.documentGenerationDraft.create.mockImplementation(
      async ({ data }) => data,
    );
    prisma.documentSourceSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
    composition.mergeSections.mockReturnValue({
      risk_assessment: { risks: 'Synthetic recorded risk' },
    });
    composition.renderHtml.mockReturnValue('<html />');
    pdf.htmlToPdf.mockResolvedValue(Buffer.from('%PDF-1.7'));
    storage.resolve.mockReturnValue('/tmp/file.pdf');
    storage.remove.mockResolvedValue(undefined);
    monetization.reserveDocumentsForProject.mockResolvedValue({
      id: 'reservation-1',
      companyId: 'company-1',
      month: '2026-09',
      amount: 1,
      status: 'ACTIVE',
    });
    monetization.releaseDocumentReservation.mockResolvedValue(undefined);
    llm.generateDraft.mockResolvedValue({
      markdown: 'generated',
      sections: [],
    });
    extraction.capture.mockResolvedValue([]);
  });

  it('commits one reservation and persists immutable draft metadata', async () => {
    const result = await service.generate('project-1', 'user-1', [
      'model_card',
    ]);
    expect(result).toEqual([
      expect.objectContaining({
        type: 'model_card',
        frameworkKey: 'model-card',
        approvalState: 'DRAFT',
        version: 1,
        modelId: 'fixture-model',
        contentChecksum: expect.stringMatching(/^[0-9a-f]{64}$/),
        fileChecksum: expect.stringMatching(/^[0-9a-f]{64}$/),
        sourceSnapshotId: 'snapshot-1',
      }),
    ]);
    expect(monetization.commitDocumentReservation).toHaveBeenCalledTimes(1);
    expect(monetization.releaseDocumentReservation).not.toHaveBeenCalled();
  });

  it.each([
    [
      'LLM failure',
      () => llm.generateDraft.mockRejectedValue(new Error('llm failed')),
    ],
    [
      'PDF failure',
      () => pdf.htmlToPdf.mockRejectedValue(new Error('pdf failed')),
    ],
    [
      'record failure',
      () => prisma.document.create.mockRejectedValue(new Error('db failed')),
    ],
  ])('releases quota and cleans the file after %s', async (label, arrange) => {
    arrange();
    await expect(
      service.generate('project-1', 'user-1', ['model_card']),
    ).rejects.toThrow();
    expect(monetization.releaseDocumentReservation).toHaveBeenCalledTimes(1);
    if (label !== 'LLM failure') {
      expect(storage.remove).toHaveBeenCalledWith(
        'documents',
        expect.any(String),
      );
    }
  });

  it('preserves the original error when cleanup fails', async () => {
    const original = new Error('record failed');
    prisma.document.create.mockRejectedValue(original);
    storage.remove.mockRejectedValue(new Error('cleanup failed'));
    await expect(
      service.generate('project-1', 'user-1', ['model_card']),
    ).rejects.toBe(original);
  });

  it('charges only completed documents during partial failure', async () => {
    llm.generateDraft
      .mockResolvedValueOnce({ markdown: 'first', sections: [] })
      .mockRejectedValueOnce(new Error('second failed'));
    await expect(
      service.generate('project-1', 'user-1', [
        'model_card',
        'risk_assessment',
      ]),
    ).rejects.toThrow('second failed');
    expect(monetization.commitDocumentReservation).toHaveBeenCalledTimes(1);
    expect(monetization.releaseDocumentReservation).toHaveBeenCalledTimes(1);
  });

  it('reuses a completed operation before checking mutable project inputs', async () => {
    const existing = {
      id: 'existing',
      type: 'model_card',
      url: 'existing.pdf',
    };
    prisma.document.findFirst.mockResolvedValue(existing);
    expect(
      await service.generate(
        'project-1',
        'user-1',
        ['model_card'],
        'operation-1',
      ),
    ).toEqual([existing]);
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
    expect(monetization.reserveDocumentsForProject).not.toHaveBeenCalled();
    expect(llm.generateDraft).not.toHaveBeenCalled();
  });

  it('scopes regeneration to a version in the current project', async () => {
    await expect(
      service.getRegenerationType(
        'project-1',
        'other-document',
        'user-1',
        'company-1',
      ),
    ).rejects.toThrow('Document not found');
    expect(projects.assertOwnership).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'company-1',
    );
    expect(prisma.document.findFirst).toHaveBeenCalledWith({
      where: { id: 'other-document', projectId: 'project-1' },
      select: {
        type: true,
        templateVersion: true,
        sourceSnapshotId: true,
        lifecycleStatus: true,
        content: true,
      },
    });
  });

  it('does not fall back to generating everything for an invalid type', async () => {
    await expect(
      service.generate('project-1', 'user-1', ['invalid']),
    ).rejects.toThrow();
    expect(monetization.reserveDocumentsForProject).not.toHaveBeenCalled();
  });
});
