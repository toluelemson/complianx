import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useAuth } from '@/app/providers/AuthContext';
import { Input } from '@/shared/components/ui/input';
import { Textarea } from '@/shared/components/ui/textarea';
import { Button } from '@/shared/components/ui/button';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { reviewClassification, type PreliminaryClassification } from '../api';

export function ProjectClassificationReview({
  projectId,
  project,
  result,
}: {
  projectId: string;
  project?: ProjectDetail;
  result: PreliminaryClassification;
}) {
  const { user, activeCompanyId } = useAuth();
  const client = useQueryClient();
  const [override, setOverride] = useState(false);
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const canReview =
    project?.viewerRole === 'REVIEWER' ||
    project?.viewerRole === 'APPROVER' ||
    user?.companies?.some(
      (membership) =>
        membership.companyId === activeCompanyId && membership.role === 'ADMIN',
    );
  const review = useMutation({
    mutationFn: (input: Parameters<typeof reviewClassification>[2]) =>
      reviewClassification(projectId, result.id, input),
    onSuccess: async () => {
      setOverride(false);
      await Promise.all([
        client.invalidateQueries({
          queryKey: ['preliminaryClassification', projectId, activeCompanyId],
        }),
        client.invalidateQueries({
          queryKey: ['project-workflow-summary', projectId, activeCompanyId],
        }),
      ]);
      toast.success('Classification review saved');
    },
    onError: () => toast.error('Unable to save classification review'),
  });

  if (!project || !canReview || result.reviewStatus !== 'PENDING') return null;

  function submitOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!category.trim() || !reason.trim()) return;
    review.mutate({
      status: 'OVERRIDDEN',
      overrideCategory: category.trim(),
      reason: reason.trim(),
    });
  }

  return (
    <section className="ndx-assessment-block">
      <h3>
        Record classification review
      </h3>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          size="sm"
          disabled={review.isPending}
          onClick={() => review.mutate({ status: 'REVIEWED' })}
        >
          Mark reviewed
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={review.isPending}
          aria-expanded={override}
          onClick={() => setOverride(!override)}
        >
          Override result
        </Button>
      </div>
      {override && (
        <form className="mt-3 grid gap-3" onSubmit={submitOverride}>
          <label className="ndx-field">
            Classification category
            <Input
              disabled={review.isPending}
              required
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            />
          </label>
          <label className="ndx-field">
            Reason for override
            <Textarea
              disabled={review.isPending}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            className="justify-self-start"
            disabled={review.isPending || !reason.trim() || !category.trim()}
          >
            Save override
          </Button>
        </form>
      )}
    </section>
  );
}
