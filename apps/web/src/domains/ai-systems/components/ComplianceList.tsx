import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, ChevronRight, Paperclip, Search, SlidersHorizontal, X } from 'lucide-react';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Select } from '@/shared/components/ui/select';
import { EmptyState, Person, SearchBox, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import type { WorkRow } from '../lib/compliance';

const panelQuery = '(max-width: 965px)';
function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(panelQuery);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

function options(values: (string | null | undefined)[]) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

export function ComplianceList({
  projectId, view, items, row, detail, empty,
}: {
  projectId: string;
  view: 'requirements' | 'evidence' | 'findings';
  items: WorkRow[];
  row?: (id: string) => ReactNode;
  detail: (id: string) => ReactNode;
  empty: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const { pathname, hash, state } = useLocation();
  const navigate = useNavigate();
  const narrow = useSyncExternalStore(subscribe, () => window.matchMedia?.(panelQuery).matches ?? false, () => false);
  const isRequirement = view === 'requirements';
  const isEvidence = view === 'evidence';
  const singular = isRequirement ? 'requirement' : isEvidence ? 'evidence' : 'finding';
  const search = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const owner = params.get('owner') ?? '';
  const priority = params.get('priority') ?? '';
  const article = params.get('article') ?? '';
  const category = params.get('category') ?? '';
  const review = params.get('review') ?? '';
  const extra = [owner, priority, article, category, review].filter(Boolean).length;
  const [expanded, setExpanded] = useState(Boolean(extra));
  const owners = new Map(items.flatMap(item => item.owner ? [[item.owner.id, item.owner.email] as const] : []));
  const query = search.trim().toLowerCase();
  const visible = items.filter(item =>
    [item.title, item.subtitle, item.article, item.owner?.email, item.category].join(' ').toLowerCase().includes(query)
    && (!status || item.status === status)
    && (!owner || (item.owner?.id ?? 'unassigned') === owner)
    && (!priority || item.priority === priority)
    && (!article || item.article === article)
    && (!category || item.category === category)
    && (!review || item.review === review)
  );
  const prefix = '#' + singular + '-';
  const target = hash.startsWith(prefix) ? hash.slice(prefix.length) : params.get('item');
  const selected = target
    ? items.find(item => item.id === target)
    : target === null && isRequirement && !narrow ? visible[0] : undefined;
  const panel = useRef<HTMLElement>(null);
  const previous = useRef<string | null>(null);
  const list = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (target && selected && !narrow && target !== previous.current) {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView?.({ block: 'start' });
    } else if (target === '' && previous.current) {
      Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-item]') ?? [])
        .find(button => button.dataset.item === previous.current)?.focus();
    }
    previous.current = target;
  }, [target, selected, narrow]);

  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('item');
    setParams(next, { replace: true, state });
  }
  function select(id: string) {
    const next = new URLSearchParams(params);
    next.set('item', id);
    navigate({pathname, search: next.toString()}, { state, replace: !id });
  }
  function clear() {
    setParams({}, { replace: true, state });
  }
  const filters = Boolean(query || status || extra);
  const close = () => select('');
  const title = selected?.title ?? '';
  return (
    <div className={'ndx-work-area' + (selected && !narrow ? ' has-panel' : '')}>
      <section ref={list} className="ndx-surface" aria-label={displayLabel(view)}>
        <div className="ndx-toolbar">
          <SearchBox label={'Search ' + view} value={search} onChange={value => filter('q', value)} />
          <Select aria-label="Filter by status" value={status} onChange={event => filter('status', event.target.value)}>
            <option value="">All statuses</option>
            {options(items.map(item => item.status)).map(label => <option key={label}>{label}</option>)}
          </Select>
          <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <SlidersHorizontal size={15}/>Filters{extra > 0 && ' (' + extra + ')'}
          </Button>
        </div>
        {expanded && <div className="ndx-toolbar ndx-filters">
          <Select aria-label={isEvidence ? 'Uploaded by' : 'Filter by owner'} value={owner} onChange={event => filter('owner', event.target.value)}>
            <option value="">{isEvidence ? 'All uploaders' : 'All owners'}</option>
            {!isEvidence && <option value="unassigned">Unassigned</option>}
            {[...owners].map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </Select>
          {!isEvidence && <Select aria-label={isRequirement ? 'Filter by priority' : 'Filter by severity'} value={priority} onChange={event => filter('priority', event.target.value)}>
            <option value="">{isRequirement ? 'All priorities' : 'All severities'}</option>
            {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => <option key={value} value={value}>{displayLabel(value)}</option>)}
          </Select>}
          {isRequirement && <>
            <Select aria-label="Filter by provision" value={article} onChange={event => filter('article', event.target.value)}>
              <option value="">All provisions</option>
              {options(items.map(item => item.article)).map(value => <option key={value}>{value}</option>)}
            </Select>
            <Select aria-label="Filter by category" value={category} onChange={event => filter('category', event.target.value)}>
              <option value="">All categories</option>
              {options(items.map(item => item.category)).map(value => <option value={value} key={value}>{displayLabel(value)}</option>)}
            </Select>
            <Select aria-label="Filter by review state" value={review} onChange={event => filter('review', event.target.value)}>
              <option value="">All review stages</option>
              {['DRAFT', 'READY_FOR_REVIEW', 'APPROVED', 'CHANGES_REQUESTED'].map(value => <option key={value} value={value}>{displayLabel(value)}</option>)}
            </Select>
          </>}
          {filters && <button className="ndx-link" onClick={clear}>Clear filters</button>}
        </div>}
        {target && !selected && <div role="alert" className="ndx-notice">
          This {singular} is unavailable in the current assessment.
          <button className="ndx-link" onClick={close}>Show list</button>
        </div>}
        {!!visible.length && <div className={'ndx-column-head ndx-work-row ndx-' + view + '-row'} aria-hidden>
          <span>{isRequirement ? 'Requirement' : isEvidence ? 'File' : 'Finding'}</span>
          <span>{isEvidence ? 'Requirements' : 'Owner'}</span>
          {isRequirement && <span>Evidence</span>}
          <span>Status</span><span/>
        </div>}
        {visible.map(item => <button key={item.id} type="button" className={'ndx-row ndx-work-row ndx-' + view + '-row'}
          data-item={item.id} aria-pressed={selected?.id === item.id} onClick={() => select(selected?.id === item.id ? '' : item.id)}>
          <span className="ndx-work-name">
            <strong>{item.title}</strong>
            <small>{item.article || item.subtitle}{row?.(item.id)}</small>
          </span>
          {isEvidence ? <small>{item.count} linked</small> : <Person name={item.owner?.email}/>}
          {isRequirement && <span className="ndx-evidence-count" aria-label={item.count + ' linked evidence items'}><Paperclip size={15}/>{item.count || 'None'}</span>}
          <Status tone={item.tone}>{item.status}</Status>
          <ChevronRight className="ndx-work-arrow" size={16} aria-hidden />
        </button>)}
        {!visible.length && (filters ? <EmptyState title={'No matching ' + view} icon={Search}>
          <Button variant="outline" onClick={clear}>Clear filters</Button>
        </EmptyState> : empty)}
        {isRequirement && !!items.length && <div className="ndx-list-footer">
          <span>{visible.length} {visible.length === 1 ? 'requirement' : 'requirements'}</span>
          <WorkspaceLink to={`/projects/${projectId}/traceability`} className="ndx-row-action">View traceability <ArrowRight size={14}/></WorkspaceLink>
        </div>}
      </section>
      {selected && (narrow ?
        <Dialog title={title} className="ndx-detail-dialog" onClose={close}>
          {detail(selected.id)}
        </Dialog> :
        <article className="ndx-surface ndx-work-panel" ref={panel} tabIndex={-1} aria-label={displayLabel(singular) + ' details'}
          onKeyDown={event => {
            if (event.key === 'Escape' && !(event.target as Element).closest('dialog')) close();
          }}>
          <div className="ndx-section-heading">
            <h2>{title}</h2>
            <button type="button" className="ndx-icon-button" onClick={close} aria-label={'Close ' + singular}><X size={18}/></button>
          </div>
          <div className="ndx-pad">{detail(selected.id)}</div>
        </article>)}
    </div>
  );
}
