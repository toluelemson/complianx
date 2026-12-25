import { type ReactNode } from 'react';
import { CheckCircle2, Clock3, CircleAlert, CircleDashed, Search, type LucideIcon } from 'lucide-react';
import { cn } from '@/shared/utilities/utils';
import { Input } from './input';

export function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="ndx-search">
      <Search size={16} aria-hidden />
      <Input type="search" value={value} aria-label={label} placeholder={label} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

export function Person({ name, label = 'Unassigned' }: { name?: string | null; label?: string }) {
  if (!name) return <span className="ndx-muted">{label}</span>;
  const initials = name.split('@')[0].trim().split(/[\s._-]+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <span className="ndx-person">
    <span className="ndx-avatar" aria-hidden>{initials}</span>
    <span>{name}</span>
  </span>;
}

const statuses: Record<string, { icon: LucideIcon; tone: string }> = {
  success: { icon: CheckCircle2, tone: 'success' },
  warning: { icon: CircleAlert, tone: 'warning' },
  pending: { icon: Clock3, tone: 'pending' },
  danger: { icon: CircleAlert, tone: 'danger' },
  neutral: { icon: CircleDashed, tone: 'neutral' },
};

export function Status({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'success' | 'warning' | 'pending' | 'danger' | 'neutral' }) {
  const Icon = statuses[tone].icon;
  return <span className={cn('ndx-status', 'ndx-status-' + tone)}><Icon aria-hidden size={14} />{children}</span>;
}

export function EmptyState({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children?: ReactNode }) {
  return <div className="ndx-empty">
    <Icon size={28} aria-hidden />
    <h2>{title}</h2>
    {children}
  </div>;
}
