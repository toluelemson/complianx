import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { checkerResultId, checkerResultPath } from '@/domains/auth/lib/return-path';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Building2, Plus } from 'lucide-react';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { EmptyState } from '@/shared/components/ui/workspace';
import { createCompany, getCompany, leaveCompany, updateCompanyProfile, type Company } from '../api';
import { CompanyTeam } from '../components/CompanyTeam';
import '@/styles/organization.css';

function OrganizationProfile({ company, canManage }: { company: Company; canManage: boolean }) {
  const { user, updateUser, activeCompanyId } = useAuth();
  const client = useQueryClient();
  const [values, setValues] = useState({
    organizationName: company.name,
    legalName: company.legalName ?? '',
    registrationNumber: company.registrationNumber ?? '',
    country: company.country ?? '',
    role: company.aiActRole === 'DEPLOYER' ? 'deployer' : 'provider',
    website: company.website ?? '',
    industry: company.industry ?? '',
    address: company.address ?? '',
    contactEmail: company.contactEmail ?? '',
  });
  const save = useMutation({
    mutationFn: () => updateCompanyProfile({ ...values, organizationName: values.organizationName.trim() }),
    onSuccess: async () => {
      if (user) updateUser({ ...user, companies: user.companies?.map(m =>
        m.companyId === activeCompanyId ? { ...m, companyName: values.organizationName.trim() } : m,
      )});
      await Promise.all(['company', 'organizationProfile'].map(key =>
        client.invalidateQueries({ queryKey: [key, activeCompanyId] })));
    },
  });
  const fields = [
    ['organizationName', 'Organization name'], ['legalName', 'Legal name'],
    ['registrationNumber', 'Registration number'], ['country', 'Country'],
    ['industry', 'Industry'], ['website', 'Website'], ['contactEmail', 'Contact email'],
  ] as const;
  return <section className="ndx-surface ndx-pad ndx-stack">
    <div><h2>Organization profile</h2><p className="ndx-muted">These details apply to every system in {company.name}.</p></div>
    <form className="ndx-stack" onSubmit={event => {
      event.preventDefault();
      if (canManage && values.organizationName.trim() && !save.isPending) save.mutate();
    }}>
      <fieldset className="ndx-form-grid" disabled={!canManage || save.isPending}>
        {fields.map(([id, label]) => <label key={id} className="ndx-field">{label}
          <Input type={id === 'contactEmail' ? 'email' : id === 'website' ? 'url' : 'text'}
            value={values[id]} required={id === 'organizationName'}
            onChange={event => { save.reset(); setValues({...values, [id]: event.target.value}); }}/>
        </label>)}
        <label className="ndx-field">EU AI Act role
          <Select aria-label="EU AI Act role" value={values.role} onChange={event => {
            save.reset();
            setValues({ ...values, role: event.target.value });
          }}>
            <option value="provider">Provider</option>
            <option value="deployer">Deployer</option>
          </Select>
        </label>
        <label className="ndx-field ndx-wide">Address
          <Textarea rows={2} value={values.address} onChange={event => { save.reset(); setValues({ ...values, address: event.target.value }); }}/>
        </label>
      </fieldset>
      {save.isError && <p className="ndx-notice" role="alert">Could not save your profile. Check the fields and try again.</p>}
      {canManage ? <div className="ndx-actions">
        {save.isSuccess && <p role="status" className="ndx-save-label">Profile saved.</p>}
        <Button type="submit" disabled={save.isPending || !values.organizationName.trim()}>{save.isPending ? 'Saving…' : 'Save profile'}</Button>
      </div> : <p className="ndx-muted">An organization admin can update this profile.</p>}
    </form>
  </section>;
}

export default function CompanyPage() {
  const { user, activeCompanyId, updateUser } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const pendingResult = checkerResultId(params);
  const [createName, setCreateName] = useState('');
  const [leaving, setLeaving] = useState(false);
  const client = useQueryClient();
  const profile = params.get('tab') === 'profile';
  const creating = params.get('new') === '1';
  const query = useQuery({
    queryKey: ['company', activeCompanyId], enabled: Boolean(activeCompanyId),
    queryFn: getCompany,
  });
  const company = query.data?.company;
  const members = query.data?.members ?? [];
  const canManage = members.some(member => member.id === user?.id && member.role === 'ADMIN');
  const create = useMutation({
    mutationFn: () => createCompany(createName),
    onSuccess: async ({ companyId, company: created }) => {
      if (!user) return;
      await client.cancelQueries();
      updateUser({
        ...user,
        companyId: user.companyId ?? companyId,
        defaultCompanyId: companyId,
        companies: [...(user.companies ?? []), { companyId, role: 'ADMIN', companyName: created.name }],
      }, companyId);
      setCreateName('');
      if (pendingResult) navigate(checkerResultPath(pendingResult), { replace: true, state });
      else setParams({tab:'profile'}, {replace:true});
    },
  });
  const leave = useMutation({
    mutationFn: leaveCompany,
    onSuccess: async () => {
      if (!user) return;
      await client.cancelQueries();
      const companies = user.companies?.filter(m => m.companyId !== activeCompanyId) ?? [];
      updateUser({ ...user, role: 'USER', companyId: null, defaultCompanyId: null, companies });
      client.removeQueries({ predicate: query => query.queryKey.includes(activeCompanyId) });
      setLeaving(false);
      setParams({}, { replace: true });
    },
  });
  function closeCreate() {
    if (pendingResult) navigate(checkerResultPath(pendingResult), { replace:true, state });
    else setParams(profile ? {tab:'profile'} : {}, {replace:true});
    setCreateName('');
    create.reset();
  }
  return <AppShell>
    <div className="ndx-narrow ndx-stack">
      <div className="ndx-between">
        <h1>{company?.name ?? 'Organization'}</h1>
        <Button variant="outline" size="sm" onClick={() => setParams({tab: profile ? 'profile' : 'members', new: '1'})}>
          <Plus size={16}/>Create organization
        </Button>
      </div>
      {!activeCompanyId ? <section className="ndx-surface">
        <EmptyState title="Create an organization to get started" icon={Building2}>
          <p>Register systems and invite your team in a shared workspace.</p>
        </EmptyState>
      </section> : query.isError ? <p className="ndx-notice" role="alert">Could not load your organization.
        <button className="ndx-link" onClick={() => void query.refetch()}>Retry</button>
      </p> : !company ? <p role="status">Loading organization…</p> : <>
        <nav className="ndx-tabs" aria-label="Organization settings">
          <Link to="/company" aria-current={!profile ? 'page' : undefined}>Members</Link>
          <Link to="/company?tab=profile" aria-current={profile ? 'page' : undefined}>Profile</Link>
          <Link to="/billing">Billing <ArrowRight size={14}/></Link>
        </nav>
        {profile ? <OrganizationProfile key={company.id} company={company} canManage={canManage}/>
          : <CompanyTeam key={company.id} members={members} name={company.name} canManage={canManage}
            onLeave={() => { leave.reset(); setLeaving(true); }}/>}
      </>}
      {creating && <Dialog title="Create organization" onClose={closeCreate} busy={create.isPending}>
        <form className="ndx-stack" onSubmit={event => {
          event.preventDefault();
          if (createName.trim() && !create.isPending) create.mutate();
        }}>
          <label className="ndx-field">Organization name
            <Input required maxLength={200} disabled={create.isPending} value={createName} onChange={event => setCreateName(event.target.value)}/>
          </label>
          {create.isError && <p className="ndx-notice" role="alert">Could not create this organization. Try again.</p>}
          <div className="ndx-actions">
            <Button type="button" disabled={create.isPending} variant="outline" onClick={closeCreate}>Cancel</Button>
            <Button type="submit" disabled={!createName.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create organization'}</Button>
          </div>
        </form>
      </Dialog>}
      {leaving && <Dialog title="Leave organization" onClose={() => setLeaving(false)} busy={leave.isPending}>
        <p>Leave {company?.name}? You will lose access to its projects and documents.</p>
        {leave.isError && <p role="alert" className="ndx-notice">Could not leave this organization. Check that another admin is assigned.</p>}
        <div className="ndx-actions">
          <Button variant="outline" disabled={leave.isPending} onClick={() => setLeaving(false)}>Cancel</Button>
          <Button disabled={leave.isPending} onClick={() => leave.mutate()}>Leave organization</Button>
        </div>
      </Dialog>}
    </div>
  </AppShell>;
}
