// AI systems domain route.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { WorkspaceLink as Link } from '@/app/layout/WorkspaceLink';
import { Dialog } from '@/shared/components/ui/dialog';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { ProjectDocuments } from '../components/ProjectDocuments';
import { useRefreshCompliance } from '../lib/compliance';
import { ArrowRight } from 'lucide-react';
import '@/styles/project-page.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import toast from 'react-hot-toast';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import {
  addSectionComment,
  bulkTemplateAction,
  createProjectReminder,
  createTemplate,
  deleteTemplate,
  getProject,
  getProjectDocuments,
  getProjectSections,
  listProjectReminders,
  listTemplates,
  saveProjectSection,
  setCommentResolution,
  sendSuggestionFeedback,
  suggestSection,
  updateProjectReminder,
  updateTemplate,
} from '@/domains/ai-systems/api';
import type {
  DocumentItem,
  ArtifactStatus,
  FormValues,
  ProjectDetail,
  ReminderItem,
  SectionComment,
  SectionArtifactItem,
  SectionWithMeta,
  SuggestionResponse,
  StatusEvent,
  TemplateItem,
} from '@complianx/contracts/ai-systems';
import {
  STEP_CONFIG,
  TRACKABLE_STEP_COUNT,
  type StepField,
} from '@/domains/ai-systems/constants/steps';
import { DOCUMENT_LABELS } from '@/domains/ai-systems/constants/documents';
import TemplateLibraryModal from '@/domains/reports/components/TemplateLibraryModal';
import { ProjectReviewControls } from '../components/ProjectReviewControls';
import { WizardSidebar } from '../components/WizardSidebar';
import { ProjectPanel } from '../components/ProjectPanel';
import { useProjectAutosave } from '../hooks/useProjectAutosave';
import { useProjectEvidence } from '../hooks/useProjectEvidence';
import { hasFieldValue } from '../lib/project-page-logic';


type RiskEntry = {
  description?: string;
  risk?: string;
  severity?: string;
  impact?: string;
  likelihood?: string;
};

function formatFileSize(bytes?: number) {
  if (!bytes) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / Math.pow(1024, exponent);
  return `${value.toFixed(value >= 10 || value === 0 ? 0 : 1)} ${
    units[exponent]
  }`;
}

export default function ProjectPage() {
  const { projectId: routeProjectId, sectionKey } = useParams<{
    projectId: string;
    sectionKey?: string;
  }>();
  const projectId = routeProjectId ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { token, user, activeCompanyId } = useAuth();
  const refresh = useRefreshCompliance(projectId);
  const location = useLocation();
  useEffect(() => {
    if (!routeProjectId) {
      navigate('/dashboard', { replace: true });
    }
  }, [navigate, routeProjectId]);
  const [params, setParams] = useSearchParams();
  const routeStep: Record<string, string> = {
      overview: 'system_overview',
      'organization-profile': 'system_overview',
      'ai-system-profile': 'system_overview',
      classification: 'risk_assessment',
      requirements: 'review_generate',
      evidence: 'data_governance',
      documents: 'review_generate',
      messages: 'review_generate',
      'review-approval': 'review_generate',
    };
    const requestedStep = params.get('section');
    const nextStep =
      requestedStep ??
      (sectionKey ? (routeStep[sectionKey] ?? sectionKey) : undefined);
  const activeStepId = STEP_CONFIG.find(step => step.id === nextStep)?.id ?? STEP_CONFIG[0].id;
  function setActiveStepId(id: string) {
    const next = new URLSearchParams(params);
    next.set('section', id);
    next.delete('doc');
    next.delete('mode');
    setParams(next, { state: location.state });
  }
  const activeStep = useMemo(
    () => STEP_CONFIG.find((step) => step.id === activeStepId)!,
    [activeStepId],
  );
  const isFormStep = activeStep.fields.length > 0;
  const projectQueryKey = ['project', projectId, activeCompanyId];
  const sectionsQueryKey = ['sections', projectId, activeCompanyId];
  const documentsQueryKey = ['documents', projectId, activeCompanyId];
  const remindersQueryKey = ['reminders', projectId, activeCompanyId];
  const wizardSectionRef = useRef<HTMLElement | null>(null);
  const sectionScrollInitiated = useRef(false);
  useEffect(() => {
    if (!sectionScrollInitiated.current) {
      sectionScrollInitiated.current = true;
      return;
    }
    wizardSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }, [activeStepId]);
  const projectQuery = useQuery<ProjectDetail>({
    queryKey: projectQueryKey,
    enabled: Boolean(projectId && activeCompanyId),
    queryFn: () => getProject(projectId),
  });
  const projectAvailable = projectQuery.isSuccess;

  const sectionsQuery = useQuery<SectionWithMeta[]>({
    queryKey: sectionsQueryKey,
    enabled: projectAvailable,
    queryFn: () => getProjectSections(projectId),
  });

  const documentsQuery = useQuery<DocumentItem[]>({
    queryKey: documentsQueryKey,
    enabled: projectAvailable,
    queryFn: () => getProjectDocuments(projectId),
  });
  const templatesQuery = useQuery<TemplateItem[]>({
    queryKey: ['templates', activeStepId, activeCompanyId],
    enabled: Boolean(isFormStep && projectAvailable),
    queryFn: () => listTemplates(activeStepId),
  });

  const remindersQuery = useQuery<ReminderItem[]>({
    queryKey: remindersQueryKey,
    enabled: projectAvailable,
    queryFn: () => listProjectReminders(projectId),
  });
  const viewerRole = projectQuery.data?.viewerRole;
  const isOwner = viewerRole === 'OWNER';
  const isAdmin = user?.companies?.some(m => m.companyId === activeCompanyId && m.role === 'ADMIN') === true;
  const isAssignedReviewer = viewerRole === 'REVIEWER';
  const isAssignedApprover = viewerRole === 'APPROVER';
  const canReviewEvidence = isAssignedReviewer || isAssignedApprover || isAdmin;
  const hydratedSectionKeyRef = useRef<string | null>(null);

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { isDirty },
  } = useForm<FormValues>();
  const [commentBody, setCommentBody] = useState('');
  const commentResolutionMutation = useMutation({
    mutationFn: (payload: {
      sectionId: string;
      commentId: string;
      resolved: boolean;
    }) =>
      setCommentResolution(
        projectId,
        payload.sectionId,
        payload.commentId,
        payload.resolved,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: sectionsQueryKey });
    },
    onError: () => toast.error('Unable to update comment status'),
  });
  const [aiSuggestion, setAiSuggestion] = useState<string | null>(null);
  const [aiFieldSuggestions, setAiFieldSuggestions] = useState<
    Record<string, string>
  >({});
  const [aiFieldHistory, setAiFieldHistory] = useState<
    Record<string, string[]>
  >({});
  const [reminderForm, setReminderForm] = useState({
    message: '',
    dueAt: '',
  });
  const [activeField, setActiveField] = useState<string | null>(null);
  const suggestionFieldRef = useRef<string | null>(null);
  const [pendingSuggestionField, setPendingSuggestionField] = useState<
    string | null
  >(null);
  const formValues = useWatch({ control }) as FormValues;
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [removingFile, setRemovingFile] = useState<SectionArtifactItem>();
  const [selectedTemplates, setSelectedTemplates] = useState<Set<string>>(
    () => new Set(),
  );
  const [bulkAction, setBulkAction] = useState<
    '' | 'share' | 'unshare' | 'delete'
  >('');
  const [templateName, setTemplateName] = useState('');
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const sectionByName = useMemo(() => {
    const map = new Map<string, SectionWithMeta>();
    (sectionsQuery.data ?? []).forEach((section) =>
      map.set(section.name, section),
    );
    return map;
  }, [sectionsQuery.data]);

  const currentSection = sectionByName.get(activeStepId);
  const evidence = useProjectEvidence(
    projectId,
    token,
    currentSection,
    isOwner,
    canReviewEvidence,
    refresh,
  );
  const {
    artifactInputRef,
    artifactFile,
    artifactDescription,
    setArtifactDescription,
    artifactPurpose,
    setArtifactPurpose,
    artifactSource,
    setArtifactSource,
    artifactExpiresAt,
    setArtifactExpiresAt,
    artifactExternalUrl,
    setArtifactExternalUrl,
    artifactProvenanceNote,
    setArtifactProvenanceNote,
    clearArtifactSelection,
    artifactReviewDraft,
    reviewingArtifactId,
    reviewExpanded,
    setReviewExpanded,
    handleArtifactFileChange,
    handleArtifactUpload,
    handleArtifactDownload,
    handleArtifactDelete,
    handleArtifactReviewStatusChange,
    handleArtifactReviewCommentChange,
    handleArtifactReviewSubmit,
    artifactUploadMutation,
    artifactDeleteMutation,
    artifactReviewMutation,
  } = evidence;
  const {
    autosaveStatus,
    lastSavedAt,
    autosaveRecovery,
    dismissRecovery,
    restoreRecovery,
    markSaved,
  } = useProjectAutosave(currentSection, formValues, isFormStep);
  useEffect(() => {
    if (!sectionsQuery.isSuccess || !activeStep.fields.length) return;
    const sectionKey = `${projectId}:${activeStepId}:${currentSection?.updatedAt ?? ''}`;
    if (hydratedSectionKeyRef.current === sectionKey && isDirty) return;
    const profileDefaults: FormValues =
      activeStepId === 'system_overview'
        ? {
            purpose:
              projectQuery.data?.businessPurpose ??
              projectQuery.data?.intendedUse ??
              '',
            intendedUsers: projectQuery.data?.intendedUsers ?? '',
            deploymentContext: projectQuery.data?.deploymentGeography ?? '',
          }
        : {};
    reset({ ...profileDefaults, ...(currentSection?.content ?? {}) });
    hydratedSectionKeyRef.current = sectionKey;
    setCommentBody('');
    setAiFieldSuggestions({});
    setAiSuggestion(null);
  }, [
    activeStep,
    activeStepId,
    currentSection,
    currentSection?.updatedAt,
    projectId,
    projectQuery.data?.intendedUse,
    projectQuery.data?.intendedUsers,
    projectQuery.data?.deploymentGeography,
    projectQuery.data?.businessPurpose,
    sectionsQuery.isSuccess,
    isDirty,
    reset,
  ]);

  const saveMutation = useMutation({
    mutationFn: (payload: { stepId: string; values: FormValues }) =>
      saveProjectSection(projectId, {
        name: payload.stepId,
        content: payload.values,
      }),
    onSuccess: (savedSection) => {
      queryClient.setQueryData<SectionWithMeta[]>(
        sectionsQueryKey,
        (sections) => {
          const existing = sections ?? [];
          const index = existing.findIndex(
            (section) => section.id === savedSection.id,
          );
          if (index === -1) return [...existing, savedSection];
          return existing.map((section) =>
            section.id === savedSection.id ? savedSection : section,
          );
        },
      );
      void refresh();
      if (savedSection.name !== activeStepId) return;
      reset(savedSection.content ?? {});
      toast.success('Section saved');
      markSaved();
    },
    onError: () => {
      toast.error('Unable to save section');
    },
  });

  const saveCurrentSection = (values: FormValues) => {
    const hasAnyAnswer = activeStep.fields.some((field) =>
      hasFieldValue(values[field.name]),
    );
    if (!hasAnyAnswer) {
      toast.error('Add an answer before saving this section');
      return;
    }
    saveMutation.mutate({ stepId: activeStepId, values });
  };

  const updateTemplateMutation = useMutation({
    mutationFn: (payload: {
      templateId: string;
      updates: { name?: string; category?: string; shared?: boolean };
    }) => updateTemplate(payload.templateId, payload.updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['templates', activeStepId, activeCompanyId] });
      toast.success('Template updated');
    },
  });

  const deleteTemplateMutation = useMutation({
    mutationFn: (templateId: string) => deleteTemplate(templateId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['templates', activeStepId, activeCompanyId] });
      toast.success('Template deleted');
    },
  });

  const bulkTemplateMutation = useMutation({
    mutationFn: (payload: { templateIds: string[]; action: string }) =>
      bulkTemplateAction({
        templateIds: payload.templateIds,
        action: payload.action as 'share' | 'unshare' | 'delete',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['templates', activeStepId, activeCompanyId] });
      toast.success('Bulk action applied');
      setSelectedTemplates(new Set());
      setBulkAction('');
    },
    onError: () => toast.error('Bulk action failed'),
  });

  const toggleTemplateSelection = (id: string) => {
    setSelectedTemplates((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const executeBulkAction = () => {
    if (!bulkAction) {
      toast.error('Choose a bulk action');
      return;
    }
    if (!selectedTemplates.size) {
      toast.error('Select at least one template');
      return;
    }
    bulkTemplateMutation.mutate({
      templateIds: Array.from(selectedTemplates),
      action: bulkAction,
    });
  };
  const commentMutation = useMutation({
    mutationFn: (payload: {
      sectionId: string;
      body: string;
      mentions?: string[];
    }) => addSectionComment(projectId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: sectionsQueryKey });
      toast.success('Comment added');
      setCommentBody('');
    },
    onError: () => {
      toast.error('Unable to add comment');
    },
  });

  const handleSaveTemplate = () => {
    if (!currentSection) {
      toast.error('Save the section before creating a template');
      return;
    }
    setTemplateName(`${activeStep.title} template`);
    setTemplateDialogOpen(true);
  };

  const submitTemplate = (event: React.FormEvent) => {
    event.preventDefault();
    const name = templateName.trim();
    if (!name || !currentSection) {
      toast.error('Enter a template name');
      return;
    }
    saveTemplateMutation.mutate(
      {
        name,
        content: currentSection.content ?? {},
      },
      {
        onSuccess: () => {
          setTemplateDialogOpen(false);
          setTemplateName('');
        },
      },
    );
  };

  const handleApplyTemplate = (template: TemplateItem) => {
    if (template?.content) {
      reset(template.content);
      toast.success('Template applied');
    }
  };

  const handleApplyFieldSuggestion = (fieldName: string) => {
    const suggestion = aiFieldSuggestions[fieldName];
    if (!suggestion) return;
    setValue(fieldName, suggestion, { shouldDirty: true });
    setAiFieldSuggestions({});
    setAiFieldHistory({});
    toast.success(`Applied suggestion for ${fieldName}`);
  };

  const handleAppendFieldSuggestion = (fieldName: string) => {
    const suggestion = aiFieldSuggestions[fieldName];
    if (!suggestion) return;
    const currentValue = formValues[fieldName];
    const currentText =
      typeof currentValue === 'string'
        ? currentValue
        : String(currentValue ?? '');
    const appended =
      currentText.trim().length > 0
        ? `${currentText}\n${suggestion}`
        : suggestion;
    setValue(fieldName, appended, { shouldDirty: true });
    setAiFieldSuggestions({});
    setAiFieldHistory({});
    toast.success(`Appended suggestion for ${fieldName}`);
  };

  const feedbackMutation = useMutation({
    mutationFn: (payload: {
      projectId: string;
      sectionId: string;
      fieldName: string;
      suggestion: string;
      liked: boolean;
    }) => sendSuggestionFeedback(payload),
  });

  const suggestionMutation = useMutation<
    SuggestionResponse,
    unknown,
    {
      hint?: string;
      partialContent?: FormValues;
      targetField?: string;
    }
  >({
    mutationFn: (payload) => suggestSection(projectId, activeStepId, payload),
    onSuccess: (data) => {
      const fieldTarget = suggestionFieldRef.current;
      suggestionFieldRef.current = null;
      setPendingSuggestionField(null);
      const resolvedText = fieldTarget
        ? (data.structuredContent?.[fieldTarget] ?? data.suggestion)
        : data.suggestion;
      if (data.structuredContent) {
        setAiFieldSuggestions((prev) => ({
          ...prev,
          ...data.structuredContent,
        }));
      } else if (fieldTarget) {
        setAiFieldSuggestions((prev) => ({
          ...prev,
          [fieldTarget]: resolvedText,
        }));
      }
      if (fieldTarget) {
        setAiFieldHistory((prev) => {
          const next = { ...prev };
          const current = [resolvedText];
          if (prev[fieldTarget]) {
            current.push(...prev[fieldTarget]);
          }
          next[fieldTarget] = current.slice(0, 3);
          return next;
        });
        toast.success(`Suggestion updated for ${fieldTarget}`);
      } else {
        toast.success('Draft suggestion ready');
      }
      setAiSuggestion(resolvedText);
    },
    onError: () => {
      toast.error('Unable to generate suggestion');
      suggestionFieldRef.current = null;
      setPendingSuggestionField(null);
    },
  });

  const requestFieldSuggestion = (fieldName?: string) => {
    if (!currentSection) return;
    const targetField = fieldName ?? activeField ?? undefined;
    suggestionFieldRef.current = targetField ?? null;
    setPendingSuggestionField(targetField ?? null);
    const snapshot: FormValues = {
      ...(currentSection.content ?? {}),
      ...(formValues ?? {}),
    };
    suggestionMutation.mutate({
      hint: targetField
        ? `Provide ideas for the field "${targetField}" in the ${activeStep.title} section. Current value: "${snapshot[targetField] ?? ''}"`
        : `Provide ideas for fields: ${activeStep.fields
            .map((field) => field.name)
            .join(', ')}.`,
      partialContent: snapshot,
      targetField,
    });
  };

  const handleApplyHistorySuggestion = (
    fieldName: string,
    suggestionText: string,
  ) => {
    setValue(fieldName, suggestionText, { shouldDirty: true });
    toast.success(`Applied previous suggestion for ${fieldName}`);
  };

  const handleSuggestionFeedback = (
    sectionId: string,
    fieldName: string,
    suggestionText: string,
    liked: boolean,
  ) => {
    feedbackMutation.mutate({
      projectId: projectId!,
      sectionId,
      fieldName,
      suggestion: suggestionText,
      liked,
    });
  };

  const saveTemplateMutation = useMutation({
    mutationFn: (payload: { name: string; content: FormValues }) =>
      createTemplate({
        name: payload.name,
        sectionName: activeStepId,
        content: payload.content,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['templates', activeStepId, activeCompanyId] });
      toast.success('Template saved');
    },
    onError: () => {
      toast.error('Unable to save template');
    },
  });

  const createReminderMutation = useMutation({
    mutationFn: (payload: { message: string; dueAt: string }) =>
      createProjectReminder(projectId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: remindersQueryKey });
      toast.success('Reminder scheduled');
    },
    onError: () => {
      toast.error('Unable to schedule reminder');
    },
  });

  const updateReminderMutation = useMutation({
    mutationFn: (payload: { id: string; completed: boolean }) =>
      updateProjectReminder(projectId, payload.id, {
        completed: payload.completed,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: remindersQueryKey });
    },
  });

  const handleReminderSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isOwner) {
      toast.error('Only the project owner can create reminders');
      return;
    }
    if (!reminderForm.message || !reminderForm.dueAt) {
      toast.error('Provide reminder text and due date');
      return;
    }
    createReminderMutation.mutate(reminderForm, {
      onSuccess: () =>
        setReminderForm({
          message: '',
          dueAt: '',
        }),
    });
  };

  const trackableStepIds = useMemo(
    () =>
      STEP_CONFIG.filter((step) => step.fields.length > 0).map(
        (step) => step.id,
      ),
    [],
  );
  const completedSteps = new Set(
    trackableStepIds.filter((stepId) => {
      const step = STEP_CONFIG.find((candidate) => candidate.id === stepId);
      const content = sectionByName.get(stepId)?.content ?? {};
      return Boolean(
        step &&
          step.fields.every((field) => hasFieldValue(content[field.name])),
      );
    }),
  );
  const completedCount = trackableStepIds.filter((id) =>
    completedSteps.has(id),
  ).length;
  const completionRate = Math.round(
    (completedCount / TRACKABLE_STEP_COUNT) * 100 || 0,
  );
  const stepTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    STEP_CONFIG.forEach((step) => map.set(step.id, step.title));
    return map;
  }, []);
  const incompleteFieldsByStep = useMemo(() => {
    const map = new Map<string, StepField[]>();
    STEP_CONFIG.forEach((step) => {
      if (!step.fields.length) {
        return;
      }
      const section = sectionByName.get(step.id);
      const content = section?.content ?? {};
      const missing = step.fields.filter(
        (field) => !hasFieldValue(content[field.name]),
      );
      map.set(step.id, missing);
    });
    return map;
  }, [sectionByName]);
  const PROJECT_STATUS_LABELS: Record<string, string> = {
    DRAFT: 'Draft',
    INFORMATION_REQUIRED: 'Information required',
    COLLECTING_EVIDENCE: 'Collecting evidence',
    READY_FOR_REVIEW: 'Ready for review',
    IN_REVIEW: 'In review',
    CHANGES_REQUESTED: 'Changes requested',
    RESUBMITTED: 'Resubmitted',
    APPROVED: 'Approved',
    MONITORING: 'Monitoring',
    ARCHIVED: 'Archived',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
  };
  const artifactStatusStyles: Record<ArtifactStatus, string> = {
    PENDING: 'bg-amber-100 text-amber-800',
    APPROVED: 'bg-emerald-100 text-emerald-800',
    REJECTED: 'bg-rose-100 text-rose-800',
  };
  const artifactStatusLabels: Record<ArtifactStatus, string> = {
    PENDING: 'Pending review',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
  };
  const timelineEvents = useMemo(() => {
    const events: {
      id: string;
      label: string;
      timestamp: string;
      meta?: string;
      type: 'section' | 'document';
    }[] = [];
    (sectionsQuery.data ?? []).forEach((section) => {
      events.push({
        id: section.id,
        label: `${stepTitleMap.get(section.name) ?? section.name} updated`,
        timestamp: section.updatedAt,
        meta: section.lastEditor?.email,
        type: 'section',
      });
    });
    (documentsQuery.data ?? []).forEach((doc) => {
      events.push({
        id: doc.id,
        label: `${DOCUMENT_LABELS[doc.type] ?? doc.type} generated`,
        timestamp: doc.createdAt,
        type: 'document',
      });
    });
    return events
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      )
      .slice(0, 6);
  }, [sectionsQuery.data, documentsQuery.data, stepTitleMap]);
  const riskSection = sectionByName.get('risk_assessment');
  const riskEntries: RiskEntry[] = Array.isArray(riskSection?.content?.entries)
    ? (riskSection.content.entries as RiskEntry[])
    : Array.isArray(riskSection?.content?.risks)
      ? (riskSection.content.risks as RiskEntry[])
      : [];
  const riskSummaryText =
    typeof riskSection?.content?.risks === 'string'
      ? riskSection?.content?.risks
      : riskEntries.length
        ? (riskEntries[0].description ?? JSON.stringify(riskEntries[0]))
        : 'Document key risks to strengthen readiness.';
  const severityLevels = ['Low', 'Medium', 'High'];
  const likelihoodLevels = ['Low', 'Medium', 'High'];
  const riskHeatmap = severityLevels.map((severity) =>
    likelihoodLevels.map((likelihood) => {
      const matches = riskEntries.filter((entry) => {
        const entrySeverity = (entry.severity || entry.impact || '')
          .toString()
          .toLowerCase();
        const entryLikelihood = (entry.likelihood || '')
          .toString()
          .toLowerCase();
        return (
          entrySeverity.includes(severity.toLowerCase()) &&
          entryLikelihood.includes(likelihood.toLowerCase())
        );
      });
      return {
        severity,
        likelihood,
        items: matches,
      };
    }),
  );
  const formatSavedLabel = () => {
    if (autosaveStatus === 'saving') return 'Saving changes...';
    if (lastSavedAt) {
      return `Saved ${new Date(lastSavedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
    return currentSection ? 'Draft saves automatically' : 'Save this section to start autosave';
  };

  if (projectQuery.isError || sectionsQuery.isError) {
    return <AppShell projectId={projectId}>
      <p className="ndx-notice" role="alert">Could not load project details.
        <button className="ndx-link" onClick={() => { void projectQuery.refetch(); void sectionsQuery.refetch(); }}>Retry</button>
      </p>
    </AppShell>;
  }
  if (!projectQuery.data) return <AppShell projectId={projectId}><p role="status">Loading project details…</p></AppShell>;

  return (
    <AppShell projectId={projectId}>
      <div className="hz-project-page">
        <div className="ndx-between ndx-doc-tools">
          <div className="ndx-actions">
            <Link to={`/projects/${projectId}/ai-system-profile`} className="ndx-link">System profile</Link>
            <Link to={`/projects/${projectId}/requirements`} className="ndx-link">Requirements</Link>
          </div>
          <div className="ndx-actions">
            <a href="#reminders" className="ndx-link">Reminders</a>
            <Link to={`/projects/${projectId}/review-approval`} className="ndx-row-action">Open review<ArrowRight size={15}/></Link>
          </div>
        </div>
        <div className="hz-project-workspace">
          <WizardSidebar
            completionRate={completionRate}
            completedCount={completedCount}
            completedSteps={completedSteps}
            sectionByName={sectionByName}
            incompleteFieldsByStep={incompleteFieldsByStep}
            activeStepId={activeStepId}
            setActiveStepId={setActiveStepId}
          />
          <section ref={wizardSectionRef} className="hz-project-content ndx-stack">
            {isFormStep ? <ProjectPanel>
              <div className="ndx-between">
                <h2>{activeStep.title}</h2>
                {isOwner && <small>{formatSavedLabel()}</small>}
              </div>
              <p className="ndx-muted mt-2">{activeStep.description}</p>
              {autosaveRecovery && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <p>
                    Unsaved edits from{' '}
                    {new Date(autosaveRecovery.updatedAt).toLocaleString()}{' '}
                    detected.
                  </p>
                  <div className="mt-2 flex gap-3">
                    <button
                      onClick={() => {
                        const content = restoreRecovery();
                        if (content) reset(content);
                      }}
                      className="hz-button hz-button--primary hz-button--sm"
                    >
                      Restore
                    </button>
                    <button
                      onClick={dismissRecovery}
                      className="ndx-link"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
                  {isOwner ? (
                    <details className="ndx-doc-templates">
                      <summary className="font-medium">Templates</summary>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleSaveTemplate}
                          className="hz-button hz-button--outline hz-button--sm"
                          disabled={saveTemplateMutation.isPending}
                        >
                          Save as template
                        </button>
                        {templatesQuery.data?.length ? (
                          <select
                            aria-label="Apply template"
                            onChange={(event) => {
                              const selected = templatesQuery.data.find(
                                (tpl) => tpl.id === event.target.value,
                              );
                              if (selected) handleApplyTemplate(selected);
                            }}
                            className="ndx-control"
                          >
                            <option value="">Apply a template...</option>
                            {templatesQuery.data.map((tpl) => (
                              <option key={tpl.id} value={tpl.id}>
                                {tpl.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setManageModalOpen(true)}
                          className="ndx-link"
                        >
                          Manage templates
                        </button>
                      </div>
                    </details>
                  ) : null}
                  {aiSuggestion && (
                    <div className="mt-4 rounded-xl border border-dashed border-sky-200 bg-sky-50/60 p-3 text-sm text-slate-700">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-slate-900">
                          Suggested text
                        </p>
                        <button
                          className="text-xs text-slate-500 hover:text-slate-700"
                          onClick={() => setAiSuggestion(null)}
                        >
                          Clear
                        </button>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">
                        {aiSuggestion}
                      </p>
                    </div>
                  )}
                  <form
                    className="mt-5"
                    onSubmit={handleSubmit(saveCurrentSection)}
                  >
                    {activeStepId === 'system_overview' ? (
                      <p className="ndx-notice mb-4">
                        System profile details are prefilled when available.
                      </p>
                    ) : null}
                    <fieldset className="space-y-4" disabled={!isOwner || !sectionsQuery.isSuccess}>
                      {activeStep.fields.map((field) => (
                        <div key={field.name}>
                          <div className="flex items-center justify-between text-sm font-medium text-slate-700">
                            <label
                              className="flex-1"
                              htmlFor={`field-${field.name}`}
                            >
                              {field.label}
                            </label>
                            {isOwner && currentSection ? (
                              <button
                                type="button"
                                onClick={() =>
                                  requestFieldSuggestion(field.name)
                                }
                                disabled={suggestionMutation.isPending}
                                className="text-xs font-semibold text-sky-600 hover:text-sky-500 disabled:opacity-60"
                              >
                                Suggest
                              </button>
                            ) : null}
                          </div>
                          {field.type === 'textarea' ? (
                            <textarea
                              id={`field-${field.name}`}
                              {...register(field.name)}
                              rows={4}
                              onFocus={() => setActiveField(field.name)}
                              onBlur={() => setActiveField(null)}
                              className="mt-1 w-full rounded-md border border-slate-200 px-3 py-2 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                            />
                          ) : (
                            <input
                              id={`field-${field.name}`}
                              {...register(field.name)}
                              onFocus={() => setActiveField(field.name)}
                              onBlur={() => setActiveField(null)}
                              className="mt-1 w-full rounded-md border border-slate-200 px-3 py-2 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                            />
                          )}
                          {aiFieldSuggestions[field.name] && (
                            <div className="mt-1 flex items-start justify-between rounded-md bg-sky-50 px-3 py-2 text-xs text-slate-600">
                              <span className="pr-2">
                                <span className="font-semibold text-slate-800">
                                  AI Suggestion:
                                </span>{' '}
                                {aiFieldSuggestions[field.name]}
                              </span>
                              <div className="flex flex-col items-end gap-1 text-[11px] font-semibold">
                                <div className="flex gap-2 text-lg">
                                  <button
                                    type="button"
                                    title="Helpful"
                                    onClick={() =>
                                      currentSection &&
                                      handleSuggestionFeedback(
                                        currentSection.id,
                                        field.name,
                                        aiFieldSuggestions[field.name],
                                        true,
                                      )
                                    }
                                    className="text-emerald-500 hover:text-emerald-600"
                                  >
                                    👍
                                  </button>
                                  <button
                                    type="button"
                                    title="Not helpful"
                                    onClick={() =>
                                      currentSection &&
                                      handleSuggestionFeedback(
                                        currentSection.id,
                                        field.name,
                                        aiFieldSuggestions[field.name],
                                        false,
                                      )
                                    }
                                    className="text-rose-500 hover:text-rose-600"
                                  >
                                    👎
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleApplyFieldSuggestion(field.name)
                                  }
                                  className="text-sky-600 hover:text-sky-500"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAppendFieldSuggestion(field.name)
                                  }
                                  className="text-slate-600 hover:text-slate-800"
                                >
                                  Append
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAiFieldSuggestions((prev) => {
                                      const next = { ...prev };
                                      delete next[field.name];
                                      return next;
                                    })
                                  }
                                  className="text-slate-400 hover:text-slate-600"
                                >
                                  Clear
                                </button>
                              </div>
                            </div>
                          )}
                          {aiFieldHistory[field.name]?.length ? (
                            <div className="mt-1 rounded-md border border-slate-100 bg-white px-3 py-2 text-[11px] text-slate-500">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                Recent suggestions
                              </p>
                              <ul className="mt-1 space-y-1">
                                {aiFieldHistory[field.name].map((item, idx) => (
                                  <li
                                    key={`${field.name}-hist-${idx}`}
                                    className="flex items-center justify-between gap-2"
                                  >
                                    <span className="flex-1 truncate">
                                      {item}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleApplyHistorySuggestion(
                                          field.name,
                                          item,
                                        )
                                      }
                                      className="text-sky-600 hover:text-sky-500"
                                    >
                                      Apply
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {suggestionMutation.isPending &&
                            pendingSuggestionField === field.name && (
                              <p className="mt-1 text-[11px] text-slate-400">
                                AI drafting suggestion...
                              </p>
                            )}
                        </div>
                      ))}
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={saveMutation.isPending}
                          className="hz-button hz-button--primary"
                        >
                          {saveMutation.isPending
                            ? 'Saving...'
                            : 'Save Section'}
                        </button>
                      </div>
                    </fieldset>
                  </form>
                  <div
                    id="evidence"
                    className="ndx-doc-subsection"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h4 className="font-semibold">
                          Section evidence
                        </h4>
                        <Link className="ndx-link" to={`/projects/${projectId}/evidence`}>Evidence library</Link>
                      </div>
                      <div className="flex items-center gap-3">
                        {currentSection?.artifacts?.length ? (
                          <span className="text-xs font-semibold text-slate-400">
                            {currentSection.artifacts.length} file
                            {currentSection.artifacts.length === 1 ? '' : 's'}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {currentSection ? (
                      <>
                        <div className="mt-4 grid gap-3">
                          <div>
                            <input
                              ref={artifactInputRef}
                              type="file"
                              accept=".pdf,.doc,.docx,.txt,.md,.markdown,.csv,.json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/csv,application/json"
                              className="hidden"
                              onChange={handleArtifactFileChange}
                              disabled={!isOwner}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                isOwner && artifactInputRef.current?.click()
                              }
                              disabled={!isOwner}
                              className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:border-slate-300 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <span className="truncate text-slate-700">
                                {artifactFile
                                  ? artifactFile.name
                                  : 'Select a file to attach'}
                              </span>
                              <span className="text-xs text-slate-400">
                                {artifactFile
                                  ? formatFileSize(artifactFile.size)
                                  : ''}
                              </span>
                            </button>
                          </div>
                          <section className="min-w-0">
                            <h4 className="ndx-muted">
                              Add file details
                            </h4>
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              <input
                                type="text"
                                value={artifactDescription}
                                onChange={(event) =>
                                  setArtifactDescription(event.target.value)
                                }
                                placeholder="Optional description"
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50"
                              />
                              <select
                                value={artifactPurpose}
                                onChange={(e) =>
                                  setArtifactPurpose(
                                    e.target.value as
                                      | 'GENERIC'
                                      | 'DATASET'
                                      | 'MODEL',
                                  )
                                }
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none disabled:bg-slate-50"
                                title="Purpose"
                              >
                                <option value="GENERIC">Generic</option>
                                <option value="DATASET">Dataset</option>
                                <option value="MODEL">Model</option>
                              </select>
                              <input
                                type="text"
                                value={artifactSource}
                                onChange={(event) =>
                                  setArtifactSource(event.target.value)
                                }
                                placeholder="Source or system of record"
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50"
                              />
                              <input
                                type="date"
                                value={artifactExpiresAt}
                                onChange={(event) =>
                                  setArtifactExpiresAt(event.target.value)
                                }
                                aria-label="Evidence expiry date"
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50"
                              />
                              <input
                                type="url"
                                value={artifactExternalUrl}
                                onChange={(event) =>
                                  setArtifactExternalUrl(event.target.value)
                                }
                                placeholder="External evidence link"
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50 sm:col-span-2"
                              />
                              <textarea
                                value={artifactProvenanceNote}
                                onChange={(event) =>
                                  setArtifactProvenanceNote(event.target.value)
                                }
                                placeholder="Where this file came from (optional)"
                                rows={2}
                                disabled={!isOwner}
                                className="rounded-md border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50 sm:col-span-2"
                              />
                            </div>
                          </section>
                          <div className="flex items-center justify-end gap-2">
                            {artifactFile ? (
                              <button
                                type="button"
                                onClick={clearArtifactSelection}
                                disabled={!isOwner}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 disabled:opacity-50"
                              >
                                Clear
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={handleArtifactUpload}
                              disabled={
                                !isOwner ||
                                artifactUploadMutation.isPending ||
                                !artifactFile
                              }
                              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                            >
                              {artifactUploadMutation.isPending
                                ? 'Uploading...'
                                : 'Upload evidence'}
                            </button>
                          </div>
                        </div>
                        <div className="mt-4 space-y-3">
                          {currentSection.artifacts?.length ? (
                            currentSection.artifacts.map(
                              (artifact: SectionArtifactItem) => {
                                const hasNewerVersion =
                                  currentSection.artifacts?.some(
                                    (other: SectionArtifactItem) =>
                                      other.version > artifact.version,
                                  ) ?? false;
                                const reviewDraft =
                                  artifactReviewDraft[artifact.id];
                                return (
                                  <div
                                    key={artifact.id}
                                    className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700"
                                  >
                                    <div className="flex flex-col gap-2">
                                      <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                          <p className="font-semibold text-slate-900">
                                            {artifact.originalName}
                                          </p>
                                          <p className="text-xs text-slate-500">
                                            {artifact.description
                                              ? `${artifact.description} · `
                                              : ''}
                                            {formatFileSize(artifact.size)} ·{' '}
                                            {new Date(
                                              artifact.createdAt,
                                            ).toLocaleString(undefined, {
                                              dateStyle: 'short',
                                              timeStyle: 'short',
                                            })}
                                            {artifact.uploadedBy?.email
                                              ? ` · ${artifact.uploadedBy.email}`
                                              : ''}
                                            {artifact.source
                                              ? ` · Source: ${artifact.source}`
                                              : ''}
                                            {artifact.expiresAt
                                              ? ` · Expires ${new Date(artifact.expiresAt).toLocaleDateString()}`
                                              : ''}
                                          </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                                          <span
                                            className={`rounded-full px-2 py-0.5 ${artifactStatusStyles[artifact.status]}`}
                                          >
                                            {
                                              artifactStatusLabels[
                                                artifact.status
                                              ]
                                            }
                                          </span>
                                        </div>
                                      </div>
                                      {artifact.reviewedBy?.email ? (
                                        <p className="text-[11px] text-slate-500">
                                          Reviewed by{' '}
                                          {artifact.reviewedBy.email}
                                          {artifact.reviewedAt
                                            ? ` on ${new Date(
                                                artifact.reviewedAt,
                                              ).toLocaleString(undefined, {
                                                dateStyle: 'short',
                                                timeStyle: 'short',
                                              })}`
                                            : ''}
                                          {artifact.reviewComment
                                            ? ` · “${artifact.reviewComment}”`
                                            : ''}
                                        </p>
                                      ) : (
                                        <p className="text-[11px] text-amber-600">
                                          Awaiting reviewer approval.
                                        </p>
                                      )}
                                    </div>
                                    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleArtifactDownload(artifact)
                                        }
                                        className="rounded-md border border-slate-200 px-3 py-1 text-slate-700 hover:border-slate-300 hover:text-slate-900"
                                      >
                                        Download
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setRemovingFile(artifact)}
                                        disabled={
                                          !isOwner ||
                                          artifactDeleteMutation.isPending ||
                                          hasNewerVersion
                                        }
                                        title={
                                          hasNewerVersion
                                            ? 'Remove later versions before deleting this file'
                                            : undefined
                                        }
                                        className="rounded-md border border-rose-200 px-3 py-1 text-rose-600 hover:border-rose-300 hover:text-rose-700 disabled:opacity-50"
                                      >
                                        Remove
                                      </button>
                                      {canReviewEvidence ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setReviewExpanded((prev) => ({
                                              ...prev,
                                              [artifact.id]: !prev[artifact.id],
                                            }))
                                          }
                                          className="rounded-md border border-slate-200 px-3 py-1 text-slate-700 hover:border-slate-300 hover:text-slate-900"
                                        >
                                          {reviewExpanded[artifact.id]
                                            ? 'Hide review'
                                            : 'Review'}
                                        </button>
                                      ) : null}
                                    </div>
                                    {canReviewEvidence &&
                                    reviewExpanded[artifact.id] ? (
                                      <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
                                        <div className="flex flex-col gap-2 md:flex-row md:items-center">
                                          <label
                                            htmlFor={`artifact-status-${artifact.id}`}
                                            className="font-semibold uppercase tracking-wide text-slate-400"
                                          >
                                            Review status
                                          </label>
                                          <select
                                            id={`artifact-status-${artifact.id}`}
                                            value={
                                              reviewDraft?.status ??
                                              artifact.status
                                            }
                                            onChange={(event) =>
                                              handleArtifactReviewStatusChange(
                                                artifact.id,
                                                event.target
                                                  .value as ArtifactStatus,
                                              )
                                            }
                                            className="rounded-md border border-slate-200 px-3 py-2 text-sm"
                                          >
                                            <option value="PENDING">
                                              Pending
                                            </option>
                                            <option value="APPROVED">
                                              Approved
                                            </option>
                                            <option value="REJECTED">
                                              Rejected
                                            </option>
                                          </select>
                                        </div>
                                        <textarea
                                          value={reviewDraft?.comment ?? ''}
                                          onChange={(event) =>
                                            handleArtifactReviewCommentChange(
                                              artifact.id,
                                              event.target.value,
                                            )
                                          }
                                          rows={3}
                                          placeholder="Add reviewer notes or justification..."
                                          className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                                        />
                                        <div className="flex justify-end">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleArtifactReviewSubmit(
                                                artifact.id,
                                              )
                                            }
                                            disabled={
                                              artifactReviewMutation.isPending &&
                                              reviewingArtifactId ===
                                                artifact.id
                                            }
                                            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                                          >
                                            {artifactReviewMutation.isPending &&
                                            reviewingArtifactId === artifact.id
                                              ? 'Saving...'
                                              : 'Save Review'}
                                          </button>
                                        </div>
                                      </div>
                                    ) : null}
                                  </div>
                                );
                              },
                            )
                          ) : (
                            <p className="text-sm text-slate-500">
                              No files added yet. Add a file that supports this
                              section.
                            </p>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="mt-4 text-sm text-slate-500">
                        Save this section before attaching evidence.
                      </p>
                    )}
                  </div>
                  {currentSection ? (
                    <div
                      id="messages"
                      className="ndx-doc-subsection"
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Discussion
                        </h4>
                        <span className="text-xs text-slate-500">
                          {currentSection.comments.length} comments
                        </span>
                      </div>
                      <section className="rounded-xl border border-dashed border-slate-200 px-3 py-2">
                        <h4 className="text-sm font-semibold">
                          Recent changes
                        </h4>
                        <div className="mt-2 space-y-1">
                          {currentSection.statusEvents?.length ? (
                            currentSection.statusEvents
                              .slice(0, 3)
                              .map((event: StatusEvent, index: number) => (
                                <p
                                  key={`${event.id}-${index}`}
                                  className="text-[11px] text-slate-500"
                                >
                                  <span className="font-semibold text-slate-700">
                                    {event.status.replace('_', ' ')}
                                  </span>{' '}
                                  ·{' '}
                                  {new Date(event.createdAt).toLocaleString(
                                    undefined,
                                    {
                                      dateStyle: 'short',
                                      timeStyle: 'short',
                                    },
                                  )}
                                  {event.actor?.email
                                    ? ` · ${event.actor.email}`
                                    : ''}
                                  {event.signature
                                    ? ` · Signed ${event.signature}`
                                    : ''}
                                  {event.note ? ` – ${event.note}` : ''}
                                </p>
                              ))
                          ) : (
                            <p className="text-[11px] text-slate-400">
                              No status changes yet.
                            </p>
                          )}
                        </div>
                      </section>
                      <div className="mt-4 space-y-3">
                        {currentSection.comments.length ? (
                          currentSection.comments.map(
                            (comment: SectionComment) => (
                              <div
                                key={comment.id}
                                className={`rounded-xl border bg-white p-3 text-sm ${comment.resolvedAt ? 'border-emerald-200 opacity-75' : 'border-slate-200'}`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <p
                                    className={`text-slate-700 ${comment.resolvedAt ? 'line-through' : ''}`}
                                  >
                                    {comment.body}
                                  </p>
                                  {isOwner || canReviewEvidence ? (
                                    <button
                                      type="button"
                                      className="shrink-0 text-[11px] font-semibold text-slate-500 hover:text-slate-900"
                                      onClick={() =>
                                        commentResolutionMutation.mutate({
                                          sectionId: currentSection.id,
                                          commentId: comment.id,
                                          resolved: !comment.resolvedAt,
                                        })
                                      }
                                    >
                                      {comment.resolvedAt
                                        ? 'Reopen'
                                        : 'Resolve'}
                                    </button>
                                  ) : null}
                                </div>
                                <p className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">
                                  {comment.author?.email ?? 'Unknown'} ·{' '}
                                  {new Date(comment.createdAt).toLocaleString(
                                    undefined,
                                    {
                                      dateStyle: 'short',
                                      timeStyle: 'short',
                                    },
                                  )}
                                  {comment.resolvedAt ? ' · Resolved' : ''}
                                </p>
                              </div>
                            ),
                          )
                        ) : (
                          <p className="text-sm text-slate-500">
                            No comments yet. Add the first review note.
                          </p>
                        )}
                      </div>
                      <form
                        className="mt-4 space-y-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!currentSection || !commentBody.trim()) return;
                          if (commentBody.trim().startsWith('/ai')) {
                            suggestionFieldRef.current = activeField;
                            suggestionMutation.mutate({
                              hint: commentBody.trim().slice(3).trim(),
                              partialContent: currentSection.content ?? {},
                              targetField: activeField ?? undefined,
                            });
                            setCommentBody('');
                            return;
                          }
                          commentMutation.mutate({
                            sectionId: currentSection.id,
                            body: commentBody.trim(),
                            mentions: Array.from(
                              commentBody.matchAll(/@([\w.+-]+@[\w.-]+)/g),
                            ).map((match) => match[1]),
                          });
                        }}
                      >
                        <textarea
                          value={commentBody}
                          onChange={(event) =>
                            setCommentBody(event.target.value)
                          }
                          placeholder="Add a review note or question. Use /ai for help."
                          rows={3}
                          className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={
                              !commentBody.trim() || commentMutation.isPending
                            }
                            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                          >
                            {commentMutation.isPending
                              ? 'Posting…'
                              : 'Post comment'}
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : (
                    <div className="mt-8 rounded-2xl border border-dashed border-slate-200 bg-white/60 p-4 text-sm text-slate-500">
                      Save this section to start a collaboration thread.
                    </div>
                  )}
            </ProjectPanel> : <>
              <div id="review-approval">
                <ProjectReviewControls project={projectQuery.data} sections={sectionsQuery.data ?? []}/>
              </div>
              <ProjectDocuments project={projectQuery.data} embedded/>
              <details className="ndx-surface ndx-pad ndx-project-extra">
                <summary>Decision history</summary>
                {projectQuery.data.statusEvents?.length ? projectQuery.data.statusEvents.map(event =>
                  <div key={event.id} className="ndx-decision">
                    <div className="ndx-between">
                      <strong>{PROJECT_STATUS_LABELS[event.status] ?? event.status}</strong>
                      <small>{new Date(event.createdAt).toLocaleString()}</small>
                    </div>
                    <p>{event.actor?.email}{event.note && ' · ' + event.note}{event.signature && ' · Signed by ' + event.signature}</p>
                  </div>) : <p>No project status changes recorded yet.</p>}
              </details>
            </>}
            <details className="ndx-surface ndx-pad ndx-project-extra">
              <summary>Risk overview</summary>
              <p>{riskSummaryText}</p>
                  {riskEntries.length ? (
                    <div className="mt-4 overflow-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr>
                            <th className="border border-slate-200 px-2 py-1 text-left text-slate-500">
                              Severity \ Likelihood
                            </th>
                            {likelihoodLevels.map((level) => (
                              <th
                                key={level}
                                className="border border-slate-200 px-2 py-1 text-slate-600"
                              >
                                {level}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {riskHeatmap.map((row, rowIndex) => (
                            <tr key={severityLevels[rowIndex]}>
                              <td className="border border-slate-200 px-2 py-1 text-slate-600">
                                {severityLevels[rowIndex]}
                              </td>
                              {row.map((cell, colIndex) => (
                                <td
                                  key={`${rowIndex}-${colIndex}`}
                                  className="border border-slate-200 px-2 py-2 align-top"
                                >
                                  {cell.items.length ? (
                                    <ul className="space-y-1">
                                      {cell.items
                                        .slice(0, 2)
                                        .map((item, idx) => (
                                          <li
                                            key={idx}
                                            className="rounded bg-rose-50 px-2 py-1 text-[11px] text-rose-700"
                                          >
                                            {item.description ||
                                              item.risk ||
                                              'Risk'}
                                          </li>
                                        ))}
                                      {cell.items.length > 2 && (
                                        <li className="text-[10px] text-slate-400">
                                          +{cell.items.length - 2} more
                                        </li>
                                      )}
                                    </ul>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="mt-4 text-sm text-slate-500">
                      Add risk details to see them here.
                    </p>
                  )}

            </details>
            <details className="ndx-surface ndx-pad ndx-project-extra">
              <summary>Recent activity</summary>
                  <div className="mt-4 space-y-4">
                    {timelineEvents.length ? (
                      timelineEvents.map((event) => (
                        <div key={event.id} className="flex gap-3">
                          <div
                            className={`mt-1 h-3 w-3 rounded-full ${
                              event.type === 'section'
                                ? 'bg-sky-500'
                                : 'bg-emerald-500'
                            }`}
                          />
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {event.label}
                            </p>
                            <p className="text-xs text-slate-500">
                              {new Date(event.timestamp).toLocaleString(
                                undefined,
                                {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                },
                              )}
                              {event.meta ? ` · ${event.meta}` : ''}
                            </p>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-slate-500">
                        No activity yet. Save a section or create a document to
                        see updates here.
                      </p>
                    )}
                  </div>

            </details>
            <details className="ndx-surface ndx-pad ndx-project-extra" id="reminders" open={location.hash === '#reminders'}>
              <summary>Reminders {remindersQuery.data?.length ? '(' + remindersQuery.data.length + ')' : ''}</summary>
                <div className="flex items-center justify-end">
                  <button
                    onClick={() => remindersQuery.refetch()}
                    className="text-sm font-medium text-sky-600 hover:text-sky-500"
                  >
                    Refresh
                  </button>
                </div>
                {isOwner && <form
                  className="mt-4 grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_auto]"
                  onSubmit={handleReminderSubmit}
                >
                  <input
                    aria-label="Reminder message"
                    value={reminderForm.message}
                    onChange={(event) =>
                      setReminderForm((prev) => ({
                        ...prev,
                        message: event.target.value,
                      }))
                    }
                    placeholder="What should we remember?"
                    className="rounded-md border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                  />
                  <input
                    type="datetime-local"
                    aria-label="Reminder date and time"
                    value={reminderForm.dueAt}
                    onChange={(event) =>
                      setReminderForm((prev) => ({
                        ...prev,
                        dueAt: event.target.value,
                      }))
                    }
                    className="rounded-md border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
                  />
                  <button
                    type="submit"
                    disabled={createReminderMutation.isPending}
                    className="hz-button hz-button--primary"
                  >
                    Schedule reminder
                  </button>
                </form>}
                <div className="mt-4 space-y-3">
                  {remindersQuery.data?.length ? (
                    remindersQuery.data.map((reminder) => (
                      <div
                        key={reminder.id}
                        className="ndx-related"
                      >
                        <div>
                          <p
                            className={`text-sm font-medium ${
                              reminder.completed
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900'
                            }`}
                          >
                            {reminder.message}
                          </p>
                          <p className="text-xs text-slate-500">
                            Due{' '}
                            {new Date(reminder.dueAt).toLocaleString(
                              undefined,
                              {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              },
                            )}
                          </p>
                        </div>
                        <button
                          disabled={!isOwner || updateReminderMutation.isPending}
                          onClick={() =>
                            updateReminderMutation.mutate({
                              id: reminder.id,
                              completed: !reminder.completed,
                            })
                          }
                          className="text-xs font-semibold text-sky-600 hover:text-sky-500"
                        >
                          {reminder.completed ? 'Reopen' : 'Mark complete'}
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-slate-500">
                      No reminders yet. Add one when something needs attention
                      later.
                    </p>
                  )}
                </div>

            </details>
          </section>
        </div>
        {templateDialogOpen && <Dialog title="Save as template" busy={saveTemplateMutation.isPending} onClose={() => setTemplateDialogOpen(false)}>
          <form onSubmit={submitTemplate} className="ndx-stack">
            <label className="ndx-field">Template name
              <Input value={templateName} onChange={event => setTemplateName(event.target.value)} />
            </label>
            <div className="ndx-actions">
              <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!templateName.trim() || saveTemplateMutation.isPending}>
                {saveTemplateMutation.isPending ? 'Saving…' : 'Save template'}
              </Button>
            </div>
          </form>
        </Dialog>}
        {removingFile && (
          <Dialog
            title="Remove evidence?"
            onClose={() => setRemovingFile(undefined)}
            busy={artifactDeleteMutation.isPending}
          >
            <p>
              Remove {removingFile.originalName} from this project? Requirements
              using this file may need new evidence.
            </p>
            <div className="ndx-actions">
              <Button
                variant="outline"
                onClick={() => setRemovingFile(undefined)}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  handleArtifactDelete(removingFile.id);
                  setRemovingFile(undefined);
                }}
              >
                Remove evidence
              </Button>
            </div>
          </Dialog>
        )}
        {manageModalOpen && (
          <TemplateLibraryModal
            open={manageModalOpen}
            onClose={() => {
              setManageModalOpen(false);
              setSelectedTemplates(new Set());
              setBulkAction('');
            }}
            pending={
              updateTemplateMutation.isPending ||
              deleteTemplateMutation.isPending ||
              bulkTemplateMutation.isPending
            }
            templates={templatesQuery.data ?? []}
            selectedTemplates={selectedTemplates}
            toggleSelection={toggleTemplateSelection}
            bulkAction={bulkAction}
            setBulkAction={setBulkAction}
            executeBulkAction={executeBulkAction}
            updateTemplate={(payload) => updateTemplateMutation.mutate(payload)}
            deleteTemplate={(id) => deleteTemplateMutation.mutate(id)}
            userId={user?.id}
          />
        )}
      </div>
    </AppShell>
  );
}
