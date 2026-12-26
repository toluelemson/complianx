export const LOAN_APPROVAL_DEMO_ANSWERS: Record<string, unknown> = {
  is_ai_system: true,
  used_in_eu: true,
  company_role: 'provider',
  other_frameworks: ['gdpr', 'internal_policy'],
  prohibited_use_cases: [],
  high_risk_contexts: ['essential_services'],
  annex_i_safety_component: false,
  art_6_3_exception: false,
  gpai_involvement: false,
  transparency_triggers: [],
  human_oversight_ready: true,
  risk_controls_ready: false,
  documentation_ready: false,
  conformity_process_ready: false,
};

export const DEMO_SCENARIO = {
  systemName: 'NorthStar Credit Decision Engine',
  company: 'NorthStar Bank',
  industry: 'Retail banking',
  useCase:
    'Automated loan pre-approval scoring for consumer credit applications across the European Union.',
  inputs:
    'Credit history, declared income, employment data, repayment patterns, fraud checks.',
  outputs:
    'Eligibility recommendation, risk score, and approval routing for human credit officers.',
};

export const DEMO_REVIEW_PROCEDURE = {
  fileName: 'Review procedure.pdf',
  href: '/examples/review-procedure.pdf',
  reviewerNote: 'Confirm who can override the score.',
};
