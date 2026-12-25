import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/providers/AuthContext';
import type { ObligationEvidenceLink, ProjectObligation } from '../api';
import { getObligationTraceability } from '../api';
import { summarizeRequirementWorkflow } from '../lib/requirement-workflow';
import { AnswerChanges } from './AssessmentChanges';

type Requirement = {
  id: string;
  status: string;
  answers?: ProjectObligation['answers'];
  change?: ProjectObligation['change'];
  applicabilityReason?: string | null;
  approvalState: string;
  obligation: { title: string; legalReference?: string | null };
};

export function RequirementTraceability({
  projectId,
  requirement,
  evidence,
}: {
  projectId: string;
  requirement: Requirement;
  evidence: ObligationEvidenceLink[];
}) {
  const { activeCompanyId } = useAuth();
  const [open, setOpen] = useState(false);
  const trace = useQuery({
    queryKey: [
      'obligation-traceability',
      projectId,
      requirement.id,
      activeCompanyId,
    ],
    enabled: open && Boolean(activeCompanyId),
    queryFn: () => getObligationTraceability(projectId, requirement.id),
  });
  const summary = summarizeRequirementWorkflow(requirement, evidence);
  const includedPackages =
    trace.data?.packageInclusion.filter((item) => item.included) ?? [];

  return (
    <>
      {(Boolean(requirement.answers?.length) ||
        requirement.applicabilityReason) && (
        <section className="space-y-2 text-sm [overflow-wrap:anywhere]">
          <h3 className="font-semibold text-slate-900">Why it applies</h3>
          {requirement.applicabilityReason && (
            <p className="text-slate-700">{requirement.applicabilityReason}</p>
          )}
          {requirement.answers
            ?.filter(
              (input) =>
                !requirement.change?.answers.some(
                  (changed) => changed.key === input.key,
                ),
            )
            .map((input) => (
              <dl key={input.key} className="rounded-md bg-slate-50 p-3">
                <dt className="text-slate-600">{input.question}</dt>
                <dd className="mt-1 font-medium text-slate-900">
                  {input.answer}
                </dd>
              </dl>
            ))}
        </section>
      )}
      {requirement.change && (
        <section className="space-y-2 text-sm [overflow-wrap:anywhere]">
          <h3 className="font-semibold text-slate-900">What changed</h3>
          {requirement.change.reason !== requirement.applicabilityReason && (
            <p className="text-slate-700">{requirement.change.reason}</p>
          )}
          <AnswerChanges answers={requirement.change.answers} />
          {requirement.change.previouslyApproved &&
            requirement.approvalState !== 'APPROVED' && (
              <p className="font-semibold text-amber-800">
                Approval needs another review
              </p>
            )}
        </section>
      )}
      <div className="flex flex-wrap items-center gap-4 text-sm font-medium">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="text-slate-700 underline underline-offset-4 hover:text-sky-700"
        >
          {open ? 'Hide audit trail' : 'See audit trail'}
        </button>
        {summary.action === 'Check package' && (
          <Link
            className="text-slate-700 underline underline-offset-4"
            to={`/projects/${projectId}/compliance-package`}
          >
            Check package
          </Link>
        )}
        {summary.action === 'View basis' && (
          <Link
            className="text-slate-700 underline underline-offset-4"
            to={`/projects/${projectId}/classification`}
          >
            View assessment
          </Link>
        )}
      </div>
      {open ? (
        <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm">
          {trace.isLoading ? (
            <p className="text-slate-500">Loading requirement proof…</p>
          ) : null}
          {trace.isError ? (
            <p role="alert" className="text-rose-700">
              Could not load the audit trail.{' '}
              <button
                type="button"
                className="underline"
                onClick={() => void trace.refetch()}
              >
                Retry
              </button>
            </p>
          ) : null}
          {trace.data ? (
            <div className="space-y-4">
              <div>
                <p className="font-semibold text-slate-800">
                  What you need to do and why
                </p>
                <p className="mt-1 text-slate-600">
                  {trace.data.requirement.description ??
                    trace.data.applicability.reason ??
                    'Based on the EU AI Act guidance for this project.'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {trace.data.requirement.legalReference ??
                    'EU AI Act source reference unavailable'}
                </p>
              </div>
              <div>
                <p className="font-semibold text-slate-800">Files and review</p>
                {trace.data.evidence.length ? (
                  <ul className="mt-2 space-y-2">
                    {trace.data.evidence.map((link) => (
                      <li
                        key={link.id}
                        className="rounded-lg border border-slate-200 bg-white p-3"
                      >
                        <p className="font-medium text-slate-800">
                          {link.artifact?.originalName ??
                            link.document?.type ??
                            'Linked evidence'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {link.artifact
                            ? link.artifact.reviewerStatus
                            : (link.document?.approvalState ?? 'DRAFT')}
                          {link.artifact?.reviewer
                            ? ` · Reviewed by ${link.artifact.reviewer.email}`
                            : ''}
                          {link.artifact?.reviewedAt
                            ? ` · ${new Date(link.artifact.reviewedAt).toLocaleDateString()}`
                            : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-slate-500">No evidence linked.</p>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Stage
                  label="Human approval"
                  value={
                    trace.data.review.approval?.actor
                      ? `${trace.data.review.approval.actor.email} · ${new Date(trace.data.review.approval.decidedAt).toLocaleDateString()}`
                      : trace.data.review.approvalState.replaceAll('_', ' ')
                  }
                />
                <Stage
                  label="Export"
                  value={
                    includedPackages.length
                      ? `Included in export ${includedPackages[0].version}`
                      : 'Not included in an export'
                  }
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function Stage({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p className="mt-1 text-sm font-medium text-slate-800">{value}</p>
    </div>
  );
}
