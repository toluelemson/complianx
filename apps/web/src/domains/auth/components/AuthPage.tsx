import { useId, useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { Link, useLocation } from 'react-router-dom';
import { PublicPage } from '@/domains/marketing/components/PublicPage';
import { Input } from '@/shared/components/ui/input';
import { Button } from '@/shared/components/ui/button';

export function AuthPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <PublicPage className="ndx-auth">
      <section className="ndx-surface ndx-stack">
        <h1>{title}</h1>
        {children}
      </section>
    </PublicPage>
  );
}

export function PasswordField({
  label,
  field,
  newPassword = false,
}: {
  label: string;
  field: UseFormRegisterReturn;
  newPassword?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="ndx-field">
      <label htmlFor={id}>{label}</label>
      <div className="ndx-password">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          required
          minLength={newPassword ? 8 : undefined}
          autoComplete={newPassword ? 'new-password' : 'current-password'}
          {...field}
        />
        <button
          type="button"
          className="ndx-icon-button"
          aria-label={
            visible
              ? `Hide ${label.toLowerCase()}`
              : `Show ${label.toLowerCase()}`
          }
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
    </div>
  );
}

export function BackToLogin({ to = '/login' }: { to?: string }) {
  const { state } = useLocation();
  return (
    <Button asChild>
      <Link to={to} state={state}>
        Sign in
      </Link>
    </Button>
  );
}
