import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type {
  DocumentClaimDecision,
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentFileFormat,
  DocumentItem,
  DocumentPassageReference,
  DocumentTraceability,
} from '@complianx/contracts/ai-systems';
import { Button } from '@/shared/components/ui/button';
import {
  approveDocument,
  compareDocumentVersions,
  getDocumentTraceability,
  regenerateProjectDocument,
  rejectDocument,
  reviewDocumentClaim,
  submitDocumentReview,
} from '../api';

type Version = Pick<
  DocumentItem,
  | 'id'
  | 'version'
  | 'type'
  | 'formats'
  | 'approvalState'
  | 'lifecycleStatus'
  | 'frameworkKey'
  | 'regulatoryContentVersion'
>;
const label = (value: string) => value.toLowerCase().replaceAll('_', ' ');
const selectClass =
  'w-full rounded-md border border-slate-300 bg-white p-2 text-sm';
const decisions: Record<DocumentClaimDecision, string> = {
  SUPPORTED: 'Supported',
  PARTIALLY_SUPPORTED: 'Partially supported',
  UNSUPPORTED: 'Unsupported',
};

function samePassage(a: DocumentPassageReference, b: DocumentPassageReference) {
  return (
    a.artifactId === b.artifactId &&
    a.version === b.version &&
    a.citationKey === b.citationKey &&
    a.passageId === b.passageId
  );
}

function errorMessage(error: unknown) {
  const message = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data?.message;
  return typeof message === 'string'
    ? message
    : 'The document change could not be saved.';
}

export function DocumentReviewPanel({
  document,
  versions,
  projectId,
  companyId,
  isOwner,
  canReview,
  onDownload,
}: {
  document: Version;
  versions: Version[];
  projectId: string;
  companyId: string | null | undefined;
  isOwner: boolean;
  canReview: boolean;
  onDownload(format: DocumentFileFormat): void;
}) {
  const client = useQueryClient();
  const [sectionId, setSectionId] = useState('');
  const [baseId, setBaseId] = useState('');
  const [claimId, setClaimId] = useState('');
  const [reference, setReference] = useState<DocumentPassageReference | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const traceKey = ['document-traceability', companyId, document.id];
  const trace = useQuery({
    queryKey: traceKey,
    queryFn: () => getDocumentTraceability(document.id),
  });
  const section =
    trace.data?.sections.find(({ id }) => id === sectionId) ??
    trace.data?.sections[0];
  const claim = section?.claims.find(({ id }) => id === claimId);
  const cited =
    reference &&
    trace.data?.evidence.find((item) => samePassage(reference, item));
  const comparison = useQuery({
    queryKey: ['document-version-comparison', companyId, document.id, baseId],
    enabled: Boolean(baseId),
    queryFn: () => compareDocumentVersions(document.id, baseId),
  });
  const lifecycle = useMutation({
    mutationFn: (action: 'submit' | 'approve' | 'corrections') =>
      action === 'submit'
        ? submitDocumentReview(document.id)
        : action === 'approve'
          ? approveDocument(document.id)
          : rejectDocument(document.id),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: ['documents', projectId, companyId],
      });
      void client.invalidateQueries({ queryKey: ['projects', companyId] });
      void client.invalidateQueries({ queryKey: ['package-readiness', projectId, companyId] });
      void client.invalidateQueries({ queryKey: ['project-workflow-summary', projectId, companyId] });
    },
  });
  const revision = useMutation({
    mutationFn: ({
      sectionId,
      replacement,
    }: {
      sectionId: string;
      replacement?: string;
    }) =>
      regenerateProjectDocument(projectId, document.id, sectionId, replacement),
    onSuccess: () => {
      setEditing(false);
      void client.invalidateQueries({
        queryKey: ['document-generation-runs', projectId, companyId],
      });
    },
  });
  const review = useMutation({
    mutationFn: (value: {
      claimId: string;
      decision: DocumentClaimDecision;
      note: string;
    }) =>
      reviewDocumentClaim(
        document.id,
        value.claimId,
        value.decision,
        value.note,
      ),
    onSuccess: () => {
      setClaimId('');
      void client.invalidateQueries({ queryKey: traceKey });
    },
  });
  const current = (document.lifecycleStatus ?? 'CURRENT') === 'CURRENT';
  const state = document.approvalState ?? 'DRAFT';
  const reviewable = current && (state === 'DRAFT' || state === 'IN_REVIEW');
  const history = versions.filter(
    (version) => version.type === document.type && version.id !== document.id,
  );
  const changeSection = (id: string) => {
    setSectionId(id);
    setReference(null);
    setClaimId('');
    setEditing(false);
    revision.reset();
  };

  return (
    <div className="space-y-4 text-sm text-slate-700">
      <div>
        <p className="font-semibold text-slate-950">
          Version {document.version ?? 1} · {label(state)}
        </p>
        {document.frameworkKey && (
          <p>
            {document.frameworkKey}
            {document.regulatoryContentVersion
              ? ` · ${document.regulatoryContentVersion}`
              : ''}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {(document.formats ?? ['pdf']).map((format) => (
          <Button
            key={format}
            size="sm"
            variant="outline"
            onClick={() => onDownload(format)}
          >
            Download {format.toUpperCase()}
          </Button>
        ))}
        <Link
          className="self-center font-medium text-slate-900 underline"
          to={`/projects/${projectId}/compliance-package`}
        >
          Audit packages
        </Link>
      </div>
      {current && (
        <div className="flex flex-wrap gap-2">
          {isOwner && state === 'DRAFT' && (
            <Button
              size="sm"
              variant="outline"
              disabled={lifecycle.isPending}
              onClick={() => lifecycle.mutate('submit')}
            >
              Submit for review
            </Button>
          )}
          {canReview && reviewable && (
            <Button
              size="sm"
              disabled={lifecycle.isPending}
              onClick={() => lifecycle.mutate('approve')}
            >
              Approve version
            </Button>
          )}
          {canReview && state === 'IN_REVIEW' && (
            <Button
              size="sm"
              variant="outline"
              disabled={lifecycle.isPending}
              onClick={() => lifecycle.mutate('corrections')}
            >
              Request corrections
            </Button>
          )}
        </div>
      )}
      {lifecycle.isError && (
        <p role="alert" className="text-rose-700">
          {errorMessage(lifecycle.error)}
        </p>
      )}
      {!!history.length && (
        <label className="block space-y-1">
          <span className="font-medium text-slate-900">Compare versions</span>
          <select
            className={selectClass}
            value={baseId}
            onChange={(event) => setBaseId(event.target.value)}
          >
            <option value="">Choose a version</option>
            {history.map((version) => (
              <option key={version.id} value={version.id}>
                Version {version.version ?? 1} ·{' '}
                {label(version.approvalState ?? 'DRAFT')}
              </option>
            ))}
          </select>
        </label>
      )}
      {comparison.isFetching && <p role="status">Comparing versions…</p>}
      {comparison.isError && (
        <p role="alert" className="text-rose-700">
          Comparison unavailable.
        </p>
      )}
      {comparison.data && (
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="font-medium">
            Version {comparison.data.baseVersion} to {comparison.data.version}
          </p>
          {comparison.data.sourceSnapshotChanged && (
            <p>Captured inputs changed.</p>
          )}
          {comparison.data.classificationChanged && (
            <p>Recorded classification changed.</p>
          )}
          {!!comparison.data.changedProfileFields.length && (
            <p>
              Profile fields changed ·{' '}
              {comparison.data.changedProfileFields.join(', ')}
            </p>
          )}
          {!!comparison.data.changedInputSections.length && (
            <p>
              Project sections changed ·{' '}
              {comparison.data.changedInputSections.join(', ')}
            </p>
          )}
          {!!comparison.data.changedRequirementIds.length && (
            <p>
              {comparison.data.changedRequirementIds.length} requirement records
              changed.
            </p>
          )}
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {comparison.data.sections.map((item) => (
              <li key={item.id}>
                {item.title} · {label(item.change)}
                {item.evidenceChanged ? ' · evidence changed' : ''}
                {item.requirementsChanged ? ' · requirements changed' : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {trace.isPending && <p role="status">Loading sections…</p>}
      {trace.isError && (
        <p role="alert" className="text-rose-700">
          Unable to load sections for this version.
        </p>
      )}
      {trace.isSuccess && !section && (
        <p>Section details were unavailable for this version.</p>
      )}
      {section && trace.data && (
        <section className="space-y-3">
          <label className="block space-y-1">
            <span className="font-medium text-slate-900">Section</span>
            <select
              className={selectClass}
              value={section.id}
              onChange={(event) => changeSection(event.target.value)}
            >
              {trace.data.sections.map(({ id, title }, index) => (
                <option key={id} value={id}>
                  {index + 1}. {title}
                </option>
              ))}
            </select>
          </label>
          <p>
            {section.checklist
              ? `Evidence coverage · ${label(section.checklist.evidenceStatus)}`
              : `${section.claims.filter(({ evidenceReferences }) => evidenceReferences.length).length} claims with citations`}
          </p>
          {section.regulatoryReferences.length > 0 && (
            <p>
              Recorded references ·{' '}
              {section.regulatoryReferences
                .map(({ reference }) => reference)
                .join(', ')}
            </p>
          )}
          {isOwner && current && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={revision.isPending}
                onClick={() => revision.mutate({ sectionId: section.id })}
              >
                Regenerate section
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={revision.isPending}
                onClick={() => {
                  setText(section.claims.map(({ text }) => text).join('\n\n'));
                  setEditing(true);
                }}
              >
                Edit section
              </Button>
            </div>
          )}
          {editing && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (text.trim() && text.length <= 4000)
                  revision.mutate({
                    sectionId: section.id,
                    replacement: text.trim(),
                  });
              }}
            >
              <label className="block space-y-1">
                Replacement text
                <textarea
                  className={selectClass}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={6}
                  maxLength={4000}
                  required
                />
              </label>
              <p>
                Edits become an unverified assertion in a new draft. Reviewers
                will need to assess it.
              </p>
              <Button
                size="sm"
                type="submit"
                disabled={
                  !text.trim() || text.length > 4000 || revision.isPending
                }
              >
                Save as new draft
              </Button>{' '}
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => setEditing(false)}
              >
                Cancel edit
              </Button>
            </form>
          )}
          {revision.isSuccess && (
            <p role="status">
              Revision queued.{' '}
              <Link
                className="underline"
                to={`/projects/${projectId}/compliance-workspace?section=review_generate#documents-panel`}
              >
                View generation progress
              </Link>
            </p>
          )}
          {revision.isError && (
            <p role="alert" className="text-rose-700">
              {errorMessage(revision.error)}
            </p>
          )}
          {!!section.missingInformation.length && (
            <div>
              <h3 className="font-semibold text-slate-900">
                Missing information
              </h3>
              <ul className="list-disc space-y-1 pl-5">
                {section.missingInformation.map((gap, index) => (
                  <li key={index}>{gap.description}</li>
                ))}
              </ul>
            </div>
          )}
          {section.claims.map((item) => {
            const decision = trace.data.decisions.find(
              (record) => record.claimId === item.id,
            );
            return (
              <article
                key={item.id}
                className="space-y-2 rounded-lg border border-slate-200 p-3"
              >
                <p>{item.text}</p>
                <p className="text-xs text-slate-600">
                  {label(item.claimType)} ·{' '}
                  {decision ? decisions[decision.decision] : 'Awaiting review'}
                </p>
                {decision && <p className="text-xs">{decision.note}</p>}
                {item.evidenceReferences.map((item, index) => (
                  <button
                    type="button"
                    key={index}
                    className="mr-2 text-left text-xs font-medium text-sky-800 underline"
                    onClick={() => setReference(item)}
                  >
                    {item.citationKey} v{item.version}
                  </button>
                ))}
                {canReview && reviewable && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      review.reset();
                      setClaimId(item.id);
                    }}
                  >
                    Review claim
                  </Button>
                )}
              </article>
            );
          })}
          {reference &&
            (cited ? (
              <CitationDetails
                passage={cited}
                trace={trace.data}
                section={section}
              />
            ) : (
              <p role="status">The saved passage is unavailable.</p>
            ))}
          {claim && (
            <ClaimDecisionForm
              key={claim.id}
              busy={review.isPending}
              onSubmit={(decision, note) =>
                review.mutate({ claimId: claim.id, decision, note })
              }
            />
          )}
          {review.isError && (
            <p role="alert" className="text-rose-700">
              {errorMessage(review.error)}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function CitationDetails({
  passage,
  trace,
  section,
}: {
  passage: DocumentEvidencePassage;
  trace: DocumentTraceability;
  section: DocumentDraftSection;
}) {
  const linked = trace.requirements.filter(
    ({ obligationId, sourceSnapshotId }) =>
      passage.requirementIds.includes(obligationId) &&
      (!section.sourceSnapshotId ||
        !sourceSnapshotId ||
        section.sourceSnapshotId === sourceSnapshotId),
  );
  return (
    <section
      aria-label="Citation details"
      className="space-y-1 rounded-lg border border-sky-200 bg-sky-50 p-3"
    >
      <h3 className="break-all font-semibold text-slate-900">
        {passage.originalName} · v{passage.version}
      </h3>
      <p>
        {passage.location} · {label(passage.reviewStatus)} at generation
      </p>
      <blockquote className="border-l-2 border-sky-300 pl-3">
        {passage.text}
      </blockquote>
      <p>Source · {passage.source ?? 'Uploaded evidence'}</p>
      {passage.provenanceNote && <p>{passage.provenanceNote}</p>}
      {passage.uploadedAt && (
        <p>Uploaded {new Date(passage.uploadedAt).toLocaleDateString()}</p>
      )}
      {passage.reviewedAt && (
        <p>Reviewed {new Date(passage.reviewedAt).toLocaleDateString()}</p>
      )}
      <p>Extracted {new Date(passage.extractedAt).toLocaleDateString()}</p>
      <p>
        Linked requirements ·{' '}
        {linked.length
          ? linked
              .map(({ legalReference, title }) =>
                [legalReference, title].filter(Boolean).join(' · '),
              )
              .join(' · ')
          : 'None recorded'}
      </p>
    </section>
  );
}

function ClaimDecisionForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit(decision: DocumentClaimDecision, note: string): void;
}) {
  const [decision, setDecision] =
    useState<DocumentClaimDecision>('UNSUPPORTED');
  const [note, setNote] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (note.trim()) onSubmit(decision, note.trim());
  };
  return (
    <form
      aria-label="Claim review"
      className="space-y-2 rounded-lg border border-slate-200 p-3"
      onSubmit={submit}
    >
      <label className="block space-y-1">
        Support decision
        <select
          className={selectClass}
          value={decision}
          onChange={(event) =>
            setDecision(event.target.value as DocumentClaimDecision)
          }
        >
          {Object.entries(decisions).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        Reviewer note
        <textarea
          className={selectClass}
          rows={2}
          required
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <Button size="sm" type="submit" disabled={busy || !note.trim()}>
        Save claim decision
      </Button>
    </form>
  );
}
