import { BadRequestException } from '@nestjs/common';

export const DOCUMENT_SPECS = {
  technical_doc: {
    label: 'EU AI Act Documentation Package',
    mode: 'technical',
    frameworkKey: 'eu-ai-act',
  },
  model_card: {
    label: 'Model Card',
    mode: 'model_card',
    frameworkKey: 'model-card',
  },
  risk_assessment: {
    label: 'Risk Assessment',
    mode: 'risk',
    frameworkKey: 'risk-assessment',
  },
  nist_rmf_profile: {
    label: 'NIST AI RMF Profile',
    mode: 'nist_rmf',
    frameworkKey: 'nist-ai-rmf',
  },
} as const;

export type GeneratedDocumentType = keyof typeof DOCUMENT_SPECS;
export const documentTypes = Object.keys(
  DOCUMENT_SPECS,
) as GeneratedDocumentType[];

export function resolveDocumentTypes(requested?: string[]) {
  if (requested === undefined) return documentTypes;
  if (
    !requested.length ||
    requested.some((value) => !Object.hasOwn(DOCUMENT_SPECS, value))
  ) {
    throw new BadRequestException({
      code: 'UNSUPPORTED_DOCUMENT_TYPE',
      message: 'Select at least one supported document type.',
    });
  }
  return documentTypes.filter((type) => requested.includes(type));
}
