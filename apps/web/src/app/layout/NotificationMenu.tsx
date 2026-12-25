import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import {
  getUnreadNotificationCount, listUnreadNotifications, markAllNotificationsRead, markNotificationRead,
} from '@/domains/notifications/api';
import { Menu } from '@/shared/components/ui/menu';
import { Button } from '@/shared/components/ui/button';

type Notification = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  type?: string;
  meta?: { projectId?: string; companyId?: string; findingId?: string; obligationId?: string; artifactId?: string } | null;
};

function destination({ type, meta }: Notification) {
  if (type === 'role_request') return '/company';
  if (!meta?.projectId) return undefined;
  const path = '/projects/' + meta.projectId;
  const scope = meta.companyId ? '?companyId=' + encodeURIComponent(meta.companyId) : '';
  if (meta.findingId) return path + '/findings' + (scope ? scope + '&' : '?') + 'item=' + encodeURIComponent(meta.findingId);
  if (meta.obligationId) return path + '/requirements' + scope + '#requirement-' + meta.obligationId;
  if (meta.artifactId) return path + '/evidence' + scope + '#evidence-' + meta.artifactId;
  return path + scope;
}

export function NotificationMenu() {
  const { activeCompanyId, user } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const scope = ['notifications', user?.id, activeCompanyId];
  const count = useQuery<{ count: number }>({
    queryKey: [...scope, 'count'], enabled: Boolean(user?.id),
    queryFn: getUnreadNotificationCount, refetchInterval: 15_000,
  });
  const list = useQuery<Notification[]>({
    queryKey: [...scope, 'list'], enabled: Boolean(user?.id && opened),
    queryFn: listUnreadNotifications,
  });
  const read = useMutation({
    mutationFn: (id?: string) => id ? markNotificationRead(id) : markAllNotificationsRead(),
    onSuccess: () => client.invalidateQueries({ queryKey: scope }),
  });
  const unread = count.data?.count ?? 0;
  return (
    <Menu className="ndx-notifications" label="Notifications"
      onOpen={() => { setOpened(true); if (opened) void list.refetch(); }}
      trigger={<><Bell size={19}/>{unread > 0 && <span className="ndx-unread" aria-hidden/>}</>}
    >
      <div className="ndx-menu-heading">
        <strong>Notifications</strong>
        {unread > 0 && <Button variant="ghost" size="sm" type="button" disabled={read.isPending}
          data-keep-open onClick={() => read.mutate(undefined)}>Mark all as read</Button>}
      </div>
      {list.isPending && <p role="status">Loading notifications…</p>}
      {list.isError && <p role="alert">Could not load notifications. <button data-keep-open type="button" onClick={() => void list.refetch()}>Retry</button></p>}
      {read.isError && <p role="alert">Could not mark as read. Try again.</p>}
      {list.isSuccess && !list.data.length && <p className="ndx-muted">You’re up to date.</p>}
      {list.data?.map(item => {
        const to = destination(item);
        return <article key={item.id} className="ndx-notification">
          <strong>{item.title}</strong>
          <p>{item.body}</p>
          <small>{new Date(item.createdAt).toLocaleString()}</small>
          <div className="ndx-actions">
            {to && <Button variant="outline" type="button" size="sm" onClick={() => {
              read.mutate(item.id);
              navigate(to);
            }}>Open</Button>}
            <Button variant="ghost" size="sm" type="button" data-keep-open disabled={read.isPending}
              onClick={() => read.mutate(item.id)}>Mark read</Button>
          </div>
        </article>;
      })}
    </Menu>
  );
}
