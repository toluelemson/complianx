import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/app/layout/AppShell';
import { Button } from '@/shared/components/ui/button';
import { useAuth } from '@/app/providers/AuthContext';

export default function BillingStatusPage({ variant }: { variant: 'success' | 'cancel' }) {
  const client = useQueryClient();
  const { activeCompanyId } = useAuth();
  const success = variant === 'success';
  useEffect(() => {
    if (success) {
      void client.invalidateQueries({ queryKey: ['billing'] });
      void client.invalidateQueries({ queryKey: ['company', activeCompanyId] });
    }
  }, [success, client, activeCompanyId]);
  return <AppShell>
    <section className="ndx-surface ndx-pad ndx-narrow ndx-stack">
      <h1>{success ? 'Checkout complete' : 'Checkout canceled'}</h1>
      <p>{success ? 'View billing to check the latest subscription details for your organization.' : 'You can return to billing to choose a plan.'}</p>
      <div className="ndx-actions">
        <Button asChild variant="outline"><Link to="/dashboard">Back to dashboard</Link></Button>
        <Button asChild><Link to="/billing">{success ? 'View billing' : 'Retry checkout'}</Link></Button>
      </div>
    </section>
  </AppShell>;
}
