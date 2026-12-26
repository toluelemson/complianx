import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, RotateCcw } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { PublicPage } from '@/domains/marketing/components/PublicPage';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { generateDemoReport } from '@/domains/regulatory-frameworks/api';

const DEFAULT_FORM = {
  systemName: 'NorthStar Credit Decision Engine',
  companyName: 'NorthStar Bank',
  industry: 'Retail banking',
  useCase:
    'Automated loan pre-approval scoring for consumer credit applications submitted through digital banking channels in the European Union.',
  inputData:
    'Credit bureau records, declared income, employment status, repayment behaviour, fraud screening results, existing customer relationship data.',
  outputDecision:
    'Eligibility recommendation, risk score, approval routing, and escalation flag for human credit officers.',
  stakeholders:
    'Retail applicants, credit officers, compliance team, model risk team, internal audit stakeholders',
  operatorRole: 'provider',
  geography: 'European Union',
  highRiskContext:
    'Access to essential services, credit, insurance, or benefits',
  oversightStatus:
    'Human review exists for borderline cases and adverse decisions, but ownership and escalation evidence are not yet fully documented.',
  controlsStatus:
    'Monitoring exists at a high level, but bias testing, control evidence, and periodic review records are incomplete.',
  documentationStatus:
    'Core system description exists, but the technical documentation pack and decision evidence repository are incomplete.',
  conformityStatus:
    'The business has not completed a formal conformity and registration readiness process for this use case.',
  notes: '',
};

const fields = [
  ['useCase', 'Intended use'],
  ['inputData', 'Input data'],
  ['outputDecision', 'Outputs and decisions'],
  ['stakeholders', 'People affected and stakeholders'],
  ['oversightStatus', 'Human oversight'],
  ['controlsStatus', 'Risk controls'],
  ['documentationStatus', 'Documentation'],
  ['conformityStatus', 'Conformity readiness'],
  ['notes', 'Notes (optional)'],
] as const;

const contexts = [
  DEFAULT_FORM.highRiskContext,
  'Hiring, worker management, or employment decisions',
  'Education or training decisions',
  'Law enforcement, migration, or public authority context',
];

export default function EuAiActGeneratorDemoPage() {
  const { token } = useAuth();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { register, handleSubmit, reset, control } = useForm<
    typeof DEFAULT_FORM
  >({
    defaultValues: state?.reportDraft ?? DEFAULT_FORM,
  });
  const panel = useRef<HTMLElement>(null);
  const [submitted, setSubmitted] = useState<typeof DEFAULT_FORM>();
  const current = useWatch({ control });
  const report = useMutation({
    mutationFn: generateDemoReport,
    onSuccess: (_, values) => {
      setSubmitted({ ...DEFAULT_FORM, ...values });
      panel.current?.scrollIntoView?.({ block: 'nearest' });
    },
  });
  const changed =
    submitted &&
    Object.keys(DEFAULT_FORM).some((key) => {
      const field = key as keyof typeof DEFAULT_FORM;
      return current[field] !== submitted[field];
    });
  const preview = report.data?.previewHtml.replace(
    /<head[^>]*>/i,
    (tag) =>
      tag +
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`,
  );

  return (
    <PublicPage className="ndx-stack">
      <div className="ndx-page-heading">
        <div>
          <h1>Report generator demo</h1>
          <p>
            Adapt the loan approval example and generate a draft for review.
          </p>
        </div>
        <Link className="ndx-link" to="/eu-ai-act-checker">
          Check applicability
        </Link>
      </div>
      <div className="ndx-demo-report">
        <form
          className="ndx-surface ndx-pad ndx-stack"
          onSubmit={handleSubmit((values) => {
            if (token) report.mutate(values);
            else
              navigate('/login?demo=report', {
                state: { reportDraft: values },
              });
          })}
        >
          <div className="ndx-form-grid">
            <label className="ndx-field ndx-wide">
              AI system name
              <Input required {...register('systemName')} />
            </label>
            <label className="ndx-field">
              Organization
              <Input required {...register('companyName')} />
            </label>
            <label className="ndx-field">
              Industry
              <Input required {...register('industry')} />
            </label>
            <label className="ndx-field">
              Operator role
              <Select {...register('operatorRole')}>
                <option value="provider">Provider</option>
                <option value="deployer">Deployer</option>
                <option value="importer">Importer</option>
                <option value="distributor">Distributor</option>
              </Select>
            </label>
            <label className="ndx-field">
              Geography
              <Input required {...register('geography')} />
            </label>
            <label className="ndx-field ndx-wide">
              High-risk context
              <Select {...register('highRiskContext')}>
                {contexts.map((context) => (
                  <option key={context}>{context}</option>
                ))}
              </Select>
            </label>
            {fields.map(([name, label]) => (
              <label key={name} className="ndx-field ndx-wide">
                {label}
                <Textarea
                  rows={3}
                  required={name !== 'notes'}
                  {...register(name)}
                />
              </label>
            ))}
          </div>
          {report.isError && (
            <p className="ndx-notice" role="alert">
              {apiErrorMessage(
                report.error,
                'Report generation is unavailable. Try again later.',
              )}
            </p>
          )}
          <div className="ndx-actions">
            <Button
              type="button"
              disabled={report.isPending}
              variant="outline"
              onClick={() => {
                reset(DEFAULT_FORM);
                report.reset();
                setSubmitted(undefined);
              }}
            >
              <RotateCcw size={16} />
              Reset
            </Button>
            <Button type="submit" disabled={report.isPending}>
              {report.isPending
                ? 'Generating…'
                : report.data
                  ? 'Regenerate report'
                  : token
                    ? 'Generate preview'
                    : 'Sign in to generate'}{' '}
              <ArrowRight size={16} />
            </Button>
          </div>
        </form>
        <section
          className="ndx-surface ndx-pad ndx-stack ndx-demo-preview"
          ref={panel}
          aria-live="polite"
        >
          <h2>{preview ? 'Draft report' : 'Draft outline'}</h2>
          {changed && (
            <p className="ndx-notice">
              Your inputs have changed. Regenerate the report to include them.
            </p>
          )}
          {report.isPending ? (
            <p role="status">Preparing your report…</p>
          ) : preview ? (
            <iframe
              title="EU AI Act report preview"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={preview}
            />
          ) : (
            <div className="ndx-stack ndx-assessment-block">
              <div>
                <small>
                  {current.companyName} · {current.industry}
                </small>
                <h3>{current.systemName}</h3>
                <p>{current.useCase}</p>
              </div>
              {fields.slice(1).map(
                ([name, label]) =>
                  current[name] && (
                    <div key={name}>
                      <small>{label}</small>
                      <p>{current[name]}</p>
                    </div>
                  ),
              )}
            </div>
          )}
          <small>
            A qualified reviewer should verify this draft before sharing it.
          </small>
        </section>
      </div>
    </PublicPage>
  );
}
