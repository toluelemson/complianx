export type ReportGenerationWorkflowVersion = '1.0.0' | '2.0.0';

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
  workflowVersion?: ReportGenerationWorkflowVersion;
};

export type ReportGenerationReceipt = {
  runId: string;
  operationId: string;
  workflowVersion?: ReportGenerationWorkflowVersion;
};

export type ReportGenerationWorkerStatus = ReportGenerationReceipt & {
  state: 'active' | 'cancelled' | 'completed' | 'failed';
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
    (value.workflowVersion === undefined ||
      value.workflowVersion === '1.0.0' ||
      value.workflowVersion === '2.0.0') &&
    (value.generationId === undefined
      ? value.attempt === undefined && value.workflowVersion !== '2.0.0'
      : isJobIdentifier(value.generationId) && isAttempt(value.attempt))
  );
}

export function isReportGenerationReceipt(
  value: unknown,
): value is ReportGenerationReceipt {
  return (
    isRecord(value) &&
    isJobIdentifier(value.runId) &&
    isJobIdentifier(value.operationId) &&
    (value.workflowVersion === undefined ||
      value.workflowVersion === '1.0.0' ||
      value.workflowVersion === '2.0.0')
  );
}

/** V2 passes application references through Aiki. The API resolves identity and content. */
export type GenerationReference = {
  generationId: string;
  projectId: string;
  operationId: string;
  attempt: number;
};

export function isGenerationReference(
  value: unknown,
): value is GenerationReference {
  return (
    isRecord(value) &&
    isJobIdentifier(value.generationId) &&
    isJobIdentifier(value.projectId) &&
    isJobIdentifier(value.operationId) &&
    isAttempt(value.attempt)
  );
}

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

function isIdentifierReceipt(value: unknown, key: string) {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    isJobIdentifier(value[key])
  );
}

export function isGenerationPreparation(
  value: unknown,
): value is GenerationPreparation {
  return isIdentifierReceipt(value, 'generationId');
}

export function isSnapshotResult(value: unknown): value is SnapshotResult {
  return isIdentifierReceipt(value, 'snapshotId');
}

export function isObligationResult(value: unknown): value is ObligationResult {
  return isIdentifierReceipt(value, 'obligationSetId');
}

export function isSectionPlan(value: unknown): value is SectionPlan {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    Array.isArray(value.documents) &&
    value.documents.length > 0 &&
    value.documents.length <= 4 &&
    value.documents.every(
      (document: unknown) =>
        isRecord(document) &&
        Object.keys(document).length === 2 &&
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
  return isIdentifierReceipt(value, 'contextId');
}

export function isSectionResult(value: unknown): value is SectionResult {
  return isIdentifierReceipt(value, 'sectionResultId');
}

export type ValidationResult = { validationId: string };
export type ContentResult = { contentId: string };
export type RenderingResult = { renderId: string };
export type FinalizedDocument = { documentId: string; version: number };
export type FinalizationResult =
  | ({ status: 'COMPLETED' } & FinalizedDocument)
  | { status: 'RENDER_STALE' };
export type FailureResult = { recorded: true };

export type AssemblyRequest = SnapshotReference &
  ValidationResult & { documentType: string };
export type RenderRequest = GenerationReference &
  ContentResult & { documentType: string; revision: number };
export type FinalizeRequest = RenderRequest & RenderingResult;
export type FailureRequest = GenerationReference & { failureCode: string };

export function isValidationResult(value: unknown): value is ValidationResult {
  return isIdentifierReceipt(value, 'validationId');
}

export function isContentResult(value: unknown): value is ContentResult {
  return isIdentifierReceipt(value, 'contentId');
}

export function isRenderingResult(value: unknown): value is RenderingResult {
  return isIdentifierReceipt(value, 'renderId');
}

export function isFinalizationResult(
  value: unknown,
): value is FinalizationResult {
  return (
    isRecord(value) &&
    ((value.status === 'RENDER_STALE' && Object.keys(value).length === 1) ||
      (value.status === 'COMPLETED' &&
        Object.keys(value).length === 3 &&
        isJobIdentifier(value.documentId) &&
        isAttempt(value.version)))
  );
}

export function isFailureResult(value: unknown): value is FailureResult {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    value.recorded === true
  );
}
