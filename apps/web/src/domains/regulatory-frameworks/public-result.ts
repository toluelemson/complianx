import { displayLabel } from '@/shared/utilities/display';
import type { PublicResultResponse } from './types';

const DOCUMENT_LABELS: Record<string, string> = {
  ai_system_classification_memo: 'AI system classification memo',
  high_risk_ai_compliance_plan: 'High-risk AI compliance plan',
  technical_documentation_starter_pack: 'Technical documentation starter pack',
  transparency_disclosure_text: 'Transparency disclosure text',
  gpai_documentation_pack: 'GPAI documentation pack',
  nist_ai_rmf_gap_summary: 'NIST AI RMF gap summary',
  iso_42001_readiness_note: 'ISO/IEC 42001 readiness note',
  data_protection_control_checklist: 'Data protection control checklist',
  internal_governance_alignment_note: 'Internal governance alignment note',
  audit_trail_summary: 'Audit trail summary',
};

const FRAMEWORK_LABELS: Record<string, string> = {
  nist_ai_rmf: 'NIST AI RMF',
  iso_42001: 'ISO/IEC 42001',
  gdpr: 'GDPR',
  uk_ai_assurance: 'UK AI governance',
  internal_policy: 'Internal policy',
};


export function summarizeResult({ result, legalReferences }: PublicResultResponse) {
  const title = result.prohibited ? 'Potential prohibited practice'
    : result.result_kind === 'not_applicable' ? 'Likely outside the AI system definition'
    : result.result_kind === 'out_of_scope' || !result.in_scope ? 'Likely outside EU scope'
    : result.high_risk ? 'Potentially high-risk system'
    : result.ambiguity_flags?.length ? 'Further review needed'
    : result.missing_evidence?.length ? 'Evidence gaps identified'
    : 'No immediate gaps identified';
  const flags = [
    result.excluded && 'Possible exemption',
    result.gpai && 'General-purpose AI',
    result.gpai_systemic_risk && 'Possible systemic risk',
    Boolean(result.transparency_obligations?.length) && 'Transparency obligations',
  ].filter(Boolean) as string[];
  const roles = (result.operator_roles ?? []).map(displayLabel);
  const documents = (result.next_required_documents ?? []).map(key => DOCUMENT_LABELS[key] ?? displayLabel(key));
  const frameworks = (result.other_frameworks ?? []).map(key => FRAMEWORK_LABELS[key] ?? displayLabel(key));
  const evidence = result.missing_evidence ?? [];
  const followUp = result.prohibited
    ? 'Pause the proposed use and ask a qualified reviewer to verify the flagged practice.'
    : !result.in_scope ? 'Revisit the assessment if the system’s use or market changes.'
    : result.ambiguity_flags?.length ? 'Resolve the flagged questions with a reviewer before relying on this assessment.'
    : evidence.length ? 'Collect the missing evidence and assign each requirement to an owner.'
    : 'Verify the classification and keep supporting records current.';
  const enterprise = Boolean(result.prohibited || result.high_risk || result.ambiguity_flags?.length);
  const service = enterprise ? 'Enterprise' : evidence.length || documents.length >= 3 ? 'Professional' : 'Starter';
  const references = (result.legal_references ?? []).map(id => {
    const reference = legalReferences.find(entry => entry.id === id);
    return {
      id,
      text: reference ? `${reference.label} · ${reference.title}` : displayLabel(id.replaceAll('-', ' ')),
      href: reference?.href && /^https:\/\//i.test(reference.href) ? reference.href : undefined,
    };
  });

  return { title, flags, roles, documents, frameworks, evidence, followUp, service, enterprise, references };
}

export function resultEmail(data: PublicResultResponse, url: string) {
  const summary = summarizeResult(data);
  const body = [
    'Neuraldocx EU AI Act checker',
    summary.title,
    data.result.summary_sentence,
    summary.followUp,
    ...summary.evidence,
    ...summary.documents,
    'A qualified reviewer should verify this result.',
    data.shareEnabled ? url : '',
  ].filter(Boolean).join('\n');
  return `mailto:?subject=${encodeURIComponent('Neuraldocx EU AI Act checker result')}&body=${encodeURIComponent(body)}`;
}
