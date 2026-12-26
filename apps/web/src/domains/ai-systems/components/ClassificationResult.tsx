import {
  ArrowRight,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import {
  answerLabel,
  isQuestionAnswered,
  shouldShowQuestion,
} from '@/domains/regulatory-frameworks/questionnaire';
import type { EuAiActQuestionPack } from '@/domains/regulatory-frameworks/types';
import type { PreliminaryClassification, ProjectObligation } from '../api';
import { summarizeOnboarding } from '../lib/onboarding-summary';
import { AssessmentChanges } from './AssessmentChanges';
import { ProjectClassificationReview } from './ProjectClassificationReview';

function Interpretation({
  result,
  pack,
}: {
  result: PreliminaryClassification;
  pack?: EuAiActQuestionPack;
}) {
  const snapshot = result.resultSnapshot;
  const answers =
    result.inputFacts ??
    (result.assessment?.status !== 'DRAFT'
      ? result.assessment?.answers
      : null) ??
    {};
  const questions =
    (result.assessment?.packVersion?.questionPack ?? pack)?.steps
      .flatMap((step) => step.questions)
      .filter(
        (question) =>
          shouldShowQuestion(question, answers) &&
          isQuestionAnswered(question, answers[question.key]),
      ) ?? [];
  const registry = result.assessment?.packVersion?.legalRegistry?.references;
  const references = (snapshot?.legal_references ?? []).map((id) => {
    const reference = Array.isArray(registry)
      ? registry.find((entry) => entry.id === id)
      : undefined;
    const label = reference?.label ?? displayLabel(id.replaceAll('-', ' '));
    if (!reference?.href || !/^https:\/\//i.test(reference.href))
      return <span key={id}>{label}</span>;
    return (
      <a
        className="ndx-row-action"
        key={id}
        href={reference.href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {label} · {reference.title}
        <ExternalLink size={14} />
      </a>
    );
  });
  const reasons =
    snapshot?.reasoning_trace?.filter(
      (reason) => reason.code !== 'readiness',
    ) ?? [];
  return (
    <>
      {reasons.length > 0 && (
        <section className="ndx-assessment-block">
          <h3>Why this applies</h3>
          {reasons.map((reason) => (
            <p key={reason.code}>{reason.summary}</p>
          ))}
        </section>
      )}
      {questions.length > 0 && (
        <details className="ndx-assessment-block">
          <summary>Answers used for this result</summary>
          <dl className="ndx-answer-list">
            {questions.map((question) => (
              <div key={question.key}>
                <dt>{question.label}</dt>
                <dd>{answerLabel(question, answers[question.key])}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {references.length > 0 && (
        <details className="ndx-assessment-block">
          <summary>Legal references</summary>
          <div className="ndx-reference-list">{references}</div>
        </details>
      )}
    </>
  );
}

export function ClassificationResult({
  project,
  result,
  pack,
  requirements,
  loading,
  failed,
  retry,
  edit,
  canEdit,
  busy,
  reassess,
}: {
  project: ProjectDetail;
  result: PreliminaryClassification;
  pack?: EuAiActQuestionPack;
  requirements: ProjectObligation[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
  edit: () => void;
  canEdit: boolean;
  busy: boolean;
  reassess: boolean;
}) {
  const summary = summarizeOnboarding(result, requirements);
  const snapshot = result.resultSnapshot;
  const pending = result.reviewStatus === 'PENDING';
  const base = `/projects/${project.id}`;
  const reviewer = [project.owner, project.reviewer, project.approver].find(
    (person) => person?.id === result.reviewerId,
  );
  return (
    <div className="ndx-split ndx-assessment">
      <section className="ndx-surface ndx-pad ndx-stack">
        <div className="ndx-between">
          <h2>Here is what likely applies</h2>
          <Status tone={result.draft || pending ? 'warning' : 'success'}>
            {result.draft
              ? 'Reassessment in progress'
              : pending
                ? 'Human review required'
                : 'Human review recorded'}
          </Status>
        </div>
        <dl className="ndx-result-facts">
          <div>
            <dt>Risk category</dt>
            <dd>{summary.category}</dd>
          </div>
          <div>
            <dt>Likely role</dt>
            <dd>{summary.role}</dd>
          </div>
        </dl>
        {result.humanOverride ? (
          <div className="ndx-notice">
            <ShieldCheck size={18} />
            <span>Reviewer override · {result.humanOverride.reason}</span>
          </div>
        ) : (
          snapshot?.summary_sentence && <p>{snapshot.summary_sentence}</p>
        )}
        {!pending && result.reviewedAt && (
          <small>
            Reviewed {new Date(result.reviewedAt).toLocaleDateString()}
            {reviewer ? ' · ' + reviewer.email : ''}
          </small>
        )}
        {Boolean(snapshot?.ambiguity_flags?.length) && (
          <div className="ndx-notice ndx-warning">
            <div>
              <strong>Questions for review</strong>
              {snapshot?.ambiguity_flags?.map((item) => (
                <p key={item}>{item}</p>
              ))}
            </div>
          </div>
        )}
        {snapshot?.missing_information?.length ? (
          <div className="ndx-notice ndx-warning">
            <div>
              <strong>Information still needed</strong>
              {snapshot.missing_information.map((item) => (
                <p key={item}>{item}</p>
              ))}
              <WorkspaceLink
                to={base + '/ai-system-profile'}
                className="ndx-link"
              >
                Edit profile
              </WorkspaceLink>
            </div>
          </div>
        ) : null}
        <Interpretation result={result} pack={pack} />
        <div className="ndx-assessment-block">
          <h3>Neuraldocx interpretation</h3>
          <p className="ndx-muted">
            This preliminary result requires human verification. It is not legal
            advice.
          </p>
          <details>
            <summary>Outside this result</summary>
            <small>
              Institutional enforcement, penalties, and definitive legal
              conclusions require authorized human review.
            </small>
          </details>
        </div>
        {!result.draft && (
          <ProjectClassificationReview
            projectId={project.id}
            project={project}
            result={result}
          />
        )}
        <div className="ndx-between">
          {canEdit && (
            <Button variant="outline" onClick={edit} disabled={busy}>
              {result.draft
                ? 'Resume reassessment'
                : reassess
                  ? 'Start reassessment'
                  : 'Review or update answers'}
            </Button>
          )}
          <WorkspaceLink
            to={base + '/requirements'}
            className="hz-button hz-button--md hz-button--primary"
          >
            Continue to requirements <ArrowRight size={16} />
          </WorkspaceLink>
        </div>
      </section>
      <aside className="ndx-surface ndx-pad ndx-stack">
        <div className="ndx-between">
          <h2>Requirements</h2>
          {result.regulatoryContentVersion && (
            <small>EU AI Act · {result.regulatoryContentVersion}</small>
          )}
        </div>
        {loading ? (
          <p role="status">Loading requirements…</p>
        ) : failed ? (
          <p className="ndx-notice" role="alert">
            Could not load requirements.{' '}
            <button className="ndx-link" onClick={retry}>
              Retry
            </button>
          </p>
        ) : (
          <>
            <div className="ndx-info-pair">
              <span>Applicable requirements</span>
              <strong>{summary.requirementCount}</strong>
            </div>
            <div className="ndx-info-pair">
              <span>Need attention</span>
              <strong>{summary.needsAttention}</strong>
            </div>
            {snapshot?.requirementChanges ? (
              <AssessmentChanges
                changes={snapshot.requirementChanges}
                project={project}
                requirements={requirements}
              />
            ) : (
              <div className="ndx-classification-list">
                {requirements.map((item) => (
                  <WorkspaceLink
                    className="ndx-related"
                    key={item.id}
                    to={base + '/requirements#requirement-' + item.id}
                  >
                    <span>
                      {item.obligation.title}
                      <small>
                        {item.obligation.aiActArticle ??
                          item.obligation.legalReference}{' '}
                        · {displayLabel(item.approvalState)}
                      </small>
                    </span>
                    <ChevronRight size={16} />
                  </WorkspaceLink>
                ))}
              </div>
            )}
          </>
        )}
        <div className="ndx-assessment-block">
          <WorkspaceLink className="ndx-row-action" to={base + '/assessment'}>
            Compliance scoring <ArrowRight size={15} />
          </WorkspaceLink>
          <WorkspaceLink className="ndx-row-action" to={base + '/trust'}>
            Trust assessment <ArrowRight size={15} />
          </WorkspaceLink>
        </div>
      </aside>
    </div>
  );
}
