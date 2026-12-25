import type { ObligationEvidenceLink } from '../api';

type Requirement = {
  approvalState: string;
  status: string;
};

export function evidenceState(link: ObligationEvidenceLink, now = Date.now()) {
  const { artifact, document } = link;
  if (artifact) {
    if (artifact.expiresAt && Date.parse(artifact.expiresAt) <= now)
      return 'Expired';
    if (artifact.validFrom && Date.parse(artifact.validFrom) > now)
      return 'Not yet valid';
    if (artifact.status === 'REJECTED') return 'Rejected';
    if (
      artifact.status === 'APPROVED' &&
      artifact.reviewedById &&
      artifact.reviewedAt
    )
      return 'Approved';
    return 'Needs review';
  }
  if (document?.lifecycleStatus !== 'CURRENT') return 'Outdated';
  return document.approvalState === 'APPROVED' ? 'Approved' : 'Draft';
}

export function supportingEvidence(evidence: ObligationEvidenceLink[]) {
  const links = evidence.filter((link) => link.linkType !== 'REFERENCE');
  const now = Date.now();
  const states = links.map((link) => evidenceState(link, now));
  const approvedCount = states.filter((state) => state === 'Approved').length;
  const pending = states.includes('Needs review');
  return { links, approvedCount, pending, ready: pending || approvedCount > 0 };
}

export function summarizeRequirementWorkflow(
  requirement: Requirement,
  evidence: ObligationEvidenceLink[],
) {
  const {
    links: relevant,
    approvedCount,
    pending,
    ready,
  } = supportingEvidence(evidence);

  if (requirement.status === 'NOT_APPLICABLE') {
    return {
      evidenceLabel: 'Not required',
      reviewLabel: 'Not required',
      action: 'View basis',
    };
  }
  if (!relevant.length) {
    return {
      evidenceLabel: 'Missing',
      reviewLabel: 'Cannot start',
      action: 'Add evidence',
    };
  }
  if (!ready) {
    return {
      evidenceLabel: `${relevant.length} linked`,
      reviewLabel: relevant.some((link) => link.artifact?.status === 'REJECTED')
        ? 'Changes requested'
        : 'Needs current evidence',
      action: 'Replace evidence',
    };
  }
  if (pending && !approvedCount) {
    return {
      evidenceLabel: `${relevant.length} linked`,
      reviewLabel: 'Needs review',
      action: 'Review evidence',
    };
  }
  if (requirement.approvalState !== 'APPROVED') {
    return {
      evidenceLabel: `${approvedCount} approved`,
      reviewLabel: 'Evidence reviewed',
      action: 'Record human decision',
    };
  }
  return {
    evidenceLabel: `${approvedCount} approved`,
    reviewLabel: 'Human approved',
    action: 'Check package',
  };
}
