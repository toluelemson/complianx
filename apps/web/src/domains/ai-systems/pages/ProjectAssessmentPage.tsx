import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { WorkspaceLink as Link } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { displayLabel } from '@/shared/utilities/display';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { RequirementMetadata } from '../components/RequirementMetadata';
import {
  createProjectAssessment,
  getAssessmentWorkspace,
  getProject,
  updateAssessmentScoring,
  type AssessmentWorkspace,
} from '../api';

type RowDraft = {
  obligationId: string;
  score: string;
  state: string;
  weight: string;
  rationale: string;
  evidenceLinks: string;
};

const rowStates = [
  ['NOT_STARTED', 'Not started'],
  ['IN_PROGRESS', 'In progress'],
  ['SATISFIED', 'Satisfied'],
  ['NOT_APPLICABLE', 'Not applicable'],
] as const;

function toRowDrafts(workspace: AssessmentWorkspace | null | undefined) {
  return Object.fromEntries(
    (workspace?.requirementRows ?? []).map((row) => [
      row.obligationId,
      {
        obligationId: row.obligationId,
        score: row.score === null ? '' : String(row.score),
        state: row.state,
        weight: String(row.weight),
        rationale: row.rationale ?? '',
        evidenceLinks: Array.isArray(row.evidenceLinks)
          ? row.evidenceLinks
              .filter((value): value is string => typeof value === 'string')
              .join('\n')
          : '',
      } satisfies RowDraft,
    ]),
  );
}

export default function ProjectAssessmentPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { activeCompanyId } = useAuth();
  return (
    <AssessmentScoring
      key={activeCompanyId + ':' + projectId}
      projectId={projectId}
    />
  );
}

function AssessmentScoring({ projectId }: { projectId: string }) {
  const { token, initializing, activeCompanyId, user } = useAuth();
  const client = useQueryClient();
  const workspace = useQuery({
    queryKey: ['assessmentWorkspace', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getAssessmentWorkspace(projectId),
  });
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProject(projectId),
  });
  const canEdit = Boolean(
    project.data &&
      (['OWNER', 'REVIEWER', 'APPROVER'].includes(
        project.data.viewerRole ?? '',
      ) ||
        user?.companies?.some(
          (m) => m.companyId === activeCompanyId && m.role === 'ADMIN',
        )),
  );
  const [weighting, setWeightingChoice] = useState<string>();
  const [target, setTargetBand] = useState<string>();
  const [edits, setRows] = useState<Record<string, RowDraft>>({});
  const current = workspace.data;
  const weightingChoice = weighting ?? current?.weightingChoice ?? 'STANDARD';
  const targetBand = target ?? current?.targetBand ?? 'READY';
  const rows = { ...(current ? toRowDrafts(current) : {}), ...edits };

  const create = useMutation({
    mutationFn: () => createProjectAssessment(projectId),
    onSuccess: () =>
      void client.invalidateQueries({
        queryKey: ['assessmentWorkspace', projectId, activeCompanyId],
      }),
  });
  const save = useMutation({
    mutationFn: () => {
      const current = workspace.data;
      if (!current) throw new Error('Create an assessment first.');
      return updateAssessmentScoring(projectId, current.id, {
        weightingChoice,
        targetBand,
        rows: current.requirementRows.map((row) => {
          const draft = rows[row.obligationId];
          return {
            obligationId: row.obligationId,
            score: draft?.score.trim() ? Number(draft.score) : null,
            state: draft?.state ?? row.state,
            weight: Number(draft?.weight ?? row.weight),
            rationale: draft?.rationale.trim() || null,
            evidenceLinks: (draft?.evidenceLinks ?? '')
              .split(/\n|,/)
              .map((link) => link.trim())
              .filter(Boolean),
          };
        }),
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ['assessmentWorkspace', projectId, activeCompanyId],
      });
      setWeightingChoice(undefined);
      setTargetBand(undefined);
      setRows({});
    },
  });
  const statusLabel = displayLabel(current?.status);
  const readOnly =
    !canEdit ||
    current?.status === 'FINALIZED' ||
    current?.status === 'ARCHIVED';

  if (!initializing && !token) return <Navigate to="/login" replace />;
  return (
    <AppShell title="Compliance scoring" projectId={projectId}>
      <div className="ndx-stack">
        <div className="ndx-between">
          <h2>Compliance scoring</h2>
          <div className="ndx-actions">
            <Link
              to={`/projects/${projectId}/classification`}
              className="ndx-link"
            >
              Classification
            </Link>
            <Link
              to={`/projects/${projectId}/traceability`}
              className="ndx-link"
            >
              Traceability
            </Link>
          </div>
        </div>
        {workspace.isLoading ? (
          <p className="text-sm text-slate-500">Loading assessment…</p>
        ) : null}
        {workspace.isError ? (
          <p
            role="alert"
            className="rounded-lg bg-red-50 p-4 text-sm text-red-700"
          >
            Unable to load the assessment.{' '}
            <button
              className="ndx-link"
              onClick={() => void workspace.refetch()}
            >
              Retry
            </button>
          </p>
        ) : null}
        {workspace.isSuccess && !current ? (
          <section className="ndx-surface ndx-pad">
            <h2 className="text-lg font-semibold text-slate-900">
              Start an assessment
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Create the assessment, then complete Classification to generate
              its applicable requirement rows for scoring.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => create.mutate()}
                disabled={!canEdit || create.isPending}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {create.isPending ? 'Creating…' : 'Create assessment'}
              </button>
              <Link
                to={`/projects/${projectId}/classification`}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Go to Classification
              </Link>
            </div>
            {create.isError ? (
              <p role="alert" className="mt-3 text-sm text-red-700">
                The assessment could not be created. Please retry.
              </p>
            ) : null}
          </section>
        ) : null}

        {current ? (
          <>
            <section className="ndx-surface ndx-pad">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <ReadOnly
                  label="Catalogue version"
                  value={current.packVersion.version}
                />
                <ReadOnly label="Assessment status" value={statusLabel} />
                <ReadOnly
                  label="Version number"
                  value={`v${current.versionNumber}`}
                />
                <ReadOnly
                  label="Coverage score"
                  value={
                    current.coverageScore === null ||
                    current.coverageScore === undefined
                      ? 'Not scored'
                      : `${current.coverageScore}%`
                  }
                />
                <ReadOnly
                  label="Assessment method"
                  value={current.assessorType.replaceAll('_', ' ')}
                />
                <ReadOnly
                  label="Assessment date"
                  value={new Date(current.assessmentDate).toLocaleDateString()}
                />
                <label className="ndx-field">
                  Weighting choice
                  <select
                    aria-label="Weighting choice"
                    disabled={readOnly || save.isPending}
                    value={weightingChoice}
                    onChange={(event) => setWeightingChoice(event.target.value)}
                    className="ndx-control"
                  >
                    <option value="STANDARD">Standard</option>
                    <option value="EQUAL">Equal</option>
                    <option value="RISK_WEIGHTED">Risk weighted</option>
                  </select>
                </label>
                <label className="ndx-field">
                  Target band
                  <select
                    aria-label="Target band"
                    disabled={readOnly || save.isPending}
                    value={targetBand}
                    onChange={(event) => setTargetBand(event.target.value)}
                    className="ndx-control"
                  >
                    <option value="READY">Ready</option>
                    <option value="NEEDS_ATTENTION">Needs attention</option>
                    <option value="AT_RISK">At risk</option>
                  </select>
                </label>
              </div>
              <Link
                to={`/projects/${projectId}/traceability`}
                className="ndx-link mt-4 inline-flex"
              >
                Edit assessor and traceability →
              </Link>
            </section>

            {current.status === 'FINALIZED' ? (
              <section className="ndx-notice">
                This assessment version is finalized and read-only. Its scores,
                rationale, evidence links, and change history are preserved.
              </section>
            ) : null}

            {!current.requirementRows.length ? (
              <section className="ndx-notice ndx-warning">
                No applicable requirements yet.
                <Link
                  className="font-semibold underline"
                  to={`/projects/${projectId}/classification`}
                >
                  Open classification
                </Link>
              </section>
            ) : null}
            {current.requirementRows.map((row, index) => {
              const draft = rows[row.obligationId];
              const setDraft = (patch: Partial<RowDraft>) =>
                setRows((previous) => ({
                  ...previous,
                  [row.obligationId]: {
                    ...draft,
                    ...previous[row.obligationId],
                    ...patch,
                    obligationId: row.obligationId,
                  },
                }));
              return (
                <details
                  key={row.id}
                  className="ndx-surface ndx-pad ndx-score-row"
                  open={index === 0}
                >
                  <summary>
                    <span>{row.obligation.obligation.title}</span>
                    <small>
                      {draft?.score
                        ? draft.score + ' / 100'
                        : displayLabel(draft?.state ?? row.state)}
                    </small>
                  </summary>
                  <RequirementMetadata
                    requirement={{
                      ...row.obligation.obligation,
                      catalogueId: row.requirementId,
                    }}
                    className="mt-4"
                  />
                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    <label className="ndx-field">
                      Score (0–100)
                      <input
                        aria-label={`Score for ${row.obligation.obligation.title}`}
                        disabled={readOnly || save.isPending}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={draft?.score ?? ''}
                        onChange={(event) =>
                          setDraft({ score: event.target.value })
                        }
                        className="ndx-control"
                      />
                    </label>
                    <label className="ndx-field">
                      State
                      <select
                        aria-label={`State for ${row.obligation.obligation.title}`}
                        disabled={readOnly || save.isPending}
                        value={draft?.state ?? row.state}
                        onChange={(event) =>
                          setDraft({ state: event.target.value })
                        }
                        className="ndx-control"
                      >
                        {rowStates.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ndx-field">
                      Weight
                      <input
                        aria-label={`Weight for ${row.obligation.obligation.title}`}
                        disabled={readOnly || save.isPending}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={draft?.weight ?? String(row.weight)}
                        onChange={(event) =>
                          setDraft({ weight: event.target.value })
                        }
                        className="ndx-control"
                      />
                    </label>
                  </div>
                  <label className="mt-4 ndx-field">
                    Rationale
                    <textarea
                      aria-label={`Rationale for ${row.obligation.obligation.title}`}
                      disabled={readOnly || save.isPending}
                      value={draft?.rationale ?? ''}
                      onChange={(event) =>
                        setDraft({ rationale: event.target.value })
                      }
                      rows={3}
                      className="ndx-control"
                    />
                  </label>
                  <label className="mt-4 ndx-field">
                    Evidence links · one HTTPS URL per line
                    <textarea
                      aria-label={`Evidence links for ${row.obligation.obligation.title}`}
                      disabled={readOnly || save.isPending}
                      value={draft?.evidenceLinks ?? ''}
                      onChange={(event) =>
                        setDraft({ evidenceLinks: event.target.value })
                      }
                      rows={3}
                      placeholder="https://…"
                      className="ndx-control"
                    />
                  </label>
                  <Link
                    className="ndx-link mt-4 inline-flex"
                    to={`/projects/${projectId}/requirements#requirement-${row.obligationId}`}
                  >
                    Open requirement
                  </Link>
                </details>
              );
            })}
            <div className="flex items-center gap-3 flex-wrap">
              <Button
                type="button"
                onClick={() => {
                  if (!readOnly) save.mutate();
                }}
                disabled={
                  save.isPending || !current.requirementRows.length || readOnly
                }
              >
                {save.isPending ? 'Saving…' : 'Save scoring'}
              </Button>
              {save.isSuccess &&
              !weighting &&
              !target &&
              !Object.keys(edits).length ? (
                <span className="text-sm text-emerald-700">Scoring saved.</span>
              ) : null}
              {save.isError ? (
                <span role="alert" className="text-sm text-red-700">
                  Could not save. Scores must be 0–100 and evidence links must
                  be valid HTTPS URLs.
                </span>
              ) : null}
            </div>

            <section className="ndx-surface ndx-pad">
              <h2 className="text-lg font-semibold text-slate-900">
                Change history
              </h2>
              <ol className="mt-4 space-y-3">
                {current.changeLog.map((entry) => (
                  <li
                    key={entry.id}
                    className="border-l-2 border-slate-200 pl-3 text-sm"
                  >
                    <p className="font-medium text-slate-800">
                      v{entry.versionNumber} ·{' '}
                      {entry.action.replaceAll('_', ' ').toLowerCase()}
                    </p>
                    <p className="text-slate-500">
                      {new Date(entry.createdAt).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ol>
              {!current.changeLog.length ? (
                <p className="mt-3 text-sm text-slate-500">
                  No changes recorded yet.
                </p>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[13px] text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-slate-800">{value}</p>
    </div>
  );
}
