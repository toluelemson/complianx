import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import {
  DEMO_SCENARIO,
  LOAN_APPROVAL_DEMO_ANSWERS,
} from '@/domains/assessments/loan-approval-demo';
import { PublicPage } from '@/domains/marketing/components/PublicPage';
import { MarketingSubmitSystemLink } from '@/domains/marketing/components/MarketingTrackedLinks';
import { Button } from '@/shared/components/ui/button';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { loadPublicQuestionPack, runQuickAssessment } from '../api';
import {
  firstIncompleteStep,
  pruneHiddenAnswers,
  visibleSteps,
} from '../questionnaire';
import type { EuAiActQuestionPack } from '../types';
import { Question, QuestionSteps } from './Question';

export function PublicQuestionnaire({ demo = false }: { demo?: boolean }) {
  const questionnaire = useQuery({
    queryKey: ['public-questionnaire'],
    queryFn: loadPublicQuestionPack,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return (
    <PublicPage className="ndx-stack">
      <div className="ndx-page-heading">
        <div>
          <h1>{demo ? 'Loan approval example' : 'EU AI Act checker'}</h1>
          <p>
            {demo
              ? 'Change the example answers or run the assessment as it stands.'
              : 'Answer a few questions to see what may apply to your system.'}
          </p>
        </div>
        <Link
          className="ndx-link"
          to={demo ? '/eu-ai-act-checker' : '/demo/loan-approval-ai'}
        >
          {demo ? 'Check my own system' : 'Try a loan approval example'}
        </Link>
      </div>
      {questionnaire.isError ? (
        <p className="ndx-notice" role="alert">
          {apiErrorMessage(
            questionnaire.error,
            'Unable to load the questionnaire.',
          )}
          <button
            type="button"
            className="ndx-link"
            onClick={() => void questionnaire.refetch()}
          >
            Retry
          </button>
        </p>
      ) : questionnaire.data ? (
        <Questionnaire
          key={questionnaire.data.packVersion}
          demo={demo}
          pack={questionnaire.data.questionPack}
        />
      ) : (
        <p role="status">Loading the questionnaire…</p>
      )}
    </PublicPage>
  );
}

function Questionnaire({
  pack,
  demo,
}: {
  pack: EuAiActQuestionPack;
  demo: boolean;
}) {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const panel = useRef<HTMLElement>(null);
  const preset = demo ? LOAN_APPROVAL_DEMO_ANSWERS : {};
  const initial = state?.packVersion === pack.version ? state.answers : preset;
  const [answers, setAnswers] = useState(() =>
    pruneHiddenAnswers(pack, initial),
  );
  const [index, setIndex] = useState(0);
  const outsideScope =
    answers.is_ai_system === false || answers.used_in_eu === false;
  const steps = visibleSteps(
    outsideScope ? pack.steps.slice(0, 1) : pack.steps,
    answers,
  );
  const firstIncomplete = firstIncompleteStep(steps, answers);
  const current = Math.min(
    index,
    steps.length - 1,
    firstIncomplete < 0 ? steps.length - 1 : firstIncomplete,
  );
  const step = steps[current];
  const finalStep = current === steps.length - 1;
  const complete = firstIncomplete < 0;
  const check = useMutation({
    mutationFn: runQuickAssessment,
    onSuccess: ({ resultId }) => {
      navigate(`/eu-ai-act-checker/results/${encodeURIComponent(resultId)}`, {
        state: { answers, packVersion: pack.version, demo },
      });
    },
  });

  function moveTo(target: number) {
    setIndex(target);
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView?.({ block: 'start' });
  }

  function update(next: Record<string, unknown>) {
    check.reset();
    const visible = pruneHiddenAnswers(pack, next);
    if (visible.is_ai_system === false || visible.used_in_eu === false) {
      for (const step of pack.steps.slice(1)) {
        for (const question of step.questions) delete visible[question.key];
      }
    }
    setAnswers(visible);
    // Keep the draft with this history entry so Back restores the same answers.
    navigate(
      { pathname, search },
      { replace: true, state: { answers: visible, packVersion: pack.version } },
    );
  }

  if (!step)
    return (
      <p role="alert" className="ndx-notice">
        The questionnaire is unavailable. Try again later.
      </p>
    );
  return (
    <div className="ndx-split ndx-assessment">
      <section
        ref={panel}
        tabIndex={-1}
        className="ndx-surface ndx-pad ndx-stack ndx-questions"
      >
        <div className="ndx-between">
          <h2>Check what applies</h2>
          <small>
            Step {current + 1} of {steps.length}
          </small>
        </div>
        <QuestionSteps
          steps={steps}
          index={current}
          firstIncomplete={firstIncomplete}
          busy={check.isPending}
          onStep={moveTo}
        />
        <fieldset className="ndx-question-fields" disabled={check.isPending}>
          {step.questions.map((question) => (
            <Question
              key={question.key}
              question={question}
              value={answers[question.key]}
              onChange={(value) =>
                update({ ...answers, [question.key]: value })
              }
            />
          ))}
        </fieldset>
        {current === firstIncomplete && (
          <small>Complete the required answers to continue.</small>
        )}
        {check.isError && (
          <p role="alert" className="ndx-notice">
            {apiErrorMessage(
              check.error,
              'Unable to complete the check. Try again.',
            )}
          </p>
        )}
        <div className="ndx-between">
          {current > 0 && (
            <Button
              variant="ghost"
              disabled={check.isPending}
              onClick={() => moveTo(current - 1)}
            >
              <ArrowLeft size={16} />
              Back
            </Button>
          )}
          <Button
            className="ml-auto"
            disabled={check.isPending || current === firstIncomplete}
            onClick={() =>
              finalStep ? check.mutate(answers) : moveTo(current + 1)
            }
          >
            {check.isPending
              ? 'Checking…'
              : finalStep
                ? 'See what applies'
                : 'Continue'}
            <ArrowRight size={16} />
          </Button>
        </div>
      </section>
      <aside className="ndx-surface ndx-pad ndx-stack">
        {demo ? (
          <>
            <div>
              <small>
                {DEMO_SCENARIO.company} · {DEMO_SCENARIO.industry}
              </small>
              <h2 className="mt-1">{DEMO_SCENARIO.systemName}</h2>
            </div>
            <p>{DEMO_SCENARIO.useCase}</p>
            <div>
              <small>Input data</small>
              <p>{DEMO_SCENARIO.inputs}</p>
            </div>
            <div>
              <small>Output</small>
              <p>{DEMO_SCENARIO.outputs}</p>
            </div>
            {complete && !finalStep && (
              <Button
                disabled={check.isPending}
                onClick={() => check.mutate(answers)}
              >
                {check.isPending ? 'Checking…' : 'Run demo assessment'}
                <ArrowRight size={16} />
              </Button>
            )}
            <Button
              variant="outline"
              disabled={check.isPending}
              onClick={() => {
                update(preset);
                moveTo(0);
              }}
            >
              <RotateCcw size={15} />
              Reset demo values
            </Button>
          </>
        ) : (
          <>
            <h2>What you’ll get</h2>
            <p>
              See the likely risk category, the reasoning behind it and the
              evidence to collect next.
            </p>
            <p>
              Sign in after the check to register your system with these
              answers.
            </p>
            <MarketingSubmitSystemLink
              source="checker_skip"
              className="ndx-row-action"
            >
              Request assisted setup <ArrowRight size={16} />
            </MarketingSubmitSystemLink>
          </>
        )}
        <div className="ndx-assessment-block">
          <small>EU AI Act · Questionnaire {pack.version}</small>
          <p className="ndx-muted">
            A qualified reviewer should verify your result.
          </p>
        </div>
      </aside>
    </div>
  );
}
