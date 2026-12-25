import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/shared/components/ui/button';
import { Textarea } from '@/shared/components/ui/textarea';
import { apiErrorMessage } from '@/shared/utilities/api-error';
import { submitContactRequest } from '../api';
import { ContactFields } from '../components/ContactFields';
import { PublicPage } from '../components/PublicPage';

interface ContactFormValues {
  name: string;
  email: string;
  company?: string;
  message: string;
}

export default function ContactPage() {
  const [params] = useSearchParams();
  const assisted = params.get('source') === 'assisted_onboarding';
  const { register, handleSubmit } = useForm<ContactFormValues>({
    defaultValues: { message: assisted ? 'I’d like help setting up a Neuraldocx workspace.' : '' },
  });
  const request = useMutation({ mutationFn: submitContactRequest });

  return (
    <PublicPage className="ndx-narrow">
      {request.isSuccess ? (
        <section className="ndx-stack ndx-surface ndx-pad">
          <h1>Message received</h1>
          <p role="status">Our team will reply to the email address you provided.</p>
          <Link className="ndx-link self-start" to="/">Return home</Link>
        </section>
      ) : (
        <form className="ndx-stack ndx-surface ndx-pad" onSubmit={handleSubmit(values => request.mutate(values))}>
          <h1>{assisted ? 'Request assisted setup' : 'Contact Neuraldocx'}</h1>
          <div className="ndx-form-grid">
            <ContactFields name={register('name')} email={register('email')} company={register('company')} />
            <label className="ndx-field ndx-wide">
              Message
              <Textarea rows={5} required maxLength={2000} {...register('message')} />
            </label>
          </div>
          {request.isError && <p className="ndx-notice" role="alert">{apiErrorMessage(request.error, 'Unable to send your message. Try again.')}</p>}
          <div className="ndx-actions">
            <Button asChild variant="outline"><Link to="/">Cancel</Link></Button>
            <Button type="submit" disabled={request.isPending}>{request.isPending ? 'Sending…' : 'Send message'}</Button>
          </div>
        </form>
      )}
    </PublicPage>
  );
}
