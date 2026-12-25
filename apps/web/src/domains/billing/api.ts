import api from '@/platform/api/client';
import type { BillingPlan, BillingUsage } from '@complianx/contracts/ai-systems';

export function getBillingPlan() {
  return api.get<BillingPlan>('/billing/plan').then((response) => response.data);
}

export function getBillingUsage() {
  return api.get<BillingUsage & { reviewsLogged?: number }>('/billing/usage').then((response) => response.data);
}

export function createCheckout(payload: { plan: 'PRO' | 'ENTERPRISE' }) {
  return api.post('/billing/checkout', payload).then((response) => response.data);
}

export function createBillingPortal() {
  return api.post('/billing/portal').then((response) => response.data);
}
