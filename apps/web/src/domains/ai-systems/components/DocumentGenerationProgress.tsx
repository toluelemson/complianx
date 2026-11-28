import type { DocumentGenerationRun } from '@complianx/contracts/ai-systems';
import { DOCUMENT_LABELS } from '../constants/documents';

const phaseLabels: Record<DocumentGenerationRun['phase'], string> = {
  QUEUED: 'Queued',
  PREPARING: 'Checking inputs',
  SNAPSHOTTING: 'Capturing inputs',
  RESOLVING_OBLIGATIONS: 'Resolving requirements',
  GENERATING: 'Generating sections',
  VALIDATING: 'Validating sections',
  ASSEMBLING: 'Assembling document',
  RENDERING: 'Rendering files',
  FINALIZING: 'Saving version',
  PUBLISHING: 'Saving version',
};

const failures: Record<string, string> = {
  INVALID_DOCUMENT_OUTPUT:
    'A section failed validation. Review the inputs and resume.',
  DOCUMENT_VALIDATION_FAILED:
    'Saved section data failed validation. Contact the workspace administrator.',
  MODEL_CONFIGURATION:
    'Ask your administrator to check the model service configuration.',
  MODEL_UNAVAILABLE:
    'The model service is temporarily unavailable. Resume when it recovers.',
  UPSTREAM_RATE_LIMITED:
    'The model service limited requests. Wait before resuming.',
  RENDER_FAILED:
    'Export rendering failed. Resume to reuse the prepared sections.',
  RENDER_CONFLICT:
    'The document changed during rendering. Resume to render against the latest version.',
  FINALIZATION_FAILED:
    'The version could not be saved. Resume to retry publication.',
  GENERATION_SCOPE_MISMATCH:
    'This workspace no longer has access to the generation inputs.',
  QUEUE_UNAVAILABLE: 'The generation worker was unavailable.',
  WORKER_INTERRUPTED: 'The generation worker stopped responding.',
  READINESS_BLOCKED: 'Required project information is missing.',
  PAYWALL: 'The document allowance was reached.',
};

export function DocumentGenerationProgress({
  runs,
  isError,
  busy,
  onRefresh,
  onAction,
}: {
  runs: DocumentGenerationRun[];
  isError: boolean;
  busy: boolean;
  onRefresh(): void;
  onAction(id: string, action: 'retry' | 'cancel'): void;
}) {
  if (!runs.length && !isError) return null;
  const active = runs.filter(
    ({ state }) => state === 'QUEUED' || state === 'RUNNING',
  );
  const recent = runs
    .filter(({ state }) => state !== 'QUEUED' && state !== 'RUNNING')
    .slice(0, 3);
  return (
    <section aria-label="Document generation activity" className="space-y-2">
      {isError && (
        <p className="text-sm text-rose-700">
          Unable to load generation progress.{' '}
          <button type="button" onClick={onRefresh} className="underline">
            Refresh status
          </button>
        </p>
      )}
      {[...active, ...recent].map((run) => {
        const running = run.state === 'QUEUED' || run.state === 'RUNNING';
        const retryable = run.state === 'FAILED' || run.state === 'CANCELLED';
        const labels = run.documentTypes
          .map((type) => DOCUMENT_LABELS[type] ?? type)
          .join(', ');
        return (
          <div
            key={run.id}
            className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-slate-900">
                {labels}
                {run.sectionId ? ' · One section' : ''}
              </p>
              {(running || retryable) && (
                <button
                  type="button"
                  className="text-sm font-medium text-slate-700 underline"
                  disabled={busy}
                  onClick={() => onAction(run.id, running ? 'cancel' : 'retry')}
                >
                  {running ? 'Cancel generation' : 'Resume generation'}
                </button>
              )}
            </div>
            <p className="mt-1 text-slate-600" role="status">
              {running
                ? phaseLabels[run.phase]
                : run.state === 'COMPLETED'
                  ? 'Complete'
                  : run.state === 'CANCELLED'
                    ? 'Cancelled'
                    : (failures[run.failureCode ?? ''] ??
                      'Generation could not finish.')}
              {' · '}
              {run.completedSections} of {run.totalSections} sections
              {run.failedSections > 0 && ` · ${run.failedSections} failed`}
              {' · '}
              {run.completedDocuments} saved{' '}
              {run.completedDocuments === 1 ? 'version' : 'versions'}
            </p>
            {running && (
              <progress
                className="mt-2 block w-full accent-emerald-600"
                aria-label={`Generation progress for ${labels}`}
                max={100}
                value={
                  run.progress ??
                  Math.min(
                    99,
                    Math.round(
                      (100 * run.completedSections) /
                        Math.max(1, run.totalSections),
                    ),
                  )
                }
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
