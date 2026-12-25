import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { submitContactRequest } from '@/domains/marketing/api';
import { ContactFields } from '@/domains/marketing/components/ContactFields';
import { PublicPage } from '@/domains/marketing/components/PublicPage';
import type { SubmitSystemSource } from '@/domains/marketing/lib/submit-system';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { apiErrorMessage } from '@/shared/utilities/api-error';

interface SubmitSystemFormValues {
  name: string;
  email: string;
  company?: string;
  aiSystemName: string;
  packageInterest: string;
  useCase: string;
  dataUsed: string;
  timeline: string;
  includeResult: boolean;
}

const titles: Partial<Record<SubmitSystemSource, string>> = {
  checker_result: 'Request help with your assessment',
  pricing_enterprise: 'Tell us about your AI program',
  pricing_professional: 'Request Pro workspace access',
  trial_modal_video: 'Share the AI system behind the workflow you just saw',
  done_for_you: 'Request assisted setup',
};
const packages = [
  { key: 'not_sure', label: 'Not sure yet' },
  { key: 'starter', label: 'Starter' },
  { key: 'professional', label: 'Professional' },
  { key: 'enterprise', label: 'Enterprise' },
];

export default function SubmitSystemPage() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  const source = params.get('source') as SubmitSystemSource | null;
  const title = source && Object.hasOwn(titles, source) ? titles[source] : 'Tell us about your AI system';
  const packageInterest = packages.find(item => item.key === params.get('package'))?.key;
  const resultId = source === 'checker_result' && typeof state?.resultId === 'string' && /^public_[\w-]{1,60}$/.test(state.resultId)
    ? state.resultId : undefined;
  const returnTo = resultId ? `/eu-ai-act-checker/results/${resultId}` : '/';

  const { register, handleSubmit } = useForm<SubmitSystemFormValues>({
    defaultValues: { packageInterest: packageInterest ?? 'not_sure', timeline: 'flexible', includeResult: Boolean(resultId) },
  });
  const request = useMutation({
    mutationFn: (values: SubmitSystemFormValues) => {
      trackMarketingEvent('marketing_submit_form_submitted', { package_interest: values.packageInterest, source: source ?? 'direct' });
      return submitContactRequest({
        name: values.name,
        email: values.email,
        company: values.company,
        message: [
          'Submit your system request',
          `Lead source: ${source?.slice(0, 40) || 'direct'}`,
          `Package interest: ${values.packageInterest}`,
          `AI system name: ${values.aiSystemName}`,
          `Use case / product flow: ${values.useCase}`,
          `Data used: ${values.dataUsed}`,
          `Desired timeline: ${values.timeline}`,
          ...(resultId && values.includeResult ? [`Checker result: ${new URL(returnTo, window.location.origin).href}`] : []),
        ].join('\n'),
      });
    },
  });

  if (request.isSuccess) {
    return (
      <PublicPage className="ndx-narrow">
        <section className="ndx-stack ndx-surface ndx-pad">
          <h1>Request received</h1>
          <p role="status">Our team will follow up by email about your system and the scope of work.</p>
          <Link className="ndx-link self-start" to={returnTo}>{resultId ? 'Return to your result' : 'Return home'}</Link>
        </section>
      </PublicPage>
    );
  }
  return (
    <PublicPage className="ndx-narrow">
      <form className="ndx-surface ndx-pad ndx-stack" onSubmit={handleSubmit(values => request.mutate(values))}>
        <h1>{title}</h1>
        <p>Share your system details for a quote and a proposed delivery schedule.</p>
        <div className="ndx-form-grid">
          <ContactFields name={register('name')} email={register('email')} company={register('company')} />
          <label className="ndx-field">
            AI system name
            <Input required maxLength={120} {...register('aiSystemName')} />
          </label>
          <label className="ndx-field ndx-wide">
            Intended use
            <Textarea required maxLength={700} rows={3} placeholder="What does the system do and who uses it?" {...register('useCase')} />
          </label>
          <label className="ndx-field ndx-wide">
            Data sources
            <Textarea required maxLength={700} rows={3} placeholder="Which inputs does the system rely on?" {...register('dataUsed')} />
          </label>
          <label className="ndx-field">
            Package
            <Select {...register('packageInterest')}>
              {packages.map(item => <option value={item.key} key={item.key}>{item.label}</option>)}
            </Select>
          </label>
          <label className="ndx-field">
            Delivery target
            <Select {...register('timeline')}>
              <option value="flexible">Flexible</option>
              <option value="24_hours">24 hours</option>
              <option value="48_hours">48 hours</option>
              <option value="72_hours">72 hours</option>
              <option value="this_week">This week</option>
            </Select>
          </label>
        </div>
        {resultId && (
          <label className="flex items-center gap-2">
            <input type="checkbox" {...register('includeResult')} />
            Include a link to my EU AI Act checker result
          </label>
        )}
        {request.isError && <p className="ndx-notice" role="alert">{apiErrorMessage(request.error, 'Unable to submit your system. Try again.')}</p>}
        <div className="ndx-actions">
          <Button asChild variant="outline"><Link to={returnTo}>Cancel</Link></Button>
          <Button type="submit" disabled={request.isPending}>{request.isPending ? 'Submitting…' : 'Get my quote'}</Button>
        </div>
      </form>
    </PublicPage>
  );
}
