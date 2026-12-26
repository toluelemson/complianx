import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Navigate,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { displayLabel } from '@/shared/utilities/display';
import {
  Question,
  QuestionSteps,
} from '@/domains/regulatory-frameworks/components/Question';
import {
  firstIncompleteStep,
  pruneHiddenAnswers,
  visibleSteps,
} from '@/domains/regulatory-frameworks/questionnaire';
import { loadPublicQuestionPack } from '@/domains/regulatory-frameworks/api';
import {
  createProjectAssessment,
  getProject,
  getPreliminaryClassification,
  listAssessmentAnswers,
  saveAssessmentAnswers,
  classifyAssessment,
  listProjectObligations,
  type PreliminaryClassification,
} from '../api';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { summarizeOnboarding } from '../lib/onboarding-summary';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { ClassificationResult } from '../components/ClassificationResult';

const STEP_TITLES: Record<string, string> = {
  scope: 'Where the system is used',
  roles: 'Your organization’s role',
  classification: 'How the system is used',
  gpai: 'General-purpose AI',
};

export default function ProjectQuestionnairePage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { activeCompanyId } = useAuth();
  return (
    <Questionnaire
      key={activeCompanyId + ':' + projectId}
      projectId={projectId}
    />
  );
}

function Questionnaire({ projectId }: { projectId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { token, initializing, activeCompanyId, user } = useAuth();
  const { state } = useLocation();
  const panel = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const [created, setCreated] =
    useState<Awaited<ReturnType<typeof createProjectAssessment>>>();
  const [editedAnswers, setAnswers] = useState<Record<string, unknown> | null>(
    null,
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAutomatically = useRef(false);
  const classification = useQuery({
    queryKey: ['preliminaryClassification', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getPreliminaryClassification(projectId),
  });
  const project = useQuery<ProjectDetail>({
    queryKey: ['project', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProject(projectId),
  });

  const result = classification.data;
  const canEdit = Boolean(
    ['OWNER', 'REVIEWER', 'APPROVER'].includes(
      project.data?.viewerRole ?? '',
    ) ||
      user?.companies?.some(
        (m) => m.companyId === activeCompanyId && m.role === 'ADMIN',
      ),
  );
  const version =
    created?.packVersion ??
    result?.draft?.packVersion ??
    result?.assessment?.packVersion;
  // Older assessments may predate the stored questionnaire.
  const legacyPack = useQuery({
    queryKey: ['legacy-questionnaire', projectId, activeCompanyId],
    enabled: Boolean(!version?.questionPack && (created || result)),
    queryFn: loadPublicQuestionPack,
  });
  const pack = version?.questionPack ?? legacyPack.data?.questionPack;
  const intendedUse = project.data?.intendedUse?.trim();
  const affectedPersons = project.data?.affectedPersons?.trim();
  const deployment = project.data?.deploymentGeography?.trim() ?? '';
  const operatorRoles = project.data?.operatorRoles;
  const profileAnswers = useMemo(() => {
    const answers: Record<string, unknown> = {};
    if (intendedUse) answers.intended_use = intendedUse;
    if (affectedPersons) answers.affected_persons = affectedPersons;
    if (/\b(EU|EEA|European Union)\b/i.test(deployment)) {
      answers.used_in_eu = true;
    }
    if (
      operatorRoles?.length === 1 &&
      ['provider', 'deployer', 'importer', 'distributor'].includes(
        operatorRoles[0],
      )
    ) {
      answers.company_role = operatorRoles[0];
    }
    return answers;
  }, [affectedPersons, deployment, intendedUse, operatorRoles]);
  const profileDerivedQuestionKeys = useMemo(
    () => new Set(Object.keys(profileAnswers)),
    [profileAnswers],
  );
  const assessmentId =
    created?.id ??
    classification.data?.draft?.id ??
    classification.data?.assessmentId ??
    null;
  const savedAnswers = useQuery({
    queryKey: ['assessmentAnswers', projectId, assessmentId, activeCompanyId],
    enabled: Boolean(token && activeCompanyId && assessmentId),
    queryFn: () => listAssessmentAnswers(projectId, assessmentId ?? ''),
  });
  const effectiveAnswers = useMemo(() => {
    const stored =
      classification.data?.draft?.answers ??
      classification.data?.assessment?.answers;
    const answers =
      editedAnswers ??
      stored ??
      Object.fromEntries(
        (savedAnswers.data ?? []).map((answer) => [
          answer.questionKey,
          answer.valueJson,
        ]),
      );
    return pruneHiddenAnswers(
      pack ?? null,
      { ...answers, ...profileAnswers },
      profileDerivedQuestionKeys,
    );
  }, [
    classification.data,
    editedAnswers,
    pack,
    profileAnswers,
    profileDerivedQuestionKeys,
    savedAnswers.data,
  ]);
  useEffect(() => {
    if (
      canEdit &&
      classification.isSuccess &&
      !classification.data &&
      !assessmentId &&
      !startedAutomatically.current
    ) {
      startedAutomatically.current = true;
      void createProjectAssessment(projectId)
        .then((assessment) => {
          setCreated(assessment);
          if (assessment.answers && Object.keys(assessment.answers).length)
            setAnswers(assessment.answers);
        })
        .catch(() => {
          startedAutomatically.current = false;
          setError('Unable to start the questionnaire. Reload to try again.');
        });
    }
  }, [
    assessmentId,
    classification.data,
    classification.isSuccess,
    canEdit,
    projectId,
  ]);
  const save = useMutation({
    mutationFn: () =>
      saveAssessmentAnswers(projectId, assessmentId ?? '', effectiveAnswers),
    onSuccess: () => {
      setError(null);
      void Promise.all([
        client.invalidateQueries({
          queryKey: ['project-workflow-summary', projectId, activeCompanyId],
        }),
        client.invalidateQueries({
          queryKey: ['preliminaryClassification', projectId, activeCompanyId],
        }),
        client.invalidateQueries({
          queryKey: [
            'assessmentAnswers',
            projectId,
            assessmentId,
            activeCompanyId,
          ],
        }),
        client.invalidateQueries({
          queryKey: ['assessmentWorkspace', projectId, activeCompanyId],
        }),
      ]);
    },
    onError: () =>
      setError('Answers could not be saved. Retry before continuing.'),
  });
  const classify = useMutation({
    mutationFn: async () => {
      await save.mutateAsync();
      return classifyAssessment(projectId, assessmentId ?? '');
    },
    onSuccess: (result: PreliminaryClassification) => {
      trackMarketingEvent('classification_completed');
      client.setQueryData(
        ['preliminaryClassification', projectId, activeCompanyId],
        result,
      );
      setEditing(false);
      setCreated(undefined);
      setAnswers(null);
      setError(null);
      if (searchParams.has('reassess')) {
        const updated = new URLSearchParams(searchParams);
        updated.delete('reassess');
        setSearchParams(updated, { replace: true, state });
      }
      void client.invalidateQueries({
        queryKey: ['preliminaryClassification', projectId, activeCompanyId],
      });
      void Promise.all([
        client.invalidateQueries({
          queryKey: ['obligations', projectId, activeCompanyId],
        }),
        client.invalidateQueries({
          queryKey: ['project-workflow-summary', projectId, activeCompanyId],
        }),
        client.invalidateQueries({
          queryKey: ['traceability-model', projectId, activeCompanyId],
        }),
        client.invalidateQueries({ queryKey: ['projects', activeCompanyId] }),
        client.invalidateQueries({
          queryKey: ['assessmentWorkspace', projectId, activeCompanyId],
        }),
      ]);
    },
    onError: () =>
      setError('Classification failed. Check your answers and retry.'),
  });
  const reassess = useMutation({
    mutationFn: () => createProjectAssessment(projectId),
    onSuccess: (draft) => {
      setCreated(draft);
      setAnswers(
        draft.answers && Object.keys(draft.answers).length
          ? draft.answers
          : effectiveAnswers,
      );
      setEditing(true);
      setStepIndex(0);
      setError(null);
    },
    onError: () => setError('Unable to start reassessment. Retry to continue.'),
  });
  const steps = useMemo(
    () =>
      visibleSteps(
        (pack?.steps ?? []).filter((step) => step.key !== 'readiness'),
        effectiveAnswers,
        profileDerivedQuestionKeys,
      ).map((step) => ({
        ...step,
        title: STEP_TITLES[step.key] ?? step.title,
      })),
    [pack, effectiveAnswers, profileDerivedQuestionKeys],
  );
  const firstIncomplete = firstIncompleteStep(steps, effectiveAnswers);
  const currentStep = Math.max(
    0,
    Math.min(
      stepIndex,
      firstIncomplete < 0 ? steps.length - 1 : firstIncomplete,
    ),
  );
  const step = steps[currentStep];
  const obligations = useQuery({
    queryKey: ['obligations', projectId, activeCompanyId],
    enabled: Boolean(result && projectId && activeCompanyId && !editing),
    queryFn: () => listProjectObligations(projectId),
  });

  const missing = firstIncomplete === currentStep;
  const busy = save.isPending || classify.isPending || reassess.isPending;
  const startNew =
    result?.assessment?.status === 'FINALIZED' ||
    result?.reviewStatus !== 'PENDING' ||
    searchParams.has('reassess');
  const showingResult = result && !editing;
  const ready = Boolean(
    pack && assessmentId && !savedAnswers.isLoading && !busy,
  );
  const next = currentStep + 1;
  const finalStep = next >= steps.length;

  function moveTo(index: number) {
    setStepIndex(index);
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView?.({ block: 'start' });
  }
  async function advance() {
    if (!ready || missing) return;
    if (finalStep) {
      if (firstIncomplete >= 0) moveTo(firstIncomplete);
      else classify.mutate();
      return;
    }
    try {
      await save.mutateAsync();
      moveTo(next);
    } catch {
      // The save mutation retains the answers and reports the error in this step.
    }
  }

  if (!initializing && !token) return <Navigate to="/login" replace />;
  return (
    <AppShell projectId={projectId}>
      <div className="ndx-stack">
        {error && (
          <div role="alert" className="ndx-notice">
            {error}
          </div>
        )}
        {classification.isError || project.isError ? (
          <p role="alert" className="ndx-notice">
            Could not load the current assessment.
            <button
              className="ndx-link"
              onClick={() => {
                void classification.refetch();
                void project.refetch();
              }}
            >
              Retry
            </button>
          </p>
        ) : showingResult && project.data ? (
          <ClassificationResult
            project={project.data}
            result={result}
            pack={pack}
            canEdit={canEdit}
            requirements={(obligations.data ?? []).filter(
              (item) => item.status !== 'NOT_APPLICABLE',
            )}
            loading={obligations.isLoading}
            failed={obligations.isError}
            retry={() => void obligations.refetch()}
            busy={busy || savedAnswers.isLoading || !pack}
            reassess={startNew}
            edit={() => {
              if (!result.draft && startNew) {
                reassess.mutate();
                return;
              }
              setEditing(true);
              setStepIndex(0);
            }}
          />
        ) : !project.data || !classification.isSuccess ? (
          <p role="status">Loading assessment…</p>
        ) : !canEdit ? (
          <section className="ndx-surface ndx-pad ndx-stack">
            <h2>Check what applies</h2>
            <p>Ask the project owner to complete the applicability check.</p>
          </section>
        ) : legacyPack.isError || (savedAnswers.isError && !editedAnswers) ? (
          <p role="alert" className="ndx-notice">
            Could not load the questionnaire.
            <button
              className="ndx-link"
              onClick={() =>
                void (legacyPack.isError
                  ? legacyPack.refetch()
                  : savedAnswers.refetch())
              }
            >
              Retry
            </button>
          </p>
        ) : !assessmentId || !pack || savedAnswers.isLoading ? (
          <p role="status">Preparing your saved assessment…</p>
        ) : (
          <div className="ndx-split ndx-assessment">
            <section
              className="ndx-surface ndx-pad ndx-stack ndx-questions"
              ref={panel}
              tabIndex={-1}
            >
              <div className="ndx-between">
                <h2>Check what applies</h2>
                {save.isSuccess && !classify.isPending ? (
                  <span role="status" className="ndx-save-label">
                    <Check size={16} />
                    Progress saved
                  </span>
                ) : (
                  <small>
                    {steps.length
                      ? 'Step ' + next + ' of ' + steps.length
                      : 'Profile answers ready'}
                  </small>
                )}
              </div>
              <QuestionSteps
                steps={steps}
                index={currentStep}
                firstIncomplete={firstIncomplete}
                busy={busy}
                onStep={moveTo}
              />
              <fieldset className="ndx-question-fields" disabled={busy}>
                {step?.questions.map((question) => (
                  <Question
                    key={question.key}
                    question={question}
                    value={effectiveAnswers[question.key]}
                    onChange={(value) => {
                      save.reset();
                      setAnswers({
                        ...effectiveAnswers,
                        [question.key]: value,
                      });
                    }}
                  />
                ))}
              </fieldset>
              {!step && (
                <p>
                  Review the system profile and run the applicability check
                  using its saved details.
                </p>
              )}
              {missing && (
                <small>Complete the required answers to continue.</small>
              )}
              <div className="ndx-between">
                <div className="flex flex-wrap gap-2">
                  {currentStep > 0 && (
                    <Button
                      variant="ghost"
                      onClick={() => moveTo(currentStep - 1)}
                      disabled={busy}
                    >
                      <ArrowLeft size={16} />
                      Back
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => save.mutate()}
                    disabled={busy}
                  >
                    {save.isPending && !classify.isPending
                      ? 'Saving…'
                      : 'Save progress'}
                  </Button>
                </div>
                <Button
                  onClick={() => void advance()}
                  disabled={!ready || missing}
                >
                  {classify.isPending
                    ? 'Classifying…'
                    : finalStep
                      ? 'See what applies'
                      : 'Continue'}
                  <ArrowRight size={16} />
                </Button>
              </div>
            </section>
            <aside className="ndx-surface ndx-pad ndx-stack">
              <h2>From the system profile</h2>
              <div>
                <small>Intended use</small>
                <p>{intendedUse || 'Missing'}</p>
              </div>
              <dl className="ndx-answer-list">
                <div>
                  <dt>People affected</dt>
                  <dd>{affectedPersons || 'Missing'}</dd>
                </div>
                <div>
                  <dt>Deployment</dt>
                  <dd>{deployment || 'Missing'}</dd>
                </div>
                <div>
                  <dt>Role</dt>
                  <dd>
                    {operatorRoles?.length
                      ? operatorRoles.map(displayLabel).join(', ')
                      : 'Missing'}
                  </dd>
                </div>
              </dl>
              <WorkspaceLink
                to={`/projects/${projectId}/ai-system-profile`}
                className="ndx-row-action"
              >
                Edit profile
                <ArrowRight size={15} />
              </WorkspaceLink>
              {result && (
                <div className="ndx-assessment-block">
                  <h3>Last classification</h3>
                  <p>{summarizeOnboarding(result, []).category}</p>
                </div>
              )}
              <div className="ndx-assessment-block">
                <small>
                  EU AI Act · Questionnaire {pack.version ?? version?.version}
                </small>
                <p className="ndx-muted">
                  A qualified person must verify the preliminary result before
                  use.
                </p>
              </div>
            </aside>
          </div>
        )}
      </div>
    </AppShell>
  );
}
