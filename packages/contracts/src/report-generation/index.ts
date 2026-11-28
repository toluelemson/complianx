export type ReportGenerationJob = {
  projectId: string;
  userId: string;
  operationId: string;
  documentTypes?: string[];
  companyId?: string;
  regeneratedFromId?: string;
  sectionId?: string;
  generationId?: string;
  attempt?: number;
};

export type ReportGenerationReceipt = {
  runId: string;
  operationId: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isJobIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function isAttempt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isReportGenerationJob(
  value: unknown,
): value is ReportGenerationJob {
  if (!isRecord(value)) return false;
  return (
    isJobIdentifier(value.projectId) &&
    isJobIdentifier(value.userId) &&
    isJobIdentifier(value.operationId) &&
    (value.documentTypes === undefined ||
      (Array.isArray(value.documentTypes) &&
        value.documentTypes.length > 0 &&
        value.documentTypes.length <= 4 &&
        value.documentTypes.every(isJobIdentifier))) &&
    [value.companyId, value.regeneratedFromId, value.sectionId].every(
      (id) => id === undefined || isJobIdentifier(id),
    ) &&
    (value.generationId === undefined
      ? value.attempt === undefined
      : isJobIdentifier(value.generationId) && isAttempt(value.attempt))
  );
}

export function isReportGenerationReceipt(
  value: unknown,
): value is ReportGenerationReceipt {
  return (
    isRecord(value) &&
    isJobIdentifier(value.runId) &&
    isJobIdentifier(value.operationId)
  );
}

/** V2 passes application references through Aiki. The API resolves identity and content. */
export type GenerationReference = {
  generationId: string;
  projectId: string;
  operationId: string;
  attempt: number;
};

export type SnapshotReference = GenerationReference & SnapshotResult;
export type SectionReference = SnapshotReference & {
  documentType: string;
  sectionId: string;
};

export type GenerationPreparation = { generationId: string };
export type SnapshotResult = { snapshotId: string };
export type ObligationResult = { obligationSetId: string };
export type SectionPlan = {
  documents: { documentType: string; sections: string[] }[];
};
export type ContextResult = { contextId: string };
export type SectionResult = { sectionResultId: string };

export function isGenerationPreparation(
  value: unknown,
): value is GenerationPreparation {
  return isRecord(value) && isJobIdentifier(value.generationId);
}

export function isSnapshotResult(value: unknown): value is SnapshotResult {
  return isRecord(value) && isJobIdentifier(value.snapshotId);
}

export function isObligationResult(value: unknown): value is ObligationResult {
  return isRecord(value) && isJobIdentifier(value.obligationSetId);
}

export function isSectionPlan(value: unknown): value is SectionPlan {
  return (
    isRecord(value) &&
    Array.isArray(value.documents) &&
    value.documents.length <= 4 &&
    value.documents.every(
      (document: unknown) =>
        isRecord(document) &&
        isJobIdentifier(document.documentType) &&
        Array.isArray(document.sections) &&
        document.sections.length > 0 &&
        document.sections.length <= 25 &&
        document.sections.every(isJobIdentifier) &&
        new Set(document.sections).size === document.sections.length,
    ) &&
    new Set(
      value.documents.map(
        (document: { documentType: string }) => document.documentType,
      ),
    ).size === value.documents.length
  );
}

export function isContextResult(value: unknown): value is ContextResult {
  return isRecord(value) && isJobIdentifier(value.contextId);
}

export function isSectionResult(value: unknown): value is SectionResult {
  return isRecord(value) && isJobIdentifier(value.sectionResultId);
}
