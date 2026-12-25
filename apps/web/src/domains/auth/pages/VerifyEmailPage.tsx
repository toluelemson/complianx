import { useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { verifyEmail } from '../api';
import { AuthPage, BackToLogin } from '../components/AuthPage';
import { loginReturnPath } from '../lib/return-path';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const attempted = useRef<string | null>(null);
  const { mutate, isSuccess, isError, error } = useMutation({ mutationFn: verifyEmail });
  useEffect(() => {
    if (!token || attempted.current === token) return;
    attempted.current = token;
    mutate(token);
  }, [token, mutate]);

  return (
    <AuthPage title="Email verification">
      {!token ? <p role="alert">Use the verification link in your email.</p> :
        isError ? <p role="alert">{apiErrorMessage(error, 'Unable to verify your email. Request another link when signing in.')}</p> :
        <p role="status">{isSuccess ? 'Your email is verified. You can now sign in.' : 'Verifying your email…'}</p>}
      {(!token || isError || isSuccess) && <BackToLogin to={loginReturnPath(params)} />}
    </AuthPage>
  );
}
