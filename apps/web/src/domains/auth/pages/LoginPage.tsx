import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { logIn, resendVerification } from '../api';
import { AuthPage, PasswordField } from '../components/AuthPage';
import { authReturnPath, checkerResultId } from '../lib/return-path';

export default function LoginPage() {
  const { token, login } = useAuth();
  const [params] = useSearchParams();
  const { state } = useLocation();
  const { register, handleSubmit, getValues } = useForm<{
    email: string;
    password: string;
  }>();
  const signIn = useMutation({
    mutationFn: logIn,
    onSuccess: (data) => login(data.user, data.token),
  });
  const resend = useMutation({ mutationFn: resendVerification });
  const error = signIn.isError
    ? apiErrorMessage(signIn.error, 'Unable to sign in. Try again.')
    : '';
  const destination = authReturnPath(params);
  const result = params.has('invitation') ? undefined : checkerResultId(params);
  const signup = destination.startsWith('/signup')
    ? destination
    : result
      ? `/signup?result=${encodeURIComponent(result)}`
      : '/signup';

  if (token) return <Navigate to={destination} state={state} replace />;
  return (
    <AuthPage title="Sign in">
      <p>
        {result
          ? 'Sign in to save your assessment to a workspace.'
          : destination === '/demo/eu-ai-act-report'
            ? 'Sign in to generate a report from your demo inputs.'
            : params.has('invitation')
              ? 'Use the email address that received the invitation.'
              : 'Access your Neuraldocx workspace.'}
      </p>
      <form
        className="ndx-stack"
        onSubmit={handleSubmit((values) => {
          resend.reset();
          signIn.mutate(values);
        })}
      >
        <label className="ndx-field">
          Email
          <Input
            type="email"
            autoComplete="username"
            required
            {...register('email', { required: true })}
          />
        </label>
        <PasswordField
          label="Password"
          field={register('password', { required: true })}
        />
        <Link className="ndx-link self-end" to="/forgot-password">
          Forgot your password?
        </Link>
        {error && (
          <p className="ndx-notice" role="alert">
            {error}
          </p>
        )}
        {error === 'Email not verified' && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={resend.isPending}
              onClick={() =>
                resend.mutate({
                  email: getValues('email').trim(),
                  publicResultId: result,
                })
              }
            >
              {resend.isPending ? 'Sending…' : 'Resend verification email'}
            </Button>
            {resend.isError && (
              <p role="alert">
                {apiErrorMessage(
                  resend.error,
                  'Unable to resend the verification link.',
                )}
              </p>
            )}
            {resend.isSuccess && (
              <p role="status">Check your inbox for a new verification link.</p>
            )}
          </>
        )}
        <Button type="submit" disabled={signIn.isPending}>
          {signIn.isPending ? 'Signing in…' : 'Sign In'}
        </Button>
      </form>
      <p className="text-center">
        Need an account?{' '}
        <Link to={signup} state={state} className="ndx-link">
          Sign up
        </Link>
      </p>
    </AuthPage>
  );
}
