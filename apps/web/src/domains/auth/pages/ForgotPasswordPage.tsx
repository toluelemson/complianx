import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { requestPasswordReset } from '../api';
import { AuthPage, BackToLogin } from '../components/AuthPage';

export default function ForgotPasswordPage() {
  const { register, handleSubmit } = useForm<{ email: string }>();
  const request = useMutation({ mutationFn: requestPasswordReset });
  if (request.isSuccess) {
    return (
      <AuthPage title="Check your inbox">
        <p role="status">If an account exists for that email, you’ll receive a password reset link shortly.</p>
        <BackToLogin />
      </AuthPage>
    );
  }
  return (
    <AuthPage title="Reset your password">
      <p>Enter your account email to request a reset link.</p>
      <form className="ndx-stack" onSubmit={handleSubmit(values => request.mutate(values))}>
        <label className="ndx-field">
          Email
          <Input type="email" autoComplete="email" required {...register('email', { required: true })} />
        </label>
        {request.isError && <p role="alert" className="ndx-notice">{apiErrorMessage(request.error, 'Unable to send the reset link.')}</p>}
        <Button type="submit" disabled={request.isPending}>{request.isPending ? 'Sending…' : 'Send reset link'}</Button>
      </form>
      <Link to="/login" className="ndx-link text-center">Back to sign in</Link>
    </AuthPage>
  );
}
