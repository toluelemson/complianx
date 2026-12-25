import { describe, expect, it } from 'vitest';
import type { ObligationEvidenceLink } from '../api';
import {
  supportingEvidence,
  summarizeRequirementWorkflow,
} from './requirement-workflow';

const requirement = { status: 'IN_PROGRESS', approvalState: 'DRAFT' };

function artifact(
  status: 'PENDING' | 'APPROVED' | 'REJECTED',
): ObligationEvidenceLink {
  return {
    id: `link-${status}`,
    linkType: 'PRIMARY',
    artifact: {
      id: `artifact-${status}`,
      originalName: 'policy.pdf',
      citationKey: 'E-1',
      status,
      version: 2,
      reviewedById: status === 'APPROVED' ? 'reviewer-1' : null,
      reviewedAt: status === 'APPROVED' ? '2026-01-01T10:00:00Z' : null,
    },
  };
}

describe('requirement workflow summary', () => {
  it('requires a current file with a recorded human review or a current approved document', () => {
    const approved = artifact('APPROVED');
    const links: ObligationEvidenceLink[] = [
      {
        ...approved,
        artifact: { ...approved.artifact!, expiresAt: '2020-01-01' },
      },
      {
        ...approved,
        artifact: { ...approved.artifact!, validFrom: '2099-01-01' },
      },
      { ...approved, artifact: { ...approved.artifact!, reviewedById: null } },
      { ...approved, linkType: 'REFERENCE' },
      {
        id: 'old',
        linkType: 'SUPPORTING',
        document: {
          id: 'doc-1',
          type: 'model_card',
          createdAt: '2026-01-01',
          lifecycleStatus: 'SUPERSEDED',
          approvalState: 'APPROVED',
        },
      },
    ];
    expect(supportingEvidence(links).approvedCount).toBe(0);
    expect(supportingEvidence([...links, approved]).approvedCount).toBe(1);
  });
  it('directs a missing-evidence requirement to add proof', () => {
    expect(summarizeRequirementWorkflow(requirement, [])).toEqual({
      evidenceLabel: 'Missing',
      reviewLabel: 'Cannot start',
      action: 'Add evidence',
    });
  });

  it('keeps rejected evidence ahead of approval actions', () => {
    expect(
      summarizeRequirementWorkflow(requirement, [artifact('REJECTED')]),
    ).toMatchObject({
      reviewLabel: 'Changes requested',
      action: 'Replace evidence',
    });
  });

  it('requires evidence review before a human requirement decision', () => {
    expect(
      summarizeRequirementWorkflow(requirement, [artifact('PENDING')]),
    ).toMatchObject({ reviewLabel: 'Needs review', action: 'Review evidence' });
    expect(
      summarizeRequirementWorkflow(requirement, [artifact('APPROVED')]),
    ).toMatchObject({ action: 'Record human decision' });
  });

  it('moves a human-approved requirement to package verification', () => {
    expect(
      summarizeRequirementWorkflow(
        { ...requirement, approvalState: 'APPROVED' },
        [artifact('APPROVED')],
      ),
    ).toMatchObject({ reviewLabel: 'Human approved', action: 'Check package' });
  });

  it('does not treat a reference-only link as compliance evidence', () => {
    expect(
      summarizeRequirementWorkflow(requirement, [
        { id: 'reference', linkType: 'REFERENCE' },
      ]),
    ).toMatchObject({ evidenceLabel: 'Missing', action: 'Add evidence' });
  });
});
