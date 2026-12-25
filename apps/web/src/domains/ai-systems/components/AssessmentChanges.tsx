import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { WorkspaceLink as Link } from '@/app/layout/WorkspaceLink';
import type {
  AssessmentChanges as Changes,
  ProjectDetail,
  RequirementChange,
} from '@complianx/contracts/ai-systems';
import type { ProjectObligation } from '../api';

const labels: Record<RequirementChange['kind'], string> = {
  ADDED: 'Added',
  REMOVED: 'Removed',
  CHANGED: 'Changed',
  UNCHANGED: 'Unchanged',
};

export function AnswerChanges({
  answers,
}: {
  answers: RequirementChange['answers'];
}) {
  return answers.map((input) => (
    <div key={input.key} className="rounded-md bg-slate-50 p-3">
      <p className="font-medium text-slate-800">{input.question}</p>
      <dl className="mt-1 grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-slate-600">Previous answer</dt>
          <dd>{input.previousAnswer}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">Current answer</dt>
          <dd>{input.answer}</dd>
        </div>
      </dl>
    </div>
  ));
}

export function AssessmentChanges({
  changes,
  project,
  requirements,
}: {
  changes: Changes;
  project?: ProjectDetail;
  requirements: ProjectObligation[];
}) {
  const affected = changes.requirements.filter(
    (item) => item.kind !== 'UNCHANGED',
  );
  const unchanged = changes.requirements.filter(
    (item) => item.kind === 'UNCHANGED',
  );
  const date = new Date(changes.previousDate).toLocaleDateString();
  const reviewer = project?.reviewer?.email ?? project?.approver?.email;

  return (
    <section
      aria-labelledby="assessment-changes"
      className="ndx-assessment-changes"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-4">
        <h3 id="assessment-changes">
          Changes since the assessment on {date}
        </h3>
        <span className="text-sm text-slate-600">
          {affected.filter((item) => item.kind === 'ADDED').length} added ·{' '}
          {affected.filter((item) => item.kind === 'CHANGED').length} changed ·{' '}
          {affected.filter((item) => item.kind === 'REMOVED').length} removed
        </span>
      </div>
      {affected.length === 0 && (
        <p className="p-4 text-sm text-slate-600">
          The requirements and their supporting answers stayed the same.
        </p>
      )}
      <ul className="divide-y divide-slate-200">
        {affected.map((change) => {
          const item = requirements.find(
            (r) => r.obligation.catalogueId === change.catalogueId,
          );
          const removed = change.kind === 'REMOVED';
          const needsReview =
            !removed &&
            change.previouslyApproved &&
            item &&
            item.approvalState !== 'APPROVED';
          return (
            <li
              key={change.catalogueId}
              className="space-y-2 p-4 text-sm [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="font-semibold text-slate-900">
                  {change.title} · {change.article}
                </h4>
                <span className="font-medium text-slate-700">
                  {labels[change.kind]}
                </span>
              </div>
              <p className="text-slate-700">{change.reason}</p>
              <AnswerChanges answers={change.answers} />
              {removed ? (
                <p className="text-slate-600">
                  The previous decision remains in the assessment history.
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-slate-600">
                    {needsReview && (
                      <p className="font-semibold text-amber-800">
                        Approval needs another review
                        {reviewer ? ' · ' + reviewer : ''}
                      </p>
                    )}
                    {item?.approvalState === 'APPROVED' && (
                      <p className="font-semibold text-emerald-800">Approved</p>
                    )}
                    {item && <p>Owner · {item.owner?.email ?? 'Unassigned'}</p>}
                  </div>
                  {item && project && (
                    <Link
                      to={
                        '/projects/' +
                        project.id +
                        '/requirements#requirement-' +
                        item.id
                      }
                      className="inline-flex items-center gap-1 font-semibold text-slate-800 underline underline-offset-4"
                    >
                      {item.owner ? 'Open requirement' : 'Assign owner'}{' '}
                      <ArrowRight size={16} />
                    </Link>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {unchanged.length > 0 && (
        <details className="border-t border-slate-200 p-4 text-sm">
          <summary className="cursor-pointer font-medium text-slate-700">
            Unchanged requirements ({unchanged.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {unchanged.map((change) => (
              <li
                key={change.catalogueId}
                className="flex flex-wrap items-center gap-2"
              >
                {change.title}
                {change.previouslyApproved &&
                  requirements.find(
                    (r) => r.obligation.catalogueId === change.catalogueId,
                  )?.approvalState === 'APPROVED' && (
                    <span className="inline-flex items-center gap-1 text-emerald-800">
                      <CheckCircle2 size={15} />
                      Approval retained
                    </span>
                  )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
