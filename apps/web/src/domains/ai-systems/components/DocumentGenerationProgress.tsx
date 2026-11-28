import type { DocumentGenerationRun } from '@complianx/contracts/ai-systems';
import { DOCUMENT_LABELS } from '../constants/documents';

const phaseLabels: Record<DocumentGenerationRun['phase'], string> = {
  QUEUED: 'Queued',
  PREPARING: 'Checking inputs',
  SNAPSHOTTING: 'Capturing inputs',
  RESOLVING_OBLIGATIONS: 'Resolving requirements',
  GENERATING: 'Preparing sections',
  VALIDATING: 'Validating sections',
  ASSEMBLING: 'Assembling document',
  RENDERING: 'Rendering files',
  FINALIZING: 'Saving version',
  PUBLISHING: 'Saving version',
};

const failures: Record<string, string> = {
  INVALID_DOCUMENT_OUTPUT: 'A section failed validation.',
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
              {run.completedSections} of {run.totalSections} sections ·{' '}
              {run.completedDocuments} saved{' '}
              {run.completedDocuments === 1 ? 'version' : 'versions'}
            </p>
            {running && (
              <progress
                className="mt-2 block w-full accent-emerald-600"
                aria-label={`Sections prepared for ${labels}`}
                max={run.totalSections}
                value={run.completedSections}
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
