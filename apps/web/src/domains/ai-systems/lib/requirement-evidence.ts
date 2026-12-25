import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import type { ObligationEvidenceLink, ProjectObligation } from '../api';
import { DOCUMENT_LABELS } from '../constants/documents';
import { evidenceState } from './requirement-workflow';

type Requirement = ProjectObligation['obligation'];

const suggestions: Record<string, string> = {
  'provider-governance':
    'A current risk register and the reviewed technical documentation.',
  'deployer-oversight':
    'The oversight procedure and a record of operator training.',
  'importer-controls':
    'A supplier declaration and the importer’s verification record.',
  'transparency-notice':
    'The notice shown to users and a test record showing when it appears.',
  'gpai-documentation':
    'The model documentation and a record of how it is used in this system.',
};

export function evidenceSuggestion(requirement: Requirement) {
  const hint = suggestions[requirement.key ?? ''];
  if (hint) return hint;
  if (
    Array.isArray(requirement.architectureElements) &&
    requirement.architectureElements.length
  ) {
    return (
      'Records showing how these controls work: ' +
      requirement.architectureElements.join(', ') +
      '.'
    );
  }
  return 'A policy, procedure or test result that demonstrates how this requirement is met.';
}

export function evidenceCandidates(
  project: ProjectDetail,
  links: ObligationEvidenceLink[],
) {
  const artifacts = (project.sections ?? [])
    .flatMap((section) => section.artifacts ?? [])
    .filter((file) => !links.some((link) => link.artifact?.id === file.id))
    .map((file) => ({
      id: file.id,
      name: file.originalName,
      version: file.version,
      target: { artifactId: file.id },
      state: evidenceState({
        id: file.id,
        linkType: 'SUPPORTING',
        artifact: { ...file, reviewedById: file.reviewedBy?.id },
      }),
      description: [file.description, file.source].filter(Boolean).join(' '),
    }));
  const documents = (project.documents ?? [])
    .filter((doc) => !links.some((link) => link.document?.id === doc.id))
    .map((doc) => ({
      id: doc.id,
      name: DOCUMENT_LABELS[doc.type] ?? doc.type,
      version: doc.version ?? 1,
      target: { documentId: doc.id },
      state: evidenceState({
        id: doc.id,
        linkType: 'SUPPORTING',
        document: doc,
      }),
      description: '',
    }));
  return [...artifacts, ...documents];
}

export type EvidenceCandidate = ReturnType<typeof evidenceCandidates>[number];

export function suggestedEvidence(
  requirement: Requirement,
  candidates: EvidenceCandidate[],
) {
  const elements = Array.isArray(requirement.architectureElements)
    ? requirement.architectureElements
    : [];
  const tokens = [requirement.title, ...elements]
    .join(' ')
    .toLowerCase()
    .split(/\W+/)
    .filter(
      (word) =>
        word.length >= 5 &&
        ![
          'documentation',
          'system',
          'people',
          'controls',
          'technical',
          'management',
        ].includes(word),
    );
  return candidates.find((file) => {
    const words = (file.name + ' ' + file.description)
      .toLowerCase()
      .split(/\W+/);
    return (
      file.state === 'Approved' && tokens.some((word) => words.includes(word))
    );
  });
}

export function evidenceFileError(file: File) {
  if (!file.size || file.size > 25 * 1024 * 1024)
    return 'Choose a non-empty file up to 25 MB.';
  if (!/\.(pdf|doc|docx|txt|csv|json)$/i.test(file.name))
    return 'Choose a PDF, DOC, DOCX, TXT, CSV or JSON file.';
  if (file.name.includes('..') || /[/\\]/.test(file.name))
    return 'Choose a file with a valid name.';
  return null;
}
