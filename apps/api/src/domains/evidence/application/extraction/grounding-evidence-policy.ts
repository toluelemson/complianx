export function validGroundingEvidence(
  artifact: {
    projectId: string;
    status: string;
    reviewedAt: Date | null;
    reviewedById: string | null;
    expiresAt: Date | null;
    validFrom: Date | null;
  },
  projectId: string,
  now: Date,
) {
  return (
    artifact.projectId === projectId &&
    artifact.status === 'APPROVED' &&
    Boolean(artifact.reviewedAt && artifact.reviewedById) &&
    (!artifact.expiresAt || artifact.expiresAt > now) &&
    (!artifact.validFrom || artifact.validFrom <= now)
  );
}
