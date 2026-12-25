import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { FileText, Paperclip } from 'lucide-react';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { Button } from '@/shared/components/ui/button';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import {
  linkObligationEvidence,
  reviewArtifact,
  unlinkObligationEvidence,
  type ObligationEvidenceLink,
  type ProjectObligation,
} from '../api';
import { EvidenceFields } from './EvidenceUpload';
import { useEvidenceUpload } from '../hooks/useEvidenceUpload';
import { DOCUMENT_LABELS } from '../constants/documents';
import {
  evidenceCandidates,
  evidenceSuggestion,
  suggestedEvidence,
  type EvidenceCandidate,
} from '../lib/requirement-evidence';
import { evidenceState, supportingEvidence } from '../lib/requirement-workflow';
import { FileActions } from './FilePreview';

type Props = {
  project: ProjectDetail;
  requirement: ProjectObligation;
  links: ObligationEvidenceLink[];
  canReview: boolean;
  refresh: () => Promise<void>;
};

function message(error: unknown, fallback: string) {
  if (
    isAxiosError<{ message?: string }>(error) &&
    typeof error.response?.data?.message === 'string'
  ) {
    return error.response.data.message;
  }
  return fallback;
}

function AttachEvidence({
  project,
  requirement,
  candidates,
  initial,
  refresh,
  close,
}: Pick<Props, 'project' | 'requirement' | 'refresh'> & {
  candidates: EvidenceCandidate[];
  initial?: EvidenceCandidate;
  close: () => void;
}) {
  const owner = project.viewerRole === 'OWNER';
  const entry = useEvidenceUpload(project);
  const [upload, setUpload] = useState(owner && !candidates.length);
  const [selected, setSelected] = useState(initial?.id ?? '');
  const [type, setType] =
    useState<ObligationEvidenceLink['linkType']>('SUPPORTING');
  const [uploadedId, setUploadedId] = useState<string>();
  const candidate = candidates.find((item) => item.id === selected);
  const unavailable =
    type !== 'REFERENCE' &&
    candidate &&
    !['Approved', 'Needs review'].includes(candidate.state);
  const attachment = useMutation({
    mutationFn: async () => {
      let target = candidate?.target;
      if (upload && entry.file) {
        let artifactId = uploadedId;
        if (!artifactId) {
          const artifact = await entry.upload();
          artifactId = artifact.id;
          setUploadedId(artifactId);
        }
        target = { artifactId };
      }
      if (!target) throw new Error('Choose a file.');
      return linkObligationEvidence(project.id, requirement.id, {
        ...target,
        linkType: type,
      });
    },
    onSuccess: async () => {
      await refresh();
      close();
    },
  });
  const pending = attachment.isPending;
  const ready = upload
    ? entry.ready
    : candidate && !unavailable;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !ready) return;
    attachment.mutate();
  }

  return (
    <form
      className="ndx-evidence-fields ndx-inset"
      onSubmit={submit}
    >
      <div className="flex flex-wrap gap-2">
        {owner && (
          <>
            <Button
              type="button"
              size="sm"
              variant={!upload ? 'secondary' : 'ghost'}
              aria-pressed={!upload}
              disabled={pending || Boolean(uploadedId)}
              onClick={() => {
                attachment.reset();
                setUpload(false);
              }}
            >
              Reuse evidence
            </Button>
            <Button
              type="button"
              size="sm"
              variant={upload ? 'secondary' : 'ghost'}
              aria-pressed={upload}
              disabled={pending || Boolean(uploadedId)}
              onClick={() => {
                attachment.reset();
                setUpload(true);
              }}
            >
              Upload file
            </Button>
          </>
        )}
      </div>
      {uploadedId ? (
        <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
          {entry.file?.name} was uploaded. Retry the link to this requirement.
        </p>
      ) : upload ? (
        <EvidenceFields entry={entry} disabled={pending}/>
      ) : (
        <label className="grid gap-1 text-sm font-medium">
          Link existing evidence
          <Select
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value);
              attachment.reset();
            }}
            disabled={pending}
            required
          >
            <option value="">Choose a file or document</option>
            {candidates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · v{item.version} · {item.state}
              </option>
            ))}
          </Select>
          {candidate && (
            <span className="font-normal [overflow-wrap:anywhere]">
              {candidate.name} · {candidate.state}
            </span>
          )}
        </label>
      )}
      <label className="grid gap-1 text-sm font-medium">
        Evidence type
        <Select
          value={type}
          onChange={(event) => setType(event.target.value as typeof type)}
          disabled={pending}
        >
          <option value="SUPPORTING">Supporting</option>
          <option value="PRIMARY">Primary</option>
          <option value="REFERENCE">Reference only</option>
        </Select>
      </label>
      {type === 'REFERENCE' && (
        <p className="text-sm text-slate-600">
          References are for context. Approval requires supporting or primary
          evidence.
        </p>
      )}
      {unavailable && (
        <p className="text-sm text-amber-900">
          Use a current file for review or link this item as a reference.
        </p>
      )}
      {attachment.isError && (
        <p role="alert" className="text-sm text-rose-700">
          {message(
            attachment.error,
            uploadedId
              ? 'Could not link the uploaded file. Try again.'
              : 'Could not attach the file. Try again.',
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => {
            if (uploadedId) void refresh();
            close();
          }}
        >
          {uploadedId ? 'Keep in library' : 'Cancel'}
        </Button>
        <Button type="submit" size="sm" disabled={!ready || pending}>
          {pending
            ? 'Attaching…'
            : uploadedId
              ? 'Retry link'
              : upload
                ? 'Upload and link'
                : 'Link evidence'}
        </Button>
      </div>
    </form>
  );
}

export function EvidenceReview({
  artifactId, refresh, comment: initialComment, status: currentStatus,
}: {
  artifactId: string;
  status?: string;
  comment?: string | null;
  refresh: () => Promise<void>;
}) {
  const [comment, setComment] = useState(initialComment ?? '');
  const review = useMutation({
    mutationFn: (status: 'APPROVED' | 'REJECTED' | 'PENDING') =>
      reviewArtifact({
        artifactId,
        status,
        comment: comment.trim() || undefined,
      }),
    onSuccess: refresh,
  });
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer font-semibold">
        Review evidence
      </summary>
      <label className="mt-2 grid gap-1">
        Review notes
        <Textarea
          rows={2}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
        />
      </label>
      <p className="mt-1 text-xs text-slate-600">
        Add a reason if you reject this file.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={review.isPending || !comment.trim()}
          onClick={() => review.mutate('REJECTED')}
        >
          Reject evidence
        </Button>
        <Button
          size="sm"
          disabled={review.isPending}
          onClick={() => review.mutate('APPROVED')}
        >
          Approve evidence
        </Button>
        {currentStatus && currentStatus !== 'PENDING' && <Button variant="outline" size="sm" disabled={review.isPending} onClick={() => review.mutate('PENDING')}>Return to pending</Button>}
      </div>
      {review.isError && (
        <p role="alert" className="mt-1 text-rose-700">
          {message(review.error, 'Could not save your decision. Try again.')}
        </p>
      )}
    </details>
  );
}

export function RequirementEvidence({
  project,
  requirement,
  links,
  canReview,
  refresh,
}: Props) {
  const allowed = canReview || project.viewerRole === 'OWNER';
  const [attaching, setAttaching] = useState(false);
  const [unlinkId, setUnlinkId] = useState('');
  const [saved, setSaved] = useState('');
  const candidates = evidenceCandidates(project, links);
  const support = supportingEvidence(links);
  const suggestion = support.ready
    ? undefined
    : suggestedEvidence(requirement.obligation, candidates);
  const unlink = useMutation({
    mutationFn: (id: string) =>
      unlinkObligationEvidence(project.id, requirement.id, id),
    onSuccess: async () => {
      await refresh();
      setUnlinkId('');
      setSaved('Evidence unlinked.');
    },
  });

  return (
    <section className="ndx-detail-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-900">Evidence</h3>
        {allowed &&
          !attaching &&
          (project.viewerRole === 'OWNER' || candidates.length > 0) && (
            <Button
              size="sm"
              variant={support.ready ? 'outline' : 'default'}
              onClick={() => {
                setSaved('');
                setAttaching(true);
              }}
            >
              <Paperclip size={16} />
              Attach evidence
            </Button>
          )}
      </div>
      {!support.ready && (
        <div className="text-sm text-slate-600">
          <p className="font-medium text-slate-800">Suggested evidence</p>
          <p>{evidenceSuggestion(requirement.obligation)}</p>
          {suggestion && !attaching && (
            <p className="mt-2 [overflow-wrap:anywhere]">
              In this project · <strong>{suggestion.name}</strong> · v
              {suggestion.version}
            </p>
          )}
        </div>
      )}
      {links.length > 0 && (
        <ul className="space-y-2">
          {links.map((link) => {
            const state = evidenceState(link);
            const file = link.artifact ?? link.document;
            const name =
              link.artifact?.originalName ??
              (link.document &&
                (DOCUMENT_LABELS[link.document.type] ?? link.document.type)) ??
              'Linked evidence';
            return (
              <li
                key={link.id}
                className="ndx-inset"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium">
                      <FileText size={16} className="shrink-0" />
                      {link.artifact ? <WorkspaceLink className="ndx-link" to={`/projects/${project.id}/evidence#evidence-${link.artifact.id}`}>{name}</WorkspaceLink> : name}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      {link.linkType === 'REFERENCE'
                        ? 'Reference only'
                        : link.linkType === 'PRIMARY'
                          ? 'Primary'
                          : 'Supporting'}{' '}
                      · {state}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {file && <FileActions file={file} name={name}/>}
                    {allowed && unlinkId !== link.id && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setUnlinkId(link.id);
                          unlink.reset();
                        }}
                      >
                        Remove link
                      </Button>
                    )}
                  </div>
                </div>
                {link.artifact?.reviewComment && (
                  <p className="mt-2 text-slate-600">
                    {link.artifact.reviewComment}
                  </p>
                )}
                {unlinkId === link.id && (
                  <div className="mt-2 space-y-2">
                    <p>
                      Remove this link? The file stays in the evidence library.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={unlink.isPending}
                        onClick={() => setUnlinkId('')}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={unlink.isPending}
                        onClick={() => unlink.mutate(link.id)}
                      >
                        Confirm removal
                      </Button>
                    </div>
                    {unlink.isError && (
                      <p role="alert" className="text-rose-700">
                        Could not remove the link. Try again.
                      </p>
                    )}
                  </div>
                )}
                {canReview && link.artifact && state === 'Needs review' && (
                  <EvidenceReview
                    artifactId={link.artifact.id}
                    refresh={refresh}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {attaching && (
        <AttachEvidence
          project={project}
          requirement={requirement}
          candidates={candidates}
          initial={suggestion}
          refresh={async () => {
            await refresh();
            setSaved('Evidence linked.');
          }}
          close={() => setAttaching(false)}
        />
      )}
      {saved && (
        <p role="status" className="text-sm text-emerald-800">
          {saved}
        </p>
      )}
      {!allowed && !support.ready && (
        <p className="text-sm text-slate-600">
          The project owner can upload evidence here.
        </p>
      )}
      {allowed &&
        project.viewerRole !== 'OWNER' &&
        !candidates.length &&
        !support.ready && (
          <p className="text-sm text-slate-600">
            Ask the project owner to upload a file for review.
          </p>
        )}
    </section>
  );
}
