import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, ChevronDown, CreditCard, LogOut, Menu as MenuIcon, UserRound } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { getOrganizationProfile } from '@/domains/ai-systems/api';
import BillingModal from '@/domains/billing/components/BillingModal';
import { BrandLink } from '@/shared/components/brand/BrandLink';
import { Menu } from '@/shared/components/ui/menu';
import { displayLabel } from '@/shared/utilities/display';
import { NotificationMenu } from './NotificationMenu';
import { ProjectHeader } from './ProjectHeader';

interface AppShellProps {
  title?: string;
  children: ReactNode;
  initialBillingOpen?: boolean;
  projectId?: string;
}

const links = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/reviews', label: 'Reviews' },
  { to: '/documents', label: 'Document library' },
  { to: '/company', label: 'Organization' },
  { to: '/settings/profile', label: 'Settings' },
];

function WorkspaceHeader({ projectId, openBilling }: { projectId?: string; openBilling: () => void }) {
  const { user, activeCompanyId, setActiveCompany, logout } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const membership = user?.companies?.find(m => m.companyId === activeCompanyId);
  const companyQuery = useQuery({
    queryKey: ['organizationProfile', activeCompanyId],
    enabled: Boolean(activeCompanyId && user?.id),
    queryFn: getOrganizationProfile,
    staleTime: 60_000,
  });
  const companyName = companyQuery.data?.name || membership?.companyName || 'Organization';
  const displayName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Account';
  const initial = displayName.split(/[\s@._-]/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const nav = links.map(({ label, to }) => (
    <NavLink key={to} to={to} className={({ isActive }) =>
      isActive || (to === '/dashboard' && projectId) || (to === '/company' && location.pathname === '/admin/roles')
        ? 'is-current' : undefined}>
      {label}
    </NavLink>
  ));

  function switchCompany(companyId: string) {
    if (companyId === activeCompanyId) return;
    void client.cancelQueries();
    setActiveCompany(companyId);
    navigate(location.pathname === '/company' ? '/company' : '/dashboard', { replace: true });
  }
  return (
    <header className="hz-top-header">
      <div className="hz-top-header__inner">
        <Menu label="Navigation" className="ndx-mobile-nav" trigger={<MenuIcon size={20}/>}>
          {nav}
          <button type="button" onClick={openBilling}>Billing</button>
        </Menu>
        <BrandLink to="/dashboard" className="ndx-brand" imageClassName="h-8 w-8" />
        <nav className="ndx-global-nav" aria-label="Primary navigation">{nav}</nav>
        <div className="ndx-header-tools">
          <Menu className="ndx-company" label="Switch organization"
            trigger={<><Building2 size={17}/><span>{companyName}</span><ChevronDown size={14}/></>}>
            <div className="ndx-menu-heading"><strong>Switch organization</strong></div>
            {user?.companies?.map(company => (
              <button type="button" key={company.companyId} onClick={() => switchCompany(company.companyId)}>
                <Building2 size={16}/>
                <span>{activeCompanyId === company.companyId ? companyName : company.companyName || company.companyId}</span>
                {activeCompanyId === company.companyId && <Check size={16} aria-label="Active"/>}
              </button>
            ))}
            <Link to="/company?tab=profile">Organization profile</Link>
            <Link to="/company?new=1">Create organization</Link>
          </Menu>
          <NotificationMenu/>
          <Menu className="ndx-account" label={`Account · ${displayName}`}
            trigger={<span className="ndx-avatar" aria-hidden>{initial}</span>}>
            <div className="ndx-menu-heading">
              <strong>{displayName}</strong>
              <small>{user?.email} · {displayLabel(membership?.role ?? user?.role)}</small>
            </div>
            <Link to="/settings/profile"><UserRound size={16}/>Profile settings</Link>
            <button type="button" onClick={openBilling}><CreditCard size={16}/>Billing</button>
            <button type="button" onClick={() => { logout(); client.clear(); navigate('/login', { replace: true }); }}>
              <LogOut size={16}/>Sign out
            </button>
          </Menu>
        </div>
      </div>
    </header>
  );
}

export function AppShell({ title, children, initialBillingOpen = false, projectId }: AppShellProps) {
  const [billingOpen, setBillingOpen] = useState(initialBillingOpen);
  const { activeCompanyId } = useAuth();
  useEffect(() => {
    const handlePaywall = () => setBillingOpen(true);
    window.addEventListener('paywall', handlePaywall);
    return () => window.removeEventListener('paywall', handlePaywall);
  }, []);
  return (
    <div className="hz-shell">
      <a href="#content" className="ndx-skip" onClick={event => {
        event.preventDefault();
        document.getElementById('content')?.focus();
      }}>Skip to content</a>
      <WorkspaceHeader key={'header-' + activeCompanyId} projectId={projectId} openBilling={() => setBillingOpen(true)}/>
      {projectId && <ProjectHeader key={projectId} projectId={projectId}/>}
      <main id="content" tabIndex={-1} className={`hz-main ndx-frame${projectId ? ' hz-main--project' : ''}`}>
        {title && !projectId && <h1 className="hz-page-title">{title}</h1>}
        {children}
      </main>
      <BillingModal key={'billing-' + activeCompanyId} isOpen={billingOpen} onClose={() => setBillingOpen(false)}/>
    </div>
  );
}
