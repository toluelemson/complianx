import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileArchive,
  ShieldCheck,
} from 'lucide-react';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import {
  createCompliancePackage,
  downloadCompliancePackage,
  getPackageReadiness,
  getProject,
  listCompliancePackages,
  verifyCompliancePackage,
  type CompliancePackageRecord,
} from '../api';
import { ProjectDocuments } from '../components/ProjectDocuments';
import { projectFiles } from '../lib/compliance';
import {
  getPackageGapAction,
  getPackageReadinessFailure,
} from '../lib/package-readiness-errors';
import '@/styles/report.css';

function SavedExport({
  record,
  projectId,
}: {
  record: CompliancePackageRecord;
  projectId: string;
}) {
  const verify = useMutation({
    mutationFn: () => verifyCompliancePackage(projectId, record.id),
  });
  const download = useMutation({
    mutationFn: async () => {
      const url = URL.createObjectURL(
        await downloadCompliancePackage(projectId, record.id),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `compliance-package-${record.id}.zip`;
      try {
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  });
  const files = Array.isArray(record.manifest?.files)
    ? record.manifest.files
    : [];
  return (
    <article className="ndx-export-item">
      <div className="ndx-between">
        <div className="ndx-export-name">
          <FileArchive size={20} />
          <div>
            <strong>Export {record.version}</strong>
            <small>
              {new Date(record.createdAt).toLocaleString()} ·{' '}
              {displayLabel(record.status)}
            </small>
          </div>
        </div>
        <div className="ndx-actions">
          <Button
            size="sm"
            variant="outline"
            disabled={verify.isPending}
            onClick={() => verify.mutate()}
          >
            <ShieldCheck size={16} />
            {verify.isPending ? 'Checking…' : 'Check file'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!record.archiveHash || download.isPending}
            aria-label={`Download export ${record.version}${record.archiveHash ? '' : ' unavailable'}`}
            onClick={() => download.mutate()}
          >
            <Download size={15} />
            {record.archiveHash ? 'Download' : 'Download unavailable'}
          </Button>
        </div>
      </div>
      {verify.data && (
        <p
          role="status"
          className={
            verify.data.valid ? 'ndx-save-label' : 'ndx-notice ndx-warning'
          }
        >
          {verify.data.valid
            ? 'File check passed'
            : verify.data.errors.join(' · ') || 'File check failed'}
        </p>
      )}
      {verify.isError && (
        <p role="alert" className="ndx-notice">
          Could not verify this export. Try again.
        </p>
      )}
      {download.isError && (
        <p role="alert" className="ndx-notice">
          Could not download this export. Try again.
        </p>
      )}
      {record.manifest?.completeness?.gaps?.map((gap) => (
        <p key={gap}>{gap}</p>
      ))}
      {files.length > 0 && (
        <details>
          <summary>Included files ({files.length})</summary>
          <ul className="ndx-export-files">
            {files.map((file, index) => (
              <li key={index}>{file.path}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

const passedChecks = [
  'Classification reviewed',
  'Assessment finalized',
  'Requirements and evidence approved',
  'Findings resolved',
  'Signed project approval',
  'Current documents approved',
];

function exportBlockers(
  projectId: string,
  gaps: string[],
  titles: Map<string, string>,
) {
  const grouped = new Map<
    string,
    {
      action: ReturnType<typeof getPackageGapAction>;
      title?: string;
      reasons: string[];
    }
  >();
  for (const gap of gaps) {
    const action = getPackageGapAction(projectId, gap);
    const id = /^Obligation ([\w-]+) /.exec(gap)?.[1];
    const title = id ? titles.get(id) : undefined;
    const key = id || gap;
    const blocker = grouped.get(key) ?? { action, title, reasons: [] };
    blocker.reasons.push(
      title ? gap.replace(`Obligation ${id}`, 'This requirement') : gap,
    );
    grouped.set(key, blocker);
  }
  return Array.from(grouped.values());
}

export default function CompliancePackagePage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId, user } = useAuth();
  const client = useQueryClient();
  const [gaps, setGaps] = useState<string[]>([]);
  const enabled = Boolean(token && projectId && activeCompanyId);
  const base = `/projects/${projectId}`;
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId],
    enabled,
    queryFn: () => getProject(projectId),
  });
  const packages = useQuery({
    queryKey: ['compliance-packages', projectId, activeCompanyId],
    enabled,
    queryFn: () => listCompliancePackages(projectId),
  });
  const readiness = useQuery({
    queryKey: ['package-readiness', projectId, activeCompanyId],
    enabled,
    queryFn: () => getPackageReadiness(projectId),
  });
  const create = useMutation({
    mutationFn: () => createCompliancePackage(projectId),
    onMutate: () => setGaps([]),
    onSuccess: async () => {
      await Promise.all([
        ...['compliance-packages', 'project-workflow-summary'].map((name) =>
          client.invalidateQueries({
            queryKey: [name, projectId, activeCompanyId],
          }),
        ),
        client.invalidateQueries({ queryKey: ['projects', activeCompanyId] }),
      ]);
    },
    onError: (error) => setGaps(getPackageReadinessFailure(error).gaps),
  });
  if (!initializing && !token) return <Navigate to="/login" replace />;
  const canCreate =
    ['OWNER', 'REVIEWER', 'APPROVER'].includes(
      project.data?.viewerRole ?? '',
    ) ||
    user?.companies?.some(
      (membership) =>
        membership.companyId === activeCompanyId && membership.role === 'ADMIN',
    );
  const results = gaps.length ? gaps : (readiness.data?.gaps ?? []);
  const ready = Boolean(
    readiness.data?.ready && !results.length && !readiness.isFetching,
  );
  const titles = new Map(
    (readiness.data?.requirements ?? []).map((item) => [item.id, item.title]),
  );
  const files = project.data ? projectFiles(project.data) : [];
  const exports = (packages.data ?? [])
    .slice()
    .sort((a, b) => b.version - a.version);

  return (
    <AppShell projectId={projectId}>
      <div className="ndx-stack">
        <section className="ndx-surface ndx-pad ndx-between ndx-package-heading">
          <div>
            <div className="ndx-between">
              <h2>Audit package</h2>
              {readiness.isFetching ? (
                <small role="status">Checking…</small>
              ) : readiness.isError ? (
                <Status tone="danger">Checks unavailable</Status>
              ) : ready ? (
                <Status tone="success">Ready to export</Status>
              ) : (
                <Status tone="warning">
                  {results.length}{' '}
                  {results.length === 1 ? 'blocker' : 'blockers'}
                </Status>
              )}
            </div>
            <p>
              {ready
                ? 'Export the recorded decisions, documents and linked evidence.'
                : 'Complete the export checks to create a verified package.'}
            </p>
          </div>
          {canCreate && (
            <Button
              disabled={!ready || create.isPending}
              onClick={() => create.mutate()}
            >
              <FileArchive size={17} />
              {create.isPending ? 'Preparing export…' : 'Create export'}
            </Button>
          )}
        </section>
        {create.isError && !gaps.length && (
          <p role="alert" className="ndx-notice">
            {getPackageReadinessFailure(create.error).message}
          </p>
        )}
        {create.isSuccess && (
          <p className="ndx-notice" role="status">
            Export {create.data.version} is available in Saved exports.
          </p>
        )}
        <div className="ndx-split ndx-report">
          <div className="ndx-stack">
            {project.data ? (
              <ProjectDocuments
                key={projectId + activeCompanyId}
                project={project.data}
              />
            ) : project.isError ? (
              <p role="alert" className="ndx-notice">
                Could not load this system.{' '}
                <button
                  className="ndx-link"
                  onClick={() => void project.refetch()}
                >
                  Retry
                </button>
              </p>
            ) : (
              <p role="status">Loading documents…</p>
            )}
            <section className="ndx-surface">
              <div className="ndx-section-heading">
                <h2>Saved exports</h2>
                {exports.length > 0 && <small>{exports.length} saved</small>}
              </div>
              {packages.isError ? (
                <p className="ndx-pad" role="alert">
                  Could not load saved exports.{' '}
                  <button
                    className="ndx-link"
                    onClick={() => void packages.refetch()}
                  >
                    Retry
                  </button>
                </p>
              ) : packages.isPending ? (
                <p className="ndx-pad" role="status">
                  Loading saved exports…
                </p>
              ) : !exports.length ? (
                <p className="ndx-pad ndx-muted">No exports created yet.</p>
              ) : (
                exports.map((record) => (
                  <SavedExport
                    key={record.id}
                    projectId={projectId}
                    record={record}
                  />
                ))
              )}
            </section>
          </div>
          <div className="ndx-stack">
            <section className="ndx-surface">
              <div className="ndx-section-heading">
                <h2>Export checks</h2>
                <button
                  className="ndx-link"
                  onClick={() => {
                    setGaps([]);
                    void readiness.refetch();
                  }}
                  disabled={readiness.isFetching}
                >
                  Recheck
                </button>
              </div>
              {readiness.isError ? (
                <p className="ndx-pad" role="alert">
                  Could not check the package. Recheck to try again.
                </p>
              ) : readiness.isPending ? (
                <p className="ndx-pad" role="status">
                  Checking the current project…
                </p>
              ) : results.length ? (
                <>
                  {gaps.length > 0 && (
                    <h3 className="ndx-pad">This export is not ready yet</h3>
                  )}
                  <ul className="ndx-package-gaps">
                    {exportBlockers(projectId, results, titles).map(
                      ({ action, title, reasons }) => (
                        <li key={action.to + reasons[0]}>
                          {title && <strong>{title}</strong>}
                          {reasons.map((reason) => (
                            <p key={reason}>{reason}</p>
                          ))}
                          <WorkspaceLink
                            to={action.to}
                            className="ndx-row-action"
                          >
                            {action.label}
                            <ArrowRight size={14} />
                          </WorkspaceLink>
                        </li>
                      ),
                    )}
                  </ul>
                </>
              ) : (
                <ul className="ndx-pad ndx-passed-checks">
                  {passedChecks.map((item) => (
                    <li key={item}>
                      <CheckCircle2 size={17} />
                      {item}
                    </li>
                  ))}
                </ul>
              )}
              <div className="ndx-list-footer">
                <WorkspaceLink
                  to={base + '/traceability'}
                  className="ndx-row-action"
                >
                  View traceability <ArrowRight size={15} />
                </WorkspaceLink>
              </div>
            </section>
            {files.length > 0 && (
              <details className="ndx-surface ndx-pad ndx-report-files">
                <summary>Project evidence ({files.length})</summary>
                {files.map((file) => (
                  <WorkspaceLink
                    key={file.id}
                    className="ndx-related"
                    to={base + '/evidence#evidence-' + file.id}
                  >
                    <span>
                      {file.originalName}
                      <small>
                        {displayLabel(file.status)}
                        {file.expiresAt &&
                          ' · Expires ' +
                            new Date(file.expiresAt).toLocaleDateString()}
                      </small>
                    </span>
                    <ArrowRight size={15} />
                  </WorkspaceLink>
                ))}
              </details>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
