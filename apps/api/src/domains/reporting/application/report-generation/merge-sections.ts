import type { Section, SectionArtifact } from '@prisma/client';

type SectionForMerge = Pick<Section, 'name' | 'content'> & {
  artifacts?: Array<
    Pick<
      SectionArtifact,
      | 'id'
      | 'originalName'
      | 'description'
      | 'createdAt'
      | 'status'
      | 'version'
      | 'checksum'
      | 'citationKey'
      | 'reviewComment'
      | 'reviewedAt'
    >
  >;
};

export function mergeSections(
  sections: SectionForMerge[],
): Record<string, unknown> {
  return Object.fromEntries(
    sections.map((section) => {
      const content = section.content;
      const normalized: Record<string, unknown> = Array.isArray(content)
        ? { entries: content }
        : content && typeof content === 'object'
          ? { ...content }
          : { value: content };
      if (section.artifacts?.length) {
        normalized._artifacts = section.artifacts.map((artifact) => ({
          id: artifact.id,
          citation: artifact.citationKey,
          name: artifact.originalName,
          description: artifact.description,
          uploadedAt: artifact.createdAt,
          status: artifact.status,
          version: artifact.version,
          checksum: artifact.checksum,
          reviewComment: artifact.reviewComment,
          reviewedAt: artifact.reviewedAt,
        }));
      }
      return [section.name, normalized];
    }),
  );
}
