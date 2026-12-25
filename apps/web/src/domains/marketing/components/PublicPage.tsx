import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { cn } from '@/shared/utilities/utils';
import { SiteHeader } from './SiteHeader';
import '@/styles/public.css';

export function PublicPage({ children, className }: { children: ReactNode; className?: string }) {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    else if (window.scrollY) window.scrollTo(0, 0);
  }, [pathname, hash]);

  return (
    <div className="hz-shell ndx-public">
      <a href="#main" className="ndx-skip">Skip to content</a>
      <SiteHeader />
      <main id="main" className={cn('ndx-frame hz-main', className)}>{children}</main>
    </div>
  );
}
