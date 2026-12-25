import { AppShell } from '@/app/layout/AppShell';
import { BillingPanel } from '../components/BillingModal';

export default function BillingLandingPage() {
  return <AppShell>
    <div className="ndx-narrow ndx-stack">
      <h1>Billing</h1>
      <div className="ndx-surface ndx-pad"><BillingPanel/></div>
    </div>
  </AppShell>;
}
