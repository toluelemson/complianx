import type { DocumentEvidencePassage } from '@complianx/contracts/ai-systems';
import type { ExtractedArtifact } from '../../../evidence/application/extraction/evidence-extraction.service';
import type { DocumentRegulatoryContext } from '../../../../platform/ai/document-output';
import type { DocumentSectionContext } from '../../../../platform/ai/llm.service';

const sectionSources: Array<[RegExp, string[]]> = [
  [/data|input|transparency|ethic/i, ['system_overview', 'data_governance']],
  [
    /risk|mitigat|control|monitor|metric|performance|robust|measure/i,
    ['risk_assessment', 'monitoring', 'model_info'],
  ],
  [/model|develop|validation|test/i, ['model_info', 'data_governance']],
  [
    /oversight|govern|review|audit/i,
    ['human_oversight', 'monitoring', 'data_governance'],
  ],
  [
    /overview|use|map|limit|summary|conclusion/i,
    ['system_overview', 'risk_assessment'],
  ],
];

export type ScopedObligation = {
  id: string;
  evidence: Array<{ artifactId: string | null }>;
};

const tokens = (text: string) =>
  new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
function overlap(a: Set<string>, b: Set<string>) {
  let score = 0;
  for (const token of a) if (b.has(token)) score++;
  return score;
}

export function evidencePassageIndex(
  artifacts: ExtractedArtifact[],
  obligations: ScopedObligation[],
): DocumentEvidencePassage[] {
  const linked = new Map<string, Set<string>>();
  for (const obligation of obligations) {
    for (const { artifactId } of obligation.evidence) {
      if (artifactId) {
        const ids = linked.get(artifactId) ?? new Set<string>();
        ids.add(obligation.id);
        linked.set(artifactId, ids);
      }
    }
  }
  return artifacts.flatMap(
    ({
      passages,
      artifactId,
      version,
      citationKey,
      originalName,
      checksum,
      reviewStatus,
      extractedAt,
    }) =>
      passages.map(({ id, location, text }) => ({
        artifactId,
        version,
        citationKey,
        originalName,
        checksum,
        reviewStatus,
        extractedAt,
        passageId: id,
        location,
        text,
        requirementIds: [...(linked.get(artifactId) ?? [])],
      })),
  );
}

export function focusReportSection(
  title: string,
  profile: Record<string, unknown>,
  sectionContent: Record<string, unknown>,
  regulatory: DocumentRegulatoryContext,
  artifacts: ExtractedArtifact[],
  passages: DocumentEvidencePassage[],
): DocumentSectionContext {
  const keys = new Set(
    sectionSources
      .filter(([pattern]) => pattern.test(title))
      .flatMap(([, keys]) => keys),
  );
  if (!keys.size) keys.add('system_overview');
  const facts = Object.fromEntries(
    [...keys].flatMap((key) =>
      key in sectionContent ? [[key, sectionContent[key]]] : [],
    ),
  );
  const query = tokens(`${title} ${[...keys].join(' ')}`);
  const titleTokens = tokens(title);
  const relevantObligations = regulatory.obligations.filter(
    (item) =>
      overlap(
        titleTokens,
        tokens(`${item.title} ${item.applicabilityReason ?? ''}`),
      ) > 0,
  );
  const relevantIds = new Set(relevantObligations.map(({ id }) => id));
  const sections = new Map(
    artifacts.map((artifact) => [artifact.artifactId, artifact.sectionName]),
  );
  const ranking = passages
    .map((passage, index) => ({
      passage,
      index,
      score:
        overlap(query, tokens(`${passage.originalName} ${passage.text}`)) +
        (keys.has(sections.get(passage.artifactId) ?? '') ? 5 : 0) +
        (passage.requirementIds.some((id) => relevantIds.has(id)) ? 10 : 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const used = new Map<string, number>();
  const relevantEvidence: DocumentEvidencePassage[] = [];
  for (const { passage } of ranking) {
    const count = used.get(passage.artifactId) ?? 0;
    if (count >= 2) continue;
    relevantEvidence.push(passage);
    used.set(passage.artifactId, count + 1);
    if (relevantEvidence.length === 5) break;
  }
  const includeIds = new Set([
    ...relevantIds,
    ...relevantEvidence.flatMap((passage) => passage.requirementIds),
  ]);
  return {
    input: {
      profile,
      sections: facts,
      evidenceGap:
        relevantEvidence.length === 0
          ? 'No relevant approved passage was available for this section.'
          : null,
    },
    regulatory: {
      ...regulatory,
      obligations: regulatory.obligations.filter(({ id }) =>
        includeIds.has(id),
      ),
    },
    evidence: relevantEvidence,
  };
}
