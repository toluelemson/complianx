import { useForm } from 'react-hook-form';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { acceptInvitation, getInvitation, signUp } from '../api';
import { AuthPage, BackToLogin, PasswordField } from '../components/AuthPage';
import { authReturnPath, checkerResultId } from '../lib/return-path';

const signupMode = import.meta.env.VITE_SIGNUP_MODE ?? 'invite_only';

export default function SignupPage() {
  const { token, login, user } = useAuth();
  const [params] = useSearchParams();
  const { state } = useLocation();
  const invitation = params.get('invitation') || '';
  const result = invitation ? undefined : checkerResultId(params);
  const loginPath = invitation ? `/login?invitation=${encodeURIComponent(invitation)}` :
    result ? `/login?result=${encodeURIComponent(result)}` : '/login';
  const invite = useQuery({
    queryKey: ['invitation', invitation],
    enabled: Boolean(invitation),
    queryFn: () => getInvitation(invitation),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  const accept = useMutation({
    mutationFn: acceptInvitation,
    onSuccess: data => login(data.user, data.token, invite.data?.companyId),
  });
  const signup = useMutation({ mutationFn: signUp });
  const { register, handleSubmit } = useForm<{ email: string; password: string }>();
  const company = invite.data?.company.name;

  if (accept.isSuccess) return <Navigate to="/dashboard" replace />;
  if (token && !invitation) return <Navigate to={authReturnPath(params)} state={state} replace />;
  if (invitation && invite.isPending) return <AuthPage title="Invitation"><p role="status">Checking your invitation…</p></AuthPage>;
  if (invite.isError) {
    return (
      <AuthPage title="Invitation unavailable">
        <p role="alert">{apiErrorMessage(invite.error, 'Ask your administrator for a new invitation.')}</p>
        {token ? <Button asChild><Link to="/dashboard">Dashboard</Link></Button> : <BackToLogin />}
      </AuthPage>
    );
  }
  if (token && company) {
    const matches = !invite.data?.email || invite.data.email.toLowerCase() === user?.email.toLowerCase();
    return (
      <AuthPage title={`Join ${company}`}>
        <p>Invitation for <strong>{invite.data?.email}</strong></p>
        {matches ? (
          <Button disabled={accept.isPending} onClick={() => accept.mutate(invitation)}>
            {accept.isPending ? 'Joining…' : 'Accept invitation'}
          </Button>
        ) : <p role="alert">Sign in with the invited email address to join this organization.</p>}
        {accept.isError && <p role="alert">{apiErrorMessage(accept.error, 'Unable to join this organization.')}</p>}
        <Link to="/dashboard" className="ndx-link text-center">Return to dashboard</Link>
      </AuthPage>
    );
  }
  if (!invitation && signupMode !== 'open') {
    return (
      <AuthPage title={signupMode === 'invite_only' ? 'Join with an invitation' : 'Request assisted setup'}>
        <p>{signupMode === 'invite_only'
          ? 'Use the invitation link from your organization or contact our team for help setting up a workspace.'
          : 'Our team can help you set up a workspace and start your first assessment.'}</p>
        <Button asChild><Link to="/contact?source=assisted_onboarding">Request assisted setup</Link></Button>
        <p className="text-center">Already have an account? <Link to={loginPath} state={state} className="ndx-link">Sign in</Link></p>
      </AuthPage>
    );
  }
  if (signup.isSuccess) {
    return (
      <AuthPage title="Check your inbox">
        <p>Verify your email address using the link we sent, then sign in{company ? ` to join ${company}` : ''}.</p>
        <BackToLogin to={result ? loginPath : '/login'} />
      </AuthPage>
    );
  }

  return (
    <AuthPage title={company ? `Join ${company}` : 'Create an account'}>
      <p>{company ? 'Create an account using the email address on your invitation.' : 'Start a personal workspace for your AI systems.'}</p>
      <form className="ndx-stack" onSubmit={handleSubmit(values => signup.mutate({
        ...values, invitationToken: invitation || undefined, accountType: invitation ? 'organization' : 'personal', publicResultId: result,
      }))}>
        <label className="ndx-field">
          Email
          <Input type="email" autoComplete="email" required defaultValue={invite.data?.email}
            readOnly={Boolean(invite.data?.email)} {...register('email', { required: true })} />
        </label>
        <div className="ndx-field">
          <PasswordField label="Password" newPassword field={register('password', { required: true, minLength: 8 })} />
          <small>Use at least eight characters.</small>
        </div>
        {signup.isError && <p role="alert" className="ndx-notice">{apiErrorMessage(signup.error, 'Unable to create your account.')}</p>}
        <Button type="submit" disabled={signup.isPending}>{signup.isPending ? 'Creating account…' : 'Create account'}</Button>
      </form>
      <p className="text-center">Already have an account? <Link to={loginPath} state={state} className="ndx-link">Sign in</Link></p>
    </AuthPage>
  );
}
