// Auth domain route.
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import '@/styles/organization.css';
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCurrentUser, updateCurrentUser } from '@/domains/auth/api';
import { AppShell } from '@/app/layout/AppShell';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';

interface ProfileForm {
  firstName?: string | null;
  lastName?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  timezone?: string | null;
  preferredLocale?: string;
}

const timezoneOptions = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Tallinn',
  'Europe/Paris',
  'Asia/Singapore',
  'Asia/Tokyo',
];


export default function ProfilePage() {
  const { user, activeCompanyId, updateUser } = useAuth();
  const client = useQueryClient();
  const key = ['profile', user?.id];
  const query = useQuery({ queryKey: key, queryFn: getCurrentUser });
  const profile = query.data;
  const form = useForm<ProfileForm>({ values: {
    firstName: profile?.firstName ?? '',
    lastName: profile?.lastName ?? '',
    jobTitle: profile?.jobTitle ?? '',
    phone: profile?.phone ?? '',
    timezone: profile?.timezone ?? 'UTC',
    preferredLocale: profile?.preferredLocale ?? 'en',
  }});
  const save = useMutation({
    mutationFn: (values: ProfileForm) => updateCurrentUser(values),
    onSuccess: async () => {
      const current = await client.fetchQuery({queryKey:key, queryFn:getCurrentUser});
      updateUser(current);
    },
  });
  const role = profile?.companies?.find(m => m.companyId === activeCompanyId)?.role ?? profile?.role;
  const timezones = [...new Set([...(profile?.timezone ? [profile.timezone] : []), ...timezoneOptions])];
  return <AppShell>
    <div className="ndx-narrow ndx-stack">
      <h1>Settings</h1>
      {query.isError ? <p className="ndx-notice" role="alert">Could not load your profile. <button className="ndx-link" onClick={() => void query.refetch()}>Retry</button></p>
        : !profile ? <p role="status">Loading profile…</p>
        : <div className="ndx-split ndx-settings">
          <section className="ndx-surface ndx-pad ndx-stack">
            <h2>Profile</h2>
            <div className="ndx-between">
              <Person name={profile.email}/>
              {role && <Status>{role === 'USER' ? 'Member' : displayLabel(role)}</Status>}
            </div>
            <form className="ndx-stack" onSubmit={form.handleSubmit(values => save.mutate(values))}>
              <fieldset className="ndx-form-grid" disabled={save.isPending}>
                <label className="ndx-field">First name<Input autoComplete="given-name" {...form.register('firstName')}/></label>
                <label className="ndx-field">Last name<Input autoComplete="family-name" {...form.register('lastName')}/></label>
                <label className="ndx-field">Job title<Input autoComplete="organization-title" {...form.register('jobTitle')}/></label>
                <label className="ndx-field">Phone<Input type="tel" autoComplete="tel" {...form.register('phone')}/></label>
                <label className="ndx-field">Language
                  <Select {...form.register('preferredLocale')}>
                    <option value="en">English</option><option value="de">Deutsch</option>
                    <option value="fr">Français</option><option value="et">Eesti</option>
                  </Select>
                </label>
                <label className="ndx-field">Timezone
                  <Select {...form.register('timezone')}>
                    {timezones.map(zone => <option key={zone} value={zone}>{zone}</option>)}
                  </Select>
                </label>
              </fieldset>
              {save.isError && <p role="alert" className="ndx-notice">Could not save your profile. Try again.</p>}
              <div className="ndx-actions">
                {save.isSuccess && !form.formState.isDirty && <span role="status" className="ndx-save-label">Profile saved.</span>}
                <Button type="submit" disabled={save.isPending || !form.formState.isDirty}>{save.isPending ? 'Saving…' : 'Save changes'}</Button>
              </div>
            </form>
          </section>
          <aside className="ndx-surface">
            <div className="ndx-section-heading"><h2>Account</h2></div>
            <Link to="/forgot-password" className="ndx-row"><strong>Reset password</strong><ChevronRight size={16}/></Link>
            <Link to="/company" className="ndx-row"><strong>Organization</strong><ChevronRight size={16}/></Link>
            <Link to="/billing" className="ndx-row"><strong>Billing</strong><ChevronRight size={16}/></Link>
          </aside>
        </div>}
    </div>
  </AppShell>;
}
