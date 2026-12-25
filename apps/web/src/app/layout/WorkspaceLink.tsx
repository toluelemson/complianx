import { Link, useLocation, useNavigate, type LinkProps } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { origins, useWorkspaceOrigin } from './useWorkspaceOrigin';

// Retain the originating list, including its filters and its scroll position.
export function WorkspaceLink({ onClick, ...props }: LinkProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeCompanyId } = useAuth();
  const origin = useWorkspaceOrigin();
  const label = origins.get(location.pathname);

  return <Link {...props} state={{ origin }} onClick={event => {
    onClick?.(event);
    if (!label || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target) return;
    event.preventDefault();
    navigate(props.to, { state: { origin: {
      href: location.pathname + location.search + location.hash,
      label, y: window.scrollY, companyId: activeCompanyId,
    }}});
  }}/>;
}
