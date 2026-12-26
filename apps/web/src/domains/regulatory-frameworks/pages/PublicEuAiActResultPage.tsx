import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Mail,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { DEMO_SCENARIO } from '@/domains/assessments/loan-approval-demo';
import { PublicPage } from '@/domains/marketing/components/PublicPage';
import { MarketingEnterpriseDemoLink } from '@/domains/marketing/components/MarketingTrackedLinks';
import { buildSubmitSystemHref } from '@/domains/marketing/lib/submit-system';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Status } from '@/shared/components/ui/workspace';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { getPublicResult, importPublicResult } from '../api';
import { downloadPublicResult } from '../download-public-result';
import { resultEmail, summarizeResult } from '../public-result';
import type { PublicResultResponse } from '../types';
import '@/styles/assessment.css';

export default function PublicEuAiActResultPage() {
  const { resultId = '' } = useParams();
  const result = useQuery({
    queryKey: ['publicEuAiActResult', resultId],
    queryFn: () => getPublicResult(resultId),
    enabled: /^[\w-]+$/.test(resultId),
    retry: false,
  });
  return (
    <PublicPage className="ndx-stack">
      {result.data ? (
        <Result key={resultId} data={result.data} />
      ) : result.isFetching ? (
        <p role="status">Loading your result…</p>
      ) : (
        <section className="ndx-surface ndx-pad ndx-stack">
          <h1>Result unavailable</h1>
          <p role="alert">
            {apiErrorMessage(
              result.error,
              'Check the link or start a new assessment.',
            )}
          </p>
          <div className="ndx-actions">
            {result.isError && (
              <Button variant="outline" onClick={() => void result.refetch()}>
                Retry
              </Button>
            )}
            <Button asChild>
              <Link to="/eu-ai-act-checker">Start a new check</Link>
            </Button>
          </div>
        </section>
      )}
    </PublicPage>
  );
}

function Result({ data }: { data: PublicResultResponse }) {
  const { state } = useLocation();
  const { result, resultId } = data;
  const summary = summarizeResult(data);
  const editPath = state?.demo
    ? '/demo/loan-approval-ai'
    : '/eu-ai-act-checker';
  const canEdit = Boolean(
    state?.answers && state.packVersion === data.packVersion,
  );
  return (
    <>
      <div className="ndx-page-heading">
        <h1>EU AI Act checker result</h1>
        <Link
          className="ndx-link"
          to={editPath}
          state={canEdit ? state : undefined}
        >
          {canEdit ? 'Edit answers' : 'Start a new check'}
        </Link>
      </div>
      <div className="ndx-split ndx-assessment">
        <section className="ndx-surface ndx-stack ndx-pad">
          <div className="ndx-between">
            <h2>{summary.title}</h2>
            <Status tone="warning">Human review required</Status>
          </div>
          <dl className="ndx-result-facts">
            <div>
              <dt>Scope</dt>
              <dd>
                {result.in_scope ? 'Likely in scope' : 'Likely outside scope'}
              </dd>
            </div>
            <div>
              <dt>Likely role</dt>
              <dd>{summary.roles.join(', ') || 'To be confirmed'}</dd>
            </div>
          </dl>
          {summary.flags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {summary.flags.map((flag) => (
                <Status key={flag}>{flag}</Status>
              ))}
            </div>
          )}
          {result.summary_sentence && <p>{result.summary_sentence}</p>}
          <div className="ndx-notice">{summary.followUp}</div>
          {Boolean(result.reasoning_trace?.length) && (
            <section className="ndx-assessment-block">
              <h3>Why this applies</h3>
              {result.reasoning_trace?.map((item) => (
                <p key={item.step}>{item.summary}</p>
              ))}
            </section>
          )}
          <ResultList
            title="Questions for review"
            items={[
              ...(result.ambiguity_flags ?? []),
              ...(result.missing_information ?? []),
            ]}
          />
          <ResultList title="Evidence to collect" items={summary.evidence} />
          <ResultList title="Recommended documents" items={summary.documents} />
          <ResultList
            title="Obligations to review"
            items={(result.obligations ?? []).map(
              (item) => item.title ?? item.role ?? '',
            )}
          />
          <ResultList title="Other frameworks" items={summary.frameworks} />
          {summary.references.length > 0 && (
            <details className="ndx-assessment-block">
              <summary>Legal references</summary>
              <div className="ndx-reference-list">
                {summary.references.map((reference) =>
                  reference.href ? (
                    <a
                      className="ndx-row-action"
                      key={reference.id}
                      href={reference.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {reference.text} <ExternalLink size={14} />
                    </a>
                  ) : (
                    <span key={reference.id}>{reference.text}</span>
                  ),
                )}
              </div>
            </details>
          )}
          <small>
            Questionnaire {data.packVersion} · This preliminary assessment
            requires human verification.
          </small>
        </section>
        <aside className="ndx-stack">
          <RegisterResult resultId={resultId} />
          <ShareResult data={data} />
          <section className="ndx-surface ndx-stack ndx-pad">
            <h2>Assisted setup</h2>
            <p>
              Request a quote for the {summary.service} package based on this
              assessment.
            </p>
            <Button variant="outline" asChild>
              <Link
                to={buildSubmitSystemHref({
                  source: 'checker_result',
                  packageInterest: summary.enterprise
                    ? 'enterprise'
                    : summary.service === 'Professional'
                      ? 'professional'
                      : 'starter',
                })}
                state={{ resultId }}
              >
                Submit your system <ArrowRight size={16} />
              </Link>
            </Button>
            {summary.enterprise && (
              <MarketingEnterpriseDemoLink
                className="ndx-link self-start"
                source="checker_result"
              >
                Book an enterprise call
              </MarketingEnterpriseDemoLink>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

function ResultList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="ndx-assessment-block">
      <h3>{title}</h3>
      <ul className="list-disc space-y-2 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function RegisterResult({ resultId }: { resultId: string }) {
  const { token, activeCompanyId, user, setActiveCompany } = useAuth();
  const { state } = useLocation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(state?.demo ? DEMO_SCENARIO.systemName : '');
  const register = useMutation({
    mutationFn: () =>
      importPublicResult({ publicResultId: resultId, name: name.trim() }),
    onSuccess: ({ projectId, created }) => {
      void client.invalidateQueries({
        queryKey: ['projects', activeCompanyId],
      });
      navigate(
        `/projects/${projectId}/${created ? 'ai-system-profile' : 'overview'}`,
      );
    },
  });
  const resultQuery = `?result=${encodeURIComponent(resultId)}`;
  const organizations = user?.companies ?? [];
  return (
    <section className="ndx-surface ndx-pad ndx-stack">
      <h2>Register this system</h2>
      <p>
        Carry your answers and preliminary classification into your workspace.
      </p>
      {!token ? (
        <>
          <Button asChild>
            <Link to={`/login${resultQuery}`} state={state}>
              Sign in to register <ArrowRight size={16} />
            </Link>
          </Button>
          <Link
            className="ndx-link text-center"
            to={`/signup${resultQuery}`}
            state={state}
          >
            Create an account
          </Link>
        </>
      ) : !activeCompanyId ? (
        <Button asChild>
          <Link
            to={`/company?new=1&result=${encodeURIComponent(resultId)}`}
            state={state}
          >
            Create an organization
          </Link>
        </Button>
      ) : (
        <form
          className="ndx-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!register.isPending && name.trim()) register.mutate();
          }}
        >
          {organizations.length > 0 && (
            <label className="ndx-field">
              Organization
              <Select
                value={activeCompanyId}
                disabled={register.isPending || organizations.length === 1}
                onChange={(event) => {
                  register.reset();
                  setActiveCompany(event.target.value);
                }}
              >
                {organizations.map((item) => (
                  <option value={item.companyId} key={item.companyId}>
                    {item.companyName || item.companyId}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="ndx-field">
            AI system name
            <Input
              required
              maxLength={200}
              disabled={register.isPending}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {register.isError && (
            <p className="ndx-notice" role="alert">
              {apiErrorMessage(
                register.error,
                'Unable to register this system. Try again.',
              )}
            </p>
          )}
          <Button type="submit" disabled={!name.trim() || register.isPending}>
            {register.isPending ? 'Registering…' : 'Register system'}{' '}
            <ArrowRight size={16} />
          </Button>
        </form>
      )}
    </section>
  );
}

function ShareResult({ data }: { data: PublicResultResponse }) {
  const url = window.location.href;
  const pdf = useMutation({ mutationFn: () => downloadPublicResult(data) });
  const copy = useMutation({
    mutationFn: async () => navigator.clipboard.writeText(url),
  });
  return (
    <section className="ndx-surface ndx-pad ndx-stack">
      <h2>Share this result</h2>
      <div className="flex flex-wrap gap-2">
        {data.shareEnabled && (
          <Button variant="outline" size="sm" onClick={() => copy.mutate()}>
            {copy.isSuccess ? (
              <>
                <Check size={15} />
                Link copied
              </>
            ) : (
              <>
                <Copy size={15} />
                Copy link
              </>
            )}
          </Button>
        )}
        <Button asChild variant="outline" size="sm">
          <a href={resultEmail(data, url)}>
            <Mail size={15} />
            Email
          </a>
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => pdf.mutate()}
          disabled={pdf.isPending}
        >
          <Download size={15} />
          {pdf.isPending ? 'Preparing…' : 'Download PDF'}
        </Button>
      </div>
      {copy.isError && (
        <label className="ndx-field">
          Copy the link below
          <Input
            value={url}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
      {pdf.isError && <p role="alert">Unable to prepare the PDF. Try again.</p>}
    </section>
  );
}
