import { Menu as MenuIcon } from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { BrandLink } from '@/shared/components/brand/BrandLink';
import { Button } from '@/shared/components/ui/button';
import { Menu } from '@/shared/components/ui/menu';
import { MARKETING_SITE_NAV_LINKS } from '../lib/navigation';

export function SiteHeader() {
  const { token } = useAuth();
  const { pathname, search, state } = useLocation();
  const links = MARKETING_SITE_NAV_LINKS.map(({ href, label }) => (
    <NavLink key={href} to={href} className={({ isActive }) => isActive ? 'is-current' : ''}>
      {label}
    </NavLink>
  ));
  const login = pathname === '/signup' ? `/login${search}` : '/login';

  return (
    <header className="hz-top-header">
      <div className="hz-top-header__inner ndx-frame">
        <BrandLink className="ndx-brand" imageClassName="h-7 w-7" />
        <nav className="ndx-global-nav" aria-label="Main">{links}</nav>
        <div className="ndx-header-tools">
          {token ? (
            <Button asChild size="sm"><Link to="/dashboard">Dashboard</Link></Button>
          ) : pathname !== '/login' && (
            <Button asChild size="sm" variant="outline"><Link to={login} state={pathname === '/signup' ? state : undefined}>Sign in</Link></Button>
          )}
          <Menu className="ndx-mobile-nav" label="Navigation" trigger={<MenuIcon size={20} />}>
            {links}
          </Menu>
        </div>
      </div>
    </header>
  );
}
