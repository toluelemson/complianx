import type { UseFormRegisterReturn } from 'react-hook-form';
import { Input } from '@/shared/components/ui/input';

export function ContactFields({ name, email, company }: {
  name: UseFormRegisterReturn;
  email: UseFormRegisterReturn;
  company: UseFormRegisterReturn;
}) {
  return (
    <>
      <label className="ndx-field">Name<Input autoComplete="name" required {...name} /></label>
      <label className="ndx-field">Work email<Input autoComplete="email" type="email" required {...email} /></label>
      <label className="ndx-field">Organization (optional)<Input autoComplete="organization" {...company} /></label>
    </>
  );
}
