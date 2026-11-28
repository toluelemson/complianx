import type {
  DocumentDraftSection,
  DocumentVersionComparison,
} from '@complianx/contracts/ai-systems';
import type { Prisma } from '@prisma/client';
import { evidenceKey } from '../../../../platform/ai/document-output';
import { canonicalizeManifest } from '../../../reporting/application/readiness-report/compliance-package-manifest';

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function changed(a: unknown, b: unknown) {
  return canonicalizeManifest(a ?? null) !== canonicalizeManifest(b ?? null);
}

function changedKeys(a: Prisma.JsonObject, b: Prisma.JsonObject) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => changed(a[key], b[key]))
    .sort();
}

function requirementRecords(snapshot: Prisma.JsonObject) {
  return Object.fromEntries(
    (Array.isArray(snapshot.traceability) ? snapshot.traceability : []).flatMap(
      (value) => {
        const requirement = object(value);
        return typeof requirement.obligationId === 'string'
          ? [[requirement.obligationId, requirement]]
          : [];
      },
    ),
  );
}

function sectionEvidence(section: DocumentDraftSection | undefined) {
  return [
    ...new Set(
      section?.claims.flatMap(({ evidenceReferences }) =>
        evidenceReferences.map(evidenceKey),
      ),
    ),
  ].sort();
}

function sectionRequirements(section: DocumentDraftSection | undefined) {
  return {
    references:
      section?.regulatoryReferences.map(({ reference }) => reference).sort() ??
      [],
    obligations: [
      ...new Set(
        section?.claims.flatMap(({ requirementIds }) => requirementIds),
      ),
    ].sort(),
  };
}

function substantiveContent(section: DocumentDraftSection) {
  return {
    title: section.title,
    status: section.generationStatus ?? null,
    claims: section.claims,
    regulatoryReferences: section.regulatoryReferences,
    missingInformation: section.missingInformation,
    checklist: section.checklist ?? null,
  };
}

export function compareDocumentVersions(
  base: {
    version: number;
    sourceId: string | null;
    source: Prisma.JsonValue;
    sections: DocumentDraftSection[];
  },
  current: {
    version: number;
    sourceId: string | null;
    source: Prisma.JsonValue;
    sections: DocumentDraftSection[];
  },
): DocumentVersionComparison {
  const before = object(base.source);
  const after = object(current.source);
  const beforeInput = object(before.input);
  const afterInput = object(after.input);
  const beforeSections = new Map(
    base.sections.map((section) => [section.id, section]),
  );
  const afterSections = new Map(
    current.sections.map((section) => [section.id, section]),
  );
  const changedRequirementIds = changedKeys(
    requirementRecords(before),
    requirementRecords(after),
  );
  return {
    baseVersion: base.version,
    version: current.version,
    sourceSnapshotChanged: base.sourceId !== current.sourceId,
    changedProfileFields: changedKeys(
      object(beforeInput.profile),
      object(afterInput.profile),
    ),
    changedInputSections: changedKeys(
      object(beforeInput.sections),
      object(afterInput.sections),
    ),
    changedRequirementIds,
    classificationChanged: changed(
      object(before.regulatory).classificationId,
      object(after.regulatory).classificationId,
    ),
    sections: [
      ...new Set([...afterSections.keys(), ...beforeSections.keys()]),
    ].map((id) => {
      const previous = beforeSections.get(id);
      const next = afterSections.get(id);
      const priorRequirements = sectionRequirements(previous);
      const nextRequirements = sectionRequirements(next);
      return {
        id,
        title: (next ?? previous)!.title,
        change: !previous
          ? 'ADDED'
          : !next
            ? 'REMOVED'
            : changed(substantiveContent(previous), substantiveContent(next))
              ? 'CHANGED'
              : 'UNCHANGED',
        evidenceChanged: changed(
          sectionEvidence(previous),
          sectionEvidence(next),
        ),
        requirementsChanged:
          changed(priorRequirements, nextRequirements) ||
          [
            ...priorRequirements.obligations,
            ...nextRequirements.obligations,
          ].some((requirement) => changedRequirementIds.includes(requirement)),
      };
    }),
  };
}
