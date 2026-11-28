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
