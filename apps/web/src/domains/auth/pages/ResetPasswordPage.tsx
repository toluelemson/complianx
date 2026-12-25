import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/shared/components/ui/button';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { resetPassword } from '../api';
import { AuthPage, BackToLogin, PasswordField } from '../components/AuthPage';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const { register, handleSubmit, formState: { errors } } = useForm<{ password: string; confirmPassword: string }>();
  const reset = useMutation({ mutationFn: (password: string) => resetPassword(token!, password) });

  if (!token) {
    return (
      <AuthPage title="Reset your password">
        <p>Open the reset link in your email or request a new one.</p>
        <Button asChild><Link to="/forgot-password">Request new link</Link></Button>
      </AuthPage>
    );
  }
  if (reset.isSuccess) {
    return (
      <AuthPage title="Password updated">
        <p role="status">Sign in with your new password.</p>
        <BackToLogin />
      </AuthPage>
    );
  }
  return (
    <AuthPage title="Reset your password">
      <p>Use at least eight characters.</p>
      <form className="ndx-stack" onSubmit={handleSubmit(({ password }) => reset.mutate(password))}>
        <PasswordField label="New password" newPassword field={register('password', { required: true, minLength: 8 })} />
        <PasswordField label="Confirm password" newPassword field={register('confirmPassword', {
          required: true, validate: (value, { password }) => password === value || 'The passwords must match.',
        })} />
        {errors.confirmPassword && <p role="alert">{errors.confirmPassword.message}</p>}
        {reset.isError && <p role="alert" className="ndx-notice">{apiErrorMessage(reset.error, 'Unable to reset your password.')}</p>}
        <Button type="submit" disabled={reset.isPending}>{reset.isPending ? 'Saving…' : 'Save new password'}</Button>
      </form>
      {reset.isError && <Link className="ndx-link text-center" to="/forgot-password">Request new link</Link>}
    </AuthPage>
  );
}
