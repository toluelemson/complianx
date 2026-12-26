import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  OrganizationContext,
  SystemProfileForm,
  type NewProjectFormValues,
} from '../components/SystemProfileForm';
import {
  getOrganizationProfile,
  getProject,
  updateOrganizationProfile,
  updateProject,
} from '../api';

const organizationFields = [
  ['legalName', 'Legal name'],
  ['website', 'Website'],
  ['industry', 'Industry'],
  ['address', 'Address'],
  ['contactEmail', 'Contact email'],
] as const;

function errorMessage(error: unknown) {
  if (!error) return undefined;
  return apiErrorMessage(error, 'Unable to save profile. Please try again.');
}

export default function ProjectProfilePage({
  organization = false,
}: {
  organization?: boolean;
}) {
  const { projectId = '', profileKey } = useParams();
  const { token, initializing, activeCompanyId } = useAuth();
  const legacyOrganization =
    organization || profileKey === 'organization-profile';
  if (!initializing && !token) return <Navigate to="/login" replace />;
  return (
    <AppShell projectId={projectId}>
      <ProfileBody
        key={activeCompanyId + ':' + projectId}
        projectId={projectId}
        organization={legacyOrganization}
      />
    </AppShell>
  );
}

function ProfileBody({
  projectId,
  organization,
}: {
  projectId: string;
  organization: boolean;
}) {
  const { activeCompanyId, user } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [submitted, setSubmitted] = useState(false);
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId],
    enabled: Boolean(activeCompanyId && projectId && !organization),
    queryFn: () => getProject(projectId),
  });
  const profile = useQuery({
    queryKey: ['organizationProfile', activeCompanyId],
    enabled: Boolean(activeCompanyId),
    queryFn: getOrganizationProfile,
  });
  const save = useMutation({
    mutationFn: ({
      values,
    }: {
      values: NewProjectFormValues;
      continueToAssessment: boolean;
    }) => updateProject(projectId, values),
    onSuccess: (result, { continueToAssessment }) => {
      if (result?.id === projectId)
        client.setQueryData(['project', projectId, activeCompanyId], result);
      void Promise.all(
        [
          ['project', projectId, activeCompanyId],
          ['projects', activeCompanyId],
          ['preliminaryClassification', projectId, activeCompanyId],
          ['project-workflow-summary', projectId, activeCompanyId],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
      setSubmitted(true);
      if (continueToAssessment)
        navigate(`/projects/${projectId}/classification`);
    },
  });
  const saveOrganization = useMutation({
    mutationFn: (values: Record<string, string>) =>
      updateOrganizationProfile(values),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['company', activeCompanyId] });
      void client.invalidateQueries({
        queryKey: ['organizationProfile', activeCompanyId],
      });
    },
  });
  if (organization ? profile.isPending : project.isPending)
    return <p role="status">Loading profile…</p>;
  if (organization ? profile.isError : project.isError) {
    return (
      <div role="alert" className="ndx-notice">
        <p>Unable to load profile.</p>
        <button
          type="button"
          className="ndx-link"
          onClick={() =>
            void (organization ? profile.refetch() : project.refetch())
          }
        >
          Retry
        </button>
      </div>
    );
  }
  if (organization) {
    const canEdit =
      !user ||
      user.companies?.some(
        (m) => m.companyId === activeCompanyId && m.role === 'ADMIN',
      ) ||
      (!user.companies?.length &&
        ['ADMIN', 'COMPANY_ADMIN'].includes(user.role));
    function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!canEdit) return;
      const fields = new FormData(event.currentTarget);
      saveOrganization.mutate(
        Object.fromEntries(
          organizationFields.map(([key]) => [
            key,
            String(fields.get(key) ?? ''),
          ]),
        ),
      );
    }
    return (
      <form
        className="ndx-surface ndx-pad ndx-narrow space-y-4"
        onSubmit={submit}
      >
        <h2>Organization profile</h2>
        <p className="ndx-muted">
          Changes apply to every system in this organization.
        </p>
        <fieldset
          disabled={!canEdit || saveOrganization.isPending}
          className="ndx-form-grid"
        >
          {organizationFields.map(([key, label]) => (
            <label key={key} className="ndx-field">
              {label}
              <Input name={key} defaultValue={profile.data?.[key] ?? ''} />
            </label>
          ))}
        </fieldset>
        {saveOrganization.isError && (
          <p role="alert" className="ndx-notice">
            {errorMessage(saveOrganization.error)}
          </p>
        )}
        {saveOrganization.isSuccess && <p role="status">Profile saved.</p>}
        {canEdit ? (
          <div className="ndx-actions">
            <Button type="submit" disabled={saveOrganization.isPending}>
              {saveOrganization.isPending ? 'Saving…' : 'Save profile'}
            </Button>
          </div>
        ) : (
          <p className="ndx-muted">
            An organization administrator can edit these details.
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="ndx-split">
      <section className="ndx-surface ndx-pad space-y-4">
        <h2>AI system profile</h2>
        <SystemProfileForm
          project={project.data}
          organization={profile.data}
          busy={save.isPending}
          saved={submitted && save.isSuccess}
          error={errorMessage(save.error)}
          onSave={(values, continueToAssessment) =>
            save.mutate({ values, continueToAssessment })
          }
        />
      </section>
      {profile.isError ? (
        <p role="alert" className="ndx-notice">
          Could not load the organization.{' '}
          <button
            className="ndx-link"
            type="button"
            onClick={() => void profile.refetch()}
          >
            Retry
          </button>
        </p>
      ) : (
        <OrganizationContext
          organization={profile.data}
          owner={project.data?.owner?.email}
        />
      )}
    </div>
  );
}
