export type ArtifactStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type RequirementAnswer = {
  key: string;
  question: string;
  answer: string;
};

export type RequirementChange = {
  catalogueId: string;
  title: string;
  article: string;
  kind: 'ADDED' | 'CHANGED' | 'REMOVED' | 'UNCHANGED';
  previouslyApproved: boolean;
  reason: string;
  answers: Array<RequirementAnswer & { previousAnswer: string }>;
};

export type AssessmentChanges = {
  previousClassificationId: string;
  previousDate: string;
  requirements: RequirementChange[];
};

export type UserRef = {
  id: string;
  email: string;
};

export type RoleUserRef = UserRef & {
  role: string;
};

export type SectionComment = {
  id: string;
  body: string;
  createdAt: string;
  author?: UserRef;
  resolvedAt?: string | null;
  resolvedBy?: UserRef | null;
  linkedEntityType?: string | null;
  linkedEntityId?: string | null;
  mentions?: string[];
};

export type StatusEvent = {
  id: string;
  status:
    | 'DRAFT'
    | 'INFORMATION_REQUIRED'
    | 'COLLECTING_EVIDENCE'
    | 'COMPLETE'
    | 'READY_FOR_REVIEW'
    | 'IN_REVIEW'
    | 'CHANGES_REQUESTED'
    | 'RESUBMITTED'
    | 'APPROVED'
    | 'ARCHIVED'
    | 'REJECTED'
    | 'CANCELLED';
  note?: string;
  signature?: string;
  createdAt: string;
  actor?: UserRef;
};

export type AuditEvent = {
  id: string;
  companyId: string;
  projectId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  actor?: UserRef | null;
};

export type SectionArtifactItem = {
  id: string;
  originalName: string;
  description?: string | null;
  source?: string | null;
  validFrom?: string | null;
  expiresAt?: string | null;
  externalUrl?: string | null;
  provenanceNote?: string | null;
  createdAt: string;
  size: number;
  mimeType: string;
  version: number;
  checksum: string;
  citationKey: string;
  status: ArtifactStatus;
  reviewComment?: string | null;
  reviewedAt?: string | null;
  uploadedBy?: UserRef;
  reviewedBy?: UserRef | null;
  previousArtifact?: {
    id: string;
    version: number;
    checksum: string;
    citationKey: string;
  } | null;
};

export type SectionWithMeta = {
  id: string;
  name: string;
  content: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  lastEditor?: UserRef;
  comments: SectionComment[];
  workflowStatus:
    | 'DRAFT'
    | 'COMPLETE'
    | 'IN_REVIEW'
    | 'CHANGES_REQUESTED'
    | 'APPROVED';
  statusEvents?: StatusEvent[];
  artifacts?: SectionArtifactItem[];
};

export type ProjectWorkflowStatus =
  | 'DRAFT'
  | 'INFORMATION_REQUIRED'
  | 'COLLECTING_EVIDENCE'
  | 'READY_FOR_REVIEW'
  | 'IN_REVIEW'
  | 'CHANGES_REQUESTED'
  | 'RESUBMITTED'
  | 'APPROVED'
  | 'MONITORING'
  | 'ARCHIVED'
  | 'REJECTED'
  | 'CANCELLED';

export type ProjectWorkflowStageId =
  | 'register'
  | 'assess'
  | 'comply'
  | 'review'
  | 'report';

export type ProjectWorkflowAction = {
  stage: ProjectWorkflowStageId;
  assignee?: UserRef | null;
  category: 'BLOCKED' | 'ACTION_REQUIRED' | 'WAITING';
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
  entityId: string;
  entityType: 'project' | 'assessment' | 'requirement' | 'finding' | 'package';
  permission:
    | 'OWNER'
    | 'CONTRIBUTOR'
    | 'REVIEWER_OR_APPROVER'
    | 'PROJECT_READER';
};

export type ProjectWorkflowSummary = {
  projectId: string;
  name: string;
  owner?: UserRef;
  intendedUse?: string | null;
  actions?: ProjectWorkflowAction[];
  workflowStatus: ProjectWorkflowStatus;
  completedStages: ProjectWorkflowStageId[];
  classificationCategory: string | null;
  riskCategory?: 'high_risk' | 'prohibited' | null;
  classificationReviewed?: boolean;
  applicableRequirements: number;
  verifiedRequirements: number;
  blockers: number;
  waiting: number;
  outstanding: number;
  nextAction: ProjectWorkflowAction | null;
  nextReviewAction?: ProjectWorkflowAction | null;
  reassessmentReasons: string[];
  packageStatus: 'NONE' | 'CURRENT' | 'HISTORICAL';
};

export type ProjectDetail = {
  id: string;
  name: string;
  industry?: string | null;
  riskLevel?: string | null;
  description?: string | null;
  businessPurpose?: string | null;
  intendedUse?: string | null;
  intendedUsers?: string | null;
  affectedPersons?: string | null;
  deploymentGeography?: string | null;
  operatorRoles?: string[];
  lifecycleStage?: string | null;
  responsibleOwner?: string | null;
  providerOrDeveloper?: string | null;
  deployerOrUser?: string | null;
  importer?: string | null;
  distributor?: string | null;
  authorizedRepresentative?: string | null;
  generatesContent?: boolean | null;
  useCaseIndicators?: string[];
  sourcePublicResultId?: string | null;
  dueDate?: string | null;
  createdAt: string;
  updatedAt?: string;
  companyId?: string | null;
  reviewerId?: string | null;
  approverId?: string | null;
  workflowStatus?: ProjectWorkflowStatus;
  workflowVersion?: number;
  viewerRole?: 'OWNER' | 'REVIEWER' | 'APPROVER' | 'MEMBER';
  owner?: UserRef;
  reviewer?: RoleUserRef | null;
  approver?: RoleUserRef | null;
  sections?: SectionWithMeta[];
  documents?: DocumentItem[];
  statusEvents?: StatusEvent[];
};

export type ProjectListSection = {
  id: string;
  name: string;
  updatedAt: string;
};

export type DocumentFileFormat = 'pdf' | 'docx';

export type DocumentItem = {
  id: string;
  type: string;
  url: string;
  version?: number;
  frameworkKey?: string;
  regulatoryContentVersion?: string | null;
  approvalState?: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
  lifecycleStatus?: 'CURRENT' | 'SUPERSEDED' | 'ARCHIVED' | 'FAILED';
  provenanceStatus?: 'COMPLETE' | 'PARTIAL' | 'UNVERIFIED';
  templateVersion?: string | null;
  formats?: DocumentFileFormat[];
  operationId?: string | null;
  sourceSnapshotId?: string | null;
  contentChecksum?: string | null;
  fileChecksum?: string | null;
  modelId?: string | null;
  promptVersion?: string | null;
  regeneratedFromId?: string | null;
  approvedById?: string | null;
  approvedAt?: string | null;
  createdAt: string;
};

export type DocumentGenerationRun = {
  id: string;
  runId: string | null;
  workflowVersion: '1.0.0' | '2.0.0';
  operationId: string;
  documentTypes: string[];
  sectionId: string | null;
  attempt: number;
  state: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  phase:
    | 'QUEUED'
    | 'PREPARING'
    | 'SNAPSHOTTING'
    | 'RESOLVING_OBLIGATIONS'
    | 'GENERATING'
    | 'VALIDATING'
    | 'ASSEMBLING'
    | 'RENDERING'
    | 'FINALIZING'
    | 'PUBLISHING';
  sections: Array<{
    documentType: string;
    sectionId: string;
    state: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  }>;
  completedSections: number;
  failedSections: number;
  runningSections: number;
  pendingSections: number;
  progress: number;
  totalSections: number;
  completedDocuments: number;
  failureCode: string | null;
  usage: {
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number | null;
  };
  updatedAt: string;
};

export type DocumentVersionComparison = {
  baseVersion: number;
  version: number;
  sourceSnapshotChanged: boolean;
  changedProfileFields: string[];
  changedInputSections: string[];
  changedRequirementIds: string[];
  classificationChanged: boolean;
  sections: Array<{
    id: string;
    title: string;
    change: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
    evidenceChanged: boolean;
    requirementsChanged: boolean;
  }>;
};

export type DocumentPassageReference = {
  artifactId: string;
  version: number;
  citationKey: string;
  passageId?: string;
};

export type DocumentEvidencePassage = DocumentPassageReference & {
  passageId: string;
  checksum: string;
  originalName: string;
  location: string;
  text: string;
  extractedAt: string;
  reviewStatus: 'APPROVED';
  source?: string | null;
  uploadedAt?: string;
  reviewedAt?: string | null;
  provenanceNote?: string | null;
  requirementIds: string[];
};

export type DocumentClaimDecision =
  | 'SUPPORTED'
  | 'PARTIALLY_SUPPORTED'
  | 'UNSUPPORTED';

export type DocumentDraftSection = {
  id: string;
  title: string;
  templateSectionId?: string;
  generationStatus?: 'GENERATED' | 'GAP_ONLY' | 'EXCLUDED' | 'EDITED';
  reviewStatus?: 'PENDING';
  generatedAt?: string;
  editedById?: string;
  sourceSnapshotId?: string;
  modelId?: string;
  promptVersion?: string;
  checklist?: DocumentTemplateChecklist;
  claims: Array<{
    id: string;
    text: string;
    claimType:
      | 'CUSTOMER_ASSERTION'
      | 'AI_ASSISTED_EXPLANATION'
      | 'RECOMMENDATION';
    supportStatus: 'UNSUPPORTED';
    requirementIds: string[];
    evidenceReferences: DocumentPassageReference[];
  }>;
  regulatoryReferences: Array<{ reference: string }>;
  missingInformation: Array<{ description: string }>;
};

export type DocumentRequirementTrace = {
  sourceSnapshotId?: string;
  obligationId: string;
  catalogueRequirementId: string;
  title: string;
  legalReference: string | null;
  trustworthinessPrinciple: string;
  assets: Array<{ id: string; name: string; version: string | null }>;
  documentation: Array<{ id: string; title: string; documentType: string }>;
  artifactIds: string[];
  assessment: {
    id: string;
    rowId: string;
    state: string;
    score: number | null;
  } | null;
};

export type DocumentTraceability = {
  requirements: DocumentRequirementTrace[];
  sections: DocumentDraftSection[];
  evidence: DocumentEvidencePassage[];
  decisions: Array<{
    claimId: string;
    decision: DocumentClaimDecision;
    note: string;
    reviewerId: string;
    reviewedAt: string;
  }>;
};

export type ProjectListItem = {
  id: string;
  name: string;
  owner?: UserRef;
  reviewer?: UserRef | null;
  approver?: UserRef | null;
  industry?: string | null;
  riskLevel?: string | null;
  description?: string | null;
  businessPurpose?: string | null;
  intendedUse?: string | null;
  intendedUsers?: string | null;
  affectedPersons?: string | null;
  deploymentGeography?: string | null;
  operatorRoles?: string[];
  lifecycleStage?: string | null;
  responsibleOwner?: string | null;
  providerOrDeveloper?: string | null;
  deployerOrUser?: string | null;
  importer?: string | null;
  distributor?: string | null;
  authorizedRepresentative?: string | null;
  generatesContent?: boolean | null;
  useCaseIndicators?: string[];
  sourcePublicResultId?: string | null;
  dueDate?: string | null;
  createdAt: string;
  updatedAt: string;
  workflowStatus?: ProjectWorkflowStatus;
  workflowSummary?: ProjectWorkflowSummary;
  workflowVersion?: number;
  viewerRole: 'OWNER' | 'REVIEWER' | 'APPROVER' | 'MEMBER';
  sections: ProjectListSection[];
  documents: Array<
    Pick<
      DocumentItem,
      | 'id'
      | 'type'
      | 'createdAt'
      | 'version'
      | 'formats'
      | 'frameworkKey'
      | 'regulatoryContentVersion'
      | 'approvalState'
      | 'lifecycleStatus'
      | 'provenanceStatus'
    >
  >;
};

export type TrackableStepSummary = {
  stepId: string;
  title: string;
  missing: number;
  status: string;
};

export type FormValues = Record<string, unknown>;

export type ReviewerItem = {
  id: string;
  email: string;
  role: string;
};

export type TemplateItem = {
  id: string;
  name: string;
  category?: string;
  shared?: boolean;
  sectionName: string;
  ownerId: string;
  owner?: { email?: string };
  content?: FormValues;
};

export type TemplateUpdatePayload = {
  name?: string;
  category?: string;
  shared?: boolean;
};

export type ReminderItem = {
  id: string;
  message: string;
  dueAt: string;
  completed: boolean;
};

export type BulkTemplateAction = 'share' | 'unshare' | 'delete';

export type DocumentTemplateChecklist = {
  id: string;
  title: string;
  evidenceCategories: string[];
  evidenceStatus: 'APPROVED_LINKS' | 'DOCUMENTED' | 'MISSING';
  checks: Array<{
    id: string;
    label: string;
    reference?: string;
    status:
      | 'CAPTURED'
      | 'MISSING'
      | 'VERIFY_APPLICABILITY'
      | 'OUTSIDE_RECORDED_SCOPE';
  }>;
};
export type DocumentReadiness = {
  documentType: string;
  templateId: string;
  templateVersion: string;
  frameworkKey: string;
  regulatoryContentVersion: string | null;
  applicability:
    | 'RECORDED_SCOPE'
    | 'OUTSIDE_RECORDED_SCOPE'
    | 'REQUIRES_REVIEW'
    | 'GENERAL';
  classificationReview: 'PENDING' | 'REVIEWED' | 'OVERRIDDEN' | null;
  status: 'ready' | 'partial' | 'insufficient';
  capturedChecks: number;
  applicableChecks: number;
  sections: DocumentTemplateChecklist[];
  missingInformation: string[];
};

export type GenerationReadiness = {
  documents?: DocumentReadiness[];
  score: number;
  status: 'ready' | 'partial' | 'insufficient';
  generationMode: 'full' | 'draft' | 'gap_only';
  missingCriticalFields: string[];
  weakSections: string[];
  summary: string;
  obligationReadiness?: ObligationReadiness;
};

export type ObligationReadiness = {
  total: number;
  evidenced: number;
  complete: number;
  outstanding: Array<{
    id: string;
    title: string;
    status: string;
    evidenceCount: number;
  }>;
};

export type SuggestionResponse = {
  suggestion: string;
  structuredContent?: Record<string, string>;
};

export type AutosaveRecord = {
  id?: string;
  sectionId?: string;
  updatedAt: string;
  content: FormValues;
};

export type BillingPlan = {
  plan: 'FREE' | 'PRO' | 'ENTERPRISE' | string;
  limits: {
    docs: number;
    reviews?: number;
    trust?: number;
    activeAiSystems?: number;
    users?: number;
    clientWorkspaces?: number;
    versionHistory?: boolean;
    reviewApproval?: boolean;
    exports?: boolean;
  };
};

export type BillingUsage = {
  companyId?: string;
  month?: string;
  docsGenerated: number;
  trustAnalyses?: number;
};
