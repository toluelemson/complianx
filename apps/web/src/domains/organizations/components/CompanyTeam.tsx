import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, UserPlus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Person, SearchBox, Status } from '@/shared/components/ui/workspace';
import { createInvitation, listInvitations, removeCompanyMember, updateUserRole, type CompanyMember, type Invitation } from '../api';

const roles = { USER: 'Member', REVIEWER: 'Reviewer', ADMIN: 'Admin' };

function Invite({ close }: { close: () => void }) {
  const { activeCompanyId } = useAuth();
  const client = useQueryClient();
  const [email, setEmail] = useState('');
  const invite = useMutation({
    mutationFn: () => createInvitation({ email: email.trim() }),
    onSuccess: async () => {
      await Promise.all(['company', 'invitations'].map(key => client.invalidateQueries({ queryKey: [key, activeCompanyId] })));
      close();
    },
  });
  return <Dialog title="Invite a teammate" onClose={close} busy={invite.isPending}>
    <form className="ndx-stack" onSubmit={event => {
      event.preventDefault();
      if (email.trim() && !invite.isPending) invite.mutate();
    }}>
      <label className="ndx-field">Email address
        <Input type="email" placeholder="new.member@example.com" value={email} required disabled={invite.isPending}
          onChange={event => setEmail(event.target.value)} />
      </label>
      <p className="ndx-muted">Existing users join the organization immediately. New users receive an invitation to sign up.</p>
      {invite.isError && <p className="ndx-notice" role="alert">Could not invite this person. Check the email address and try again.</p>}
      <div className="ndx-actions">
        <Button type="button" variant="outline" disabled={invite.isPending} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!email.trim() || invite.isPending}>{invite.isPending ? 'Inviting…' : 'Invite'}</Button>
      </div>
    </form>
  </Dialog>;
}

function InvitationRow({ invitation }: { invitation: Invitation }) {
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  const url = window.location.origin + '/signup?invitation=' + encodeURIComponent(invitation.token);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setShow(true);
    }
  }
  return <div className="ndx-row ndx-invitation">
    <span><strong>{invitation.email}</strong><small>Expires {new Date(invitation.expiresAt).toLocaleDateString()}</small></span>
    <Button size="sm" variant="outline" onClick={() => void copy()}><Copy size={15}/>{copied ? 'Copied' : 'Copy link'}</Button>
    {show && <Input readOnly value={url} aria-label="Invitation link" onClick={event => event.currentTarget.select()}/>}
  </div>;
}

export function CompanyTeam({ members, canManage, name, onLeave }: {
  members: CompanyMember[];
  canManage: boolean;
  name: string;
  onLeave: () => void;
}) {
  const { user, activeCompanyId, updateUser } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [remove, setRemove] = useState<CompanyMember>();
  const [roleChange, setRoleChange] = useState<{ member: CompanyMember; role: CompanyMember['role'] }>();
  const invitations = useQuery({
    queryKey: ['invitations', activeCompanyId], enabled: Boolean(activeCompanyId && canManage),
    queryFn: listInvitations,
  });
  const refresh = async () => {
    await Promise.all(['company', 'users', 'projects'].map(key => client.invalidateQueries({ queryKey: [key, activeCompanyId] })));
    void client.invalidateQueries({ queryKey: ['projectReviewers'] });
  };
  const removeMember = useMutation({
    mutationFn: (id: string) => removeCompanyMember(id),
    onSuccess: async () => { await refresh(); setRemove(undefined); },
  });
  const updateRole = useMutation({
    mutationFn: ({ member, role }: NonNullable<typeof roleChange>) => updateUserRole(member.id, role),
    onSuccess: async (_, { member, role }) => {
      if (user && member.id === user.id) updateUser({
        ...user, role, companies: user.companies?.map(m => m.companyId === activeCompanyId ? { ...m, role } : m),
      });
      await refresh();
      setRoleChange(undefined);
    },
  });
  const adminCount = members.filter(member => member.role === 'ADMIN').length;
  const lastAdmin = canManage && adminCount <= 1;
  const visible = members.filter(member => member.email.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="ndx-stack">
    <section className="ndx-surface">
      <div className="ndx-section-heading">
        <h2>Members <span className="ndx-count">{members.length}</span></h2>
        {canManage && <Button size="sm" onClick={() => setInviteOpen(true)}><UserPlus size={16}/>Invite a teammate</Button>}
      </div>
      <div className="ndx-toolbar">
        <SearchBox label="Search members" value={search} onChange={setSearch}/>
      </div>
      <div className="ndx-column-head ndx-member-row"><span>Email</span><span>Role</span><span/></div>
      {visible.map(member => <div key={member.id} className="ndx-row ndx-member-row">
        <div className="ndx-member-name">
          <Person name={member.email}/>
          {member.id === user?.id && <small>You</small>}
        </div>
        {canManage ? <Select aria-label={'Role for ' + member.email} value={member.role}
          disabled={updateRole.isPending || (member.role === 'ADMIN' && lastAdmin)}
          onChange={event => {
            updateRole.reset();
            setRoleChange({member, role: event.target.value as CompanyMember['role']});
          }}>
          {Object.entries(roles).map(([role, label]) => <option value={role} key={role}>{label}</option>)}
        </Select> : <Status>{roles[member.role]}</Status>}
        <div className="ndx-actions">
          {member.id === user?.id ? <Button variant="outline" size="sm" disabled={lastAdmin} onClick={onLeave}>Leave</Button>
            : canManage && <Button variant="ghost" size="sm" onClick={() => { removeMember.reset(); setRemove(member); }}>Remove</Button>}
        </div>
      </div>)}
      {!visible.length && <p className="ndx-pad ndx-muted">No members match this search.</p>}
      {lastAdmin && <div className="ndx-list-footer">Assign another admin before leaving this organization.</div>}
    </section>
    {canManage && <section className="ndx-surface">
      <div className="ndx-section-heading"><h2>Pending invitations</h2></div>
      {invitations.isError ? <p role="alert" className="ndx-pad">Could not load invitations. <button className="ndx-link" onClick={() => void invitations.refetch()}>Retry</button></p>
        : invitations.isPending ? <p role="status" className="ndx-pad">Loading invitations…</p>
        : !invitations.data?.length ? <p className="ndx-pad ndx-muted">No pending invitations.</p>
        : invitations.data.map(invitation => <InvitationRow invitation={invitation} key={invitation.id}/>)}
    </section>}
    {inviteOpen && <Invite close={() => setInviteOpen(false)}/>}
    {roleChange && <Dialog title="Change role" onClose={() => setRoleChange(undefined)} busy={updateRole.isPending}>
      <p>Change {roleChange.member.email} from {roles[roleChange.member.role]} to {roles[roleChange.role]} in {name}?</p>
      {updateRole.isError && <p role="alert" className="ndx-notice">Could not update this role. Try again.</p>}
      <div className="ndx-actions">
        <Button variant="outline" disabled={updateRole.isPending} onClick={() => setRoleChange(undefined)}>Cancel</Button>
        <Button disabled={updateRole.isPending} onClick={() => updateRole.mutate(roleChange)}>Save role</Button>
      </div>
    </Dialog>}
    {remove && <Dialog title="Remove member" onClose={() => setRemove(undefined)} busy={removeMember.isPending}>
      <p>Remove {remove.email} from {name}? They will lose access to this organization’s systems.</p>
      {removeMember.isError && <p role="alert" className="ndx-notice">Could not remove this person. Try again.</p>}
      <div className="ndx-actions">
        <Button variant="outline" disabled={removeMember.isPending} onClick={() => setRemove(undefined)}>Cancel</Button>
        <Button disabled={removeMember.isPending} onClick={() => removeMember.mutate(remove.id)}>Remove member</Button>
      </div>
    </Dialog>}
  </div>;
}
