import { useLayoutEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';

export const origins = new Map([
  ['/dashboard', 'AI systems'],
  ['/reviews', 'Reviews'],
  ['/documents', 'Document library'],
]);

type Origin = { href: string; label: string; y: number; companyId?: string };

export type NavigationState = { origin?: Origin; restore?: number };

export function useWorkspaceOrigin() {
  const { activeCompanyId } = useAuth();
  const state = useLocation().state as NavigationState | null;
  const origin = state?.origin;
  if (!origin || origin.companyId !== activeCompanyId) return undefined;
  const path = origin.href.split(/[?#]/)[0];
  return origins.has(path) ? origin : undefined;
}

export function useListScroll(ready: boolean) {
  const location = useLocation();
  const state = location.state as NavigationState | null;
  const y = state?.restore;
  useLayoutEffect(() => {
    if (!ready || y === undefined) return;
    const frame = requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [ready, y, location.key]);
}

export function useListFilters() {
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  function filter(key: string, value: string) {
    const updated = new URLSearchParams(params);
    if (value) updated.set(key, value);
    else updated.delete(key);
    setParams(updated, { replace: true, state });
  }
  return { params, filter, clear: () => setParams({}, { replace: true, state }) };
}
