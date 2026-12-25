import { useForm } from 'react-hook-form';
import { ArrowRight, Building2, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { Person } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import type { getOrganizationProfile } from '../api';

export type NewProjectFormValues = {
  name: string;
  industry?: string;
  description?: string;
  businessPurpose?: string;
  intendedUse?: string;
  intendedUsers?: string;
  affectedPersons?: string;
  deploymentGeography?: string;
  lifecycleStage?: string;
  responsibleOwner?: string;
  operatorRoles?: string[];
  providerOrDeveloper?: string;
  deployerOrUser?: string;
  authorizedRepresentative?: string;
  importer?: string;
  distributor?: string;
  dueDate?: string;
};

type Organization = Awaited<ReturnType<typeof getOrganizationProfile>>;
type FormValues = Omit<NewProjectFormValues, 'operatorRoles'> & { operatorRole: string };

type Props = {
  project?: ProjectDetail;
  organization?: Organization;
  onSave: (values: NewProjectFormValues, continueToAssessment: boolean) => void;
  busy?: boolean;
  saved?: boolean;
  error?: string;
  onCancel?: () => void;
};

const additionalFields = [
  ['description', 'System summary'],
  ['businessPurpose', 'Business purpose'],
  ['intendedUsers', 'Who uses it?'],
  ['responsibleOwner', 'Responsible contact'],
  ['providerOrDeveloper', 'Provider or developer'],
  ['deployerOrUser', 'Deployer or user'],
  ['importer', 'Importer'],
  ['distributor', 'Distributor'],
  ['authorizedRepresentative', 'Authorized representative'],
] as const;
const roles = ['provider', 'deployer', 'importer', 'distributor', 'authorized_representative'];
const stages = ['DESIGN', 'DEVELOPMENT', 'PILOT', 'PRODUCTION', 'RETIRED'];

export function OrganizationContext({ organization, owner }: { organization?: Organization; owner?: string }) {
  return (
    <aside className="ndx-surface ndx-pad space-y-4">
      <div className="flex items-center gap-2">
        <Building2 size={19}/><h2>{organization?.name || organization?.legalName || 'Organization'}</h2>
      </div>
      <p className="ndx-muted">Shared across all systems in this organization.</p>
      <div className="ndx-info-pair"><small>Industry</small><span>{organization?.industry || 'Not set'}</span></div>
      <div className="ndx-info-pair"><small>Default role</small><span>{displayLabel(organization?.aiActRole) || 'Not set'}</span></div>
      <div className="ndx-info-pair"><small>Contact</small><span>{organization?.contactEmail || 'Not set'}</span></div>
      <div className="ndx-divider pt-4">
        <Link className="inline-flex items-center gap-2 ndx-link" to="/company?tab=profile">
          Organization profile <ChevronRight size={16}/>
        </Link>
      </div>
      {owner && <div className="ndx-info-pair"><small>System owner</small><Person name={owner}/></div>}
    </aside>
  );
}

export function SystemProfileForm({ project, organization, onSave, busy, saved, error, onCancel }: Props) {
  const existingRoles = project?.operatorRoles ?? [];
  const { register, handleSubmit, formState: { errors, dirtyFields } } = useForm<FormValues>({
    defaultValues: {
      name: project?.name ?? '',
      intendedUse: project?.intendedUse ?? '',
      affectedPersons: project?.affectedPersons ?? '',
      deploymentGeography: project?.deploymentGeography ?? '',
      lifecycleStage: project?.lifecycleStage ?? 'UNKNOWN',
      operatorRole: existingRoles.length === 1 ? existingRoles[0] : '',
      dueDate: project?.dueDate?.slice(0, 10) ?? '',
      ...Object.fromEntries(additionalFields.map(([key]) => [key, project?.[key] ?? ''])),
    },
  });
  const editable = !project || project.viewerRole === 'OWNER';
  function submit(continueToAssessment: boolean) {
    return handleSubmit(({ operatorRole, ...values }) => {
      const payload: NewProjectFormValues = { name: values.name.trim() };
      for (const [key, value] of Object.entries(values) as [keyof typeof values, string][]) {
        if (key !== 'name' && dirtyFields[key]) payload[key] = value.trim();
      }
      if (!project && organization?.industry) payload.industry = organization.industry;
      if (dirtyFields.operatorRole) payload.operatorRoles = operatorRole ? [operatorRole] : [];
      onSave(payload, continueToAssessment);
    });
  }
  return (
    <form className="space-y-4" onSubmit={submit(true)}>
      {project?.sourcePublicResultId && <p className="ndx-notice">Your checker answers are saved with this system. Confirm the profile to see the proposed classification.</p>}
      {!editable && <p className="ndx-notice">The system owner can edit this profile.</p>}
      <fieldset className="ndx-form-grid" disabled={busy || !editable}>
        <label className="ndx-field ndx-wide">
          <span className="ndx-between">System name <small>Required</small></span>
          <Input {...register('name', { validate: value => Boolean(value.trim()) || 'Enter a system name.' })}
            aria-invalid={Boolean(errors.name)} placeholder="e.g. Loan approval assistant"/>
          {errors.name && <span role="alert">{errors.name.message}</span>}
        </label>
        <label className="ndx-field ndx-wide">
          Intended use
          <Textarea rows={3} {...register('intendedUse')} placeholder="What decision or task does the system support?"/>
        </label>
        <label className="ndx-field ndx-wide">
          People affected
          <Input {...register('affectedPersons')} placeholder="e.g. Consumer loan applicants"/>
        </label>
        <label className="ndx-field">
          Deployment geography
          <Input {...register('deploymentGeography')} placeholder="e.g. European Union"/>
        </label>
        <label className="ndx-field">
          Lifecycle stage
          <Select {...register('lifecycleStage')}>
            <option value="UNKNOWN">Not set</option>
            {stages.map(value => <option key={value} value={value}>{displayLabel(value)}</option>)}
          </Select>
        </label>
        <label className="ndx-field ndx-wide">
          Organization’s role for this system
          <Select {...register('operatorRole')}>
            <option value="">{existingRoles.length > 1 ? existingRoles.map(displayLabel).join(', ') : 'Confirm during assessment'}</option>
            {roles.map(value => <option key={value} value={value}>{displayLabel(value)}</option>)}
          </Select>
        </label>
        <details className="ndx-wide">
          <summary className="font-semibold">Additional system details</summary>
          <div className="ndx-form-grid mt-4">
            {additionalFields.map(([key, title]) => (
              <label className={key === 'description' ? 'ndx-field ndx-wide' : 'ndx-field'} key={key}>
                {title}
                {key === 'description' ? <Textarea {...register(key)} rows={3}/> : <Input {...register(key)}/>}
              </label>
            ))}
            <label className="ndx-field">Due date<Input type="date" {...register('dueDate')}/></label>
          </div>
        </details>
      </fieldset>
      {project && <small>Changes to the system profile can require a new assessment.</small>}
      {error && <p role="alert" className="ndx-notice">{error}</p>}
      {saved && !busy && <p role="status" className="text-emerald-800">Profile saved.</p>}
      <div className="ndx-actions">
        {onCancel && <Button variant="ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>}
        {editable && <Button variant="outline" type="button" disabled={busy} onClick={submit(false)}>
          {project ? 'Save profile' : 'Save draft'}
        </Button>}
        {editable ? <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : project ? 'Save and continue' : 'Continue to EU AI Act questions'}<ArrowRight size={16}/>
        </Button> : <Button asChild><Link to={`/projects/${project?.id}/classification`}>View assessment<ArrowRight size={16}/></Link></Button>}
      </div>
    </form>
  );
}
