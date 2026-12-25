import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDetail, SectionComment } from '@complianx/contracts/ai-systems';
import { useAuth } from '@/app/providers/AuthContext';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { addSectionComment, setCommentResolution } from '../api';
import { sectionTitle } from '../constants/steps';

type Target = { linkedEntityType: 'REQUIREMENT' | 'DOCUMENT' | 'ARTIFACT'; linkedEntityId: string };
type Message = SectionComment & { sectionName: string; sectionId: string };

function messageLink(projectId: string, message: Message) {
  const base = `/projects/${projectId}`;
  switch (message.linkedEntityType) {
    case 'REQUIREMENT': return base + '/requirements#requirement-' + message.linkedEntityId;
    case 'ARTIFACT': return base + '/evidence#evidence-' + message.linkedEntityId;
    case 'DOCUMENT': return base + '/compliance-package?doc=' + message.linkedEntityId;
    default: return base + '/compliance-workspace?section=' + encodeURIComponent(message.sectionName);
  }
}

export function Discussion({ project, target, sectionId }: {
  project: ProjectDetail;
  target?: Target;
  sectionId?: string;
}) {
  const { activeCompanyId } = useAuth();
  const client = useQueryClient();
  const [body, setBody] = useState('');
  const [area, setArea] = useState(sectionId ?? '');
  const sections = project.sections ?? [];
  const selected = sections.find(s => s.id === area) ?? sections.find(s => s.name === 'system_overview') ?? sections[0];
  const canPost = ['OWNER', 'REVIEWER', 'APPROVER'].includes(project.viewerRole ?? '');
  const messages = sections.flatMap(section => (section.comments ?? [])
    .filter(comment => !target || (target.linkedEntityId === comment.linkedEntityId && target.linkedEntityType === comment.linkedEntityType))
    .map(comment => ({ ...comment, sectionName: section.name, sectionId: section.id })))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const open = messages.filter(message => !message.resolvedAt);
  const resolved = messages.filter(message => message.resolvedAt);
  const refresh = async () => {
    await Promise.all(['project', 'sections'].map(name =>
      client.invalidateQueries({queryKey: [name, project.id, activeCompanyId]})));
  };
  const post = useMutation({
    mutationFn: () => addSectionComment(project.id, { sectionId: selected.id, body: body.trim(), ...target }),
    onSuccess: async () => { setBody(''); await refresh(); },
  });
  const resolve = useMutation({
    mutationFn: (message: Message) => setCommentResolution(project.id, message.sectionId, message.id, !message.resolvedAt),
    onSuccess: refresh,
  });

  function renderMessage(message: Message) {
    return <article className="ndx-message" key={message.id}>
      <div className="ndx-between">
        <Person name={message.author?.email} label="Unknown author" />
        <small>{new Date(message.createdAt).toLocaleString()}</small>
      </div>
      <p className="whitespace-pre-wrap">{message.body}</p>
      <div className="ndx-between">
        {!target && <WorkspaceLink className="ndx-link" to={messageLink(project.id, message)}>
          {message.linkedEntityType && message.linkedEntityType !== 'SECTION' ? 'Open ' + displayLabel(message.linkedEntityType).toLowerCase() : sectionTitle(message.sectionName)}
        </WorkspaceLink>}
        {message.resolvedAt && <Status tone="success">Resolved</Status>}
        {canPost && <button className="ndx-link" disabled={resolve.isPending} onClick={() => resolve.mutate(message)}>
          {message.resolvedAt ? 'Reopen' : 'Resolve'}
        </button>}
      </div>
    </article>;
  }

  return <section className="ndx-discussion">
    <div className="ndx-between">
      <h3>{target ? 'Discussion' : 'Conversation'} {open.length > 0 && <span className="ndx-count">{open.length}</span>}</h3>
      {target && <WorkspaceLink to={`/projects/${project.id}/messages`} className="ndx-link">All messages</WorkspaceLink>}
    </div>
    {open.map(renderMessage)}
    {resolved.length > 0 && <details>
      <summary>{resolved.length} resolved {resolved.length === 1 ? 'message' : 'messages'}</summary>
      {resolved.map(renderMessage)}
    </details>}
    {!canPost && !messages.length && <p className="ndx-muted">No messages yet.</p>}
    {canPost && selected && <form className="ndx-discussion" onSubmit={event => {
      event.preventDefault();
      if (body.trim() && !post.isPending) post.mutate();
    }}>
      {!target && sections.length > 1 && <label className="ndx-field">Discussion area
        <Select value={selected.id} onChange={event => setArea(event.target.value)}>
          {sections.map(section => <option value={section.id} key={section.id}>{sectionTitle(section.name)}</option>)}
        </Select>
      </label>}
      <Textarea aria-label="Message" value={body} rows={2} placeholder="Ask a question or leave a note…"
        disabled={post.isPending} onChange={event => setBody(event.target.value)}/>
      <div className="ndx-actions">
        <Button size="sm" type="submit" disabled={!body.trim() || post.isPending}>{post.isPending ? 'Posting…' : 'Post message'}</Button>
      </div>
    </form>}
    {canPost && !selected && <p>Save a <WorkspaceLink to={`/projects/${project.id}/compliance-workspace`} className="ndx-link">project section</WorkspaceLink> to start a discussion.</p>}
    {post.isError && <p role="alert" className="ndx-notice">Could not post this message. Try again.</p>}
    {resolve.isError && <p role="alert" className="ndx-notice">Could not update the message. Try again.</p>}
  </section>;
}
