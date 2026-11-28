import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { HelpTooltip } from '@/shared/components/ui/help-tooltip';
import type {
  DocumentItem,
  ProjectDetail,
} from '@complianx/contracts/ai-systems';
import {
  approveDocument,
  submitDocumentReview,
  rejectDocument,
  getProject,
  getProjectDocuments,
  getProjectWorkflowSummary,
  createCompliancePackage,
  downloadCompliancePackage,
  listCompliancePackages,
  verifyCompliancePackage,
} from '../api';
import { DOCUMENT_LABELS } from '../constants/documents';
import {
  getPackageGapAction,
  getPackageReadinessFailure,
} from '../lib/package-readiness-errors';

export default function CompliancePackagePage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId, user } = useAuth();
  const [downloading, setDownloading] = useState(false);
  const [packageGaps, setPackageGaps] = useState<string[]>([]);
  const [verification, setVerification] = useState<
    Record<string, { valid: boolean; errors: string[] }>
  >({});
  const [now] = useState(() => Date.now());
  const queryClient = useQueryClient();
  const packagesQuery = useQuery({
    queryKey: ['compliance-packages', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => listCompliancePackages(projectId),
  });
  const summary = useQuery({
    queryKey: ['project-workflow-summary', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProjectWorkflowSummary(projectId),
    staleTime: 0,
  });
  const createPackageMutation = useMutation({
    mutationFn: () => createCompliancePackage(projectId),
    onMutate: () => setPackageGaps([]),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['compliance-packages', projectId, activeCompanyId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['project-workflow-summary', projectId, activeCompanyId],
      });
      toast.success('Package created and saved in the history below');
    },
    onError: (error) => {
      const failure = getPackageReadinessFailure(error);
      setPackageGaps(failure.gaps);
      toast.error(failure.message);
    },
  });
  const projectQuery = useQuery<ProjectDetail>({
    queryKey: ['project', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProject(projectId),
  });
  const documentsQuery = useQuery<DocumentItem[]>({
    queryKey: ['documents', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProjectDocuments(projectId),
  });
  const approveDocumentMutation = useMutation({
    mutationFn: (documentId: string) => approveDocument(documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['documents', projectId, activeCompanyId],
      });
      toast.success('Document approved by a human reviewer');
    },
    onError: () => toast.error('Unable to approve document'),
  });

  const documentReviewMutation = useMutation({
    mutationFn: ({
      documentId,
      action,
    }: {
      documentId: string;
      action: 'submit' | 'reject';
    }) =>
      action === 'submit'
        ? submitDocumentReview(documentId)
        : rejectDocument(documentId),
    onSuccess: (document) => {
      void queryClient.invalidateQueries({
        queryKey: ['documents', projectId, activeCompanyId],
      });
      toast.success(
        document.approvalState === 'REJECTED'
          ? 'Document rejected'
          : 'Document submitted for review',
      );
    },
    onError: () => toast.error('Unable to update document review'),
  });

  const canCreate =
    ['OWNER', 'REVIEWER', 'APPROVER'].includes(
      projectQuery.data?.viewerRole ?? '',
    ) ||
    user?.companies?.some(
      (membership) =>
        membership.companyId === activeCompanyId && membership.role === 'ADMIN',
    );
  const canApproveDocuments =
    ['REVIEWER', 'APPROVER'].includes(projectQuery.data?.viewerRole ?? '') ||
    user?.companies?.some(
      (membership) =>
        membership.companyId === activeCompanyId && membership.role === 'ADMIN',
    );

  if (!initializing && !token) return <Navigate to="/login" replace />;

  const verifyPackage = async (packageId: string) => {
    try {
      const result = await verifyCompliancePackage(projectId, packageId);
      setVerification((current) => ({ ...current, [packageId]: result }));
      toast[result.valid ? 'success' : 'error'](
        result.valid
          ? 'Package integrity verified'
          : 'Package integrity check failed',
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to verify package',
      );
    }
  };

  const downloadPackage = async (packageId: string) => {
    if (!token) return;
    setDownloading(true);
    try {
      const url = URL.createObjectURL(
        await downloadCompliancePackage(projectId, packageId),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `compliance-package-${packageId}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('Package download started');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <AppShell title="Audit export" projectId={projectId}>
      <div className="hz-console-content space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link
              to={`/projects/${projectId}`}
              className="text-sm text-slate-500 hover:text-sky-600"
            >
              ← Back to project
            </Link>
            <h1 className="mt-3 text-2xl font-semibold text-slate-900">
              {projectQuery.data?.name ?? 'Audit export'}
            </h1>
            <HelpTooltip className="mt-2" label="About audit export">
              Download approved files and recorded decisions for this AI system.
            </HelpTooltip>
          </div>
          <button
            type="button"
            onClick={() => createPackageMutation.mutate()}
            disabled={!canCreate || createPackageMutation.isPending}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            {createPackageMutation.isPending
              ? 'Preparing export…'
              : 'Create export'}
          </button>
        </div>
        <section className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
          <p className="font-semibold">A person must check the work first</p>
          <p className="mt-1 text-sky-800">
            AI suggestions and draft documents are not enough on their own.
            Someone must record the required decisions for the classification,
            evidence, requirements, documents, and this project before an export
            can be created.
          </p>
        </section>
        {packageGaps.length ? (
          <section
            aria-labelledby="package-readiness-heading"
            className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950"
          >
            <h2 id="package-readiness-heading" className="font-semibold">
              This export is not ready yet
            </h2>
            <p className="mt-1 text-amber-900">
              Complete these decisions, then try again.
            </p>
            <ul className="mt-4 space-y-3">
              {packageGaps.map((gap, index) => {
                const action = getPackageGapAction(projectId, gap);
                return (
                  <li
                    key={`${gap}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white px-4 py-3"
                  >
                    <span>{gap}</span>
                    <Link
                      to={action.to}
                      className="font-semibold text-amber-900 underline underline-offset-2"
                    >
                      {action.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        <section
          id="package-documents"
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">Documents</h2>
            {projectQuery.data?.viewerRole === 'OWNER' && (
              <Link
                to={`/projects/${projectId}/compliance-workspace?section=review_generate#documents`}
                className="hz-button hz-button--outline"
              >
                Prepare technical documents
              </Link>
            )}
            <span className="text-sm text-slate-500">
              {documentsQuery.data?.length ?? 0} files
            </span>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {(documentsQuery.data ?? []).map((document) => (
              <div
                key={document.id}
                className="flex flex-wrap justify-between gap-3 py-4"
              >
                <div>
                  <p className="font-medium text-slate-900">
                    {DOCUMENT_LABELS[document.type] ?? document.type}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Version {document.version ?? 1} ·{' '}
                    {document.approvalState ?? 'DRAFT'} ·{' '}
                    {document.lifecycleStatus ?? 'CURRENT'}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-400">
                    {new Date(document.createdAt).toLocaleDateString()}
                  </span>
                  <Link
                    to={`/documents?version=${document.id}`}
                    className="text-sm text-slate-700 underline"
                  >
                    Inspect version
                  </Link>
                  {(document.lifecycleStatus ?? 'CURRENT') === 'CURRENT' &&
                  (document.approvalState ?? 'DRAFT') === 'DRAFT' &&
                  projectQuery.data?.viewerRole === 'OWNER' ? (
                    <button
                      type="button"
                      onClick={() =>
                        documentReviewMutation.mutate({
                          documentId: document.id,
                          action: 'submit',
                        })
                      }
                      disabled={documentReviewMutation.isPending}
                      className="hz-button hz-button--outline"
                    >
                      Submit for review
                    </button>
                  ) : null}
                  {(document.lifecycleStatus ?? 'CURRENT') === 'CURRENT' &&
                  document.approvalState === 'IN_REVIEW' &&
                  canApproveDocuments ? (
                    <button
                      type="button"
                      onClick={() =>
                        documentReviewMutation.mutate({
                          documentId: document.id,
                          action: 'reject',
                        })
                      }
                      disabled={documentReviewMutation.isPending}
                      className="hz-button hz-button--outline"
                    >
                      Reject document
                    </button>
                  ) : null}
                  {(document.lifecycleStatus ?? 'CURRENT') === 'CURRENT' &&
                  (document.approvalState ?? 'DRAFT') !== 'APPROVED' &&
                  document.approvalState !== 'REJECTED' &&
                  canApproveDocuments ? (
                    <button
                      type="button"
                      onClick={() =>
                        approveDocumentMutation.mutate(document.id)
                      }
                      disabled={approveDocumentMutation.isPending}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      Approve document
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            {!documentsQuery.isLoading && !documentsQuery.data?.length ? (
              <p className="py-6 text-sm text-slate-500">
                No documents ready yet.
              </p>
            ) : null}
          </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">
              Saved exports
            </h2>
            <span className="text-sm text-slate-500">
              {packagesQuery.data?.length ?? 0} saved exports
            </span>
          </div>
          {packagesQuery.isError ? (
            <button onClick={() => void packagesQuery.refetch()}>
              Could not load saved exports. Try again
            </button>
          ) : null}
          {summary.data?.packageStatus === 'HISTORICAL' && (
            <p className="mt-3 text-sm text-amber-800">
              Saved exports are historical snapshots. Review the current
              workflow before creating an updated export.
            </p>
          )}
          <div className="mt-4 divide-y divide-slate-100">
            {(packagesQuery.data ?? []).map((pkg) => (
              <div
                key={pkg.id}
                className="flex flex-wrap justify-between gap-3 py-3 text-sm"
              >
                <div>
                  <p className="font-medium text-slate-900">
                    Export {pkg.version}
                  </p>
                  <p className="text-xs text-slate-500">
                    {pkg.status.replaceAll('_', ' ')}
                  </p>
                  {pkg.manifest?.completeness?.gaps.length ? (
                    <ul className="mt-2 list-disc pl-4 text-xs text-slate-500">
                      {pkg.manifest.completeness.gaps.map((gap) => (
                        <li key={gap}>{gap}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <span className="text-xs text-slate-400">
                  {new Date(pkg.createdAt).toLocaleString()}
                </span>
                <button
                  type="button"
                  disabled={downloading || !pkg.archiveHash}
                  onClick={() => void downloadPackage(pkg.id)}
                  aria-label={
                    pkg.archiveHash
                      ? `Download export ${pkg.version}`
                      : `Download export ${pkg.version} unavailable`
                  }
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {pkg.archiveHash ? 'Download' : 'Download unavailable'}
                </button>
                <button
                  type="button"
                  onClick={() => void verifyPackage(pkg.id)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
                >
                  Check file
                </button>
                {verification[pkg.id] ? (
                  <span
                    className={`w-full text-xs ${verification[pkg.id].valid ? 'text-emerald-600' : 'text-rose-600'}`}
                  >
                    {verification[pkg.id].valid
                      ? 'File check passed'
                      : (verification[pkg.id].errors[0] ?? 'File check failed')}
                  </span>
                ) : null}
              </div>
            ))}
            {!packagesQuery.data?.length ? (
              <p className="py-4 text-sm text-slate-500">
                No exports created yet.
              </p>
            ) : null}
          </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">
              Current requirement status
            </h2>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Summary
              label="Applicable requirements"
              value={
                summary.data ? String(summary.data.applicableRequirements) : '—'
              }
            />
            <Summary
              label="Approved with verified evidence"
              value={
                summary.data ? String(summary.data.verifiedRequirements) : '—'
              }
            />
            <Summary
              label="Audit events"
              value={String(projectQuery.data?.statusEvents?.length ?? 0)}
            />
          </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">Files</h2>
            <span className="text-sm text-slate-500">
              {(projectQuery.data?.sections ?? []).reduce(
                (count, section) => count + (section.artifacts?.length ?? 0),
                0,
              )}{' '}
              items
            </span>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {(projectQuery.data?.sections ?? []).flatMap((section) =>
              (section.artifacts ?? []).map((artifact) => (
                <div
                  key={artifact.id}
                  className="flex flex-wrap justify-between gap-3 py-3 text-sm"
                >
                  <div>
                    <p className="font-medium text-slate-900">
                      {artifact.originalName}
                    </p>
                    <p className="text-xs text-slate-500">{section.name}</p>
                  </div>
                  <span
                    className={`text-xs ${artifact.expiresAt && new Date(artifact.expiresAt).getTime() < now ? 'font-semibold text-rose-600' : 'text-slate-500'}`}
                  >
                    {artifact.expiresAt &&
                    new Date(artifact.expiresAt).getTime() < now
                      ? `Expired ${new Date(artifact.expiresAt).toLocaleDateString()}`
                      : artifact.expiresAt
                        ? `Expires ${new Date(artifact.expiresAt).toLocaleDateString()}`
                        : 'No expiry date'}
                  </span>
                </div>
              )),
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
      <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}
