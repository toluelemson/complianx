import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  createBillingPortal,
  createCheckout,
  getBillingPlan,
  getBillingUsage,
} from '@/domains/billing/api';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';

type Props = {
  isOpen: boolean;
  onClose: () => void;
};

export default function BillingModal({ isOpen, onClose }: Props) {
  return isOpen ? <Dialog title="Billing" onClose={onClose}><BillingPanel /></Dialog> : null;
}

export function BillingPanel() {
  const { activeCompanyId, user } = useAuth();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const planQuery = useQuery({
    queryKey: ['billing', 'plan', activeCompanyId],
    enabled: Boolean(activeCompanyId),
    queryFn: getBillingPlan,
  });
  const usageQuery = useQuery({
    queryKey: ['billing', 'usage', activeCompanyId],
    enabled: Boolean(activeCompanyId),
    queryFn: getBillingUsage,
  });

  const checkoutMutation = useMutation({
    mutationFn: (payload: { plan: 'PRO' | 'ENTERPRISE' }) =>
      createCheckout(payload),
    onSuccess: (data) => {
      setStatusMessage(data?.message ?? null);
      if (data?.url && /^https:\/\//i.test(data.url)) {
        window.location.href = data.url;
      }
    },
  });

  const portalMutation = useMutation({
    mutationFn: createBillingPortal,
    onSuccess: (data) => {
      setStatusMessage(data?.message ?? null);
      if (data?.url && /^https:\/\//i.test(data.url)) {
        window.location.href = data.url;
      }
    },
  });


  const plan = planQuery.data?.plan;
  const limits = planQuery.data?.limits;
  const usage = usageQuery.data;
  const canManage = user?.companies?.some(m => m.companyId === activeCompanyId && m.role === 'ADMIN');
  const pending = checkoutMutation.isPending || portalMutation.isPending;
  const error = checkoutMutation.error ?? portalMutation.error;
  if (!activeCompanyId) return <p>Choose an <Link to="/company" className="ndx-link">organization</Link> to view billing.</p>;
  if (planQuery.isError || usageQuery.isError) return <p role="alert" className="ndx-notice">
    Could not load billing details. <button className="ndx-link" onClick={() => {
      void planQuery.refetch();
      void usageQuery.refetch();
    }}>Retry</button>
  </p>;
  if (!limits || !usage || !plan) return <p role="status">Loading billing…</p>;

  const rows = [
    ['Documents', usage.docsGenerated, limits.docs],
    ['Trust analyses', usage.trustAnalyses, limits.trust],
    ['Reviews', usage.reviewsLogged, limits.reviews],
    ['Active AI systems', undefined, limits.activeAiSystems],
  ] as const;
  return <section className="ndx-stack">
    <div className="ndx-between">
      <div><small>Current plan</small><h2>{plan}</h2></div>
      <Link to="/pricing" className="ndx-row-action">View plans <ArrowRight size={15}/></Link>
    </div>
    <div className="ndx-surface ndx-billing-usage">
      <div className="ndx-column-head"><span>Usage · {usage.month || 'This month'}</span><span>Used</span><span>Limit</span></div>
      {rows.map(([label, used, limit]) => <div key={label} className="ndx-row">
        <strong>{label}</strong>
        <span>{used ?? '—'}</span><span>{formatLimit(limit)}</span>
      </div>)}
    </div>
    {canManage ? <div className="ndx-actions">
      {plan === 'FREE' ? <>
        <Button variant="outline" disabled={pending} onClick={() => checkoutMutation.mutate({ plan: 'ENTERPRISE' })}>Enterprise</Button>
        <Button disabled={pending} onClick={() => checkoutMutation.mutate({ plan: 'PRO' })}>
          {checkoutMutation.isPending ? 'Opening checkout…' : 'Upgrade to Pro'}
        </Button>
      </> : <Button onClick={() => portalMutation.mutate()} disabled={pending}>
        {portalMutation.isPending ? 'Opening portal…' : 'Manage subscription'}
      </Button>}
    </div> : <p className="ndx-muted">Only a company administrator can change the plan or payment settings.</p>}
    {statusMessage && <p className="ndx-notice" role="status">{statusMessage}</p>}
    {error && <p className="ndx-notice" role="alert">{getBillingErrorMessage(error)}</p>}
  </section>;
}

function formatLimit(value?: number) {
  if (value === Number.MAX_SAFE_INTEGER) return 'Unlimited';
  return value ?? '—';
}

function getBillingErrorMessage(error: unknown) {
  const responseMessage = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data?.message;
  if (typeof responseMessage === 'string' && responseMessage.trim()) {
    return responseMessage;
  }
  return 'Unable to contact billing service. Please try again.';
}
